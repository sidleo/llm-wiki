/**
 * wiki_ingest —— 资料摄取（显式触发，core 零依赖）。
 *
 * 两段式流水线：
 * 1. core（本模块）做确定性部分：把文件 / 目录 / URL 的原件存成不可变 raw，
 *    抽文本到 extracted 缓存，按「sha256 + 抽取器版本」跳过未变内容，写文件型
 *    manifest，并建立 type: Reference 来源页；来源页附「编译指引」。
 * 2. LLM 编译由宿主 agent 完成：读 extracted 文本 → wiki_search 去重 →
 *    wiki_create 生成 status: draft、带 sources 与 [^id] 脚注的候选概念 →
 *    向用户展示，确认后再 confirmed: true。
 *
 * 本模块不调用模型、不写 human verified、不把本机绝对路径写入 bundle。
 * 当前只抽取 Markdown / 文本 / HTML / 网页；PDF、Office、OCR 等只登记原始
 * 资料并标 unsupported（适配器后置，不引入依赖）。
 */

import { readFile, access, readdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, basename, extname, resolve, sep } from 'node:path'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { createConcept, updateConcept, nowIso } from './write.mjs'
import { readConcept, isReserved, buildGraph } from './bundle.mjs'
import { appendLog, updateIndex } from './indexlog.mjs'
import { getLocale, t } from './i18n.mjs'
import { withWriteLock, atomicWriteFile } from './fsutil.mjs'

/** 抽取器版本：抽取算法变化时递增，缓存随 manifest 自动失效。 */
export const INGEST_EXTRACTOR_VERSION = 2
/** 来源页 / manifest 记录格式版本：编译指引或字段变化时递增。 */
export const INGEST_RECORD_VERSION = 2
/** manifest 格式版本。 */
export const INGEST_MANIFEST_VERSION = 1

const MANIFEST_NAME = 'ingest-manifest.json'
const PREVIEW_CHARS = 700
const MAX_URL_BYTES = 20 * 1024 * 1024
const MAX_LOCAL_FILE_BYTES = 20 * 1024 * 1024
const MAX_DIRECTORY_FILES = 1000
const DEFAULT_URL_TIMEOUT_MS = 20000
const MAX_REPORT_ITEMS = 50
const MAX_STEM_LENGTH = 60

/** 只有无敏感语义的常见查询参数才保留值；其余查询参数值一律脱敏。 */
const SAFE_QUERY_KEYS = new Set([
  'id', 'page', 'p', 'q', 'query', 'lang', 'locale', 'version', 'ref', 'source',
  'title', 'tab', 'section', 'doc', 'file', 'path',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
])

/** 默认阻断环回、私网、链路本地、CGNAT、组播、文档/保留段等地址。 */
const BLOCKED_IPS = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) BLOCKED_IPS.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ['64:ff9b::', 96], ['2001:db8::', 32], ['2002::', 16], ['::ffff:0:0', 96],
]) BLOCKED_IPS.addSubnet(address, prefix, 'ipv6')

const HTML_EXTS = new Set(['.html', '.htm', '.xhtml'])
const TEXT_EXTS = new Set([
  '.md', '.markdown', '.mdx',
  '.txt', '.text', '.rst', '.log',
  '.csv', '.tsv', '.json', '.yaml', '.yml', '.xml',
])
const EXTRACTABLE_EXTS = new Set([...HTML_EXTS, ...TEXT_EXTS])
const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdx'])

const URL_EXT_BY_TYPE = new Map([
  ['text/html', '.html'],
  ['application/xhtml+xml', '.html'],
  ['text/markdown', '.md'],
  ['text/x-markdown', '.md'],
  ['text/plain', '.txt'],
  ['text/csv', '.csv'],
  ['text/tab-separated-values', '.tsv'],
  ['application/json', '.json'],
  ['application/xml', '.xml'],
  ['text/xml', '.xml'],
  ['application/yaml', '.yaml'],
  ['application/x-yaml', '.yaml'],
  ['text/yaml', '.yaml'],
])
const BINARY_EXT_BY_TYPE = new Map([
  ['application/pdf', '.pdf'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/vnd.ms-excel', '.xls'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.ms-powerpoint', '.ppt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
  ['image/svg+xml', '.svg'],
  ['application/zip', '.zip'],
  ['application/epub+zip', '.epub'],
])

async function fileExists(file) {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

function sanitizeName(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#\[\]\s]+/g, '-')
    .replace(/^\.+/, '')
    .replace(/\.+$/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function normalizeRefDir(refDir) {
  const clean = String(refDir || 'references').replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '')
  if (!clean) throw new Error(t('ref_dir 不能为空', 'ref_dir must not be empty'))
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(t(`ref_dir 不是合法的 bundle 相对目录：${refDir}`, `ref_dir is not a valid bundle-relative directory: ${refDir}`))
    }
  }
  return clean
}

function safeExtension(ext) {
  const e = String(ext || '').toLowerCase()
  return /^\.[a-z0-9]{1,8}$/.test(e) ? e : ''
}

function extractorForExt(ext) {
  if (HTML_EXTS.has(ext)) return 'html'
  if (MARKDOWN_EXTS.has(ext)) return 'markdown'
  if (TEXT_EXTS.has(ext)) return 'text'
  return null
}

function stemOf(name) {
  return String(name || '').replace(/\.[^./\\]+$/, '')
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function normalizeCharset(label) {
  const l = String(label || '').trim().toLowerCase().replace(/^["']|["']$/g, '')
  if (!l) return ''
  if (l === 'gbk' || l === 'gb2312' || l === 'gb_2312-80') return 'gb18030'
  if (l === 'utf8' || l === 'utf-8') return 'utf-8'
  if (l === 'utf-16' || l === 'utf16') return 'utf-16le'
  if (l === 'latin1' || l === 'iso-8859-1' || l === 'windows-1252') return 'windows-1252'
  return l
}

function charsetFromContentType(value) {
  const m = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(String(value || ''))
  return m ? normalizeCharset(m[1]) : ''
}

function sniffHtmlCharset(bytes) {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096))
  const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)
    || /<meta[^>]+content\s*=\s*["'][^"']*charset=([\w-]+)/i.exec(head)
  return m ? normalizeCharset(m[1]) : ''
}

function detectBom(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8', offset: 3 }
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: 'utf-16le', offset: 2 }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: 'utf-16be', offset: 2 }
  }
  return null
}

