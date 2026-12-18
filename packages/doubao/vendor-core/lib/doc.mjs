/**
 * Concept 文档解析：frontmatter 切分、提取、链接抽取与归一化。
 */

import { parseYaml } from './yaml.mjs'

/** 从文本切分 frontmatter 与正文。返回 { meta, body, hasFM } */
export function splitFrontmatter(text) {
  const lines = String(text).split('\n')
  if (lines[0]?.trim() !== '---') return { meta: {}, body: text, hasFM: false }
  const end = lines.indexOf('---', 1)
  if (end < 0) return { meta: {}, body: text, hasFM: false }
  const fm = lines.slice(1, end).join('\n')
  return { meta: parseYaml(fm), body: lines.slice(end + 1).join('\n'), hasFM: true }
}

/** 从 meta + body 序列化回 markdown 文件文本。 */
export function serializeDoc({ meta, body }) {
  const fm = Object.entries(meta)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}: ${inlineValue(v)}`)
    .join('\n')
  const out = ['---', fm, '---']
  const b = String(body || '').trim()
  if (b) out.push('', b)
  return out.join('\n') + '\n'
}

function inlineValue(v) {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) {
    return '[' + v.map((x) => (isObj(x) || Array.isArray(x) ? inlineValue(x) : inlineScalar(x))).join(', ') + ']'
  }
  if (typeof v === 'object') {
    const parts = Object.entries(v).map(([k, val]) => `${k}: ${inlineValue(val)}`)
    return '{ ' + parts.join(', ') + ' }'
  }
  return inlineScalar(v)
}

function isObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x)
}

function inlineScalar(s) {
  const str = String(s)
  if (str === '') return "''"
  const needs =
    /^[\s\-?:,\[\]{}#&*!|>'"%@`]/.test(str) ||
    /[\s,:\[\]{}#]/.test(str) ||
    /^(true|false|null|~)$/i.test(str) ||
    /^-?\d+(\.\d+)?$/.test(str)
  return needs ? `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : str
}

// ── 链接 ────────────────────────────────────────────────

/** 去掉 CommonMark 的尖括号包裹：`<path with space.md>` → `path with space.md` */
function unwrapAngle(s) {
  const t = String(s || '').trim()
  return t.length >= 2 && t.startsWith('<') && t.endsWith('>') ? t.slice(1, -1).trim() : t
}

function stripMd(p) {
  return p.endsWith('.md') ? p.slice(0, -3) : p
}

/** 外部 URL / scheme（http:、mailto:、obsidian:、协议相对 //）不算内部链接 */
function isExternal(t) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return true
  return t.startsWith('//')
}

/**
 * 链接目标归一化为 bundle 相对 ID（无前导 /、无 .md）。
 *
 * 接受的写法（按出现频次）：
 * - `/团队/sql/tables/x.md`：bundle 根相对（OKF 推荐）
 * - `x.md`：相对**当前概念所在目录**
 * - `[[x]]`：始终按 bundle 根解析（不含 / 的最短名不叠加 baseDir——与 Obsidian 一致）
 * - `<路径>`：CommonMark 尖括号包裹（工具输出里的绝对路径就是这么引用的）
 * - 绝对文件系统路径：落在 bundle 内时换算成 bundle 相对（模型把工具输出的 `-> <abs>` 原样贴进正文）
 *
 * @param {string} raw 链接目标原文
 * @param {string} baseDir 相对链接的基准目录（bundle 内相对，不含前导 /）
 * @param {{ root?: string }} [opts] root = bundle 根绝对路径（用于识别/换算绝对路径）
 */
export function normalizeLink(raw, baseDir, opts = {}) {
  let target = unwrapAngle(raw)
  if (!target) return null
  target = target.split('#')[0].trim() // 去掉锚点
  if (!target) return null
  const t = target.replace(/\\/g, '/')
  if (isExternal(t)) return null
  const root = String(opts.root || '').replace(/\\/g, '/').replace(/\/+$/, '')

  if (t.startsWith('/')) {
    // 绝对路径：落在 bundle 内 → 换算成 bundle 相对，否则按 bundle 根相对解释
    if (root && (t === root || t.startsWith(root + '/'))) return stripMd(t.slice(root.length + 1))
    return stripMd(t.slice(1))
  }
  if (root && t.startsWith(root + '/')) return stripMd(t.slice(root.length + 1))

  // 相对路径：相对 baseDir 解析
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const seg of t.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return stripMd(parts.join('/'))
}

/**
 * 抹掉代码内容：围栏块（``` / ~~~）整段丢弃，行内代码 `` `…` `` 替换为空。
 *
 * 【为什么要抹】代码围栏里的 `[x](y.md)` 是**示例文本**，不是链接；
 * 不抹会凭空造出指向不存在概念的断链（帮助文档、示例 SQL 里比比皆是）。
 */
export function stripCode(body) {
  const lines = String(body || '').split('\n')
  const kept = []
  let fence = null // { ch, len }
  for (const line of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len && !m[2].trim()) fence = null
      continue
    }
    if (m) {
      fence = { ch: m[1][0], len: m[1].length }
      continue
    }
    kept.push(line)
  }
  return kept.join('\n').replace(/(`+)[^`]*?\1/g, '')
}

