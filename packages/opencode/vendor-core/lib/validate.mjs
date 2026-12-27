/**
 * wiki_validate —— OKF v0.3 合规校验。
 *
 * 判据（§11.1）：
 * 1. bundle 内每个 .md 文件的 frontmatter 块（若有）可解析为 YAML mapping
 * 2. 保留文件 index.md / log.md 符合 §8 / §9
 *
 * 概念识别（§3.2）：有 frontmatter 且 type 非空的 .md 才是 concept；
 * 无 frontmatter 或无 type 的 .md 跳过（只 warn）。AGENTS.md / APPEND_SYSTEM_PROMPT.md
 * 等是本项目声明的扩展文件，同样不算 concept。
 *
 * 不因缺可选字段 / 未知 type / 未知键 / 断链 / 缺 index 判失败（只 warn）。
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scanMarkdownPaths, readConcept, readOkfVersion } from './bundle.mjs'
import { splitFrontmatter } from './doc.mjs'
import { asList, parseOkfTime, timestampFieldValues, OKF_STATUSES, OKF_VERSION, isEmptyValue, statusOf } from './okf.mjs'
import { t } from './i18n.mjs'

/**
 * @param {string} root bundle 根
 * @returns {Promise<{ok:boolean, errors:string[], warnings:string[], okfVersion:string|null}>}
 */
export async function validateBundle(root) {
  const errors = []
  const warnings = []
  const declared = await readOkfVersion(root)
  if (declared && declared !== OKF_VERSION) {
    warnings.push(t(
      `bundle 声明 OKF v${declared}，当前目标为 v${OKF_VERSION}；可运行 wiki migrate 迁移（干跑：不加 --apply）`,
      `bundle declares OKF v${declared}, current target is v${OKF_VERSION}; run wiki migrate to upgrade (dry run unless --apply)`,
    ))
  }

  // 1. 非保留 .md 文件：概念 / 非概念
  const paths = await scanMarkdownPaths(root)
  for (const relPath of paths) {
    const id = relPath.endsWith('.md') ? relPath.slice(0, -3) : relPath
    let text
    try {
      text = await readFile(join(root, relPath), 'utf8')
    } catch {
      errors.push(t(`${relPath}: 无法读取`, `${relPath}: unable to read`))
      continue
    }
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
    const opens = lines[0]?.trim() === '---'
    const close = opens ? lines.indexOf('---', 1) : -1
    if (opens && close < 0) {
      errors.push(t(`${relPath}: frontmatter 以 --- 开头但缺少结束的 ---`, `${relPath}: frontmatter starts with --- but has no closing ---`))
      continue
    }
    if (!opens) {
      warnings.push(t(`${relPath}: 无 frontmatter，不作为 concept（OKF v0.3 §3.2 跳过）`, `${relPath}: no frontmatter; skipped as a non-concept (OKF v0.3 §3.2)`))
      continue
    }
    const concept = await readConcept(root, id)
    if (!concept) {
      errors.push(t(`${relPath}: 无法解析`, `${relPath}: unable to parse`))
      continue
    }
    const { meta } = concept
    if (!concept.type) {
      warnings.push(t(
        `${relPath}: frontmatter 没有非空 type，不作为 concept（OKF v0.3 §3.2 跳过）`,
        `${relPath}: frontmatter has no non-empty type; skipped as a non-concept (OKF v0.3 §3.2)`,
      ))
      continue
    }
    checkConceptMeta(relPath, meta, warnings)
  }

  // 2. 保留文件 index.md / log.md
  await checkReservedFiles(root, errors, warnings)

  return { ok: errors.length === 0, errors, warnings, okfVersion: declared }
}