function sniffUtf16(bytes) {
  if (bytes.length < 4 || bytes.length % 2 !== 0) return ''
  const n = Math.min(bytes.length, 4096)
  let evenZero = 0
  let oddZero = 0
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero++
    if (bytes[i + 1] === 0) oddZero++
  }
  const pairs = Math.ceil(n / 2)
  if (oddZero / pairs > 0.3 && evenZero / pairs < 0.05) return 'utf-16le'
  if (evenZero / pairs > 0.3 && oddZero / pairs < 0.05) return 'utf-16be'
  return ''
}

function looksBinary(bytes) {
  if (detectBom(bytes) || sniffUtf16(bytes)) return false
  return bytes.includes(0)
}

function decodeText(bytes, { charset = '', html = false } = {}) {
  const bom = detectBom(bytes)
  if (bom) {
    return new TextDecoder(bom.encoding, { fatal: false }).decode(bytes.subarray(bom.offset)).replace(/^\uFEFF/, '')
  }
  const utf16 = sniffUtf16(bytes)
  if (utf16) {
    return new TextDecoder(utf16, { fatal: false }).decode(bytes).replace(/^\uFEFF/, '')
  }
  let label = normalizeCharset(charset)
  if (!label && html) label = sniffHtmlCharset(bytes)
  if (!label) label = 'utf-8'
  try {
    if (label === 'utf-8') {
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
      } catch {
        // 不是合法 UTF-8：优先按常见中文编码解码，仍失败再退回宽松 UTF-8。
        for (const fallback of ['gb18030', 'windows-1252']) {
          try {
            return new TextDecoder(fallback, { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
          } catch {
            // 尝试下一个编码
          }
        }
      }
    }
    return new TextDecoder(label, { fatal: false }).decode(bytes).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^\uFEFF/, '')
  }
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  copy: '©', reg: '®', trade: '™',
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1] === 'x' || entity[1] === 'X'
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match
      try {
        return String.fromCodePoint(code)
      } catch {
        return match
      }
    }
    const value = NAMED_ENTITIES[entity.toLowerCase()]
    return value === undefined ? match : value
  })
}

const HTML_BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'nav', 'aside',
  'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'table',
  'blockquote', 'pre', 'dt', 'dd', 'figure', 'figcaption',
])
const HTML_SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'head'])
const HTML_CELL_TAGS = new Set(['td', 'th'])

function extractHtml(html) {
  const input = String(html || '')
  let out = ''
  let i = 0
  while (i < input.length) {
    const lt = input.indexOf('<', i)
    if (lt < 0) {
      out += input.slice(i)
      break
    }
    out += input.slice(i, lt)
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4)
      i = end < 0 ? input.length : end + 3
      out += ' '
      continue
    }
    const next = input[lt + 1]
    if (next === '!' || next === '?') {
      const end = input.indexOf('>', lt + 2)
      i = end < 0 ? input.length : end + 1
      continue
    }
    if (next !== '/' && !/[A-Za-z]/.test(next || '')) {
      out += '<'
      i = lt + 1
      continue
    }
    // 标签内的引号里允许出现 >（属性值），必须按引号状态找到真正的标签结束。
    let j = lt + 1
    let quote = ''
    while (j < input.length) {
      const ch = input[j]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      j++
    }
    if (j >= input.length) {
      out += input.slice(lt)
      break
    }
    const rawTag = input.slice(lt + 1, j)
    i = j + 1
    const closing = rawTag.startsWith('/')
    const nameMatch = /^\/?\s*([A-Za-z][A-Za-z0-9:-]*)/.exec(rawTag)
    const name = nameMatch ? nameMatch[1].toLowerCase() : ''
    if (!name) continue
    if (!closing && HTML_SKIP_TAGS.has(name)) {
      const selfClosing = /\/\s*$/.test(rawTag)
      if (!selfClosing) {
        const closeRe = new RegExp(`</\\s*${name}\\s*>`, 'i')
        const rest = input.slice(i)
        const m = closeRe.exec(rest)
        i = m ? i + m.index + m[0].length : input.length
      }
      out += ' '
      continue
    }
    if (name === 'br') {
      out += '\n'
      continue
    }
    if (HTML_BLOCK_TAGS.has(name)) {
      out += '\n'
      continue
    }
    if (HTML_CELL_TAGS.has(name)) {
      out += ' '
      continue
    }
    // 行内标签直接去掉，不在词中间插空格（foo<b>bar</b> → foobar）。
  }
  return decodeEntities(out)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractText(content, extractor) {
  const normalized = content.replace(/\r\n?/g, '\n')
  return extractor === 'html' ? extractHtml(normalized) : normalized
}

