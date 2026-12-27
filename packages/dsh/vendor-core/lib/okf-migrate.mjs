/**
 * OKF v0.2 → v0.3 迁移（也修正 v0.3 bundle 里遗留的 v0.2 风格裸路径）。
 *
 * 迁移动作：
 * 1. 根 index.md 的 okf_version 升到 "0.3"（保留 title/description/license/x-* 等既有元数据）
 * 2. 正文里按文件目录解析不到、按 bundle 根能解析的裸路径 → 改成以 `/` 开头的根相对路径
 * 3. path fields（resource / sources[].resource / computation / executor.resource /
 *    attester.resource / superseded_by）同样把根相对裸路径改成 `/` 形式
 * 4. log.md 含 frontmatter → 去掉 frontmatter（v0.3 §9：log.md 不得有 frontmatter）
 * 5. 报告信任层级降级（v0.3 §5.3：只算当前验证事件；不修改验证数据）
 *
 * 默认干跑。apply=true 才落盘；落盘后重建根 index 并校验。
 * 不改写未识别的 frontmatter 键、不改写非概念 .md 文件、不删除任何概念。
 */

import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { buildGraph, readOkfVersion } from './bundle.mjs'
import { splitFrontmatter, serializeDoc, normalizeLink, decodeLinkPath, mapMarkdownDestinations } from './doc.mjs'
import { updateIndex, appendLog } from './indexlog.mjs'
import { validateBundle } from './validate.mjs'
import { OKF_VERSION, parseOkfVersion, trustTier, legacyTrustTier, hasUriScheme } from './okf.mjs'
import { t } from './i18n.mjs'
import { withWriteLock, atomicWriteFile } from './fsutil.mjs'

function hasScheme(value) {
  return hasUriScheme(value)
}

function fileAt(root, rel) {
  if (!rel) return false
  try {
    return existsSync(join(root, rel))
  } catch {
    return false
  }
}

/** 候选路径（已归一化，无 .md）能否解析到概念或真实文件。 */
function resolvesInBundle(root, graph, cand) {
  if (!cand) return false
  const decoded = decodeLinkPath(cand)
  for (const c of decoded === cand ? [cand] : [cand, decoded]) {
    if (graph.nodes.has(c)) return true
    if (fileAt(root, c) || fileAt(root, `${c}.md`)) return true
  }
  return false
}

/**
 * 计算一个裸路径如果按 bundle 根解析能否命中；命中时返回迁移后的写法（以 / 开头）。
 * @returns {{candidate:string, replacement:string}|null}
 */
function rootRelativeFix(root, graph, rawValue) {
  const value = decodeLinkPath(String(rawValue || '').trim())
  if (!value || hasScheme(value) || value.startsWith('/') || value.startsWith('..')) return null
  const cand = normalizeLink(value, '', { root })
  if (!cand || !resolvesInBundle(root, graph, cand)) return null
  const hadMd = /\.md$/i.test(value)
  const looksLikeConcept = graph.nodes.has(cand)
  const suffix = hadMd || looksLikeConcept ? '.md' : ''
  return { candidate: cand, replacement: `/${cand}${suffix}` }
}

/** 重写正文中的 v0.2 根相对裸路径（跳过围栏块与行内代码）。 */
function rewriteBodyLinks(root, graph, body, baseDir) {
  const rewrites = []
  const out = mapMarkdownDestinations(body, ({ dest, pathPart, suffix }) => {
      if (!pathPart) return null
      const decodedPart = decodeLinkPath(pathPart)
      if (decodedPart !== pathPart) {
        // 百分号编码路径：解码后可解析的改写成规范（解码）路径；否则尝试根相对修正
        if (hasScheme(decodedPart)) return null
        const localDecoded = normalizeLink(decodedPart, baseDir, { root })
        if (localDecoded && resolvesInBundle(root, graph, localDecoded)) {
          const next = `${decodedPart}${suffix}`
          rewrites.push({ file: '', kind: 'link', from: dest, to: next })
          return next
        }
        const fix = rootRelativeFix(root, graph, decodedPart)
        if (!fix) return null
        const next = `${fix.replacement}${suffix}`
        rewrites.push({ file: '', kind: 'link', from: dest, to: next })
        return next
      }
      if (pathPart.startsWith('/') || hasScheme(pathPart) || /^[a-z][a-z0-9+.-]*:/i.test(pathPart)) return null
      const local = normalizeLink(pathPart, baseDir, { root })
      if (!local || resolvesInBundle(root, graph, local)) return null // 按文件目录解析成功 → 保留
      const fix = rootRelativeFix(root, graph, pathPart)
      if (!fix) return null
      const next = `${fix.replacement}${suffix}`
      rewrites.push({ file: '', kind: 'link', from: dest, to: next })
      return next
  })
  return { body: out, rewrites }
}

