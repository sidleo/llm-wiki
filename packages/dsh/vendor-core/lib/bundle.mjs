/**
 * Bundle 扫描与链接图（OKF v0.3）。
 *
 * bundle = 目录树。保留文件 index.md / log.md 不作 concept；项目扩展文件
 * AGENTS.md / APPEND_SYSTEM_PROMPT.md 等也不作 concept。
 * Concept = 有 frontmatter 且 type 非空的 .md 文件（§3.2）；无 type 的 .md 跳过。
 * Concept ID = bundle 相对路径去掉 .md（如 tables/orders）。
 * 图边 = 概念间 Markdown 链接 + 解析到概念的 path field（§6.4）。
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, dirname, basename, resolve as resolvePath } from 'node:path'
import { splitFrontmatter, extractLinkDetails, normalizeLink, decodeLinkPath } from './doc.mjs'
import { trustTier, pathFieldValues, isLegacyOkfVersion, hasUriScheme, isEmptyValue } from './okf.mjs'
import { writeGenerationValue } from './fsutil.mjs'

/** 保留文件名（任意层级）：index.md / log.md / AGENTS.md / APPEND_SYSTEM_PROMPT.md (+ CLAUDE/CODEBUDDY 软链) */
export const RESERVED = new Set(['index.md', 'log.md', 'AGENTS.md', 'CLAUDE.md', 'CODEBUDDY.md', 'APPEND_SYSTEM_PROMPT.md'])
const RESERVED_LOWER = new Set([...RESERVED].map((name) => name.toLowerCase()))

/** 是否为保留文件名（任意层级；大小写不敏感，覆盖 macOS/Windows 文件系统语义） */
export function isReserved(name) {
  return RESERVED.has(name) || RESERVED_LOWER.has(String(name).toLowerCase())
}

/** 递归扫描 bundle，返回全部非保留 .md 文件相对路径（posix 形式）。 */
export async function scanMarkdownPaths(root) {
  const out = []
  async function walk(dir, rel) {
    let entries
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue // 隐藏文件/目录（.obsidian 等）
      const relPath = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        await walk(dir, relPath)
      } else if (e.isFile() && e.name.endsWith('.md') && !isReserved(e.name)) {
        out.push(relPath)
      }
    }
  }
  await walk(root, '')
  return out.sort()
}

/** 递归扫描 bundle，返回 concept 文件相对路径列表：有 frontmatter 且 type 非空（OKF v0.3 §3.2）。 */
export async function scanConceptPaths(root) {
  const out = []
  for (const relPath of await scanMarkdownPaths(root)) {
    let text
    try {
      text = await readFile(join(root, relPath), 'utf8')
    } catch {
      continue
    }
    const { meta, hasFM } = splitFrontmatter(text)
    if (hasFM && meta.type !== undefined && meta.type !== null && String(meta.type).trim() !== '') out.push(relPath)
  }
  return out
}

/**
 * 读取并解析单个 concept 文件。
 * @returns {Promise<{id:string, path:string, meta:object, body:string, title:string, type:string, desc:string, hasFM:boolean}> | null}
 */
export async function readConcept(root, id) {
  const relPath = `${id}.md`
  let text
  try {
    text = await readFile(join(root, relPath), 'utf8')
  } catch {
    return null
  }
  const { meta, body, hasFM } = splitFrontmatter(text)
  const type = meta.type != null && String(meta.type).trim() !== '' ? String(meta.type).trim() : ''
  const titleRaw = meta.title != null ? String(meta.title) : ''
  const title = titleRaw.trim() !== '' ? titleRaw : basename(id)
  const desc = meta.description != null && String(meta.description).trim() !== '' ? String(meta.description) : ''
  return {
    id,
    path: relPath,
    meta,
    body,
    title,
    type,
    desc,
    hasFM,
    trust: trustTier(meta),
    supersededBy: typeof meta.superseded_by === 'string' && !isEmptyValue(meta.superseded_by) ? meta.superseded_by : null,
  }
}

/**
 * 概念解析器：把归一化后的链接候选映射到具体概念。
 *
 * 回退顺序（确定性，不猜）：
 *   1. 完整 ID 命中          via='id'
 *   2. 百分号解码后再命中     via='id'（Web 剪藏/编码过的路径）
 *   3. 短名（basename）唯一  via='base'——`[[某表]]` 与 Obsidian 的短名解析一致
 *   4. title 唯一            via='title'
 * 都不中 → 断链；但若对应 .md 文件真实存在（index.md / AGENTS.md 等保留文件），
 * 记为「文件链接」不算断链。
 *
 * path fields 不走短名/title 模糊匹配：resolvePath 只按确定路径/ID（含根相对、
 * bundle 内绝对、v0.2 根回退）解析。
 *
 * @param {string} root bundle 根
 * @param {Map<string, object>} nodes id -> concept
 */