function checkConceptMeta(relPath, meta, warnings) {
  // 信任家族
  if (!isEmptyValue(meta.generated)) {
    if (typeof meta.generated !== 'object' || Array.isArray(meta.generated)) {
      warnings.push(t(`${relPath}: generated 应为 {by, at} 映射`, `${relPath}: generated should be a {by, at} mapping`))
    } else {
      if (isEmptyValue(meta.generated.by)) {
        warnings.push(t(`${relPath}: generated 缺少 by 字段`, `${relPath}: generated is missing the by field`))
      }
      if (isEmptyValue(meta.generated.at)) {
        warnings.push(t(`${relPath}: generated 缺少 at 字段`, `${relPath}: generated is missing the at field`))
      }
    }
  }
  for (const event of asList(meta.verified)) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || isEmptyValue(event.by) || isEmptyValue(event.at)) {
      warnings.push(t(
        `${relPath}: verified 条目缺少 by/at，消费者会忽略该条`,
        `${relPath}: a verified entry is missing by/at; consumers ignore that entry`,
      ))
    }
  }
  // 时间戳格式（§5）：只接受 RFC 3339 date-time（带偏移）或 date-only
  for (const { field, value } of timestampFieldValues(meta)) {
    if (isEmptyValue(value)) continue
    if (parseOkfTime(value) === null) {
      warnings.push(t(
        `${relPath}: ${field} 不是合法 RFC 3339 时间戳（${String(value)}）`,
        `${relPath}: ${field} is not a valid RFC 3339 timestamp (${String(value)})`,
      ))
    }
  }
  // 生命周期
  if (!isEmptyValue(meta.status)) {
    const st = String(meta.status)
    if (!OKF_STATUSES.includes(st)) {
      warnings.push(t(
        `${relPath}: 未知 status「${st}」不算 stable（按非当前知识处理）`,
        `${relPath}: unknown status "${st}" is not stable (treated as not current)`,
      ))
    }
  }
  if (!isEmptyValue(meta.superseded_by)) {
    if (typeof meta.superseded_by !== 'string') {
      warnings.push(t(`${relPath}: superseded_by 应为单个路径字符串`, `${relPath}: superseded_by should be one path string`))
    } else if (statusOf(meta) !== 'deprecated') {
      warnings.push(t(
        `${relPath}: superseded_by 只在 status: deprecated 时有意义`,
        `${relPath}: superseded_by has meaning only with status: deprecated`,
      ))
    }
  }
  // sources 条目缺 resource 会被消费者忽略
  asList(meta.sources).forEach((s, i) => {
    if (!s || typeof s !== 'object' || Array.isArray(s) || isEmptyValue(s.resource)) {
      warnings.push(t(
        `${relPath}: sources[${i}] 缺少必填 resource，消费者会忽略该条`,
        `${relPath}: sources[${i}] is missing the required resource; consumers ignore that entry`,
      ))
    }
  })
}

async function checkReservedFiles(root, errors, warnings) {
  const dirs = await collectDirs(root)
  for (const d of dirs) {
    const rel = d ? d + '/' : ''
    // index.md：子目录不得有 frontmatter；根的可带 bundle 元数据（§8.1）
    const indexPath = join(root, rel + 'index.md')
    const idx = await readTextFile(indexPath)
    if (idx.exists) {
      const startsFM = idx.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')[0]?.trim() === '---'
      if (rel !== '' && startsFM) {
        errors.push(t(
          `${rel}index.md: 非根目录 index.md 不应含 frontmatter`,
          `${rel}index.md: a non-root index.md must not contain frontmatter`,
        ))
      } else if (rel === '' && startsFM) {
        const { meta, hasFM } = splitFrontmatter(idx.text)
        if (!hasFM) {
          errors.push(t('index.md: frontmatter 缺少结束的 ---', 'index.md: frontmatter has no closing ---'))
        } else if (isEmptyValue(meta.okf_version)) {
          warnings.push(t('index.md: 根索引未声明 okf_version（建议写 "0.3"）', 'index.md: root index does not declare okf_version (write "0.3")'))
        }
      } else if (rel === '') {
        warnings.push(t('index.md: 根索引未声明 okf_version（建议写 "0.3"）', 'index.md: root index does not declare okf_version (write "0.3")'))
      }
    }
    // log.md：不得有 frontmatter；日期标题建议 ISO YYYY-MM-DD（§9）
    const logPath = join(root, rel + 'log.md')
    const log = await readTextFile(logPath)
    if (log.exists) {
      const logLines = log.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
      if (logLines[0]?.trim() === '---') {
        errors.push(t(`${rel}log.md: log.md 不应含 frontmatter（OKF v0.3 §9）`, `${rel}log.md: log.md must not contain frontmatter (OKF v0.3 §9)`))
      }
      for (const line of logLines) {
        const m = /^##\s+(.+?)\s*$/.exec(line)
        if (m && (!/^\d{4}-\d{2}-\d{2}$/.test(m[1]) || parseOkfTime(m[1]) === null)) {
          warnings.push(t(
            `${rel}log.md: 日期标题「${m[1]}」不是 ISO 8601 YYYY-MM-DD`,
            `${rel}log.md: date heading "${m[1]}" is not ISO 8601 YYYY-MM-DD`,
          ))
          break
        }
      }
    }
  }
}

async function readTextFile(p) {
  try {
    return { exists: true, text: await readFile(p, 'utf8') }
  } catch {
    return { exists: false, text: '' }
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
