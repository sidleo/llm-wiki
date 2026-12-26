/**
 * wiki_lint —— bundle 体检。
 *
 * 覆盖：断链（提及但无目标）、孤儿页（无入链且无出链）、过期概念
 * （now >= stale_after）、缺 index 目录、缺 description 概念、重复 title。
 * 「矛盾检测」为 LLM 辅助（消费方外部做），本模块输出结构事实。
 */

import { buildGraph, suggestTargets } from './bundle.mjs'
import { readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { t } from './i18n.mjs'

/**
 * @param {string} root
 * @param {{ now?: Date, includeAllDirs?: boolean }} opts
 */
export async function lintBundle(root, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date()
  const { nodes, forward, back, unresolved, via, resolver } = await buildGraph(root)
  const issues = []

  for (const [src, targets] of unresolved) {
    for (const target of targets) {
      const cand = suggestTargets(resolver, target)
      issues.push({
        sev: 'warn',
        kind: 'broken-link',
        src,
        target,
        ...(cand.length ? { candidates: cand } : {}),
        msg: t(
          `${src} → 指向不存在的概念 ${target}（可能是未写入的知识）${cand.length ? `；同名候选：${cand.join(', ')}` : ''}`,
          `${src} → points to missing concept ${target} (possibly knowledge not yet written)${cand.length ? `; same-name candidates: ${cand.join(', ')}` : ''}`,
        ),
      })
    }
  }

  // 模糊链接：图里通、但路径/写法已失效（靠短名或标题才解析成功）
  // —— 移动/改名后的典型残留，Obsidian 里点开是死的
  for (const [src, entries] of via) {
    for (const e of entries) {
      issues.push({
        sev: 'info',
        kind: 'fuzzy-link',
        src,
        target: e.target,
        via: e.via,
        raw: e.raw,
        msg: t(
          `${src} → 链接「${e.raw || e.target}」靠${e.via === 'base' ? '短名' : '标题'}才命中 ${e.target}（路径已失效或写法不精确；wiki_lint fix 可改写）`,
          `${src} → link "${e.raw || e.target}" matched ${e.target} only by ${e.via === 'base' ? 'short name' : 'title'} (path stale or imprecise; wiki_lint fix can rewrite it)`,
        ),
      })
    }
  }

  for (const [id, concept] of nodes) {
    const outs = forward.get(id) || new Set()
    const ins = back.get(id) || new Set()
    // 孤儿：既无出链也无入链（索引/日志不在概念图内；仅对概念自身判定）
    if (outs.size === 0 && ins.size === 0) {
      issues.push({ sev: 'info', kind: 'orphan', id, msg: t(`${id}: 无入链也无出链（孤儿页）`, `${id}: no incoming or outgoing links (orphan page)`) })
    }
    // 过期
    if (concept.meta.stale_after != null) {
      const expiresAt = Date.parse(String(concept.meta.stale_after))
      if (!Number.isNaN(expiresAt) && expiresAt <= now.getTime()) {
        issues.push({ sev: 'warn', kind: 'stale', id, msg: t(`${id}: 已过期（stale_after=${concept.meta.stale_after}）`, `${id}: stale (stale_after=${concept.meta.stale_after})`) })
      }
    }
    // deprecated 提示
    if (concept.meta.status === 'deprecated') {
      issues.push({ sev: 'info', kind: 'deprecated', id, msg: t(`${id}: 已废弃（status: deprecated）`, `${id}: deprecated (status: deprecated)`) })
    }
    // 缺 description
    if (!concept.desc) {
      issues.push({ sev: 'info', kind: 'no-description', id, msg: t(`${id}: 缺 description（index/检索摘要不可用）`, `${id}: missing description (index/search summaries unavailable)`) })
    }
  }

  // 重复 title（同目录内或全局）
  const byTitle = new Map()
  for (const [id, concept] of nodes) {
    if (!byTitle.has(concept.title)) byTitle.set(concept.title, [])
    byTitle.get(concept.title).push(id)
  }
  for (const [title, ids] of byTitle) {
    if (ids.length > 1) {
      issues.push({ sev: 'warn', kind: 'dup-title', ids, msg: t(`标题「${title}」被 ${ids.length} 个概念共用: ${ids.join(', ')}`, `Title "${title}" is shared by ${ids.length} concepts: ${ids.join(', ')}`) })
    }
  }

  // 目录缺 index.md（不含已有点 index.md 的目录）
  const dirsWithIndex = new Set()
  const allDirs = await collectDirs(root)
  for (const d of allDirs) {
    const idx = join(root, d, 'index.md')
    if (await fileExists(idx)) dirsWithIndex.add(d)
  }
  // 有概念但缺 index 的目录（根目录若存在概念也应检查）
  const conceptDirs = new Set()
  for (const [id] of nodes) {
    const d = dirname(id).replace(/\\/g, '/')
    conceptDirs.add(d === '.' ? '' : d)
  }
  for (const d of conceptDirs) {
    if (!dirsWithIndex.has(d) && d !== '') {
      issues.push({ sev: 'info', kind: 'no-index', dir: d, msg: t(`${d}: 含概念但缺 index.md（建议补目录索引）`, `${d}: contains concepts but no index.md (add a directory index)`) })
    }
  }

  issues.sort((a, b) => (a.kind === b.kind ? 0 : a.kind < b.kind ? -1 : 1))
  return {
    issues,
    summary: {
      concepts: nodes.size,
      broken: issues.filter((i) => i.kind === 'broken-link').length,
      stale: issues.filter((i) => i.kind === 'stale').length,
      orphans: issues.filter((i) => i.kind === 'orphan').length,
      fuzzy: issues.filter((i) => i.kind === 'fuzzy-link').length,
    },
  }
}

async function collectDirs(root) {
  const out = ['']
  async function walk(rel) {
    let entries
    try {
      entries = await readdir(join(root, rel), { withFileTypes: true })
    } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      if (!e.isDirectory()) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      out.push(r)
      await walk(r)
    }
  }
  await walk('')
  return out
}

async function fileExists(p) {
  try {
    const { access } = await import('node:fs/promises')
    await access(p)
    return true
  } catch {
    return false
  }
}
