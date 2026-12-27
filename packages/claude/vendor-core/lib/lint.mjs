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
import { parseOkfTime, statusOf, OKF_STATUSES, isEmptyValue } from './okf.mjs'
import { t } from './i18n.mjs'

/**
 * @param {string} root
 * @param {{ now?: Date, includeAllDirs?: boolean }} opts
 */
export async function lintBundle(root, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date()
  const { nodes, forward, back, unresolved, via, resolver, legacy } = await buildGraph(root)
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
          `${src} → 链接「${e.raw || e.target}」靠${e.via === 'base' ? '短名' : e.via === 'root' ? ' v0.2 根相对回退' : '标题'}才命中 ${e.target}（路径已失效或写法不精确；wiki_migrate / wiki lint --fix 可改写）`,
          `${src} → link "${e.raw || e.target}" matched ${e.target} only by ${e.via === 'base' ? 'short name' : e.via === 'root' ? 'the v0.2 root fallback' : 'title'} (path stale or imprecise; wiki_migrate / wiki lint --fix can rewrite it)`,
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
    // 过期（§5.5）：stale_after 只接受 RFC 3339；无法解析不得当作新鲜
    if (!isEmptyValue(concept.meta.stale_after)) {
      const expiresAt = parseOkfTime(concept.meta.stale_after)
      if (expiresAt === null) {
        issues.push({ sev: 'warn', kind: 'stale-malformed', id, msg: t(`${id}: stale_after 无法解析（${String(concept.meta.stale_after)}），不视为新鲜`, `${id}: stale_after cannot be parsed (${String(concept.meta.stale_after)}); not treated as fresh`) })
      } else if (expiresAt <= now.getTime()) {
        issues.push({ sev: 'warn', kind: 'stale', id, msg: t(`${id}: 已过期（stale_after=${concept.meta.stale_after}）`, `${id}: stale (stale_after=${concept.meta.stale_after})`) })
      }
    }
    // 生命周期：deprecated / 未知 status / superseded_by
    const st = statusOf(concept.meta)
    const sup = isEmptyValue(concept.meta.superseded_by) ? null : concept.meta.superseded_by
    if (st === 'deprecated') {
      issues.push({ sev: 'info', kind: 'deprecated', id, msg: t(`${id}: 已废弃（status: deprecated）${sup ? `，替代：${sup}` : ''}`, `${id}: deprecated (status: deprecated)${sup ? `, superseded by ${sup}` : ''}`) })
    } else if (!OKF_STATUSES.includes(st)) {
      issues.push({ sev: 'warn', kind: 'unknown-status', id, msg: t(`${id}: 未知 status「${st}」不算 stable（按非当前知识处理）`, `${id}: unknown status "${st}" is not stable (treated as not current)`) })
    }
    if (sup !== null) {
      if (st !== 'deprecated') {
        issues.push({ sev: 'warn', kind: 'superseded-without-deprecated', id, msg: t(`${id}: superseded_by 只在 status: deprecated 时有意义`, `${id}: superseded_by has meaning only with status: deprecated`) })
      }
      const baseDir = dirname(id).replace(/\\/g, '/')
      // path field：只按确定路径解析（不做短名/title 猜测），v0.2/未声明版本可根回退
      const hit = resolver.resolvePath(String(sup), baseDir === '.' ? '' : baseDir, legacy)
      if (!hit || !hit.id) {
        issues.push({ sev: 'warn', kind: 'superseded-missing', id, target: String(sup), msg: t(`${id}: superseded_by 指向不存在的概念 ${sup}`, `${id}: superseded_by points to missing concept ${sup}`) })
      }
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
      staleMalformed: issues.filter((i) => i.kind === 'stale-malformed').length,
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
