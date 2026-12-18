/**
 * Bundle 扫描与链接图。
 *
 * bundle = 目录树。保留文件 index.md / log.md / AGENTS.md /
 * APPEND_SYSTEM_PROMPT.md 不作 concept。
 * Concept ID = bundle 相对路径去掉 .md（如 tables/orders）。
 */

import { readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, dirname, basename } from 'node:path'
import { splitFrontmatter, extractLinks } from './doc.mjs'

/** 保留文件名（任意层级）：index.md / log.md / AGENTS.md / APPEND_SYSTEM_PROMPT.md (+ CLAUDE/CODEBUDDY 软链) */
export const RESERVED = new Set(['index.md', 'log.md', 'AGENTS.md', 'CLAUDE.md', 'CODEBUDDY.md', 'APPEND_SYSTEM_PROMPT.md'])

/** 是否为保留文件名（任意层级） */
export function isReserved(name) {
  return RESERVED.has(name)
}

/** 递归扫描 bundle，返回 concept 文件相对路径列表（posix 形式）。 */
export async function scanConceptPaths(root) {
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
  const type = meta.type != null ? String(meta.type) : ''
  const title = meta.title != null ? String(meta.title) : basename(id)
  const desc = meta.description != null ? String(meta.description) : ''
  return { id, path: relPath, meta, body, title, type, desc, hasFM }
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

  function match(raw) {
    if (!raw) return null
    if (nodes.has(raw)) return { id: raw, via: 'id' }
    const decoded = safeDecode(raw)
    if (decoded !== raw && nodes.has(decoded)) return { id: decoded, via: 'id' }
    const tail = raw.split('/').pop()
    const byName = unique(byBase.get(tail))
    if (byName) return { id: byName, via: 'base' }
    const byT = unique(byTitle.get(raw))
    if (byT) return { id: byT, via: 'title' }
    return null
  }

  /**
   * @returns {{id:string, via:'id'|'base'|'title'} | {file:true} | null}
   *   null = 断链；{file:true} = 指向真实存在的非概念文件（不算断链、也不是图里的边）
   */
  function resolve(raw) {
    const hit = match(raw)
    if (hit) return hit
    if (fileAt(raw) || fileAt(safeDecode(raw))) return { file: true }
    return null
  }

  return { resolve, byBase, byTitle }
}

function safeDecode(s) {
  if (!String(s).includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** 断链目标的候选概念——供 lint 与写时自查给建议。
 *
 * 1. 同名/同标题但无法唯一确定（歧义）；
 * 2. 都没有时退化为近似名（编辑距离 ≤2 或互相包含）：`订单表` → `订单`，正是最高频的笔误。
 */
export function suggestTargets(resolver, raw, { fuzzy = true, limit = 3 } = {}) {
  const out = new Set()
  const tail = String(raw || '').split('/').pop()
  for (const id of resolver.byBase.get(tail) || []) out.add(id)
  for (const id of resolver.byTitle.get(raw) || []) out.add(id)
  if (!out.size && fuzzy && tail) {
    const scored = []
    for (const [name, ids] of resolver.byBase) {
      if (ids.length !== 1) continue
      const d = name.includes(tail) || tail.includes(name) ? 0 : editDistance(tail, name)
      if (d <= 2) scored.push([d, ids[0]])
    }
    scored.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1))
    for (const [, id] of scored) {
      if (out.size >= limit) break
      out.add(id)
    }
  }
  return [...out].slice(0, limit)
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
  const paths = await scanConceptPaths(root)
  const nodes = new Map() // id -> concept
  const rawLinks = new Map() // id -> 归一化候选
  for (const relPath of paths) {
    const id = relPath.endsWith('.md') ? relPath.slice(0, -3) : relPath
    const concept = await readConcept(root, id)
    if (!concept) continue
    nodes.set(id, concept)
    const baseDir = dirname(id).replace(/\\/g, '/')
    rawLinks.set(id, extractLinks(concept.body, baseDir === '.' ? '' : baseDir, { root }))
  }

  const resolver = createResolver(root, nodes)
  const forward = new Map() // id -> Set<targetId>
  const back = new Map() // targetId -> Set<id>
  const unresolved = new Map() // id -> Set<原始候选>
  const via = new Map() // id -> [{target, via}]

  for (const [id, raws] of rawLinks) {
    const out = new Set()
    const broken = new Set()
    const fallbacks = []
    for (const raw of raws) {
      const r = resolver.resolve(raw)
      if (!r) {
        broken.add(raw)
        continue
      }
      if (!r.id) continue // 指向真实存在的非概念文件
      if (r.via !== 'id') fallbacks.push({ target: r.id, via: r.via, raw })
      out.add(r.id)
    }
    forward.set(id, out)
    for (const t of out) {
      if (!back.has(t)) back.set(t, new Set())
      back.get(t).add(id)
    }
    if (broken.size) unresolved.set(id, broken)
    if (fallbacks.length) via.set(id, fallbacks)
  }
  return { nodes, forward, back, unresolved, via, resolver }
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
    return meta.okf_version != null ? String(meta.okf_version) : null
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
