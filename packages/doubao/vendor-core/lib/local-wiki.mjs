import { constants } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { buildGraph, RESERVED } from './bundle.mjs'
import { resolveRules } from './rules.mjs'
import { getConcept, searchGraph } from './search.mjs'
import { formatConceptRef } from './ref.mjs'
import { createConcept, updateConcept } from './write.mjs'
import { validateBundle } from './validate.mjs'
import { appendLog, updateIndex } from './indexlog.mjs'
import { t } from './i18n.mjs'

const DIRECTORY = '.llm-wiki'
const OPERATIONS = ['list', 'search', 'get', 'rules', 'create', 'update', 'validate']
const RESERVED_NAMES = new Set([...RESERVED].map((name) => name.toLowerCase().replace(/\.md$/, '')))

/** 按当前语言生成 wiki_local 工具定义；宿主运行期切语言时重新调用即可。 */
export function buildLocalWikiTool() {
  return {
    name: 'wiki_local',
    description: t(
      '读写当前工作区或项目的 Wiki（可含主库和已有知识库的次要目录）。先 list 或 search，再用 get 读全文。写入前用 rules 读取目标库的 AGENTS.md，随后直接 create 或 update。默认写主库；次要目录已有知识库时可用 root 指定。',
      'Read and write the Wiki for the current workspace or project (may include the primary Wiki and secondary directories with existing Wikis). Run list or search first, then read full entries with get. Before writing, use rules to read the target Wiki\'s AGENTS.md, then call create or update directly. Writes go to the primary Wiki by default; pass root to target a secondary directory once its Wiki exists.',
    ),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: OPERATIONS },
        root: {
          type: 'string',
          description: t(
            '目标库所在的工作区/项目目录（见 list 输出的库目录）；省略、空串或 primary = 主库。读操作省略时合并所有已有知识库；写操作指定次要目录时，该目录必须已有知识库。',
            'Workspace/project directory that contains the target Wiki (see the Wiki directories in list output); omit, pass an empty string, or pass primary for the primary Wiki. When omitted on reads, all existing Wikis are merged; when a write targets a secondary directory, that directory must already contain a Wiki.',
          ),
        },
        path: {
          type: 'string',
          description: t(
            'get/create/update 用概念 ID。rules 用概念所在的相对目录，省略则读根规则。',
            'Concept ID for get/create/update. For rules, the relative directory of the concept; omit to read root rules.',
          ),
        },
        query: { type: 'string', description: t('search 的关键词', 'Search query for search') },
        type: { type: 'string', description: t('OKF type，create 时必填', 'OKF type; required for create') },
        title: { type: 'string' },
        description: { type: 'string' },
        body: { type: 'string', description: t('Markdown 正文，create 时必填', 'Markdown body; required for create') },
      },
      required: ['action'],
    },
  }
}

/** 兼容常量：按导入时语言生成；运行期切语言请调用 buildLocalWikiTool()。 */
export const LOCAL_WIKI_TOOL = buildLocalWikiTool()

function relativeParts(value) {
  if (typeof value !== 'string' || !value) throw new Error(t('请提供 Wiki 相对路径', 'Please provide a relative Wiki path'))
  const parts = value.split('/')
  if (parts.some((part) => !part || part.startsWith('.') || /[. ]$/.test(part) ||
    /[\\:\x00-\x1f<>|"*?]/.test(part) || RESERVED_NAMES.has(part.toLowerCase().replace(/\.md$/, '')) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error(t(
      'Wiki 路径须为库内的相对路径，且不能使用保留文件名',
      'Wiki path must be relative to the bundle and cannot use reserved file names',
    ))
  }
  return parts
}

