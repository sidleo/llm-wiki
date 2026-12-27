/**
 * Concept 文档解析：frontmatter 切分、提取、链接抽取与归一化。
 */

import { parseYaml } from './yaml.mjs'

/** 从文本切分 frontmatter 与正文。返回 { meta, body, hasFM } */
export function splitFrontmatter(text) {
  const normalized = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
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
  return needs
    ? `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`
    : str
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

/** 解码百分号编码路径；非法编码原样返回（不抛错）。 */
export function decodeLinkPath(value) {
  const s = String(value ?? '')
  if (!s.includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * 链接目标归一化为 bundle 相对 ID（无前导 /、无 .md）。
 *
 * 接受的写法（按出现频次）：
 * - `/tables/x.md`：bundle 根相对（OKF 推荐）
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
 * @returns {{dest:string, end:number}|null} dest 为括号内原文（尖括号包裹时不含尖括号）；end 为 `)` 之后的下标
 */
function readInlineDest(text, start) {
  let depth = 1
  let i = start
  if (text[i] === '<') {
    const gt = text.indexOf('>', i)
    if (gt < 0) return null
    const close = text.indexOf(')', gt + 1)
    return { dest: text.slice(i + 1, gt), end: close < 0 ? gt + 1 : close + 1 }
  }
  for (; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') { i++; continue }
    if (ch === '\n') return null
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return { dest: text.slice(start, i), end: i + 1 }
    }
  }
  return null
}

const DEF_LABEL = /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(.*)$/
const DEF_TITLE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\))$/

function parseDestToken(source) {
  const m = /^(<[^>\n]*>|\S+)/.exec(source)
  if (!m) return null
  const token = m[1]
  const wrapped = token.startsWith('<') && token.endsWith('>')
  return {
    token,
    wrapped,
    dest: wrapped ? token.slice(1, -1) : token,
    rest: source.slice(token.length),
  }
}

/**
 * 读取从 lines[start] 开始的引用式定义（CommonMark 允许目标与 title 换行）：
 *   [ref]: /target.md "title"
 *   [ref]: /target.md
 *     "title"
 *   [ref]:
 *     /target.md
 *     "title"
 * 返回目标在定义块中的位置，供抽取与改写共用；不是定义则返回 null。
 */
function readRefDefinitionAt(lines, start) {
  const first = String(lines[start] ?? '')
  const m = DEF_LABEL.exec(first)
  if (!m) return null
  const label = m[1]
  if (!label.trim() || label.trim().startsWith('^')) return null
  const remainder = m[2]
  let destLineOffset = 0
  let rest
  let tokenStart
  if (remainder.trim() !== '') {
    rest = remainder
    tokenStart = first.length - remainder.length
  } else {
    const next = lines[start + 1]
    if (next === undefined || !next.trim()) return null
    const lead = next.length - next.trimStart().length
    rest = next.slice(lead)
    tokenStart = lead
    destLineOffset = 1
  }
  const parsed = parseDestToken(rest)
  if (!parsed) return null
  const after = parsed.rest.trim()
  if (after && !DEF_TITLE.test(after)) return null
  let lineCount = destLineOffset + 1
  if (!after) {
    const titleLine = lines[start + lineCount]
    if (titleLine !== undefined && DEF_TITLE.test(titleLine.trim())) lineCount++
  }
  return {
    label,
    dest: parsed.dest,
    wrapped: parsed.wrapped,
    destLineOffset,
    tokenStart,
    tokenEnd: tokenStart + parsed.token.length,
    lineCount,
  }
}

