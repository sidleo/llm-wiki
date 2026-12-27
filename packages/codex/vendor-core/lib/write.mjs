/**
 * 写操作：create / update / deprecate（含门控规则读取与 log/index 维护）。
 *
 * 门控：不在此强制弹窗。写入方（工具/CLI）调用前先 resolveRules(dir)
 * 读取 AGENTS.md 门控约定，需要 human 确认的类型由上层交互；本模块
 * 负责把 trust 字段正确写入：
 * - 无 confirmed  → generated:{by: agent:<producer>/<ver>}，无 verified
 * - confirmed     → 追加 verified:[{by: human:<user>}]
 */

import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { splitFrontmatter, serializeDoc } from './doc.mjs'
import { isReserved, buildGraph, suggestTargets } from './bundle.mjs'
import { appendLog, updateIndex } from './indexlog.mjs'
import { asList } from './okf.mjs'
import { t } from './i18n.mjs'
import { withWriteLock, atomicWriteFile } from './fsutil.mjs'

/** 当前时间 ISO 8601（UTC） */
export function nowIso() {
  return new Date().toISOString()
}

/** 检查 id（concept 相对路径）是否合法：bundle 相对、无穿越/控制字符、非保留名。 */
export function checkId(id) {
  if (!id || typeof id !== 'string') return t('id 不能为空', 'id must not be empty')
  const raw = id.replace(/^\/+/, '')
  if (!raw) return t('id 不能为空', 'id must not be empty')
  if (raw.includes('\\')) return t(`id 不得包含反斜杠: ${id}`, `id must not contain backslashes: ${id}`)
  if (/[\x00-\x1f\x7f<>:"|?*]/.test(raw)) return t(`id 含非法字符: ${id}`, `id contains illegal characters: ${id}`)
  const clean = raw.replace(/\.md$/i, '')
  const segs = clean.split('/')
  for (const s of segs) {
    if (!s) return t(`id 含空路径段: ${id}`, `id contains an empty path segment: ${id}`)
    if (s === '.' || s === '..') return t(`id 不得含 . / .. : ${id}`, `id must not contain . or .. segments: ${id}`)
    if (s.startsWith('.') || /[. ]$/.test(s)) return t(`id 路径段不得以点开头或以点/空格结尾: ${id}`, `id segments must not start with a dot or end with a dot/space: ${id}`)
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) {
      return t(`id 使用了 Windows 保留设备名: ${id}`, `id uses a Windows reserved device name: ${id}`)
    }
  }
  const last = segs[segs.length - 1]
  if (isReserved(`${last}.md`)) return t(`id 与保留文件名冲突: ${id}`, `id conflicts with a reserved file name: ${id}`)
  return null
}

function buildMeta({ type, title, description, resource, tags, status, supersededBy, staleAfter, runtime, parameters, computation, executor, attester, sources, extra }) {
  const meta = {}
  if (type) meta.type = type
  if (title) meta.title = title
  if (description) meta.description = description
  if (resource) meta.resource = resource
  if (tags?.length) meta.tags = tags
  if (status) meta.status = status
  if (supersededBy) meta.superseded_by = supersededBy
  if (staleAfter) meta.stale_after = staleAfter
  if (runtime) meta.runtime = runtime
  if (parameters?.length) meta.parameters = parameters
  if (computation) meta.computation = computation
  if (executor) meta.executor = executor
  if (attester) meta.attester = attester
  if (sources?.length) meta.sources = sources
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== null && v !== '') meta[k] = v
    }
  }
  return meta
}

/**
 * 新增 concept。
 * @param {string} root
 * @param {object} p
 * @param {string} p.id Concept ID（bundle 相对路径，不含 .md）
 * @param {string} p.type REQUIRED
 * @param {string} [p.title] 缺省用文件名
 * @param {string} [p.description]
 * @param {string} [p.body]
 * @param {{confirmed?:boolean, user?:string, producer?:string, version?:string, logAction?:boolean, indexDirs?:string[], okfVersion?:string}} [p.opts]
 */
export async function createConcept(root, p) {
  return withWriteLock(root, () => createConceptLocked(root, p))
}