/**
 * 从 `(` 之后读链接目标，按括号配平取到配对的 `)`。
 * 不用 `[^)]+`：文件名里带括号很常见（`某表(旧).md`），正则会在第一个 `)` 截断。
 */
function readDest(text, start) {
  let depth = 1
  let i = start
  if (text[i] === '<') {
    const gt = text.indexOf('>', i)
    if (gt < 0) return null
    return text.slice(i + 1, gt)
  }
  for (; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') { i++; continue }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return text.slice(start, i)
    }
  }
  return null
}

/**
 * 从正文抽取全部内部链接（归一化后的 bundle 相对候选集合）。
 * 支持 markdown 链接与 `[[wiki-link]]`；代码块/行内代码不计。
 * 候选未与库里概念核对——核对（短名/标题回退）在 bundle.mjs 的解析器里做。
 */
export function extractLinks(body, baseDir, opts = {}) {
  const out = new Set()
  const text = stripCode(body)

  // markdown 链接 [text](dest) —— 排除图片 ![ ]( ) 与脚注 [^id]
  let at = 0
  while ((at = text.indexOf('](', at)) >= 0) {
    const open = text.lastIndexOf('[', at)
    at += 2
    if (open < 0) continue
    if (open > 0 && (text[open - 1] === '!' || text[open - 1] === '^')) continue
    const dest = readDest(text, at)
    if (!dest) continue
    // 去掉 title 部分 "title"（`[x](a.md "标题")`）
    const bare = dest.replace(/\s+["'].*["']\s*$/, '').trim()
    const n = normalizeLink(bare, baseDir, opts)
    if (n) out.add(n)
  }

  // obsidian [[wiki-link|alias]] / [[#anchor]] / [[path/to/file]]
  let m
  const wlRe = /\[\[([^\]]+)\]\]/g
  while ((m = wlRe.exec(text)) !== null) {
    let t = m[1].trim()
    t = t.split('|')[0].trim() // 去掉 alias
    if (t.startsWith('#') || t.startsWith('^')) continue // 内部锚点 / 块引用
    const n = normalizeLink(t, '', opts)
    if (n) out.add(n)
  }
  return [...out]
}

/** 从正文抽取来源脚注 label 集：[^id] 的 id。 */
export function extractFootnoteIds(body) {
  const out = new Set()
  const re = /\[\^([A-Za-z0-9_.\-]+)\]/g
  let m
  while ((m = re.exec(String(body || ''))) !== null) out.add(m[1])
  return [...out]
}
