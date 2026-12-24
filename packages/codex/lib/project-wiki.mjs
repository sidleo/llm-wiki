import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parse } from './vendor/smol-toml.cjs'

const exec = promisify(execFile)
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function configuredSqliteHome(home) {
  try {
    const config = parse(await readFile(join(home, 'config.toml'), 'utf8'))
    const value = config.sqlite_home
    if (typeof value !== 'string') return null
    if (value === '~') return homedir()
    if (value.startsWith('~/') || (sep === '\\' && value.startsWith('~\\'))) {
      return join(homedir(), value.slice(2))
    }
    return resolve(home, value)
  } catch {
    return null
  }
}

async function sqliteProject(db, sessionId) {
  if (!(await stat(db).catch(() => null))?.isFile()) return []
  // Ordered project roots; the lowest position is the primary folder.
  const sql = `select t.project_id as id, r.path as path
    from threads t left join projects p on p.id = t.project_id
    left join project_roots r on r.project_id = p.id
    where t.id = '${sessionId}'
    order by r.position;`
  try {
    const { DatabaseSync } = process.getBuiltinModule?.('node:sqlite') || {}
    if (DatabaseSync) {
      const database = new DatabaseSync(db, { readOnly: true })
      try {
        return database.prepare(sql).all() || []
      } finally {
        database.close()
      }
    }
  } catch {
    // Older SQLite builds and desktop state layouts can still use the CLI.
  }
  try {
    const { stdout } = await exec('sqlite3', ['-batch', '-readonly', '-json', db, sql], { timeout: 1000, windowsHide: true })
    return stdout.trim() ? JSON.parse(stdout) : []
  } catch {
    return []
  }
}

async function desktopState(home) {
  try {
    return JSON.parse(await readFile(join(home, '.codex-global-state.json'), 'utf8'))
  } catch {
    return null
  }
}

function desktopProject(state, sessionId) {
  try {
    if (!state) return null
    const assignments = state['thread-project-assignments']
    const assignment = assignments && Object.hasOwn(assignments, sessionId) ? assignments[sessionId] : null
    if (assignment?.projectKind !== 'local' || state['projectless-thread-ids']?.includes(sessionId)) return null
    const projects = state['local-projects']
    const id = assignment.projectId
    const project = typeof id === 'string' && projects && Object.hasOwn(projects, id) ? projects[id] : null
    return project ? { id, paths: Array.isArray(project.rootPaths) ? project.rootPaths : [] } : null
  } catch {
    return null
  }
}

function legacyProjectId(state, home, projectId) {
  const mapped = state?.['app-server-project-id-by-legacy-project-id-by-host']?.[`local:${home}`]
  return Object.entries(mapped || {}).find(([, id]) => id === projectId)?.[0] || projectId
}

/** Resolve an explicit project membership. cwd and Git ancestry are deliberately irrelevant. */
export async function resolveProjectWiki(sessionId, env = process.env) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null
  const home = resolve(env.CODEX_HOME || join(homedir(), '.codex'))
  const sqliteHome = await configuredSqliteHome(home) ?? resolve(env.CODEX_SQLITE_HOME || home)
  const [rows, state] = await Promise.all([
    sqliteProject(join(sqliteHome, 'state_5.sqlite'), sessionId),
    desktopState(home),
  ])
  // Legacy desktop clients still have assignments for some persisted threads
  // with an empty SQL project_id. An assigned SQL project takes precedence.
  const row = rows.find((candidate) => candidate?.id)
  const project = row
    ? { id: legacyProjectId(state, home, row.id), paths: rows.filter((candidate) => candidate?.id === row.id).map((candidate) => candidate.path) }
    : desktopProject(state, sessionId)
  if (typeof project?.paths?.[0] !== 'string' || !isAbsolute(project.paths[0]) ||
    !(await stat(project.paths[0]).catch(() => null))?.isDirectory()) return null
  const paths = [project.paths[0]]
  for (const candidate of project.paths.slice(1)) {
    if (typeof candidate !== 'string' || !isAbsolute(candidate) || paths.includes(candidate)) continue
    if (!(await stat(candidate).catch(() => null))?.isDirectory()) continue
    paths.push(candidate)
  }
  return { id: project.id, path: paths[0], paths }
}

export function projectWikiCommand() {
  const script = fileURLToPath(new URL('../bin/project-wiki.mjs', import.meta.url))
  if (process.platform === 'win32') {
    const literal = (value) => "'" + value.replace(/'/g, "''") + "'"
    return `& ${literal(process.execPath)} ${literal(script)} '{"action":"list"}'`
  }
  const quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'"
  return `${quote(process.execPath)} ${quote(script)} '{"action":"list"}'`
}