function rewritePathFields(root, graph, meta, baseDir, file) {
  const rewrites = []
  const fix = (where, holder, key) => {
    const rawVal = holder[key]
    if (typeof rawVal !== 'string' || !rawVal.trim()) return
    const value = rawVal.trim()
    const decoded = decodeLinkPath(value)
    if (decoded !== value) {
      // 百分号编码路径：解码后可解析 → 改写为规范路径
      if (hasScheme(decoded)) return
      const localDecoded = normalizeLink(decoded, baseDir, { root })
      if (localDecoded && resolvesInBundle(root, graph, localDecoded)) {
        rewrites.push({ file, kind: 'path-field', field: where, from: rawVal, to: decoded })
        holder[key] = decoded
        return
      }
      const r = decoded.startsWith('/') ? null : rootRelativeFix(root, graph, decoded)
      if (!r) return
      rewrites.push({ file, kind: 'path-field', field: where, from: rawVal, to: r.replacement })
      holder[key] = r.replacement
      return
    }
    const local = normalizeLink(value, baseDir, { root })
    if (local && resolvesInBundle(root, graph, local)) return // 按文件目录已可解析
    const r = rootRelativeFix(root, graph, value)
    if (!r) return
    rewrites.push({ file, kind: 'path-field', field: where, from: rawVal, to: r.replacement })
    holder[key] = r.replacement
  }
  fix('resource', meta, 'resource')
  fix('computation', meta, 'computation')
  fix('superseded_by', meta, 'superseded_by')
  if (meta.executor && typeof meta.executor === 'object' && !Array.isArray(meta.executor)) fix('executor.resource', meta.executor, 'resource')
  if (meta.attester && typeof meta.attester === 'object' && !Array.isArray(meta.attester)) fix('attester.resource', meta.attester, 'resource')
  if (Array.isArray(meta.sources)) {
    meta.sources.forEach((s, i) => {
      if (s && typeof s === 'object' && !Array.isArray(s)) fix(`sources[${i}].resource`, s, 'resource')
    })
  } else if (meta.sources && typeof meta.sources === 'object') {
    // v0.2 单值 sources 是映射而非列表（单值按单元素列表语义，迁移不改容器形态）
    fix('sources.resource', meta.sources, 'resource')
  }
  return rewrites
}

/** 原样保留 frontmatter 文本，只替换正文。 */
function replaceBodyKeepFrontmatter(rawText, newBody) {
  const lines = String(rawText).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return newBody
  const end = lines.indexOf('---', 1)
  if (end < 0) return newBody
  const head = lines.slice(0, end + 1).join('\n')
  return `${head}\n${newBody}`
}

/**
 * @param {string} root
 * @param {{ apply?: boolean, to?: string }} [opts]
 * @returns {Promise<object>} 迁移报告
 */
export async function migrateBundle(root, opts = {}) {
  if (opts.apply === true) return withWriteLock(root, () => migrateBundleLocked(root, opts))
  return migrateBundleLocked(root, opts)
}

