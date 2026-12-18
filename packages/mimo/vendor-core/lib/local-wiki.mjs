import { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { buildGraph, RESERVED } from './bundle.mjs'
import { resolveRules } from './rules.mjs'
import { getConcept, searchGraph } from './search.mjs'
import { formatConceptRef } from './ref.mjs'
import { createConcept, updateConcept } from './write.mjs'
import { validateBundle } from './validate.mjs'

const DIRECTORY = '.llm-wiki'
const OPERATIONS = ['list', 'search', 'get', 'rules', 'create', 'update', 'validate']
const RESERVED_NAMES = new Set([...RESERVED].map((name) => name.toLowerCase().replace(/\.md$/, '')))

export const LOCAL_WIKI_TOOL = {
  name: 'wiki_local',
  description: '读写当前工作区或项目的 Wiki。先 list 或 search，再用 get 读全文。写入前用 rules 读取目标目录的 AGENTS.md，随后直接 create 或 update。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: OPERATIONS },
      path: { type: 'string', description: 'get/create/update 用概念 ID。rules 用概念所在的相对目录，省略则读根规则。' },
      query: { type: 'string', description: 'search 的关键词' },
      type: { type: 'string', description: 'OKF type，create 时必填' },
      title: { type: 'string' },
      description: { type: 'string' },
      body: { type: 'string', description: 'Markdown 正文，create 时必填' },
    },
    required: ['action'],
  },
}

function relativeParts(value) {
  if (typeof value !== 'string' || !value) throw new Error('请提供 Wiki 相对路径')
  const parts = value.split('/')
  if (parts.some((part) => !part || part.startsWith('.') || /[. ]$/.test(part) ||
    /[\\:\x00-\x1f<>|"*?]/.test(part) || RESERVED_NAMES.has(part.toLowerCase().replace(/\.md$/, '')) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Wiki 路径须为库内的相对路径，且不能使用保留文件名')
  }
  return parts
}

async function assertPath(path, directory) {
  try {
    const info = await lstat(path)
    if (directory ? !info.isDirectory() : !info.isFile()) {
      throw new Error(`Wiki 路径类型不符：${path}`)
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
    throw new Error('项目 ID 格式无效')
  }
  return [DIRECTORY, 'projects', projectId.toLowerCase()]
}

async function wikiRoot(scopeRoot, projectId) {
  if (typeof scopeRoot !== 'string' || !isAbsolute(scopeRoot) || !(await stat(scopeRoot)).isDirectory()) {
    throw new Error('当前会话没有可用的工作区或项目主目录')
  }
  let root = scopeRoot
  for (const dir of wikiDirectories(projectId)) {
    root = join(root, dir)
    await assertPath(root, true)
  }
  return root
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

export async function buildLocalWikiContext(scopeRoot, { label, commands, maxChars = 4000, projectId }) {
  const root = join(scopeRoot, ...wikiDirectories(projectId))
  const lines = [
    `【${label} Wiki】${root}`,
    `用 ${commands} 读写本 Wiki。需要本范围的既有知识时先用 list 或 search，再用 get 阅读条目。`,
    '每轮结束前，主动把本轮得到的、可复用且已核实的本范围知识写入这里。包括事实、约定、操作方法和踩坑结论。先检索，已有条目就 update，否则 create。',
    '写前用 rules 读目标目录的 AGENTS.md 并遵守其内容约定。这里的写入直接执行，无需确认。只记录本范围内的知识，排除密钥、完整对话、临时过程和其他项目的内容。',
    '把记录保存在本 Wiki。首次写入时建立目录。AGENTS.md 由用户维护。',
  ]
  try {
    await wikiRoot(scopeRoot, projectId)
    const rules = await localRules(root, [])
    for (const rule of rules) lines.push('', `### ${rule.path}`, rule.content)
  } catch (error) {
    lines.push('', `读取 Wiki 规则失败：${error.message}`)
  }
  const text = lines.join('\n')
  return text.length <= maxChars ? text : text.slice(0, maxChars) + '\n…（用 rules 查看完整规则）'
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
        if (Date.now() >= deadline) throw new Error('Wiki 正在写入，请稍后重试')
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
  if (path.toLowerCase().endsWith('.md')) throw new Error('概念 ID 请省略 .md 后缀')
  if (action === 'create' && (typeof type !== 'string' || !type.trim() || typeof body !== 'string' || !body.trim())) {
    throw new Error('创建概念需要 type 和 body')
  }
  for (const [key, value] of Object.entries({ type, title, description })) {
    if (value !== undefined && (typeof value !== 'string' || /[\r\n]/.test(value))) {
      throw new Error(`${key} 必须是单行文本`)
    }
  }
  if (body !== undefined && typeof body !== 'string') throw new Error('body 必须是 Markdown 文本')
  const directoryParts = parts.slice(0, -1)
  const dirs = directoryParts.map((_, i) => directoryParts.slice(0, i + 1).join('/'))
  if (action === 'update' && !await assertPath(root, true)) throw new Error(`概念不存在：${path}`)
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
      if (!exists) throw new Error(`概念不存在：${path}`)
      await updateConcept(root, path, { type, title, description, body, opts })
    }
    return `${action === 'create' ? '已创建' : '已更新'} ${path}`
  })
}

export async function runLocalWiki(scopeRoot, args, { projectId, producer, version } = {}) {
  const root = await wikiRoot(scopeRoot, projectId)
  switch (args.action) {
    case 'list': {
      const { nodes } = await buildGraph(root)
      const lines = [...nodes.values()].map((concept) => formatConceptRef(root, concept))
      return lines.join('\n') || '（当前 Wiki 暂无条目）'
    }
    case 'search': {
      if (!args.query?.trim()) throw new Error('请提供关键词')
      const results = searchGraph(await buildGraph(root), args.query)
      return results.map((concept) => formatConceptRef(root, concept)).join('\n') || '（无匹配）'
    }
    case 'get': {
      relativeParts(args.path)
      const concept = await getConcept(root, args.path)
      if (!concept) return `未找到：${args.path}`
      if (concept.ambiguous) return `请指定概念 ID：${concept.candidates.join('、')}`
      const backlinks = concept.backlinks.map((entry) => formatConceptRef(root, entry))
      return [formatConceptRef(root, concept), concept.desc, concept.body.trim(), ...backlinks.map((entry) => `入链：${entry}`)].filter(Boolean).join('\n\n')
    }
    case 'rules': {
      const parts = args.path ? relativeParts(args.path) : []
      const rules = await localRules(root, parts)
      if (!rules.length) return '（当前目录没有 AGENTS.md 规则）'
      return ['【AGENTS.md】（根→近，后者优先）', ...rules.map(({ path, content }) => `### ${path}\n${content}`)].join('\n\n')
    }
    case 'create':
    case 'update':
      return writeConcept(root, args, { producer, version })
    case 'validate': {
      const { ok, errors, warnings } = await validateBundle(root)
      return [ok ? 'OKF v0.2 合规 ✓' : '不合规', ...errors, ...warnings].join('\n')
    }
    default:
      throw new Error(`可用操作：${OPERATIONS.join('、')}`)
  }
}