async function createConceptLocked(root, p) {
  const idErr = checkId(p.id)
  if (idErr) throw new Error(idErr)
  if (!p.type) throw new Error(t('type 必填', 'type is required'))
  const file = join(root, `${p.id}.md`)
  const existing = await fileExists(file)
  if (existing) throw new Error(t(`概念已存在: ${p.id}（如需修改用 update）`, `Concept already exists: ${p.id} (use update to modify it)`))

  const meta = buildMeta({ ...p, type: p.type, title: p.title, description: p.description })
  const producer = p.opts?.producer || 'llm-wiki'
  const version = p.opts?.version || '0.1.0'
  const now = nowIso()
  const gen = { by: `agent:${producer}/${version}`, at: now }
  meta.generated = gen
  if (p.opts?.confirmed) {
    const user = p.opts.user || 'human:unknown'
    meta.verified = [{ by: user.startsWith('human:') ? user : `human:${user}`, at: now }]
  }

  const text = serializeDoc({ meta, body: p.body || '' })
  await atomicWriteFile(file, text)
  // 批量写入（如目录摄取）可先落盘，等全部写完再统一建图/刷新索引，避免逐项全量建图。
  if (p.opts?.deferIndex) return { id: p.id, file, linkReport: null }

  const graph = await buildGraph(root) // index 与链接自查共用一张图

  if (p.opts?.logAction !== false) {
    const title = meta.title || p.id.split('/').pop()
    const dir = dirname(p.id).replace(/\\/g, '/') === '.' ? '' : dirname(p.id).replace(/\\/g, '/')
    await appendLog(root, 'Creation', `Added [${title}](${p.id}.md)`)
    await updateIndex(root, { dirs: p.opts?.indexDirs ?? [dir], okfVersion: p.opts?.okfVersion, graph })
  }
  return { id: p.id, file, linkReport: linkReportOf(graph, p.id) }
}

/**
 * 更新已有 concept：仅更新传入字段；meta 由 newMeta 整段替换（调用方传全量）或 merge。
 * 本实现取 merge 语义：读旧 meta，覆盖传入字段，保留其余；trust 字段自动维护。
 */
export async function updateConcept(root, id, p) {
  const idErr = checkId(id)
  if (idErr) throw new Error(idErr)
  return withWriteLock(root, () => updateConceptLocked(root, id, p))
}

async function updateConceptLocked(root, id, p) {
  const file = join(root, `${id}.md`)
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    throw new Error(t(`概念不存在: ${id}`, `Concept not found: ${id}`))
  }
  const { meta: oldMeta, body: oldBody, hasFM } = splitFrontmatter(text)
  if (!hasFM) throw new Error(t(`概念缺少 frontmatter，拒绝覆写: ${id}`, `Concept has no frontmatter; refusing to overwrite: ${id}`))

  const next = { ...oldMeta }
  const assign = (k, v) => {
    if (v !== undefined && v !== null) next[k] = v
  }
  if (p.type) assign('type', p.type)
  if (p.title !== undefined) assign('title', p.title)
  if (p.description !== undefined) assign('description', p.description)
  if (p.resource !== undefined) assign('resource', p.resource)
  if (p.tags !== undefined) assign('tags', p.tags)
  if (p.status !== undefined) assign('status', p.status)
  if (p.supersededBy !== undefined) assign('superseded_by', p.supersededBy)
  if (p.staleAfter !== undefined) assign('stale_after', p.staleAfter)
  if (p.runtime !== undefined) assign('runtime', p.runtime)
  if (p.parameters !== undefined) assign('parameters', p.parameters)
  if (p.computation !== undefined) assign('computation', p.computation)
  if (p.executor !== undefined) assign('executor', p.executor)
  if (p.attester !== undefined) assign('attester', p.attester)
  if (p.sources !== undefined) assign('sources', p.sources)
  // trust：更新总是刷新 generated.at（内容变化）；confirmed 追加 verified
  const producer = p.opts?.producer || 'llm-wiki'
  const version = p.opts?.version || '0.1.0'
  const now = nowIso()
  next.generated = { by: `agent:${producer}/${version}`, at: now }
  if (p.opts?.confirmed) {
    const rawUser = p.opts.user || 'human:unknown'
    const user = rawUser.startsWith('human:') ? rawUser : `human:${rawUser}`
    // v0.3 §5.3：旧验证事件保留为历史；本次确认追加一条当前事件（不覆盖历史）
    const list = asList(next.verified).filter((v) => v && typeof v === 'object')
    list.push({ by: user, at: now })
    next.verified = list
  }

  const body = p.body !== undefined ? p.body : oldBody
  const outText = serializeDoc({ meta: next, body })
  await atomicWriteFile(file, outText)
  if (p.opts?.deferIndex) return { id, linkReport: null }

  const graph = await buildGraph(root) // index 与链接自查共用一张图

  const title = next.title || id.split('/').pop()
  const dir = dirname(id).replace(/\\/g, '/') === '.' ? '' : dirname(id).replace(/\\/g, '/')
  if (p.opts?.logAction !== false) {
    await appendLog(root, 'Update', `Updated [${title}](${id}.md)`)
    await updateIndex(root, { dirs: p.opts?.indexDirs ?? [dir], okfVersion: p.opts?.okfVersion, graph })
  }
  return { id, linkReport: linkReportOf(graph, id) }
}