/** CommonMark 引用标签归一化：折叠空白、忽略大小写。 */
function normalizeRefLabel(label) {
  return String(label || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function maskChars(chars, start, end) {
  for (let i = start; i < end && i < chars.length; i++) {
    if (chars[i] !== '\n') chars[i] = ' '
  }
}

function insideInlineCode(line, idx) {
  let n = 0
  for (let i = 0; i < idx; i++) if (line[i] === '`') n++
  return n % 2 === 1
}

/**
 * 从正文抽取全部内部链接详情（归一化后的 bundle 相对候选 + 原始写法）。
 * 支持 markdown 行内链接、引用式链接（`[text][ref]` / `[ref][]` / `[ref]` +
 * `[ref]: /target.md` 定义行，含 shortcut）与 `[[wiki-link]]`；代码块/行内代码不计。
 * 定义行本身不计为链接（只有被引用时才产生目标）；多个引用指向同一目标时按引用次数计。
 * 候选未与库里概念核对——核对（短名/标题回退）在 bundle.mjs 的解析器里做。
 */
export function extractLinkDetails(body, baseDir, opts = {}) {
  const text = stripCode(body)
  const chars = text.split('')
  const defs = new Map()

  // 引用式定义行（含目标/title 换行的多行定义）：先收集定义并抹掉定义行，
  // 避免把定义行误判为链接或短名引用。
  {
    const lines = text.split('\n')
    const lineStarts = []
    let offset = 0
    for (const line of lines) {
      lineStarts.push(offset)
      offset += line.length + 1
    }
    let i = 0
    while (i < lines.length) {
      const def = readRefDefinitionAt(lines, i)
      if (!def) {
        i++
        continue
      }
      const label = normalizeRefLabel(def.label)
      if (label && !defs.has(label)) defs.set(label, def.dest)
      const last = i + def.lineCount - 1
      maskChars(chars, lineStarts[i], lineStarts[last] + lines[last].length)
      i = last + 1
    }
  }

  const bodyLinks = [] // { pos, detail }
  const add = (pos, token) => {
    const raw = unwrapAngle(String(token || '').trim())
    const target = normalizeLink(raw, baseDir, opts)
    if (target) bodyLinks.push({ pos, detail: { target, raw, absolute: raw.replace(/\\/g, '/').startsWith('/'), wiki: false } })
  }

  // markdown 链接 [text](dest) —— 排除图片 ![ ]( ) 与脚注 [^id]
  let scan = chars.join('')
  let at = 0
  while ((at = scan.indexOf('](', at)) >= 0) {
    const open = scan.lastIndexOf('[', at)
    if (open < 0 || scan.slice(open, at).includes('\n')) { at += 2; continue }
    if (open > 0 && (scan[open - 1] === '!' || scan[open - 1] === '^')) { at += 2; continue }
    const info = readInlineDest(scan, at + 2)
    if (!info) { at += 2; continue }
    // 去掉 title 部分 "title"（`[x](a.md "标题")`）
    const bare = info.dest.replace(/\s+["'].*["']\s*$/, '').trim()
    add(open, bare)
    maskChars(chars, open, info.end)
    at = Math.max(info.end, at + 2)
  }

  // 完整 / 折叠引用链接 [text][ref] / [label][]
  let masked = chars.join('')
  const refRe = /(!?)\[([^\]\n]*)\]\[([^\]\n]*)\]/g
  let m
  const refSpans = []
  while ((m = refRe.exec(masked)) !== null) {
    const isImage = m[1] === '!'
    const labelRaw = m[3].trim() === '' ? m[2] : m[3]
    const label = normalizeRefLabel(labelRaw)
    const token = label ? defs.get(label) : undefined
    const start = m.index + m[1].length
    if (!isImage && token !== undefined) add(start, token)
    refSpans.push([m.index, m.index + m[0].length])
  }
  for (const [s, e] of refSpans) maskChars(chars, s, e)

  // shortcut 引用 [label]（仅当标签有对应定义；排除图片/脚注/wiki-link/行内链接）
  masked = chars.join('')
  const shortRe = /(!?)\[([^\]\n]+)\]/g
  while ((m = shortRe.exec(masked)) !== null) {
    if (m[1] === '!') continue
    const start = m.index + m[1].length
    const end = m.index + m[0].length
    const before = masked[start - 1]
    const after = masked[end]
    if (before === '[' || before === '\\' || after === ']' || after === '[' || after === '(') continue
    if (m[2].trim().startsWith('^')) continue
    const label = normalizeRefLabel(m[2])
    const token = label ? defs.get(label) : undefined
    if (token !== undefined) add(start, token)
  }

  bodyLinks.sort((a, b) => a.pos - b.pos)
  const out = bodyLinks.map((x) => x.detail)

  // obsidian [[wiki-link|alias]] / [[#anchor]] / [[path/to/file]]
  const wlRe = /\[\[([^\]]+)\]\]/g
  while ((m = wlRe.exec(text)) !== null) {
    let t = m[1].trim()
    t = t.split('|')[0].trim() // 去掉 alias
    if (t.startsWith('#') || t.startsWith('^')) continue // 内部锚点 / 块引用
    const n = normalizeLink(t, '', opts)
    if (n) out.push({ target: n, raw: t, absolute: false, wiki: true })
  }
  return out
}

