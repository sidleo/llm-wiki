import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, cp, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const HOOK = join(ROOT, 'hooks', 'inject-context.mjs')
const PROJECT_WIKI = join(ROOT, 'bin', 'project-wiki.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')

describe('Codex hook 规则注入', () => {
  let tmp
  let state
  let regDir
  let codexHome
  let env

  before(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'codex-wiki-hook-'))
    state = await mkdtemp(join(tmpdir(), 'codex-wiki-state-'))
    regDir = await mkdtemp(join(tmpdir(), 'codex-wiki-hook-reg-'))
    codexHome = await mkdtemp(join(tmpdir(), 'codex-project-state-'))
    await cp(DEMO, tmp, { recursive: true })
    await writeFile(join(tmp, 'tables', 'APPEND_SYSTEM_PROMPT.md'), '# 表规则\n\n正文一。\n', 'utf8')
    env = {
      ...process.env,
      WIKI_DATA_DIR: tmp,
      WIKI_REGISTRY_FILE: join(regDir, 'reg.json'),
      PLUGIN_DATA: state,
      CODEX_HOME: codexHome,
      CODEX_SQLITE_HOME: codexHome,
    }
  })

  after(async () => {
    await rm(tmp, { recursive: true, force: true })
    await rm(state, { recursive: true, force: true })
    await rm(regDir, { recursive: true, force: true })
    await rm(codexHome, { recursive: true, force: true })
  })

  function runHook(event, overrides = {}) {
    return spawnSync(process.execPath, [HOOK], {
      env: { ...env, ...overrides },
      input: JSON.stringify(event),
      encoding: 'utf8',
    })
  }

  test('SessionStart 注入当前 bundle 与 APPEND 规则', () => {
    const r = runHook({ hook_event_name: 'SessionStart', session_id: 's1', source: 'startup' })
    assert.equal(r.status, 0, r.stderr)
    const frame = JSON.parse(r.stdout)
    assert.equal(frame.hookSpecificOutput.hookEventName, 'SessionStart')
    assert.match(frame.hookSpecificOutput.additionalContext, new RegExp(tmp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.match(frame.hookSpecificOutput.additionalContext, /## 通用知识库（llm-wiki · OKF v0\.2）/)
    assert.match(frame.hookSpecificOutput.additionalContext, /wiki_list/)
    assert.match(frame.hookSpecificOutput.additionalContext, /正文一/)
  })

  test('规则未变不重复注入，规则变化后下一轮刷新', async () => {
    const same = runHook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: '继续' })
    assert.equal(same.status, 0, same.stderr)
    assert.equal(same.stdout, '')

    await writeFile(join(tmp, 'tables', 'APPEND_SYSTEM_PROMPT.md'), '# 表规则\n\n正文二。\n', 'utf8')
    const changed = runHook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: '继续' })
    assert.equal(changed.status, 0, changed.stderr)
    const frame = JSON.parse(changed.stdout)
    assert.equal(frame.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
    assert.match(frame.hookSpecificOutput.additionalContext, /正文二/)
    assert.doesNotMatch(frame.hookSpecificOutput.additionalContext, /正文一/)
  })

  test('项目多目录：读取已有知识库，写入默认主目录，副库已存在才可写', async () => {
    const member = '12345678-1234-1234-1234-123456789abc'
    const ordinary = '12345678-1234-1234-1234-123456789abd'
    const folderless = '12345678-1234-1234-1234-123456789abe'
    const neighbor = '12345678-1234-1234-1234-123456789abf'
    const primary = join(codexHome, 'primary project')
    const secondary = join(codexHome, 'secondary')
    const localWiki = join(primary, '.llm-wiki', 'projects', 'p1')
    await Promise.all([mkdir(primary), mkdir(secondary)])
    const desktopState = {
      'thread-project-assignments': {
        [member]: { projectKind: 'local', projectId: 'p1' },
        [folderless]: { projectKind: 'local', projectId: 'p2' },
        [neighbor]: { projectKind: 'local', projectId: 'p3' },
      },
      'local-projects': {
        p1: { name: 'Test project', rootPaths: [primary, secondary] },
        p2: { name: 'Folderless project', rootPaths: [] },
        p3: { name: 'Shares a primary directory', rootPaths: [primary] },
      },
    }
    const file = join(codexHome, '.codex-global-state.json')
    await writeFile(file, JSON.stringify(desktopState))
    const event = { hook_event_name: 'SessionStart', session_id: member, cwd: secondary }
    const started = runHook(event)
    assert.equal(started.status, 0, started.stderr)
    const { additionalContext } = JSON.parse(started.stdout).hookSpecificOutput
    assert.ok(additionalContext.startsWith('【当前项目 Wiki】多目录：主库默认写入，副库已有知识库才可写'))
    assert.ok(additionalContext.includes(`主库（默认写入）：${primary} → ${localWiki}`))
    assert.match(additionalContext, /每轮结束前/)
    assert.match(additionalContext, /bin[/\\]project-wiki\.mjs/)
    assert.ok(!additionalContext.includes(secondary))
    await assert.rejects(access(localWiki), { code: 'ENOENT' })
    for (const sessionId of [ordinary, folderless]) {
      const inactive = runHook({ ...event, session_id: sessionId, cwd: primary })
      assert.doesNotMatch(inactive.stdout, /当前项目 Wiki/)
    }

    function runProjectWiki(id, args) {
      return spawnSync(process.execPath, [PROJECT_WIKI, JSON.stringify(args)], {
        cwd: secondary,
        env: { ...env, CODEX_THREAD_ID: id },
        encoding: 'utf8',
      })
    }
    const args = { action: 'create', path: 'fact', type: 'Reference', body: 'A project fact.' }
    assert.equal(runProjectWiki(ordinary, args).status, 1)
    await assert.rejects(access(localWiki), { code: 'ENOENT' })
    const written = runProjectWiki(member, args)
    assert.equal(written.status, 0, written.stderr)
    assert.match(await readFile(join(localWiki, 'fact.md'), 'utf8'), /A project fact/)
    const other = runProjectWiki(neighbor, { action: 'get', path: 'fact' })
    assert.equal(other.status, 0, other.stderr)
    assert.match(other.stdout, /未找到/)
    await assert.rejects(access(join(primary, '.llm-wiki', 'projects', 'p3')), { code: 'ENOENT' })
    await assert.rejects(access(join(localWiki, 'AGENTS.md')), { code: 'ENOENT' })
    await assert.rejects(access(join(secondary, '.llm-wiki')), { code: 'ENOENT' })

    const secondaryWiki = join(secondary, '.llm-wiki', 'projects', 'p1')
    const backToSecondary = runProjectWiki(member, { action: 'create', path: 'sec-only', type: 'Reference', body: 'x', root: secondary })
    assert.equal(backToSecondary.status, 1)
    assert.match(backToSecondary.stderr, /次要目录尚未建立知识库/)
    assert.match(runProjectWiki(member, { action: 'get', path: 'sec-only', root: secondary }).stdout, /该知识库尚未建立/)

    await mkdir(secondaryWiki, { recursive: true })
    await writeFile(join(secondaryWiki, 'sec-fact.md'), '---\ntype: Reference\ntitle: Secondary fact\n---\n\nOnly in the secondary library.\n')
    const both = JSON.parse(runHook({ ...event, hook_event_name: 'UserPromptSubmit' }).stdout).hookSpecificOutput.additionalContext
    assert.ok(both.includes(`副库（可写）：${secondary} → ${secondaryWiki}`))
    const getSec = runProjectWiki(member, { action: 'get', path: 'sec-fact' })
    assert.equal(getSec.status, 0, getSec.stderr)
    assert.ok(getSec.stdout.includes(`【副库（可写）】${secondary}`))
    assert.match(getSec.stdout, /Only in the secondary library/)
    const found = runProjectWiki(member, { action: 'search', query: 'fact' })
    assert.ok(found.stdout.includes(`【主库（默认写入）】${primary}`))
    assert.ok(found.stdout.includes(`【副库（可写）】${secondary}`))
    const noRoot = runProjectWiki(member, { action: 'update', path: 'sec-fact', body: 'changed' })
    assert.equal(noRoot.status, 1)
    assert.match(noRoot.stderr, /root/)
    const rooted = runProjectWiki(member, { action: 'update', path: 'sec-fact', body: 'Changed in secondary.', root: secondary })
    assert.equal(rooted.status, 0, rooted.stderr)
    assert.match(await readFile(join(secondaryWiki, 'sec-fact.md'), 'utf8'), /Changed in secondary/)
    assert.match(await readFile(join(secondaryWiki, 'index.md'), 'utf8'), /Secondary fact/)

    const submit = { ...event, hook_event_name: 'UserPromptSubmit' }
    assert.equal(runHook(submit).stdout, '')
    await writeFile(join(localWiki, 'AGENTS.md'), '# Project notes\nKeep build instructions together.\n')
    assert.match(runProjectWiki(member, { action: 'rules' }).stdout, /Keep build instructions together/)
    delete desktopState['thread-project-assignments'][member]
    await writeFile(file, JSON.stringify(desktopState))
    assert.match(runHook(submit).stdout, /项目 Wiki 已停用/)
    assert.equal(runHook(submit).stdout, '')
    assert.equal(runProjectWiki(member, args).status, 1)
  })

  test('SQLite 按宿主配置定位，项目记录优先并按位置选主目录', async (t) => {
    const sqliteDir = join(codexHome, 'project # state')
    const dbFile = join(sqliteDir, 'state_5.sqlite')
    const configFile = join(codexHome, 'config.toml')
    t.after(() => Promise.all([rm(sqliteDir, { recursive: true, force: true }), rm(configFile, { force: true })]))
    const member = '87654321-1234-1234-1234-123456789abc'
    const unassigned = '87654321-1234-1234-1234-123456789abd'
    const primary = join(codexHome, 'sql-primary')
    const secondary = join(codexHome, 'sql-secondary')
    const worktree = join(codexHome, 'sql-worktree')
    await Promise.all([mkdir(primary), mkdir(secondary), mkdir(worktree), mkdir(sqliteDir)])
    await writeFile(configFile, `
      # Relative paths in the user config are relative to CODEX_HOME.
      sqlite_home = 'project # state' # overrides CODEX_SQLITE_HOME
      [profiles.alternate]
      sqlite_home = 'wrong-directory'
    `)
    const script = `
      create table threads (id text, project_id text);
      create table projects (id text, name text);
      create table project_roots (project_id text, position int, path text);
      insert into projects values ('sql-project', 'Project from SQLite');
      insert into project_roots values ('sql-project', 1, '${secondary.replaceAll("'", "''")}');
      insert into project_roots values ('sql-project', 0, '${primary.replaceAll("'", "''")}');
      insert into threads values ('${member}', 'sql-project'), ('${unassigned}', null);
    `
    const { DatabaseSync } = process.getBuiltinModule?.('node:sqlite') || {}
    if (DatabaseSync) {
      const database = new DatabaseSync(dbFile)
      database.exec(script)
      database.close()
    } else {
      const created = spawnSync('sqlite3', [dbFile, script])
      if (created.error?.code === 'ENOENT') return t.skip('需要 Node SQLite 或 sqlite3')
      assert.equal(created.status, 0, String(created.stderr))
    }
    const event = { hook_event_name: 'SessionStart', session_id: member, cwd: worktree }
    const location = (output) => JSON.parse(output).hookSpecificOutput.additionalContext
    const projectRoot = (root, id) => `主库（默认写入）：${root} → ${join(root, '.llm-wiki', 'projects', id)}`
    assert.ok(location(runHook(event).stdout).includes(projectRoot(primary, 'sql-project')))
    assert.ok(!location(runHook(event).stdout).includes('sql-worktree'))
    const statePath = join(codexHome, '.codex-global-state.json')
    const state = JSON.parse(await readFile(statePath, 'utf8'))
    state['app-server-project-id-by-legacy-project-id-by-host'] = { [`local:${codexHome}`]: { 'legacy-project': 'sql-project' } }
    await writeFile(statePath, JSON.stringify(state))
    assert.ok(location(runHook(event).stdout).includes(projectRoot(primary, 'legacy-project')))
    assert.doesNotMatch(runHook({ ...event, session_id: unassigned, cwd: primary }).stdout, /当前项目 Wiki/)

    const args = { action: 'create', path: 'configured-state', type: 'Reference', body: 'A project fact.' }
    const written = spawnSync(process.execPath, [PROJECT_WIKI, JSON.stringify(args)], {
      cwd: worktree,
      env: { ...env, CODEX_THREAD_ID: member },
      encoding: 'utf8',
    })
    assert.equal(written.status, 0, written.stderr)
    assert.match(await readFile(join(primary, '.llm-wiki', 'projects', 'legacy-project', 'configured-state.md'), 'utf8'), /A project fact/)

    await mkdir(join(secondary, '.llm-wiki', 'projects', 'legacy-project'), { recursive: true })
    const second = spawnSync(process.execPath, [PROJECT_WIKI, JSON.stringify({
      action: 'create', path: 'secondary-state', type: 'Reference', body: 'A secondary fact.', root: secondary,
    })], {
      cwd: worktree,
      env: { ...env, CODEX_THREAD_ID: member },
      encoding: 'utf8',
    })
    assert.equal(second.status, 0, second.stderr)
    assert.match(second.stdout, /写入：副库/)
    await access(join(secondary, '.llm-wiki', 'projects', 'legacy-project', 'secondary-state.md'))
    assert.ok(location(runHook(event).stdout).includes(`副库（可写）：${secondary} → ${join(secondary, '.llm-wiki', 'projects', 'legacy-project')}`))
  })

  test('跳过无效项目根后选择第一个有效根，去重符号链接别名，并在单根时自动注入项目规则', async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'codex-project-roots-'))
    t.after(() => rm(home, { recursive: true, force: true }))
    const member = 'abcdef01-1234-1234-1234-123456789abc'
    const observer = 'abcdef01-1234-1234-1234-123456789abd'
    const primary = join(home, 'primary')
    const secondary = join(home, 'secondary')
    const alias = join(home, 'alias')
    const worktree = join(home, 'worktree')
    await Promise.all([mkdir(primary), mkdir(secondary), mkdir(worktree)])
    await symlink(primary, alias, 'dir')
    const state = {
      'thread-project-assignments': {
        [member]: { projectKind: 'local', projectId: 'pnew' },
        [observer]: { projectKind: 'local', projectId: 'pnew' },
      },
      'local-projects': {
        pnew: { name: 'Root fallback project', rootPaths: [join(home, 'missing'), primary, alias, primary, secondary, null, 42] },
      },
    }
    await writeFile(join(home, '.codex-global-state.json'), JSON.stringify(state))
    const localEnv = {
      ...env,
      CODEX_HOME: home,
      CODEX_SQLITE_HOME: home,
      PLUGIN_DATA: join(home, 'plugin-data'),
    }

    const started = runHook(
      { hook_event_name: 'SessionStart', session_id: member, cwd: worktree },
      localEnv,
    )
    assert.equal(started.status, 0, started.stderr)
    const { additionalContext } = JSON.parse(started.stdout).hookSpecificOutput
    assert.ok(additionalContext.startsWith('【当前项目 Wiki】'))
    assert.equal((additionalContext.match(/主库（默认写入）：/g) || []).length, 1)
    assert.ok(additionalContext.includes(`主库（默认写入）：${primary} → ${join(primary, '.llm-wiki', 'projects', 'pnew')}`))
    assert.ok(!additionalContext.includes(alias))
    assert.ok(!additionalContext.includes(join(home, 'missing')))

    const args = { action: 'create', path: 'single-fact', type: 'Reference', body: 'A single-root fact.' }
    const written = spawnSync(process.execPath, [PROJECT_WIKI, JSON.stringify(args)], {
      cwd: worktree,
      env: { ...localEnv, CODEX_THREAD_ID: member },
      encoding: 'utf8',
    })
    assert.equal(written.status, 0, written.stderr)
    const wikiRoot = join(primary, '.llm-wiki', 'projects', 'pnew')
    assert.match(await readFile(join(wikiRoot, 'single-fact.md'), 'utf8'), /A single-root fact/)

    await writeFile(join(wikiRoot, 'AGENTS.md'), '# Project rule\nUse the project rule.\n')
    state['local-projects'].pnew.rootPaths = [primary]
    await writeFile(join(home, '.codex-global-state.json'), JSON.stringify(state))
    const observed = runHook(
      { hook_event_name: 'SessionStart', session_id: observer, cwd: worktree },
      localEnv,
    )
    assert.equal(observed.status, 0, observed.stderr)
    const observedContext = JSON.parse(observed.stdout).hookSpecificOutput.additionalContext
    assert.ok(observedContext.startsWith(`【当前项目 Wiki】${wikiRoot}`))
    assert.match(observedContext, /Use the project rule/)
  })

  test('node:sqlite 不可用时用 sqlite3 CLI 解析项目并写入主目录', async (t) => {
    const sqliteCheck = spawnSync('sqlite3', ['-version'])
    if (sqliteCheck.error?.code === 'ENOENT') return t.skip('需要 sqlite3 CLI')
    const { DatabaseSync } = process.getBuiltinModule?.('node:sqlite') || {}
    if (!DatabaseSync) return t.skip('需要 node:sqlite 创建测试数据库')
    const home = await mkdtemp(join(tmpdir(), 'codex-sqlite-cli-'))
    t.after(() => rm(home, { recursive: true, force: true }))
    const member = 'fedcba98-1234-1234-1234-123456789abc'
    const primary = join(home, 'cli-primary')
    await mkdir(primary)
    const database = new DatabaseSync(join(home, 'state_5.sqlite'))
    try {
      database.exec(`
        create table threads (id text, project_id text);
        create table projects (id text, name text);
        create table project_roots (project_id text, position int, path text);
        insert into projects values ('pcli', 'CLI fallback project');
        insert into project_roots values ('pcli', 0, '${primary.replaceAll("'", "''")}');
        insert into threads values ('${member}', 'pcli');
      `)
    } finally {
      database.close()
    }
    const hideSqlite = join(home, 'hide-sqlite.cjs')
    await writeFile(hideSqlite, "Object.defineProperty(process, 'getBuiltinModule', { value: undefined, configurable: true });\n")
    const written = spawnSync(process.execPath, [
      '--require', hideSqlite, PROJECT_WIKI,
      JSON.stringify({ action: 'create', path: 'cli-fact', type: 'Reference', body: 'Via the sqlite3 CLI.' }),
    ], {
      cwd: home,
      env: { ...env, CODEX_HOME: home, CODEX_SQLITE_HOME: home, CODEX_THREAD_ID: member },
      encoding: 'utf8',
    })
    assert.equal(written.status, 0, written.stderr)
    assert.match(
      await readFile(join(primary, '.llm-wiki', 'projects', 'pcli', 'cli-fact.md'), 'utf8'),
      /Via the sqlite3 CLI/,
    )
  })
})