/**
 * 批量标 deprecated（目录级生效开关）。
 * @param {string} root
 * @param {string} dir bundle 相对目录（'' = 全库）
 */
export async function deprecateDir(root, dir) {
  return withWriteLock(root, () => deprecateDirLocked(root, dir))
}

async function deprecateDirLocked(root, dir) {
  const graph = await buildGraph(root)
  const prefix = dir ? dir.replace(/\/+$/, '') + '/' : ''
  const targets = [...graph.nodes.keys()].filter((id) => (prefix ? id.startsWith(prefix) : true))
  let n = 0
  for (const id of targets) {
    const file = join(root, `${id}.md`)
    const text = await readFile(file, 'utf8')
    const { meta, body, hasFM } = splitFrontmatter(text)
    if (!hasFM) continue
    if (meta.status === 'deprecated') continue
    meta.status = 'deprecated'
    const producer = 'llm-wiki'
    meta.generated = { by: `agent:${producer}/0.1.0`, at: nowIso() }
    await atomicWriteFile(file, serializeDoc({ meta, body }))
    n++
  }
  if (n > 0) {
    await appendLog(root, 'Deprecation', `Deprecated ${n} concept(s) under ${dir || '(bundle root)'}`)
    await updateIndex(root, { dirs: [dir] })
  }
  return { deprecated: n, total: targets.length }
}

/**
 * 写入后自查：这个概念的**出链**里有没有打不中的目标。
 *
 * 只查本概念：create/update 不改变概念路径，入链不可能因本次写入失效；
 * 查全库只会把历史遗留断链每次都重报一遍。
 *
 * @param {object} graph buildGraph 结果
 * @param {string} id 刚写入的概念
 * @returns {{id:string, links:number, broken:{target:string,candidates:string[]}[], via:{target:string,via:string,raw?:string}[]}}
 *   links = 出链总数（含断链）；via = 靠短名/标题才解析成功的链接（说明写法不严谨）
 */
export function linkReportOf(graph, id) {
  const brokenTargets = [...(graph.unresolved.get(id) || [])]
  const outs = graph.forward.get(id) || new Set()
  return {
    id,
    links: outs.size + brokenTargets.length,
    broken: brokenTargets.map((target) => ({ target, candidates: suggestTargets(graph.resolver, target) })),
    via: graph.via.get(id) || [],
  }
}

/**
 * 链接自查报告的文本形态（供各形态工具拼进返回文本）。干净时也给一行，让人知道检查跑过。
 * @param {ReturnType<typeof linkReportOf>} report
 */
export function formatLinkReport(report) {
  if (!report) return ''
  const { broken = [], via = [], links = 0 } = report
  if (!broken.length && !via.length) return t(
    `\n\n链接自查 ✓（${links} 条出链全部命中）`,
    `\n\nLink check ✓ (${links} outgoing ${links === 1 ? 'link' : 'links'} all resolved)`,
  )

  const lines = []
  if (broken.length) {
    lines.push(t(`链接自查：${broken.length} 条断链`, `Link check: ${broken.length} broken ${broken.length === 1 ? 'link' : 'links'}`))
    for (const b of broken) {
      const hint = b.candidates.length
        ? t(`→ 同名/同标题候选：${b.candidates.join('、')}`, `→ same-name/same-title candidates: ${b.candidates.join(', ')}`)
        : t(
          '→ 库里无近似条目；确实还没写的知识，保留即可（lint 会继续归集）',
          '→ no close match in the knowledge base; if this knowledge genuinely is not written yet, keep the link (lint will keep tracking it)',
        )
      lines.push(`- \`${b.target}\` ${hint}`)
    }
  }
  if (via.length) {
    lines.push(t(
      `链接自查：${via.length} 条按短名/标题解析（建议改成完整路径）`,
      `Link check: ${via.length} ${via.length === 1 ? 'link' : 'links'} resolved by short name/title (prefer full paths)`,
    ))
    for (const v of via) lines.push(`- \`${v.raw || v.target}\` → \`${v.target}\``)
  }
  return '\n\n' + lines.join('\n')
}

async function fileExists(p) {
  try {
    await import('node:fs/promises').then((fs) => fs.access(p))
    return true
  } catch {
    return false
  }
}