/**
 * 从正文抽取全部内部链接（归一化后的 bundle 相对候选集合）。
 * 支持 markdown 链接与 `[[wiki-link]]`；代码块/行内代码不计。
 */
export function extractLinks(body, baseDir, opts = {}) {
  return [...new Set(extractLinkDetails(body, baseDir, opts).map((l) => l.target))]
}

/**
 * 改写一行里的 Markdown 链接目标：
 * - 行内链接 `[text](dest)`（括号配平、支持 `<dest>` 与 title）
 * - 引用式定义行 `[ref]: dest`
 * 跳过行内代码；围栏块由调用方跳过。
 *
 * mapper({ kind, label, dest, wrapped, pathPart, suffix }) 返回：
 *   - string：新的目标（不含尖括号与 title，锚点/查询自行拼回）
 *   - { dest, wrapped? }：可显式指定是否用尖括号包裹
 *   - null/undefined：不改
 */
export function mapLineMarkdownDestinations(line, mapper) {
  const src = String(line ?? '')
  const def = /^([ \t]{0,3}\[([^\]]+)\]:[ \t]*)(<[^>\n]*>|[^\s]+)(.*)$/.exec(src)
  if (def && !def[2].trim().startsWith('^')) {
    const token = def[3]
    const wrapped = token.startsWith('<') && token.endsWith('>')
    const dest = wrapped ? token.slice(1, -1) : token
    const cut = dest.search(/[?#]/)
    const pathPart = cut < 0 ? dest : dest.slice(0, cut)
    const suffix = cut < 0 ? '' : dest.slice(cut)
    const res = mapper({ kind: 'definition', label: def[2], dest, wrapped, pathPart, suffix })
    if (res == null) return src
    const nextDest = typeof res === 'string' ? res : res.dest
    const nextWrapped = typeof res === 'object' && res.wrapped !== undefined ? res.wrapped : wrapped || /\s/.test(nextDest)
    return `${def[1]}${nextWrapped ? `<${nextDest}>` : nextDest}${def[4]}`
  }

  const edits = []
  let i = 0
  while ((i = src.indexOf('](', i)) >= 0) {
    const open = src.lastIndexOf('[', i)
    if (open < 0 || insideInlineCode(src, i)) { i += 2; continue }
    const start = i + 2
    let dest
    let rangeStart
    let rangeEnd
    let suffixPart = ''
    let wrapped
    if (src[start] === '<') {
      const gt = src.indexOf('>', start + 1)
      if (gt < 0) { i += 2; continue }
      const close = src.indexOf(')', gt + 1)
      if (close < 0) { i += 2; continue }
      wrapped = true
      dest = src.slice(start + 1, gt)
      rangeStart = start + 1
      rangeEnd = gt
      suffixPart = src.slice(gt + 1, close)
      i = close + 1
    } else {
      let depth = 1
      let j = start
      let close = -1
      for (; j < src.length; j++) {
        const ch = src[j]
        if (ch === '\\') { j++; continue }
        if (ch === '\n') break
        if (ch === '(') depth++
        else if (ch === ')') {
          depth--
          if (depth === 0) { close = j; break }
        }
      }
      if (close < 0) { i += 2; continue }
      wrapped = false
      const content = src.slice(start, close)
      const tm = /\s+(?:"(?:[^"\\]|\\.)*"|'[^']*'|\([^)]*\))\s*$/.exec(content)
      const destPart = tm ? content.slice(0, tm.index) : content
      suffixPart = content.slice(destPart.length)
      dest = destPart.trim()
      const lead = destPart.length - destPart.trimStart().length
      rangeStart = start + lead
      rangeEnd = rangeStart + dest.length
      i = close + 1
    }
    if (!dest) continue
    const cut = dest.search(/[?#]/)
    const pathPart = cut < 0 ? dest : dest.slice(0, cut)
    const suffix = cut < 0 ? '' : dest.slice(cut)
    const res = mapper({ kind: 'inline', dest, wrapped, pathPart, suffix })
    if (res == null) continue
    const nextDest = typeof res === 'string' ? res : res.dest
    let nextWrapped = typeof res === 'object' && res.wrapped !== undefined ? res.wrapped : wrapped || /\s/.test(nextDest)
    if (wrapped && nextWrapped === false) {
      // 明确要求去掉尖括号：连同 < > 一起替换
      edits.push({ start: start, end: rangeEnd + 1, text: nextDest })
      continue
    }
    if (!wrapped && nextWrapped) {
      edits.push({ start: rangeStart, end: rangeEnd, text: `<${nextDest}>` })
      continue
    }
    edits.push({ start: rangeStart, end: rangeEnd, text: nextDest })
  }
  if (!edits.length) return src
  let out = src
  edits.sort((a, b) => b.start - a.start)
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}

/**
 * 改写整段正文里的 Markdown 链接目标（行内链接 + 单行/多行引用式定义），
 * 跳过围栏代码块。mapper 语义与 mapLineMarkdownDestinations 相同，
 * 多行定义只替换目标 token，目标/标题所在行与缩进保持原样。
 */
export function mapMarkdownDestinations(body, mapper) {
  const lines = String(body ?? '').split('\n')
  let fence = null
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (f && f[1][0] === fence.ch && f[1].length >= fence.len && !f[2].trim()) fence = null
      out.push(line)
      continue
    }
    if (f) {
      fence = { ch: f[1][0], len: f[1].length }
      out.push(line)
      continue
    }
    const def = readRefDefinitionAt(lines, i)
    if (!def) {
      out.push(mapLineMarkdownDestinations(line, mapper))
      continue
    }
    const block = lines.slice(i, i + def.lineCount)
    const destLine = block[def.destLineOffset]
    const cut = def.dest.search(/[?#]/)
    const pathPart = cut < 0 ? def.dest : def.dest.slice(0, cut)
    const suffix = cut < 0 ? '' : def.dest.slice(cut)
    const res = mapper({
      kind: 'definition',
      label: def.label,
      dest: def.dest,
      wrapped: def.wrapped,
      pathPart,
      suffix,
    })
    if (res == null) {
      out.push(...block)
    } else {
      const nextDest = typeof res === 'string' ? res : res.dest
      const nextWrapped = typeof res === 'object' && res.wrapped !== undefined
        ? res.wrapped
        : def.wrapped || /\s/.test(nextDest)
      const replaced = destLine.slice(0, def.tokenStart)
        + (nextWrapped ? `<${nextDest}>` : nextDest)
        + destLine.slice(def.tokenEnd)
      out.push(...block.slice(0, def.destLineOffset), replaced, ...block.slice(def.destLineOffset + 1))
    }
    i += def.lineCount - 1
  }
  return out.join('\n')
}

/** 从正文抽取来源脚注 label 集：[^id] 的 id。 */
export function extractFootnoteIds(body) {
  const out = new Set()
  const re = /\[\^([A-Za-z0-9_.\-]+)\]/g
  let m
  while ((m = re.exec(String(body || ''))) !== null) out.add(m[1])
  return [...out]
}