function fenceText(text) {
  const runs = text.match(/`+/g) || []
  const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)))
  return `${fence}text\n${text}\n${fence}`
}

function sourceMarker(sha) {
  return `<!-- llm-wiki-ingest sha256="${sha}" -->`
}

function hasIngestMarker(concept) {
  if (!concept || !concept.hasFM || concept.meta?.type !== 'Reference') return false
  return /^<!--\s*llm-wiki-ingest\s+sha256="[0-9a-f]{64}"\s*-->/.test(String(concept.body || '').trimStart())
}

function isIngestedSourcePage(concept) {
  if (!concept || !concept.hasFM || concept.meta?.type !== 'Reference') return false
  const body = String(concept.body || '').trimStart()
  if (hasIngestMarker(concept)) return true
  // 旧版 wiki_ingest 生成的来源页（manifest 之前），允许原地升级
  // 旧格式的正文第一行固定是 `> Ingested from \`<source>\` at <ISO 时间>`；
  // 不能只匹配文中任意一行，否则会误吞人工撰写、恰好引用了这句话的 Reference 页。
  return /^>\s*Ingested from\s+`[^`\r\n]+`\s+at\s+\d{4}-\d{2}-\d{2}T[^\r\n]*/.test(body)
}

function cleanUrl(raw) {
  try {
    const u = new URL(raw)
    u.username = ''
    u.password = ''
    u.hash = ''
    for (const key of [...u.searchParams.keys()]) {
      const lower = key.toLowerCase()
      if (!SAFE_QUERY_KEYS.has(lower) && !lower.startsWith('utm_')) {
        u.searchParams.set(key, 'REDACTED')
      }
    }
    return u.toString()
  } catch {
    return String(raw).split('#')[0]
  }
}

function urlPolicyError(message) {
  const error = new Error(message)
  error.code = 'ERR_INGEST_URL'
  return error
}

function isPrivateAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '')
  const family = isIP(ip)
  if (family === 4) return BLOCKED_IPS.check(ip, 'ipv4')
  if (family === 6) return BLOCKED_IPS.check(ip, 'ipv6')
  return false
}

async function assertUrlAllowed(url, allowPrivate) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw urlPolicyError(t('只支持 http/https URL', 'Only http/https URLs are supported'))
  }
  if (url.username || url.password) {
    throw urlPolicyError(t(
      '不支持带凭据的 URL；请改用无需凭据的链接',
      'URLs with embedded credentials are not supported; use a credential-free URL',
    ))
  }
  if (allowPrivate) return
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw urlPolicyError(t('URL 缺少主机名', 'URL is missing a hostname'))
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw urlPolicyError(t(
      '默认拒绝本机/私网/保留地址；如确需请显式启用 allow_private',
      'Local/private/reserved addresses are blocked by default; set allow_private explicitly if needed',
    ))
  }
  let addresses
  if (isIP(host)) {
    addresses = [host]
  } else {
    try {
      addresses = (await lookup(host, { all: true, verbatim: true })).map((item) => item.address)
    } catch {
      throw urlPolicyError(t('无法解析 URL 主机名', 'Unable to resolve the URL hostname'))
    }
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    throw urlPolicyError(t(
      '默认拒绝本机/私网/保留地址；如确需请显式启用 allow_private',
      'Local/private/reserved addresses are blocked by default; set allow_private explicitly if needed',
    ))
  }
}

function urlName(u) {
  let path = ''
  try {
    path = decodeURIComponent(u.pathname || '')
  } catch {
    path = u.pathname || ''
  }
  return `${u.hostname}${path && path !== '/' ? path : ''}`
}

function urlPathTitle(u) {
  const path = (u.pathname || '').replace(/\/+$/, '')
  const last = path.split('/').pop() || ''
  let decoded = last
  try {
    decoded = decodeURIComponent(last)
  } catch {
    // 保留原始路径段
  }
  const stem = stemOf(decoded)
  return stem
}

function urlTitle(u) {
  return urlPathTitle(u) || u.hostname
}

function urlStem(u) {
  const host = u.hostname.replace(/^www\./i, '') || 'url'
  const title = urlPathTitle(u)
  return title ? `${host}-${title}` : host
}

function classifyUrl(contentType, pathname) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase()
  const rawPathExt = safeExtension(extname(pathname || ''))
  let ext = URL_EXT_BY_TYPE.get(type) || BINARY_EXT_BY_TYPE.get(type) || ''
  if (!ext && type.startsWith('text/')) ext = '.txt'
  if (!ext && type.endsWith('+json')) ext = '.json'
  if (!ext && type.endsWith('+xml')) ext = '.xml'
  if (!ext && (!type || type === 'application/octet-stream') && rawPathExt) ext = rawPathExt
  if (!ext) {
    ext = rawPathExt || '.bin'
  }
  ext = safeExtension(ext) || '.bin'
  return { ext, extractor: extractorForExt(ext) }
}

async function readLimitedBody(res) {
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_URL_BYTES) {
        await reader.cancel().catch(() => {})
        throw urlPolicyError(t(
          `响应超过 ${Math.round(MAX_URL_BYTES / 1024 / 1024)} MB 上限`,
          `Response exceeds the ${Math.round(MAX_URL_BYTES / 1024 / 1024)} MB limit`,
        ))
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks, total)
}

async function fetchUrl(rawUrl, timeoutMs, allowPrivate = false) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw urlPolicyError(t('URL 不合法', 'Invalid URL'))
  }
  parsed.hash = ''
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_URL_TIMEOUT_MS)
  try {
    let current = parsed
    let redirects = 0
    while (true) {
      await assertUrlAllowed(current, allowPrivate)
      const res = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'llm-wiki-ingest',
          accept: 'text/html, text/markdown, text/plain, application/json;q=0.9, */*;q=0.8',
        },
      })
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get('location')
        await res.body?.cancel().catch(() => {})
        if (!location) {
          throw urlPolicyError(t(`HTTP ${res.status} 重定向缺少 Location`, `HTTP ${res.status} redirect without Location`))
        }
        redirects++
        if (redirects > 5) throw urlPolicyError(t('重定向次数超过 5 次', 'Too many redirects (>5)'))
        try {
          current = new URL(location, current)
        } catch {
          throw urlPolicyError(t('重定向地址不合法', 'Invalid redirect URL'))
        }
        continue
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw urlPolicyError(t(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`, `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`))
      }
      const declared = Number(res.headers.get('content-length') || 0)
      if (declared > MAX_URL_BYTES) {
        await res.body?.cancel().catch(() => {})
        throw urlPolicyError(t(
          `响应超过 ${Math.round(MAX_URL_BYTES / 1024 / 1024)} MB 上限`,
          `Response exceeds the ${Math.round(MAX_URL_BYTES / 1024 / 1024)} MB limit`,
        ))
      }
      const bytes = await readLimitedBody(res)
      return {
        bytes,
        contentType: res.headers.get('content-type') || '',
        finalUrl: current.toString(),
      }
    }
  } catch (e) {
    if (e?.name === 'AbortError') {
      throw new Error(t(`下载超时（${Math.round((timeoutMs || DEFAULT_URL_TIMEOUT_MS) / 1000)} 秒）`, `Download timed out after ${Math.round((timeoutMs || DEFAULT_URL_TIMEOUT_MS) / 1000)}s`))
    }
    if (e?.code === 'ERR_INGEST_URL') throw e
    const cause = e?.cause?.code || e?.cause?.message
    throw new Error(t(`下载失败：${cause || e?.message || String(e)}`, `Download failed: ${cause || e?.message || String(e)}`))
  } finally {
    clearTimeout(timer)
  }
}

const SENSITIVE_FILENAMES = [
  /^\.env(?:\..*)?$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^\.pypirc$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /^(?:credentials|secrets?)(?:\.(?:json|ya?ml|txt|ini|conf|toml|xml))?$/i,
]
const SENSITIVE_EXTS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore'])
const SENSITIVE_CONTENT = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
]

function matchesSensitiveContent(text) {
  return SENSITIVE_CONTENT.some((pattern) => {
    const m = pattern.exec(text)
    if (!m) return false
    // 文档里常见的 AWS 示例 key（AKIAIOSFODNN7EXAMPLE）不算真凭据。
    if (m[0].startsWith('AKIA') && /EXAMPLE/.test(m[0])) return false
    return true
  })
}