export function createResolver(root, nodes) {
  const byBase = new Map()
  const byTitle = new Map()
  const push = (map, k, v) => {
    if (!k) return
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(v)
  }
  for (const [id, c] of nodes) {
    push(byBase, id.split('/').pop(), id)
    push(byTitle, c.title, id)
  }
  const fileAt = (rel) => {
    if (!root || !rel) return false
    try {
      return existsSync(join(root, rel.endsWith('.md') ? rel : `${rel}.md`))
    } catch {
      return false
    }
  }
  const unique = (ids) => (ids && ids.length === 1 ? ids[0] : null)

  function matchExact(raw) {
    if (!raw) return null
    if (nodes.has(raw)) return { id: raw, via: 'id' }
    const decoded = decodeLinkPath(raw)
    if (decoded !== raw && nodes.has(decoded)) return { id: decoded, via: 'id' }
    return null
  }

  function match(raw) {
    if (!raw) return null
    const exact = matchExact(raw)
    if (exact) return exact
    const decoded = decodeLinkPath(raw)
    const candidates = raw === decoded ? [raw] : [raw, decoded]
    for (const cand of candidates) {
      const tail = cand.split('/').pop()
      const byName = unique(byBase.get(tail))
      if (byName) return { id: byName, via: 'base' }
      const byT = unique(byTitle.get(cand))
      if (byT) return { id: byT, via: 'title' }
    }
    return null
  }

  /**
   * @returns {{id:string, via:'id'|'base'|'title'} | {file:true} | null}
   *   null = 断链；{file:true} = 指向真实存在的非概念文件（不算断链、也不是图里的边）
   */
  function resolve(raw) {
    const hit = match(raw)
    if (hit) return hit
    if (fileAt(raw) || fileAt(decodeLinkPath(raw))) return { file: true }
    return null
  }

  /**
   * 解析 path field：只按确定路径/ID（根相对、bundle 内绝对、相对当前文件目录，
   * v0.2 / 未声明版本可回退 bundle 根），可命中百分号解码后的 ID；不做短名/title 猜测。
   * @returns {{id:string, via:'id'|'root'} | {file:true} | null}
   */
  function resolvePath(value, baseDir = '', legacy = false) {
    const raw = typeof value === 'string' ? value.trim() : ''
    if (!raw || hasUriScheme(raw)) return null
    const cand = normalizeLink(raw, baseDir, { root })
    if (cand) {
      const hit = matchExact(cand)
      if (hit) return hit
      if (fileAt(cand) || fileAt(decodeLinkPath(cand))) return { file: true }
    }
    if (legacy && !raw.startsWith('/')) {
      const rootCand = normalizeLink(raw, '', { root })
      if (rootCand && rootCand !== cand) {
        const hit = matchExact(rootCand)
        if (hit) return { ...hit, via: 'root' }
        if (fileAt(rootCand) || fileAt(decodeLinkPath(rootCand))) return { file: true }
      }
    }
    return null
  }

  return { resolve, resolvePath, matchExact, byBase, byTitle }
}

/** 断链目标的候选概念——供 lint 与写时自查给建议。
 *
 * 1. 同名/同标题但无法唯一确定（歧义）；
 * 2. 都没有时退化为近似名（编辑距离 ≤2 或互相包含）：`订单表` → `订单`，正是最高频的笔误。
 */