async function migrateBundleLocked(root, opts = {}) {
  const apply = opts.apply === true
  const to = String(opts.to || OKF_VERSION)
  const targetV = parseOkfVersion(to)
  if (!targetV) return { ok: false, error: t(`不支持的 OKF 目标版本: ${to}`, `Unsupported OKF target version: ${to}`) }

  const from = await readOkfVersion(root)
  const fromV = parseOkfVersion(from)
  if (fromV && (fromV[0] > targetV[0] || (fromV[0] === targetV[0] && fromV[1] > targetV[1]))) {
    return {
      ok: false,
      root,
      from,
      to,
      error: t(
        `bundle 声明 OKF v${from}，高于目标 v${to}；不执行降级迁移`,
        `bundle declares OKF v${from}, newer than target v${to}; refusing to downgrade`,
      ),
    }
  }

  const graph = await buildGraph(root)
  const rewrites = []
  const writes = new Map() // file（绝对路径）→ 新内容

  for (const [id, concept] of graph.nodes) {
    const file = `${id}.md`
    const baseDirRaw = dirname(id).replace(/\\/g, '/')
    const baseDir = baseDirRaw === '.' ? '' : baseDirRaw
    const rawText = await readFile(join(root, file), 'utf8')
    const { meta, body, hasFM } = splitFrontmatter(rawText)
    if (!hasFM) continue
    const nextMeta = JSON.parse(JSON.stringify(meta))
    const pathFixes = rewritePathFields(root, graph, nextMeta, baseDir, file)
    const bodyRes = rewriteBodyLinks(root, graph, body, baseDir)
    const linkFixes = bodyRes.rewrites.map((r) => ({ ...r, file }))
    rewrites.push(...pathFixes, ...linkFixes)
    if (!pathFixes.length && !linkFixes.length) continue
    const nextText = pathFixes.length
      ? serializeDoc({ meta: nextMeta, body: bodyRes.body })
      : replaceBodyKeepFrontmatter(rawText, bodyRes.body)
    writes.set(join(root, file), nextText)
  }

  // log.md 不得有 frontmatter（v0.3 §9）；迁移时剥离
  let logFrontmatterRemoved = false
  const logPath = join(root, 'log.md')
  if (existsSync(logPath)) {
    const raw = await readFile(logPath, 'utf8')
    const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
    if (lines[0]?.trim() === '---') {
      const end = lines.indexOf('---', 1)
      if (end > 0) {
        logFrontmatterRemoved = true
        writes.set(logPath, lines.slice(end + 1).join('\n').replace(/^\n+/, ''))
      }
    }
  }

  // 信任层级降级（只报告，不改数据）
  const trustDowngrades = []
  for (const [id, concept] of graph.nodes) {
    const before = legacyTrustTier(concept.meta)
    const after = trustTier(concept.meta)
    if (before !== after) trustDowngrades.push({ id, from: before, to: after })
  }

  const indexExists = existsSync(join(root, 'index.md'))
  const upgradeVersion = from !== to
  const needsWrite = upgradeVersion || rewrites.length > 0 || logFrontmatterRemoved || !indexExists

  let validation
  if (apply && needsWrite) {
    for (const [abs, content] of writes) await atomicWriteFile(abs, content)
    await updateIndex(root, { okfVersion: to, forceOkfVersion: true })
    const parts = []
    if (upgradeVersion) parts.push(`okf_version ${from || '(none)'} → ${to}`)
    if (rewrites.length) parts.push(`${rewrites.length} path rewrite(s)`)
    if (logFrontmatterRemoved) parts.push('removed log.md frontmatter')
    await appendLog(root, 'Migration', `Migrated to OKF v${to}${parts.length ? ` (${parts.join('; ')})` : ''}`)
    validation = await validateBundle(root)
  }

  return {
    ok: true,
    root,
    from,
    to,
    applied: apply,
    upgradeVersion,
    rootIndexExists: indexExists,
    rewrites,
    logFrontmatterRemoved,
    trustDowngrades,
    files: [...writes.keys()].map((p) => p.slice(root.length + 1).replace(/\\/g, '/')).sort(),
    needsWrite,
    validation,
  }
}

/** 迁移报告的文本形态（CLI 与各形态工具共用） */
export function formatMigrateReport(r) {
  if (!r) return ''
  if (r.ok === false) return `✗ ${r.error || t('迁移失败', 'Migration failed')}`
  const lines = []
  const from = r.from || t('未声明', '(none)')
  const status = r.applied ? t('已落盘', 'applied') : t('干跑', 'dry run')
  lines.push(t(`OKF 迁移（${status}）：v${from} → v${r.to}`, `OKF migration (${status}): v${from} → v${r.to}`))
  if (!r.needsWrite) {
    lines.push(t('已是目标版本，无需迁移 ✓', 'Already at the target version; nothing to migrate ✓'))
    return lines.join('\n')
  }
  if (r.rewrites.length) {
    lines.push(t(`- 路径改写：${r.rewrites.length} 处`, `- Path rewrites: ${r.rewrites.length}`))
    for (const w of r.rewrites.slice(0, 20)) {
      lines.push(`  · ${w.file}${w.field ? ` [${w.field}]` : ''}: \`${w.from}\` → \`${w.to}\``)
    }
    if (r.rewrites.length > 20) lines.push(t(`  · …共 ${r.rewrites.length} 处`, `  · …${r.rewrites.length} total`))
  }
  if (r.logFrontmatterRemoved) lines.push(t('- log.md：移除 frontmatter', '- log.md: remove frontmatter'))
  if (r.trustDowngrades.length) {
    lines.push(t(
      `- 信任层级降级：${r.trustDowngrades.length} 个概念（v0.3 只计当前验证事件；数据不修改）`,
      `- Trust tier downgrades: ${r.trustDowngrades.length} concept(s) (v0.3 counts current verification events only; data unchanged)`,
    ))
    for (const d of r.trustDowngrades.slice(0, 10)) lines.push(`  · ${d.id}: ${d.from} → ${d.to}`)
    if (r.trustDowngrades.length > 10) lines.push(t(`  · …共 ${r.trustDowngrades.length} 个`, `  · …${r.trustDowngrades.length} total`))
  }
  if (!r.applied) lines.push(t('（干跑未落盘；确认后加 apply: true / --apply）', '(dry run; nothing written. Re-run with apply: true / --apply after confirming)'))
  if (r.validation) {
    lines.push(r.validation.ok ? t('校验：OKF v0.3 合规 ✓', 'Validation: OKF v0.3 compliant ✓') : t('校验：仍不合规（见 wiki_validate）', 'Validation: still not compliant (see wiki_validate)'))
  }
  return lines.join('\n')
}