/** 返回疑似凭据的原因（文件名/内容）；否则 null。只扫描本地可抽取的文本文件。 */
async function sensitiveReason(absPath, name, ext) {
  const lower = String(name).toLowerCase()
  if (SENSITIVE_FILENAMES.some((pattern) => pattern.test(lower)) || SENSITIVE_EXTS.has(ext)) {
    return 'filename'
  }
  if (!EXTRACTABLE_EXTS.has(ext)) return null
  let bytes
  try {
    bytes = await readFile(absPath)
  } catch {
    return null
  }
  if (looksBinary(bytes)) return null
  const text = decodeText(bytes, { html: HTML_EXTS.has(ext) })
  return matchesSensitiveContent(text) ? 'content' : null
}

async function collectInputs(source, p) {
  const emptySkipped = {
    skipped: 0, skippedHidden: 0, skippedNodeModules: 0, skippedSymlink: 0,
    skippedNonText: 0, skippedSensitive: 0, skippedOversize: 0, skippedOther: 0,
  }
  if (/^https?:\/\//i.test(source)) {
    try {
      const u = new URL(source)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol')
    } catch {
      throw new Error(t('URL 不合法', 'Invalid URL'))
    }
    return {
      inputKind: 'url',
      descriptors: [{ kind: 'url', url: source, timeoutMs: p.timeoutMs, allowPrivate: p.allowPrivate === true }],
      ...emptySkipped,
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) {
    throw new Error(t('不支持的来源协议', 'Unsupported source protocol'))
  }

  const abs = resolve(source)
  let info
  try {
    info = await stat(abs)
  } catch {
    throw new Error(t(`源不存在：${source}`, `Source not found: ${source}`))
  }

  if (info.isFile()) {
    const name = basename(abs)
    const ext = safeExtension(extname(name))
    if (info.size > MAX_LOCAL_FILE_BYTES) {
      throw new Error(t(
        `源文件超过 ${Math.round(MAX_LOCAL_FILE_BYTES / 1024 / 1024)} MB 上限：${name}`,
        `Source file exceeds the ${Math.round(MAX_LOCAL_FILE_BYTES / 1024 / 1024)} MB limit: ${name}`,
      ))
    }
    const reason = await sensitiveReason(abs, name, ext)
    if (reason) {
      throw new Error(t(
        `拒绝摄取疑似凭据/私钥文件：${name}（${reason === 'filename' ? '文件类型敏感' : '内容含敏感凭据'}）`,
        `Refusing to ingest a suspected credential/private-key file: ${name} (${reason === 'filename' ? 'sensitive file type' : 'sensitive credential content'})`,
      ))
    }
    return {
      inputKind: 'file',
      descriptors: [{ kind: 'file', absPath: abs, name, title: stemOf(name) || name, ext }],
      ...emptySkipped,
    }
  }

  if (info.isDirectory()) {
    const descriptors = []
    const skippedCounts = {
      hidden: 0,
      nodeModules: 0,
      symlink: 0,
      nonText: 0,
      sensitive: 0,
      oversize: 0,
      other: 0,
    }
    let skipped = 0
    async function walk(dir, rel) {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        skipped++
        skippedCounts.other++
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) {
          skipped++
          skippedCounts.hidden++
          continue
        }
        if (entry.name === 'node_modules') {
          skipped++
          skippedCounts.nodeModules++
          continue
        }
        if (entry.isSymbolicLink()) {
          skipped++
          skippedCounts.symlink++
          continue
        }
        const relPath = rel ? `${rel}/${entry.name}` : entry.name
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, relPath)
        } else if (entry.isFile()) {
          const ext = safeExtension(extname(entry.name))
          if (!EXTRACTABLE_EXTS.has(ext)) {
            skipped++
            skippedCounts.nonText++
            continue
          }
          let size = 0
          try {
            size = (await stat(full)).size
          } catch {
            skipped++
            skippedCounts.other++
            continue
          }
          if (size > MAX_LOCAL_FILE_BYTES) {
            skipped++
            skippedCounts.oversize++
            continue
          }
          if (await sensitiveReason(full, entry.name, ext)) {
            skipped++
            skippedCounts.sensitive++
            continue
          }
          descriptors.push({
            kind: 'file',
            absPath: full,
            name: relPath.split(sep).join('/'),
            title: stemOf(relPath.split(sep).join('/')),
            ext,
          })
        } else {
          skipped++
          skippedCounts.other++
        }
      }
    }
    await walk(abs, '')
    descriptors.sort((a, b) => a.name.localeCompare(b.name))
    if (descriptors.length > MAX_DIRECTORY_FILES) {
      throw new Error(t(
        `目录内可抽取文件超过 ${MAX_DIRECTORY_FILES} 个上限，请拆分目录后分批摄取`,
        `Directory has more than ${MAX_DIRECTORY_FILES} extractable files; split it and ingest in batches`,
      ))
    }
    return {
      inputKind: 'directory',
      descriptors,
      skipped,
      skippedHidden: skippedCounts.hidden,
      skippedNodeModules: skippedCounts.nodeModules,
      skippedSymlink: skippedCounts.symlink,
      skippedNonText: skippedCounts.nonText,
      skippedSensitive: skippedCounts.sensitive,
      skippedOversize: skippedCounts.oversize,
      skippedOther: skippedCounts.other,
    }
  }

  throw new Error(t(`来源不是文件或目录：${source}`, `Source is neither a file nor a directory: ${source}`))
}

async function readManifest(root, manifestRel) {
  const file = join(root, manifestRel)
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return { version: INGEST_MANIFEST_VERSION, sources: {}, existed: false }
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(t(
      `摄取清单不是合法 JSON：${manifestRel}（请修复或备份后删除再重试）`,
      `Ingest manifest is not valid JSON: ${manifestRel} (fix it, or back it up and delete it before retrying)`,
    ))
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.sources || typeof parsed.sources !== 'object' || Array.isArray(parsed.sources)) {
    throw new Error(t(`摄取清单结构不合法：${manifestRel}`, `Ingest manifest has an invalid structure: ${manifestRel}`))
  }
  if (parsed.version !== undefined && Number(parsed.version) > INGEST_MANIFEST_VERSION) {
    throw new Error(t(
      `摄取清单版本 ${parsed.version} 高于本工具支持的 ${INGEST_MANIFEST_VERSION}：${manifestRel}`,
      `Ingest manifest version ${parsed.version} is newer than supported version ${INGEST_MANIFEST_VERSION}: ${manifestRel}`,
    ))
  }
  return { version: INGEST_MANIFEST_VERSION, sources: { ...parsed.sources }, existed: true }
}