export function suggestTargets(resolver, raw, { fuzzy = true, limit = 3 } = {}) {
  const rawText = String(raw || '')
  const cacheKey = `${rawText}|${fuzzy ? 1 : 0}|${limit}`
  const cache = resolver.__suggestCache
  if (cache && cache.has(cacheKey)) return [...cache.get(cacheKey)]
  const out = new Set()
  const decoded = decodeLinkPath(rawText)
  const tail = decoded.split('/').pop()
  for (const id of resolver.byBase.get(tail) || []) out.add(id)
  for (const id of resolver.byTitle.get(rawText) || []) out.add(id)
  if (decoded !== rawText) for (const id of resolver.byTitle.get(decoded) || []) out.add(id)
  if (!out.size && fuzzy && tail) {
    const scored = []
    const tailChars = Array.from(tail)
    const tailBigrams = tailChars.length > 3 ? bigramSet(tailChars) : null
    for (const { name, id, bigrams } of suggestionIndex(resolver)) {
      let d = 0
      if (!(name.includes(tail) || tail.includes(name))) {
        if (Math.abs(Array.from(name).length - tailChars.length) > 2) continue
        if (tailBigrams && bigrams) {
        let shared = false
        for (const bg of tailBigrams) {
          if (bigrams.has(bg)) {
            shared = true
            break
          }
        }
          if (!shared) continue
        }
        d = editDistance(tail, name)
        if (d > 2) continue
      }
      scored.push([d, id])
    }
    scored.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1))
    for (const [, id] of scored) {
      if (out.size >= limit) break
      out.add(id)
    }
  }
  const result = [...out].slice(0, limit)
  if (resolver.__suggestCache) resolver.__suggestCache.set(cacheKey, result)
  else {
    Object.defineProperty(resolver, '__suggestCache', {
      value: new Map([[cacheKey, result]]),
      enumerable: false,
      configurable: true,
    })
  }
  return [...result]
}

function bigramSet(chars) {
  const set = new Set()
  for (let i = 0; i < chars.length - 1; i++) set.add(chars[i] + chars[i + 1])
  return set
}

function suggestionIndex(resolver) {
  if (resolver.__suggestIndex) return resolver.__suggestIndex
  const entries = []
  for (const [name, ids] of resolver.byBase) {
    if (ids.length !== 1) continue
    const chars = Array.from(name)
    entries.push({ name, id: ids[0], bigrams: chars.length > 3 ? bigramSet(chars) : null })
  }
  Object.defineProperty(resolver, '__suggestIndex', {
    value: entries,
    enumerable: false,
    configurable: true,
  })
  return entries
}

/** 有界编辑距离（差超过 2 直接返回 3，避免白算） */
function editDistance(a, b) {
  const s = Array.from(a)
  const t = Array.from(b)
  if (Math.abs(s.length - t.length) > 2) return 3
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j)
  for (let i = 1; i <= s.length; i++) {
    const cur = [i]
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[t.length]
}

/**
 * 构建链接图。
 * @returns {Promise<{
 *   nodes: Map, forward: Map<string, Set<string>>, back: Map<string, Set<string>>,
 *   unresolved: Map<string, Set<string>>, via: Map<string, {target:string, via:string, raw?:string}[]>,
 *   resolver: ReturnType<typeof createResolver>
 * }>}
 *   forward 只含已解析到概念的边；unresolved 是断链明细（供 lint / 写时自查）。
 */