async function assertPath(path, directory) {
  try {
    const info = await lstat(path)
    if (directory ? !info.isDirectory() : !info.isFile()) {
      throw new Error(t(`Wiki 路径类型不符：${path}`, `Wiki path has the wrong type: ${path}`))
    }
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function wikiDirectories(projectId) {
  if (projectId === undefined) return [DIRECTORY, 'workspace']
  if (typeof projectId !== 'string' || !/^[a-z\d][a-z\d_-]{0,127}$/i.test(projectId)) {
    throw new Error(t('项目 ID 格式无效', 'Invalid project ID format'))
  }
  return [DIRECTORY, 'projects', projectId.toLowerCase()]
}

async function wikiRoot(scopeRoot, projectId) {
  if (typeof scopeRoot !== 'string' || !isAbsolute(scopeRoot)) {
    throw new Error(t('当前会话没有可用的工作区或项目主目录', 'No workspace or project directory is available for this session'))
  }
  let info
  try {
    info = await stat(scopeRoot)
  } catch (error) {
    if (error.code === 'ENOENT') {
      const missing = new Error(t(
        `工作区或项目目录不存在：${scopeRoot}`,
        `Workspace or project directory does not exist: ${scopeRoot}`,
      ))
      missing.code = 'ENOENT'
      throw missing
    }
    throw error
  }
  if (!info.isDirectory()) throw new Error(t('当前会话没有可用的工作区或项目主目录', 'No workspace or project directory is available for this session'))
  let root = scopeRoot
  for (const dir of wikiDirectories(projectId)) {
    root = join(root, dir)
    await assertPath(root, true)
  }
  return root
}

function scopeList(scopeRoot) {
  return Array.isArray(scopeRoot) ? scopeRoot : [scopeRoot]
}

async function wikiExists(root) {
  try {
    const info = await lstat(root)
    if (!info.isDirectory()) throw new Error(t(`Wiki 路径类型不符：${root}`, `Wiki path has the wrong type: ${root}`))
    await access(root, constants.R_OK | constants.X_OK)
    await readdir(root)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function resolveLibraries(scopeRoots, projectId) {
  const scopes = scopeList(scopeRoots)
  if (!scopes.length) throw new Error(t('当前会话没有可用的工作区或项目主目录', 'No workspace or project directory is available for this session'))
  const libraries = []
  const problems = []
  const seen = new Set()
  for (let i = 0; i < scopes.length; i++) {
    const scope = scopes[i]
    let root
    let exists = false
    try {
      root = await wikiRoot(scope, projectId)
      exists = await wikiExists(root)
    } catch (error) {
      if (i === 0) throw error
      if (error.code !== 'ENOENT') problems.push(t(`${scope}：${error.message}`, `${scope}: ${error.message}`))
      continue
    }
    let canonicalScope
    try {
      canonicalScope = await realpath(scope)
    } catch (error) {
      if (i === 0) throw error
      problems.push(t(`${scope}：${error.message}`, `${scope}: ${error.message}`))
      continue
    }
    if (seen.has(canonicalScope)) continue
    seen.add(canonicalScope)
    libraries.push({
      scope,
      root,
      primary: libraries.length === 0,
      exists,
      canonicalScope,
      canonicalRoot: join(canonicalScope, ...wikiDirectories(projectId)),
    })
  }
  return { libraries, problems }
}

function libraryName(primary) {
  return primary
    ? t('主库（默认写入）', 'Primary Wiki (default write target)')
    : t('副库（可写）', 'Secondary Wiki (writable)')
}

function librarySection(library, text) {
  const name = libraryName(library.primary)
  return `${t(`【${name}】${library.scope}`, `[${name}] ${library.scope}`)}\n${text}`
}

function conceptNotFound(path) {
  const error = new Error(t(`概念不存在：${path}`, `Concept not found: ${path}`))
  error.code = 'ERR_WIKI_CONCEPT_NOT_FOUND'
  return error
}

async function selectLibrary(libraries, root, problems = []) {
  if (root === undefined || root === null || root === '' || root === 'primary') return libraries[0]
  if (typeof root !== 'string') throw new Error(t('root 必须是目录路径或 primary', 'root must be a directory path or primary'))
  const resolvedRoot = resolve(root)
  let canonicalRoot = null
  try {
    canonicalRoot = await realpath(root)
  } catch {
    // 目标可能还没建库（如主库的 wiki root）；继续按字面路径匹配现有库。
  }
  const byScope = libraries.filter((lib) =>
    resolve(lib.scope) === resolvedRoot || (canonicalRoot && lib.canonicalScope === canonicalRoot))
  if (byScope.length > 1) {
    throw new Error(t(
      `root 同时匹配多个知识库目录：${byScope.map((lib) => lib.scope).join('、')}（请使用更精确的路径）`,
      `root matches multiple Wiki directories: ${byScope.map((lib) => lib.scope).join(', ')} (use a more specific path)`,
    ))
  }
  if (byScope.length === 1) return byScope[0]
  const byRoot = libraries.filter((lib) =>
    resolve(lib.root) === resolvedRoot || (canonicalRoot && lib.canonicalRoot === canonicalRoot))
  if (byRoot.length > 1) {
    throw new Error(t(
      `root 同时匹配多个知识库：${byRoot.map((lib) => lib.scope).join('、')}（请使用更精确的路径）`,
      `root matches multiple Wikis: ${byRoot.map((lib) => lib.scope).join(', ')} (use a more specific path)`,
    ))
  }
  if (byRoot.length === 1) return byRoot[0]
  const failed = problems.length
    ? t(`；读取失败：${problems.join('；')}`, `; read failed: ${problems.join('; ')}`)
    : ''
  throw new Error(t(
    `未找到指定的知识库：${root}（可用目录：${libraries.map((lib) => lib.scope).join('、')}${failed}）`,
    `Wiki not found: ${root} (available directories: ${libraries.map((lib) => lib.scope).join(', ')}${failed})`,
  ))
}

async function localRules(root, parts) {
  let dir = root
  await assertPath(join(dir, 'AGENTS.md'), false)
  for (const part of parts) {
    dir = join(dir, part)
    if (!await assertPath(dir, true)) break
    await assertPath(join(dir, 'AGENTS.md'), false)
  }
  const rules = await resolveRules(root, parts.join('/'))
  return rules.map(({ path, content }) => ({
    path,
    content: withoutGateSection(content),
  })).filter((rule) => rule.content)
}

function withoutGateSection(text) {
  let gateDepth = 0
  let fence
  return text.split('\n').filter((line) => {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)/.exec(line)
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined
    } else if (marker) {
      fence = marker[1]
    } else {
      const heading = /^ {0,3}(#{1,6})([ \t]+.*|门控.*)$/.exec(line)
      if (heading && (!gateDepth || heading[1].length <= gateDepth)) {
        gateDepth = heading[2].trimStart().startsWith('门控') ? heading[1].length : 0
      }
    }
    return !gateDepth
  }).join('\n').trim()
}

function appendFittedList(prefix, heading, entries, maxChars, commands) {
  if (!entries.length) return prefix
  const footer = (count) => t(
    `…（另有 ${count} 个目录未列出，可用 ${commands} 查看）`,
    `… (${count} more ${count === 1 ? 'directory' : 'directories'} not listed; use ${commands} to view)`,
  )
  const included = []
  for (const entry of entries) {
    const remaining = entries.length - included.length - 1
    const candidate = [
      prefix,
      '',
      heading,
      ...included,
      entry,
      ...(remaining ? [footer(remaining)] : []),
    ].join('\n')
    if (candidate.length <= maxChars) included.push(entry)
    else break
  }
  if (!included.length) {
    const empty = [prefix, '', heading, footer(entries.length)].join('\n')
    return empty.length <= maxChars ? empty : prefix
  }
  const remaining = entries.length - included.length
  return [prefix, '', heading, ...included, ...(remaining ? [footer(remaining)] : [])].join('\n')
}

export async function buildLocalWikiContext(scopeRoot, { label, commands, maxChars = 4000, projectId }) {
  const scopes = scopeList(scopeRoot)
  if (!scopes.length) throw new Error(t('当前会话没有可用的工作区或项目主目录', 'No workspace or project directory is available for this session'))
  const recordGuidance = t(
    '每轮结束前，主动把本轮得到的、可复用且已核实的本范围知识写入这里。包括事实、约定、操作方法和踩坑结论。先检索，已有条目就 update，否则 create。',
    'Before the end of each turn, proactively write reusable, verified knowledge for this scope that you gained during the turn. This includes facts, conventions, procedures, and pitfalls. Search first; update an existing entry, otherwise create it.',
  )
  if (scopes.length > 1) {
    let resolved = null
    let failure = ''
    try {
      resolved = await resolveLibraries(scopes, projectId)
    } catch (error) {
      failure = error.message
    }
    if (failure || resolved.libraries.length > 1 || resolved.problems.length) {
      const policy = [
        t(
          `【${label} Wiki】多目录：主库默认写入，副库已有知识库才可写`,
          `[${label} Wiki] Multiple directories: writes go to the primary Wiki by default; a secondary Wiki is writable only if its Wiki already exists`,
        ),
        t(
          `用 ${commands} 读写本 Wiki。需要本范围的既有知识时先用 list 或 search，再用 get 阅读条目；读操作省略 root 时合并所有已有知识库（结果按库标注），也可用 root 指定某一个库。`,
          `Use ${commands} to read and write this Wiki. When you need existing knowledge for this scope, run list or search first, then read entries with get; read operations without root merge all existing Wikis (results are labeled by Wiki), or pass root to target one Wiki.`,
        ),
        t(
          `写操作省略 root 写主库；只有内容明确只属于某个次要目录，且该目录已有知识库时，才把 root 设为该目录写入；副库没有知识库时不能新建。拿不准就写主库。写入结果会回显实际目录。`,
          `Write operations without root go to the primary Wiki; set root to a secondary directory only when the content clearly belongs to that directory and its Wiki already exists. A secondary Wiki cannot be created by writing to it. If unsure, write to the primary Wiki. The write result echoes the actual directory.`,
        ),
        recordGuidance,
        t(
          `写前用 rules 读目标库的 AGENTS.md 并遵守其内容约定（副库要带 root）。这里的写入直接执行，无需确认。只记录本范围内的知识，排除密钥、完整对话、临时过程和其他项目的内容。`,
          `Before writing, use rules to read the target Wiki's AGENTS.md and follow its conventions (pass root for a secondary Wiki). Writes here take effect immediately without confirmation. Record only knowledge for this scope; exclude secrets, full conversations, temporary process notes, and content from other projects.`,
        ),
        t('AGENTS.md 由用户维护。', 'AGENTS.md is maintained by the user.'),
      ].join('\n')
      if (failure) return `${policy}\n\n${t(`读取 Wiki 目录失败：${failure}`, `Failed to read Wiki directories: ${failure}`)}`
      let text = appendFittedList(policy, t('读取部分目录失败：', 'Failed to read some directories:'), resolved.problems, maxChars, commands)
      const entries = resolved.libraries
        .filter((lib) => lib.primary || lib.exists)
        .map((lib) => {
          const name = libraryName(lib.primary)
          return t(`${name}：${lib.scope} → ${lib.root}`, `${name}: ${lib.scope} → ${lib.root}`)
        })
      return appendFittedList(text, t('可用知识库：', 'Available Wikis:'), entries, maxChars, commands)
    }
  }
  const scope = scopes[0]
  const root = join(scope, ...wikiDirectories(projectId))
  const lines = [
    t(`【${label} Wiki】${root}`, `[${label} Wiki] ${root}`),
    t(
      `用 ${commands} 读写本 Wiki。需要本范围的既有知识时先用 list 或 search，再用 get 阅读条目。`,
      `Use ${commands} to read and write this Wiki. When you need existing knowledge for this scope, run list or search first, then read entries with get.`,
    ),
    recordGuidance,
    t(
      '写前用 rules 读目标目录的 AGENTS.md 并遵守其内容约定。这里的写入直接执行，无需确认。只记录本范围内的知识，排除密钥、完整对话、临时过程和其他项目的内容。',
      'Before writing, use rules to read the target directory\'s AGENTS.md and follow its conventions. Writes here take effect immediately without confirmation. Record only knowledge for this scope; exclude secrets, full conversations, temporary process notes, and content from other projects.',
    ),
    t(
      '把记录保存在本 Wiki。首次写入时建立目录。AGENTS.md 由用户维护。',
      'Store records in this Wiki. Create the directory on the first write. AGENTS.md is maintained by the user.',
    ),
  ]
  try {
    await wikiRoot(scope, projectId)
    const rules = await localRules(root, [])
    for (const rule of rules) lines.push('', `### ${rule.path}`, rule.content)
  } catch (error) {
    lines.push('', t(`读取 Wiki 规则失败：${error.message}`, `Failed to read Wiki rules: ${error.message}`))
  }
  const text = lines.join('\n')
  return text.length <= maxChars
    ? text
    : text.slice(0, maxChars) + t('\n…（用 rules 查看完整规则）', '\n… (use rules to view the full rules)')
}

async function releaseLock(lock, owner) {
  try {
    await unlink(join(lock, owner))
    await rmdir(lock)
  } catch (error) {
    // 下一位写入者可能已经把自己的目录原子地移到这个空目录的位置。
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  }
}

async function recoverLock(lock) {
  const entries = await readdir(lock).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const owner = entries.length === 1 && entries[0]
  const pid = owner && /^([1-9]\d*)-/.exec(owner)?.[1]
  if (!pid) return
  try {
    process.kill(Number(pid), 0)
  } catch (error) {
    if (error.code === 'ESRCH') await releaseLock(lock, owner)
  }
}

// DSH 和多个项目会话可能同时更新 log.md 与索引。非空目录的原子 rename
// 让持锁者标识和锁一起可见。进程退出后按唯一标识回收它的锁。
async function withWriteLock(root, write) {
  await mkdir(root, { recursive: true })
  await assertPath(root, true)
  const candidate = await mkdtemp(join(root, '.write-'))
  const owner = `${process.pid}-${candidate.slice(-6)}`
  const lock = join(root, '.write-lock')
  try {
    await writeFile(join(candidate, owner), '')
    const deadline = Date.now() + 5000
    while (true) {
      try {
        await rename(candidate, lock)
        break
      } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error
        if (await assertPath(lock, true)) await recoverLock(lock)
        if (Date.now() >= deadline) throw new Error(t('Wiki 正在写入，请稍后重试', 'The Wiki is being written; please try again later'))
        await delay(35)
      }
    }
    try {
      return await write()
    } finally {
      await releaseLock(lock, owner)
    }
  } finally {
    await rm(candidate, { recursive: true, force: true })
  }
}

async function writeConcept(root, { action, path, type, title, description, body }, producer) {
  const parts = relativeParts(path)
  if (path.toLowerCase().endsWith('.md')) throw new Error(t('概念 ID 请省略 .md 后缀', 'Omit the .md suffix from the concept ID'))
  if (action === 'create' && (typeof type !== 'string' || !type.trim() || typeof body !== 'string' || !body.trim())) {
    throw new Error(t('创建概念需要 type 和 body', 'Creating a concept requires type and body'))
  }
  for (const [key, value] of Object.entries({ type, title, description })) {
    if (value !== undefined && (typeof value !== 'string' || /[\r\n]/.test(value))) {
      throw new Error(t(`${key} 必须是单行文本`, `${key} must be single-line text`))
    }
  }
  if (body !== undefined && typeof body !== 'string') throw new Error(t('body 必须是 Markdown 文本', 'body must be Markdown text'))
  const directoryParts = parts.slice(0, -1)
  const dirs = directoryParts.map((_, i) => directoryParts.slice(0, i + 1).join('/'))
  if (action === 'update' && !await assertPath(root, true)) throw conceptNotFound(path)
  const opts = { ...producer, indexDirs: dirs, okfVersion: '0.2' }
  return withWriteLock(root, async () => {
    await assertPath(join(root, 'log.md'), false)
    await assertPath(join(root, 'index.md'), false)
    for (const dir of dirs) {
      await assertPath(join(root, dir), true)
      await assertPath(join(root, dir, 'index.md'), false)
    }
    const file = join(root, `${path}.md`)
    const exists = await assertPath(file, false)
    if (action === 'create') {
      await createConcept(root, { id: path, type, title, description, body, opts })
    } else {
      if (!exists) throw conceptNotFound(path)
      await updateConcept(root, path, { type, title, description, body, opts })
    }
    return t(
      `${action === 'create' ? '已创建' : '已更新'} ${path}`,
      `${action === 'create' ? 'Created' : 'Updated'} ${path}`,
    )
  })
}

async function ensurePrimaryWiki(root) {
  if (await assertPath(join(root, 'index.md'), false) &&
      await assertPath(join(root, 'log.md'), false)) return
  await withWriteLock(root, async () => {
    if (!await assertPath(join(root, 'index.md'), false)) await updateIndex(root, { okfVersion: '0.2' })
    if (!await assertPath(join(root, 'log.md'), false)) {
      await appendLog(root, 'Creation', t('初始化默认知识库', 'Initialized default Wiki'))
    }
  })
}

export async function runLocalWiki(scopeRoot, args, { projectId, producer, version } = {}) {
  const scopes = scopeList(scopeRoot)
  const { libraries, problems } = await resolveLibraries(scopes, projectId)
  const multi = libraries.length > 1
  const primary = libraries[0]
  const action = args.action

  if (action === 'create' || action === 'update') {
    const target = await selectLibrary(libraries, args.root, problems)
    if (!target.primary && !target.exists) {
      throw new Error(t(
        `次要目录尚未建立知识库，不能写入：${target.scope}（请写主库）`,
        `The secondary directory has no Wiki yet and cannot be written: ${target.scope} (write to the primary Wiki)`,
      ))
    }
    // 先确保主库骨架可用，再写副库：避免主库失败时副库已落盘的部分成功状态。
    if (!target.primary) await ensurePrimaryWiki(primary.root)
    let result
    try {
      result = await writeConcept(target.root, args, { producer, version })
    } catch (error) {
      const notFound = error?.code === 'ERR_WIKI_CONCEPT_NOT_FOUND' ||
        /^(?:概念不存在|Concept not found)/.test(error?.message || '')
      if (action === 'update' && notFound) {
        const elsewhere = []
        for (const lib of libraries) {
          if (lib === target || !lib.exists) continue
          const exists = await assertPath(join(lib.root, `${args.path}.md`), false).catch(() => false)
          if (exists) elsewhere.push(lib.scope)
        }
        if (elsewhere.length) {
          throw new Error(t(
            `${error.message}；该概念在：${elsewhere.join('、')}（更新时请把 root 设为其中对应目录）`,
            `${error.message}; the concept exists in: ${elsewhere.join(', ')} (set root to the matching directory when updating)`,
          ))
        }
      }
      throw error
    }
    return multi
      ? t(
          `${result}（写入：${target.primary ? '主库' : '副库'} ${target.scope}）`,
          `${result} (written to: ${target.primary ? 'primary' : 'secondary'} Wiki ${target.scope})`,
        )
      : result
  }

  const readAll = args.root === undefined || args.root === null || args.root === ''
  let targets
  if (readAll) {
    targets = multi ? libraries.filter((lib) => lib.primary || lib.exists) : [primary]
  } else {
    const target = await selectLibrary(libraries, args.root, problems)
    if (multi && !target.primary && !target.exists) {
      return t(`该知识库尚未建立：${target.scope}`, `This Wiki has not been created yet: ${target.scope}`)
    }
    targets = [target]
  }
  const section = (lib, text) => multi ? librarySection(lib, text) : text
  const withProblems = (text) => readAll && problems.length
    ? `${text}\n\n${t(`读取部分目录失败：${problems.join('；')}`, `Failed to read some directories: ${problems.join('; ')}`)}`
    : text

  switch (action) {
    case 'list': {
      const out = []
      for (const lib of targets) {
        const { nodes } = await buildGraph(lib.root)
        const lines = [...nodes.values()].map((concept) => formatConceptRef(lib.root, concept))
        out.push(section(lib, lines.join('\n') || t('（当前 Wiki 暂无条目）', '(No entries in this Wiki yet)')))
      }
      return withProblems(out.join('\n\n'))
    }
    case 'search': {
      if (!args.query?.trim()) throw new Error(t('请提供关键词', 'Please provide a query'))
      const out = []
      for (const lib of targets) {
        const results = searchGraph(await buildGraph(lib.root), args.query)
        if (!results.length) continue
        out.push(section(lib, results.map((concept) => formatConceptRef(lib.root, concept)).join('\n')))
      }
      return withProblems(out.join('\n\n') || t('（无匹配）', '(No matches)'))
    }
    case 'get': {
      relativeParts(args.path)
      const out = []
      for (const lib of targets) {
        const concept = await getConcept(lib.root, args.path)
        if (!concept) continue
        if (concept.ambiguous) {
          out.push(section(lib, t(
            `请指定概念 ID：${concept.candidates.join('、')}`,
            `Specify a concept ID: ${concept.candidates.join(', ')}`,
          )))
          continue
        }
        const backlinks = concept.backlinks.map((entry) => formatConceptRef(lib.root, entry))
        out.push(section(lib, [formatConceptRef(lib.root, concept), concept.desc, concept.body.trim(), ...backlinks.map((entry) => t(`入链：${entry}`, `Backlinks: ${entry}`))].filter(Boolean).join('\n\n')))
      }
      return withProblems(out.join('\n\n') || t(`未找到：${args.path}`, `Not found: ${args.path}`))
    }
    case 'rules': {
      const parts = args.path ? relativeParts(args.path) : []
      const out = []
      for (const lib of targets) {
        const rules = await localRules(lib.root, parts)
        if (!rules.length) continue
        out.push(section(lib, [t('【AGENTS.md】（根→近，后者优先）', '[AGENTS.md] (root → nearest; nearest wins)'), ...rules.map(({ path, content }) => `### ${path}\n${content}`)].join('\n\n')))
      }
      return withProblems(out.join('\n\n') || t('（当前目录没有 AGENTS.md 规则）', '(No AGENTS.md rules for this directory)'))
    }
    case 'validate': {
      const out = []
      for (const lib of targets) {
        if (!lib.exists) {
          out.push(section(lib, t('该知识库尚未建立', 'This Wiki has not been created yet')))
          continue
        }
        const { ok, errors, warnings } = await validateBundle(lib.root)
        out.push(section(lib, [ok ? t('OKF v0.2 合规 ✓', 'OKF v0.2 compliant ✓') : t('不合规', 'Non-compliant'), ...errors, ...warnings].join('\n')))
      }
      return withProblems(out.join('\n\n'))
    }
    default:
      throw new Error(t(`可用操作：${OPERATIONS.join('、')}`, `Available actions: ${OPERATIONS.join(', ')}`))
  }
}