function hasExtractionCache(manifest, sha, extractor, extractedPath) {
  return Object.values(manifest.sources).some((e) => (
    e
    && e.sha256 === sha
    && e.extractor === extractor
    && e.extractorVersion === INGEST_EXTRACTOR_VERSION
    && e.status === 'extracted'
    && e.extractedPath === extractedPath
  ))
}

async function writeManifest(root, manifestRel, manifest) {
  const sorted = {}
  for (const key of Object.keys(manifest.sources).sort()) sorted[key] = manifest.sources[key]
  await atomicWriteFile(join(root, manifestRel), `${JSON.stringify({ version: INGEST_MANIFEST_VERSION, sources: sorted }, null, 2)}\n`)
}

function sameUrlIdentity(entry, url, urlId) {
  return entry.urlId ? entry.urlId === urlId : (entry.url || null) === (url || null)
}

async function resolveConceptId(root, refDir, manifest, stem, sha, url, urlId) {
  const base = sanitizeName(stem).slice(0, MAX_STEM_LENGTH) || 'source'
  const reservedName = isReserved(`${base}.md`)
  const safeBase = reservedName ? `${base}-source` : base
  const sha8 = sha.slice(0, 8)
  for (let n = 0; n < 100; n++) {
    const suffix = n === 0 ? safeBase : `${safeBase}-${sha8}${n > 1 ? `-${n}` : ''}`
    const conceptId = `${refDir}/${suffix}`
    const entry = manifest.sources[conceptId]
    const existing = await readConcept(root, conceptId)
    if (entry) {
      if (entry.sha256 === sha && sameUrlIdentity(entry, url, urlId) && (!existing || isIngestedSourcePage(existing))) {
        return { conceptId, existing, entry: existing ? entry : null }
      }
      continue
    }
    if (!existing || isIngestedSourcePage(existing)) {
      return { conceptId, existing, entry: null }
    }
  }
  throw new Error(t(`无法为 ${stem} 找到不冲突的来源概念 id`, `Unable to find a non-conflicting source concept id for ${stem}`))
}

function sourceBody({ sha, rawPath, extractedPath, extractor, bytes, chars, sourceName, requestedUrl, finalUrl, ingestedAt, preview, unsupported }) {
  const lines = [sourceMarker(sha), '']
  if (getLocale() === 'zh') {
    lines.push(`> 资料原件：\`/${rawPath}\`（sha256: \`${sha}\`；${bytes} 字节）`)
    if (requestedUrl) lines.push(`> 来源链接：<${requestedUrl}>`)
    if (finalUrl && finalUrl !== requestedUrl) lines.push(`> 最终地址：<${finalUrl}>`)
    lines.push(`> 来源名称：${sourceName}`)
    lines.push(`> 摄取时间：${ingestedAt}`)
    if (unsupported) {
      lines.push('> 抽取状态：unsupported（原文已保存；当前未内置该格式的文本抽取）')
    } else {
      lines.push(`> 抽取文本：\`/${extractedPath}\`（${extractor}，${chars} 字符）`)
    }
    lines.push('')
    if (unsupported) {
      lines.push('## 抽取状态')
      lines.push('')
      lines.push('当前只内置 Markdown / 文本 / HTML / 网页的文本抽取；PDF、Office、OCR 等格式暂未提供适配器。原件已登记，未抽取前不能据此编译。可改用受支持的文本格式，或先在外部抽取文本，再把文本作为新来源摄取。')
      return lines.join('\n')
    }
    lines.push('## 内容预览')
    lines.push('')
    lines.push(preview ? fenceText(preview) : '（抽取文本为空）')
    lines.push('')
    lines.push('## 编译指引')
    lines.push('')
    lines.push('由宿主 agent 完成编译（core 不调用模型）：')
    lines.push('')
    lines.push(`1. 读抽取缓存 \`/${extractedPath}\`（长文分段读）。`)
    lines.push('2. 先用 `wiki_search` 查是否已有同主题概念；有则用 `wiki_update` 合并，不重复新建。')
    lines.push(`3. 用 \`wiki_create\` 生成候选概念：\`status: draft\`；\`sources\` 引用原件（如 \`{ id: raw, resource: /${rawPath}, title: ... }\`），正文相关句末加脚注 \`[^raw]\`。`)
    lines.push('4. 先向用户展示候选与来源；确认后用 `wiki_update` 带 `confirmed: true` 并设置 `status: stable`（若确认可发布）。不要自动标 stable 或 human verified。')
    return lines.join('\n')
  }

  lines.push(`> Raw source: \`/${rawPath}\` (sha256: \`${sha}\`; ${bytes} bytes)`)
  if (requestedUrl) lines.push(`> Source URL: <${requestedUrl}>`)
  if (finalUrl && finalUrl !== requestedUrl) lines.push(`> Final URL: <${finalUrl}>`)
  lines.push(`> Source name: ${sourceName}`)
  lines.push(`> Ingested at: ${ingestedAt}`)
  if (unsupported) {
    lines.push('> Extraction status: unsupported (raw is saved; extraction for this format is not built in)')
  } else {
    lines.push(`> Extracted text: \`/${extractedPath}\` (${extractor}, ${chars} chars)`)
  }
  lines.push('')
  if (unsupported) {
    lines.push('## Extraction status')
    lines.push('')
    lines.push('Only Markdown / text / HTML / web pages have built-in text extraction; PDF, Office, OCR, and similar formats have no adapter yet. The raw source is registered, but it cannot be compiled until text is extracted. Use a supported text format, or extract the text elsewhere and ingest that text as a new source.')
    return lines.join('\n')
  }
  lines.push('## Content preview')
  lines.push('')
  lines.push(preview ? fenceText(preview) : '(extracted text is empty)')
  lines.push('')
  lines.push('## Compilation guide')
  lines.push('')
  lines.push('The host agent performs compilation (core does not call a model):')
  lines.push('')
  lines.push(`1. Read the extracted cache \`/${extractedPath}\` (read long text in chunks).`)
  lines.push('2. Run `wiki_search` first to check for an existing concept on the topic; merge with `wiki_update` instead of creating a duplicate.')
  lines.push(`3. Create candidate concepts with \`wiki_create\`: set \`status: draft\`; point \`sources\` at the raw source (e.g. \`{ id: raw, resource: /${rawPath}, title: ... }\`), and cite relevant sentences with \`[^raw]\`.`)
  lines.push('4. Show candidates and sources to the user first; after confirmation, use `wiki_update` with `confirmed: true` and set `status: stable` if approved. Never mark them stable or human-verified automatically.')
  return lines.join('\n')
}