export async function buildGraph(root) {
  const paths = await scanMarkdownPaths(root)
  const okfVersion = await readOkfVersion(root)
  const generation = writeGenerationValue()
  const signature = `${okfVersion ?? ''}\n${await graphSignature(root, paths)}`
  const cacheKey = resolvePath(root)
  const cached = graphCache.get(cacheKey)
  if (cached && cached.generation === generation && cached.signature === signature) {
    // 刷新最近使用顺序
    graphCache.delete(cacheKey)
    graphCache.set(cacheKey, cached)
    return cached.graph
  }
  const legacy = isLegacyOkfVersion(okfVersion)
  const nodes = new Map() // id -> concept
  const rawLinks = new Map() // id -> 链接详情
  // 单次读取：不再先 scanConceptPaths 读一遍、再 readConcept 读一遍。
  const loaded = await mapLimit(paths, 24, async (relPath) => {
    const id = relPath.endsWith('.md') ? relPath.slice(0, -3) : relPath
    const concept = await readConcept(root, id)
    return concept && concept.hasFM && concept.type ? concept : null
  })
  for (const concept of loaded) {
    if (!concept) continue
    const id = concept.id
    nodes.set(id, concept)
    const baseDir = dirname(id).replace(/\\/g, '/')
    rawLinks.set(id, extractLinkDetails(concept.body, baseDir === '.' ? '' : baseDir, { root }))
  }

  const resolver = createResolver(root, nodes)
  const forward = new Map() // id -> Set<targetId>
  const back = new Map() // targetId -> Set<id>
  const unresolved = new Map() // id -> Set<原始候选>
  const via = new Map() // id -> [{target, via}]
  const addEdge = (src, target) => {
    if (!forward.has(src)) forward.set(src, new Set())
    forward.get(src).add(target)
    if (!back.has(target)) back.set(target, new Set())
    back.get(target).add(src)
  }
  const addVia = (src, entry) => {
    if (!via.has(src)) via.set(src, [])
    via.get(src).push(entry)
  }

  for (const [id, links] of rawLinks) {
    const out = new Set()
    const broken = new Set()
    for (const link of links) {
      let r = resolver.resolve(link.target)
      let fallback = null
      if (r && r.id && r.via !== 'id') fallback = { target: r.id, via: r.via, raw: link.target }
      // v0.2 回退（§6.2/§12.1）：无前导 / 的裸路径若按文件目录解析不到，可再按 bundle 根解析
      if (!r && legacy && !link.absolute && !link.wiki) {
        const rootCand = normalizeLink(link.raw, '', { root })
        if (rootCand && rootCand !== link.target) {
          const r2 = resolver.resolve(rootCand)
          if (r2) {
            r = r2
            if (r2.id) fallback = { target: r2.id, via: 'root', raw: link.target }
          }
        }
      }
      if (!r) {
        broken.add(link.target)
        continue
      }
      if (!r.id) continue // 指向真实存在的非概念文件
      if (fallback) addVia(id, fallback)
      out.add(r.id)
    }
    forward.set(id, out)
    for (const t of out) {
      if (!back.has(t)) back.set(t, new Set())
      back.get(t).add(id)
    }
    if (broken.size) unresolved.set(id, broken)
  }

  // path fields（§6.2/§6.4）：解析到概念即为图边
  for (const [id, concept] of nodes) {
    const baseDir = dirname(id).replace(/\\/g, '/')
    const base = baseDir === '.' ? '' : baseDir
    for (const { value } of pathFieldValues(concept.meta)) {
      const r = resolver.resolvePath(value, base, legacy)
      if (!r || !r.id) continue
      addEdge(id, r.id)
      if (r.via !== 'id') addVia(id, { target: r.id, via: r.via, raw: value })
    }
  }
  const graph = { nodes, forward, back, unresolved, via, resolver, okfVersion, legacy }
  graphCache.set(cacheKey, { generation, signature, graph })
  if (graphCache.size > GRAPH_CACHE_LIMIT) {
    graphCache.delete(graphCache.keys().next().value)
  }
  return graph
}

const GRAPH_CACHE_LIMIT = 4
const graphCache = new Map() // root -> { generation, signature, graph }

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  async function worker() {
    while (true) {
      const index = next++
      if (index >= items.length) return
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

/** bundle 当前文件指纹：路径 + 大小 + mtimeNs；外部进程改写也能让缓存失效。 */
async function graphSignature(root, paths) {
  const parts = await mapLimit(paths, 32, async (relPath) => {
    try {
      const info = await stat(join(root, relPath), { bigint: true })
      return `${relPath}:${info.size}:${info.mtimeNs}`
    } catch {
      return `${relPath}:missing`
    }
  })
  return parts.join('|')
}

/** 从链接图读取；backlinks 由 buildGraph 提供。 */
export function dirOf(id) {
  return dirname(id).replace(/\\/g, '/')
}

/** bundle 根 index.md 的 okf_version 读取。 */
export async function readOkfVersion(root) {
  try {
    const text = await readFile(join(root, 'index.md'), 'utf8')
    if (!text.trim().startsWith('---')) return null
    const { meta } = splitFrontmatter(text)
    if (meta.okf_version == null) return null
    const version = String(meta.okf_version).trim()
    return version === '' ? null : version
  } catch {
    return null
  }
}

export { relative }

/**
 * 收集 bundle 的 APPEND_SYSTEM_PROMPT.md（根 + 全部子目录）。
 * 每份正文原样返回；调用方（描述层）按目录层级组织并并入 system prompt。
 * @returns {Promise<{dir:string, path:string, content:string}[]>} dir='' 为根
 */
export async function collectInjectPrompts(root) {
  const out = []
  async function walk(rel) {
    let entries
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name === 'APPEND_SYSTEM_PROMPT.md' && e.isFile()) {
        try {
          const text = await readFile(join(root, rel, e.name), 'utf8')
          const trimmed = text.trim()
          if (trimmed) out.push({ dir: rel, path: rel ? `${rel}/${e.name}` : e.name, content: trimmed })
        } catch {
          // 忽略竞态
        }
        continue
      }
      if (e.isDirectory() && !e.name.startsWith('.')) {
        await walk(rel ? `${rel}/${e.name}` : e.name)
      }
    }
  }
  await walk('')
  // 根在前；其余按目录名排序（确定性输出）
  out.sort((a, b) => (a.dir === b.dir ? 0 : a.dir === '' ? -1 : b.dir === '' ? 1 : a.dir < b.dir ? -1 : 1))
  return out
}
