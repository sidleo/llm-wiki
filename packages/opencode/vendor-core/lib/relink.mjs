/**
 * relink —— 把「靠短名/标题才解析成功」的链接改写成规范的完整路径。
 *
 * 【为什么需要】概念 ID 就是文件路径，移动/改名发生在工具外时，正文里的入链没人重写。
 * llm-wiki 的链接图有短名回退，所以图是通的、lint 也不报断链；但在 Obsidian / 宿主里
 * 点开就是死链。这类链接在 buildGraph 的 `via` 里留了痕（via='base'|'title'），本模块
 * 就是把它改写回 `[/id.md]` / `[[id]]` 两种规范形态。
 *
 * 【边界】只改写**能确定目标**的链接（via 里有唯一 target）。真断链（目标不存在、
 * 或短名撞车无法判断）一个都不动——宁可不修，不可修错。
 *
 * 默认干跑（apply=false），只返回将改写的清单。
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildGraph } from './bundle.mjs'
import { splitFrontmatter, serializeDoc, normalizeLink } from './doc.mjs'
import { appendLog } from './indexlog.mjs'
import { t } from './i18n.mjs'

const MD_LINK = /(\[[^\]]*\]\()(<[^>]*>|[^()\s]+)(\))/g
const WIKI_LINK = /\[\[([^\]|]+)(\|[^\]]*)?\]\]/g

/** 匹配位置是否落在行内代码里（前面有奇数个反引号） */
function insideCode(line, idx) {
  let n = 0
  for (let i = 0; i < idx; i++) if (line[i] === '`') n++
  return n % 2 === 1
}

/**
 * 改写一行文本里的链接（代码围栏内的行由调用方跳过）。
 * @returns {{ text: string, changed: number }}
 */
function rewriteLine(line, baseDir, viaByRaw, root, hitRaws) {
  let changed = 0
  let text = line.replace(MD_LINK, (m, head, dest, tail, offset) => {
    if (insideCode(line, offset)) return m
    const [path, anchor] = splitAnchor(dest)
    const raw = normalizeLink(path, baseDir, { root })
    const hit = raw && viaByRaw.get(raw)
    if (!hit) return m
    changed++
    hitRaws.add(raw)
    return `${head}/${hit.target}.md${anchor}${tail}`
  })
  text = text.replace(WIKI_LINK, (m, target, alias, offset) => {
    if (insideCode(line, offset)) return m
    const raw = normalizeLink(target, '', { root })
    const hit = raw && viaByRaw.get(raw)
    if (!hit) return m
    changed++
    hitRaws.add(raw)
    return `[[${hit.target}${alias || ''}]]`
  })
  return { text, changed }
}

function splitAnchor(dest) {
  const bare = dest.trim()
  const at = bare.search(/[?#]/)
  return at < 0 ? [bare, ''] : [bare.slice(0, at), bare.slice(at)]
}

/** 改写正文（跳过 frontmatter 之外的围栏块）。 */
function rewriteBody(body, baseDir, viaByRaw, root, hitRaws) {
  const lines = String(body || '').split('\n')
  let fence = null
  let changed = 0
  const out = lines.map((line) => {
    const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (f && f[1][0] === fence.ch && f[1].length >= fence.len && !f[2].trim()) fence = null
      return line
    }
    if (f) {
      fence = { ch: f[1][0], len: f[1].length }
      return line
    }
    const r = rewriteLine(line, baseDir, viaByRaw, root, hitRaws)
    changed += r.changed
    return r.text
  })
  return { body: out.join('\n'), changed }
}

/**
 * @param {string} root bundle 根
 * @param {{ apply?: boolean, ids?: string[] }} [opts] apply=true 才落盘；ids 限定只处理这些 src
 * @returns {Promise<{ rewrites: {src:string,target:string,from:string,via:string}[], files: string[], applied: boolean }>}
 */
export async function relinkBundle(root, opts = {}) {
  const apply = opts.apply === true
  const only = opts.ids ? new Set(opts.ids) : null
  const graph = await buildGraph(root)
  const rewrites = []
  const files = []

  for (const [src, entries] of graph.via) {
    if (only && !only.has(src)) continue
    const viaByRaw = new Map()
    for (const e of entries) if (e.raw) viaByRaw.set(e.raw, e)
    if (!viaByRaw.size) continue

    const file = join(root, `${src}.md`)
    const text = await readFile(file, 'utf8')
    const { meta, body, hasFM } = splitFrontmatter(text)
    const baseDir = src.includes('/') ? src.slice(0, src.lastIndexOf('/')) : ''
    const hitRaws = new Set()
    const r = rewriteBody(body, baseDir, viaByRaw, root, hitRaws)
    if (!r.changed) continue

    for (const raw of hitRaws) {
      const e = viaByRaw.get(raw)
      rewrites.push({ src, target: e.target, from: raw, via: e.via })
    }
    files.push(`${src}.md`)
    if (apply) {
      const out = hasFM ? serializeDoc({ meta, body: r.body }) : r.body
      await writeFile(file, out)
    }
  }

  if (apply && files.length) {
    await appendLog(root, 'Lint', `Relinked ${rewrites.length} link(s) in ${files.length} file(s)`)
  }
  return { rewrites, files: files.sort(), applied: apply }
}

/** relink 结果的文本形态（供各形态工具拼进 lint 输出） */
export function formatRelinkReport(r) {
  if (!r || !r.rewrites.length) return t('\nrelink: 没有可改写的模糊链接 ✓', '\nrelink: no fuzzy links to rewrite ✓')
  const lines = [t(
    `\nrelink: ${r.applied ? '已改写' : '将改写'} ${r.rewrites.length} 条链接（${r.files.length} 个文件）`,
    `\nrelink: ${r.applied ? 'rewrote' : 'would rewrite'} ${r.rewrites.length} ${r.rewrites.length === 1 ? 'link' : 'links'} (${r.files.length} ${r.files.length === 1 ? 'file' : 'files'})`,
  )]
  for (const x of r.rewrites.slice(0, 30)) lines.push(`- ${x.src}: \`${x.from}\` → \`${x.target}\``)
  if (r.rewrites.length > 30) lines.push(t(`- …共 ${r.rewrites.length} 条`, `- …${r.rewrites.length} total`))
  if (!r.applied) lines.push(t('（干跑未落盘；确认后加 apply: true）', '(dry run; nothing written. Add apply: true after confirming)'))
  return lines.join('\n')
}