async function ingestOne(root, refDir, descriptor, manifest, ingestOpts) {
  let bytes
  let name
  let title
  let ext
  let slugSource
  let sourceKind = descriptor.kind
  let url = null
  let requestedUrl = null
  let urlId = null
  let charsetHint = ''

  if (descriptor.kind === 'url') {
    let inputUrl
    try {
      inputUrl = new URL(descriptor.url)
    } catch {
      throw new Error(t('URL 不合法', 'Invalid URL'))
    }
    inputUrl.hash = ''
    const identityUrl = inputUrl.toString()
    requestedUrl = cleanUrl(identityUrl)
    urlId = sha256Hex(Buffer.from(identityUrl))
    const fetched = await fetchUrl(identityUrl, descriptor.timeoutMs, descriptor.allowPrivate === true)
    bytes = fetched.bytes
    charsetHint = charsetFromContentType(fetched.contentType)
    const finalUrl = cleanUrl(fetched.finalUrl)
    let parsed
    try {
      parsed = new URL(fetched.finalUrl)
    } catch {
      parsed = inputUrl
    }
    url = finalUrl
    name = urlName(parsed)
    title = urlTitle(parsed)
    slugSource = urlStem(parsed)
    const classified = classifyUrl(fetched.contentType, parsed.pathname)
    ext = classified.ext
  } else {
    try {
      bytes = await readFile(descriptor.absPath)
    } catch (e) {
      throw new Error(t(`读取源文件失败：${e?.code || e?.message || String(e)}`, `Failed to read source file: ${e?.code || e?.message || String(e)}`))
    }
    if (bytes.length > MAX_LOCAL_FILE_BYTES) {
      throw new Error(t(
        `源文件超过 ${Math.round(MAX_LOCAL_FILE_BYTES / 1024 / 1024)} MB 上限：${descriptor.name}`,
        `Source file exceeds the ${Math.round(MAX_LOCAL_FILE_BYTES / 1024 / 1024)} MB limit: ${descriptor.name}`,
      ))
    }
    name = descriptor.name
    title = descriptor.title
    ext = descriptor.ext
    slugSource = descriptor.title || stemOf(name)
  }

  const sha = sha256Hex(bytes)
  const sha8 = sha.slice(0, 8)
  let extractor = extractorForExt(ext)
  if (extractor && looksBinary(bytes)) extractor = null // 内容其实是二进制：只保存原件
  const status = extractor ? 'extracted' : 'unsupported'
  const extractorName = extractor || 'unsupported'

  const { conceptId, existing, entry } = await resolveConceptId(root, refDir, manifest, slugSource, sha, url, urlId)
  const conceptStem = conceptId.slice(refDir.length + 1)
  const rawBase = sanitizeName(slugSource).slice(0, MAX_STEM_LENGTH) || conceptStem
  // 原件保留原字节；原始 .md 用 .md.raw 结尾，避免被 OKF 概念扫描当成概念页。
  const rawExt = ext === '.md' ? '.md.raw' : ext
  const rawPath = `${refDir}/raw/${rawBase}-${sha8}${rawExt}`
  const extractedPath = extractor ? `${refDir}/extracted/${sha.slice(0, 16)}-${extractor}.txt` : null
  const rawFile = join(root, rawPath)
  const extractedFile = extractedPath ? join(root, extractedPath) : null
  const rawExisted = await fileExists(rawFile)
  const extractedExisted = extractedFile ? await fileExists(extractedFile) : false
  let rawValid = true
  if (rawExisted) {
    try {
      rawValid = sha256Hex(await readFile(rawFile)) === sha
    } catch {
      rawValid = false
    }
  }

  const sameSource = entry && entry.sha256 === sha && entry.extractor === extractorName
    && entry.extractorVersion === INGEST_EXTRACTOR_VERSION && sameUrlIdentity(entry, url, urlId)
  const samePaths = entry && entry.rawPath === rawPath && (entry.extractedPath || null) === (extractedPath || null)
  const currentRecord = sameSource && samePaths && entry.recordVersion === INGEST_RECORD_VERSION && hasIngestMarker(existing)
  const extractionValid = !extractor || extractedExisted
  const fullyCached = Boolean(currentRecord && extractionValid && rawValid)

  if (fullyCached) {
    return {
      ok: true,
      sourceName: name,
      sourceKind,
      conceptId,
      sourceConceptId: conceptId,
      rawPath,
      refPath: rawPath,
      extractedPath,
      extractor: extractorName,
      bytes: bytes.length,
      chars: typeof entry.chars === 'number' ? entry.chars : 0,
      sha256: sha,
      status,
      existed: rawExisted,
      cached: true,
      cacheHit: true,
      created: false,
      updated: false,
      changed: false,
      ...(url ? { url, requestedUrl, urlId } : {}),
    }
  }

  if (!rawExisted || !rawValid) {
    await atomicWriteFile(rawFile, bytes)
  }

  let extractedText = ''
  if (extractor) {
    const cacheKnown = sameSource || hasExtractionCache(manifest, sha, extractor, extractedPath)
    const needExtract = !cacheKnown || !extractedExisted || !rawValid
    if (needExtract) {
      extractedText = extractText(decodeText(bytes, { charset: charsetHint, html: extractor === 'html' }), extractor)
      await atomicWriteFile(extractedFile, extractedText)
    } else {
      extractedText = await readFile(extractedFile, 'utf8')
    }
  }

  const chars = extractor ? extractedText.length : 0
  const preview = extractor ? extractedText.trim().slice(0, PREVIEW_CHARS) : ''
  const ingestedAt = entry?.ingestedAt || nowIso()
  const unsupported = !extractor
  const body = sourceBody({
    sha,
    rawPath,
    extractedPath,
    extractor: extractorName,
    bytes: bytes.length,
    chars,
    sourceName: name,
    requestedUrl,
    finalUrl: url,
    ingestedAt,
    preview,
    unsupported,
  })
  const metaBase = {
    type: 'Reference',
    title: title || conceptStem,
    description: t(`外部资料来源：${title || name}`, `External source: ${title || name}`),
    resource: `/${rawPath}`,
    sources: [{ id: 'raw', resource: `/${rawPath}`, title: name }],
    body,
    opts: {
      producer: ingestOpts?.producer || 'llm-wiki',
      version: ingestOpts?.version || '0.1.0',
      logAction: false,
      deferIndex: true,
    },
  }
  if (existing) {
    await updateConcept(root, conceptId, metaBase)
  } else {
    await createConcept(root, { id: conceptId, ...metaBase })
  }

  const nextEntry = {
    conceptId,
    title: title || conceptStem,
    sourceName: name,
    sourceKind,
    sha256: sha,
    rawPath,
    extractedPath: extractedPath || null,
    extractor: extractorName,
    extractorVersion: INGEST_EXTRACTOR_VERSION,
    recordVersion: INGEST_RECORD_VERSION,
    status,
    bytes: bytes.length,
    chars,
    ingestedAt,
    ...(url ? { url, requestedUrl, urlId } : {}),
  }
  manifest.sources[conceptId] = nextEntry

  return {
    ok: true,
    sourceName: name,
    sourceKind,
    conceptId,
    sourceConceptId: conceptId,
    rawPath,
    refPath: rawPath,
    extractedPath,
    extractor: extractorName,
    bytes: bytes.length,
    chars,
    sha256: sha,
    status,
    existed: rawExisted,
    cached: false,
    cacheHit: false,
    created: !existing,
    updated: Boolean(existing),
    changed: true,
    ...(url ? { url, requestedUrl, urlId } : {}),
  }
}

/**
 * 摄取一个外部来源：本地文件、本地目录或 http(s) URL。
 *
 * @param {string} root bundle 根目录
 * @param {object} p
 * @param {string} p.source 文件路径 / 目录 / URL
 * @param {string} [p.refDir] 登记目录（缺省 references）
 * @param {number} [p.timeoutMs] URL 下载超时（毫秒，缺省 20000）
 * @param {{producer?:string, version?:string}} [ingestOpts]
 */
export async function ingestSource(root, p, ingestOpts = {}) {
  const refDir = normalizeRefDir(p?.refDir)
  const source = String(p?.source || '').trim()
  if (!source) throw new Error(t('source 不能为空', 'source must not be empty'))

  return withWriteLock(root, async () => {
    const manifestRel = `${refDir}/${MANIFEST_NAME}`
    const manifest = await readManifest(root, manifestRel)
    const collected = await collectInputs(source, p)
    const { inputKind, descriptors } = collected
    const items = []
    let manifestDirty = false

    for (const descriptor of descriptors) {
      try {
        const item = await ingestOne(root, refDir, descriptor, manifest, ingestOpts)
        items.push(item)
        if (!item.cached) manifestDirty = true
      } catch (e) {
        items.push({
          ok: false,
          sourceName: descriptor.kind === 'url' ? cleanUrl(descriptor.url) : descriptor.name,
          sourceKind: descriptor.kind,
          conceptId: null,
          rawPath: null,
          extractedPath: null,
          status: 'failed',
          cached: false,
          created: false,
          updated: false,
          changed: false,
          error: e?.message || String(e),
        })
      }
    }

    if (manifestDirty) await writeManifest(root, manifestRel, manifest)

    const okItems = items.filter((i) => i.ok)
    const changedItems = okItems.filter((i) => !i.cached)
    if (changedItems.length) {
      const summary = changedItems.length === 1
        ? `Ingested source [${changedItems[0].sourceName}](${changedItems[0].conceptId}.md)`
        : `Ingested ${changedItems.length} sources under ${refDir}`
      await appendLog(root, 'Ingest', summary)
      const graph = await buildGraph(root)
      await updateIndex(root, { dirs: [refDir], graph })
    }

    const counts = {
      total: items.length,
      created: items.filter((i) => i.created).length,
      updated: items.filter((i) => i.updated).length,
      cached: items.filter((i) => i.cached).length,
      unsupported: items.filter((i) => i.ok && i.status === 'unsupported').length,
      failed: items.filter((i) => !i.ok).length,
      skipped: collected.skipped,
      skippedHidden: collected.skippedHidden,
      skippedNodeModules: collected.skippedNodeModules,
      skippedSymlink: collected.skippedSymlink,
      skippedNonText: collected.skippedNonText,
      skippedSensitive: collected.skippedSensitive,
      skippedOversize: collected.skippedOversize,
      skippedOther: collected.skippedOther,
    }
    const first = items[0] || null
    return {
      ok: counts.failed === 0,
      inputKind,
      refDir,
      manifestPath: manifestRel,
      items,
      counts,
      ...counts,
      refPath: first?.rawPath || null,
      existed: first?.existed || false,
      sourceConceptId: first?.conceptId || null,
      rawPath: first?.rawPath || null,
      extractedPath: first?.extractedPath || null,
      status: first?.status || null,
    }
  })
}

function stateTag(item) {
  if (!item.ok) return t('失败', 'failed')
  const tags = []
  if (item.cached) tags.push(t('缓存', 'cached'))
  if (item.created) tags.push(t('新建', 'new'))
  if (item.updated) tags.push(t('更新', 'updated'))
  if (item.status === 'unsupported') tags.push(t('不支持抽取', 'extraction unsupported'))
  return tags.join(t('、', ', ')) || t('未变化', 'unchanged')
}

/**
 * wiki_ingest 的报告文本（中英双语）。首行保留 `ingested → <rawPath>` 约定，
 * 旧宿主测试与脚本依赖此前缀；随后给出抽取缓存与下一步编译指引。
 */
export function formatIngestReport(r) {
  const items = Array.isArray(r?.items) ? r.items : []
  const okItems = items.filter((i) => i.ok)
  const failed = items.filter((i) => !i.ok)
  const lines = []
  const unsupported = okItems.filter((i) => i.status === 'unsupported')
  const extractable = okItems.filter((i) => i.extractedPath)

  if (r?.inputKind === 'directory') {
    lines.push(t(
      `ingested → ${okItems.length}/${items.length} 个来源（新建 ${r.created ?? 0}、更新 ${r.updated ?? 0}、缓存 ${r.cached ?? 0}、不支持抽取 ${r.unsupported ?? 0}、失败 ${r.failed ?? 0}）`,
      `ingested → ${okItems.length}/${items.length} sources (new ${r.created ?? 0}, updated ${r.updated ?? 0}, cached ${r.cached ?? 0}, extraction unsupported ${r.unsupported ?? 0}, failed ${r.failed ?? 0})`,
    ))
  } else if (items.length === 1 && items[0].ok) {
    const item = items[0]
    const tag = item.cached
      ? t(' (缓存)', ' (cached)')
      : item.created ? t(' (新建)', ' (new)') : item.updated ? t(' (更新)', ' (updated)') : ''
    lines.push(`ingested → ${item.rawPath}${tag}; ${t('来源概念', 'source concept')} ${item.conceptId}`)
  } else if (items.length === 1 && !items[0].ok) {
    lines.push(t(`摄取失败 → ${items[0].sourceName}`, `ingest failed → ${items[0].sourceName}`))
  } else {
    lines.push(t(`ingested → ${okItems.length} 个来源`, `ingested → ${okItems.length} source(s)`))
  }

  if (r?.inputKind === 'directory') {
    for (const item of items.slice(0, MAX_REPORT_ITEMS)) {
      if (item.ok) {
        lines.push(`  - ${item.sourceName} → ${item.conceptId} [${stateTag(item)}]`)
      } else {
        lines.push(`  - ${item.sourceName} [${t('失败', 'failed')}]: ${item.error}`)
      }
    }
    if (items.length > MAX_REPORT_ITEMS) {
      lines.push(t(`  … 其余 ${items.length - MAX_REPORT_ITEMS} 项见 ${r.manifestPath}`, `  … ${items.length - MAX_REPORT_ITEMS} more in ${r.manifestPath}`))
    }
    if (r?.skipped) {
      const parts = []
      const enParts = []
      if (r.skippedHidden) { parts.push(`隐藏 ${r.skippedHidden}`); enParts.push(`hidden ${r.skippedHidden}`) }
      if (r.skippedNodeModules) { parts.push(`node_modules ${r.skippedNodeModules}`); enParts.push(`node_modules ${r.skippedNodeModules}`) }
      if (r.skippedSymlink) { parts.push(`符号链接 ${r.skippedSymlink}`); enParts.push(`symlink ${r.skippedSymlink}`) }
      if (r.skippedNonText) { parts.push(`不可抽取 ${r.skippedNonText}`); enParts.push(`non-extractable ${r.skippedNonText}`) }
      if (r.skippedSensitive) { parts.push(`疑似凭据 ${r.skippedSensitive}`); enParts.push(`suspected credentials ${r.skippedSensitive}`) }
      if (r.skippedOversize) { parts.push(`超过大小上限 ${r.skippedOversize}`); enParts.push(`over size limit ${r.skippedOversize}`) }
      if (r.skippedOther) { parts.push(`其他 ${r.skippedOther}`); enParts.push(`other ${r.skippedOther}`) }
      const zhDetail = parts.length ? `（${parts.join('、')}）` : ''
      const enDetail = enParts.length ? ` (${enParts.join(', ')})` : ''
      lines.push(t(`  已跳过 ${r.skipped} 项${zhDetail}`, `  skipped ${r.skipped} item(s)${enDetail}`))
    }
  } else if (!(items.length === 1 && !items[0].ok)) {
    for (const item of failed) {
      lines.push(t(`  失败：${item.sourceName} — ${item.error}`, `  failed: ${item.sourceName} — ${item.error}`))
    }
  }

  if (items.length === 1 && items[0].ok) {
    const item = items[0]
    if (item.extractedPath) {
      lines.push(t(
        `  抽取文本：${item.extractedPath}（${item.extractor}，${item.chars} 字符${item.cached ? '，缓存命中' : ''}）`,
        `  extracted: ${item.extractedPath} (${item.extractor}, ${item.chars} chars${item.cached ? ', cache hit' : ''})`,
      ))
    } else {
      lines.push(t(
        '  抽取文本：无（当前未内置该格式的抽取；原件已登记）',
        '  extracted: none (extraction for this format is not built in; raw is registered)',
      ))
    }
    if (item.cached) {
      lines.push(t('  缓存命中：未重复抽取，也未改写来源页', '  cache hit: not re-extracted and source page not rewritten'))
    }
  } else if (items.length === 1 && !items[0].ok) {
    lines.push(t(`  原因：${items[0].error}`, `  reason: ${items[0].error}`))
  }

  if (unsupported.length) {
    lines.push(t(
      '说明：当前只内置 Markdown / 文本 / HTML / 网页的抽取；PDF、Office、OCR 等只登记原件并标为不支持抽取（unsupported；适配器后置，不引入依赖）。',
      'Note: only Markdown / text / HTML / web pages have built-in extraction; PDF, Office, OCR, and similar formats register the raw source as unsupported (adapters deferred; no dependencies added).',
    ))
  }

  if (extractable.length) {
    const example = extractable[0]
    lines.push('')
    lines.push(t('下一步（编译候选概念，由宿主 agent 执行）：', 'Next (compile candidate concepts in the host agent):'))
    if (r?.inputKind === 'directory') {
      lines.push(t(
        `  1. 读抽取文本（路径见 ${r.manifestPath}；首个为 ${example.extractedPath}）。`,
        `  1. Read extracted text (paths in ${r.manifestPath}; first is ${example.extractedPath}).`,
      ))
    } else {
      lines.push(t(`  1. 读抽取文本 ${example.extractedPath}。`, `  1. Read the extracted text at ${example.extractedPath}.`))
    }
    lines.push(t('  2. 先用 wiki_search 查是否已有同主题概念；有则用 wiki_update 合并。', '  2. Use wiki_search first to check for an existing concept; merge with wiki_update when one exists.'))
    lines.push(t(
      '  3. 用 wiki_create 生成候选：status: draft；sources 指向原件（id: raw）；正文加 [^raw] 脚注。',
      '  3. Use wiki_create for candidates: status: draft; sources pointing at the raw asset (id: raw); cite with [^raw].',
    ))
    lines.push(t(
      '  4. 先给用户看候选与来源；确认后再 wiki_update（confirmed: true）；不要自动标 stable 或 human verified。',
      '  4. Show candidates and sources to the user; after confirmation use wiki_update (confirmed: true). Never mark stable or human-verified automatically.',
    ))
  }

  return lines.join('\n')
}
