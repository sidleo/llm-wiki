/**
 * OKF v0.3 共享规则：版本常量、时间戳、单值列表、信任层级、生命周期、路径字段。
 *
 * 规范：https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md
 * 本模块无 I/O，供 core 的解析、校验、检索、写入与迁移共用。
 */

export const OKF_VERSION = '0.3'
export const OKF_SPEC_URL = 'https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md'

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/
const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

/** OKF §4.1：空值 / null / 空白串 / 空列表等价于缺省。 */
export function isEmptyValue(value) {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

/** 把字段值规范成列表：null/空串/未定义 → []；数组原样；单值 → 单元素列表。 */
export function asList(value) {
  if (isEmptyValue(value)) return []
  return Array.isArray(value) ? value : [value]
}

function isValidCalendarDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1) return false
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return d <= days[m - 1]
}

/**
 * 解析 OKF 时间戳。只接受 RFC 3339：
 * - date-only：按 UTC 当日 0 点
 * - date-time：必须带 Z 或 ±HH:MM 偏移
 * 日/月/时/分/秒/偏移都按日历与时区范围严格校验（2026-02-30 这类不存在的日期无效）。
 * 返回毫秒时间戳；无法解析返回 null。
 */
export function parseOkfTime(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  if (typeof value !== 'string') return null
  const s = value.trim()
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (dateOnly) {
    if (!isValidCalendarDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]))) return null
    const ms = Date.parse(s + 'T00:00:00Z')
    return Number.isNaN(ms) ? null : ms
  }
  const dateTime = DATE_TIME.exec(s)
  if (dateTime) {
    const [, y, mo, d, h, mi, sec, z, sign, oh, om] = dateTime
    if (!isValidCalendarDate(Number(y), Number(mo), Number(d))) return null
    if (Number(h) > 23 || Number(mi) > 59 || Number(sec) > 59) return null
    if (!z && (Number(oh) > 23 || Number(om) > 59)) return null
    const ms = Date.parse(s)
    return Number.isNaN(ms) ? null : ms
  }
  return null
}

/** 当前有效的验证事件（v0.3 §5.3）：by/at 齐全、at 可解析；有 generated 时要求 at >= generated.at。 */
export function currentVerifications(meta = {}) {
  const events = asList(meta && meta.verified)
  const hasGenerated = meta && !isEmptyValue(meta.generated)
  let generatedAt = null
  if (hasGenerated) {
    const generated = meta.generated
    if (typeof generated === 'object' && generated && generated.at !== undefined) {
      generatedAt = parseOkfTime(generated.at)
    }
    if (generatedAt === null) return [] // generated 存在但无法比较 → 保守视为没有当前验证
  }
  return events.filter((v) => {
    if (!v || typeof v !== 'object') return false
    if (v.by === undefined || v.by === null || String(v.by).trim() === '') return false
    const at = parseOkfTime(v.at)
    if (at === null) return false
    return generatedAt === null ? true : at >= generatedAt
  })
}

/** v0.3 信任层级：只按当前验证事件计算。 */
export function trustTier(meta = {}) {
  const events = currentVerifications(meta)
  if (!events.length) return 'unverified'
  return events.some((v) => String(v.by).startsWith('human:')) ? 'human-reviewed' : 'machine-confirmed'
}

/** v0.2 旧口径信任层级（迁移报告用）：所有带 by/at 的验证事件都算。 */
export function legacyTrustTier(meta = {}) {
  const events = asList(meta && meta.verified).filter(
    (v) => v && typeof v === 'object' && !isEmptyValue(v.by) && !isEmptyValue(v.at),
  )
  if (!events.length) return 'unverified'
  return events.some((v) => String(v.by).startsWith('human:')) ? 'human-reviewed' : 'machine-confirmed'
}

/** 生命周期状态：缺省 stable；返回值保留原始未知值（调用方决定如何警告）。 */
export function statusOf(meta = {}) {
  const s = meta && meta.status
  if (isEmptyValue(s)) return 'stable'
  return String(s)
}

export const OKF_STATUSES = ['draft', 'stable', 'deprecated']

/** 过滤「当前知识」时是否保留：deprecated 与未知 status 都不算当前；draft/stable/缺省保留。 */
export function isCurrentStatus(meta = {}) {
  const s = statusOf(meta)
  return s === 'draft' || s === 'stable'
}

export function isDeprecated(meta = {}) {
  return statusOf(meta) === 'deprecated'
}

/** 解析 "0.2" / "0.3" 等版本为 [major, minor]；无效返回 null。 */
export function parseOkfVersion(version) {
  if (version === undefined || version === null || version === '') return null
  const m = /^(\d+)\.(\d+)$/.exec(String(version).trim())
  return m ? [Number(m[1]), Number(m[2])] : null
}

/** v0.2 及更早，或未声明版本：允许 §6.2 的根相对回退。 */
export function isLegacyOkfVersion(version) {
  if (version === undefined || version === null || version === '') return true
  const v = parseOkfVersion(version)
  if (!v) return false
  return v[0] === 0 && v[1] <= 2
}

/** v0.3 的 path field 值列表（§6.2）：resource / sources[].resource / computation / executor.resource / attester.resource / superseded_by。 */
export function pathFieldValues(meta = {}) {
  const out = []
  if (!meta || typeof meta !== 'object') return out
  for (const field of ['resource', 'computation', 'superseded_by']) {
    if (typeof meta[field] === 'string' && !isEmptyValue(meta[field])) out.push({ field, value: meta[field] })
  }
  if (meta.executor && typeof meta.executor === 'object' && typeof meta.executor.resource === 'string' && !isEmptyValue(meta.executor.resource)) {
    out.push({ field: 'executor.resource', value: meta.executor.resource })
  }
  if (meta.attester && typeof meta.attester === 'object' && typeof meta.attester.resource === 'string' && !isEmptyValue(meta.attester.resource)) {
    out.push({ field: 'attester.resource', value: meta.attester.resource })
  }
  asList(meta.sources).forEach((s, i) => {
    if (s && typeof s === 'object' && typeof s.resource === 'string' && !isEmptyValue(s.resource)) {
      out.push({ field: `sources[${i}].resource`, value: s.resource })
    }
  })
  return out
}

/** 需要按 RFC 3339 检查的时间戳字段（§5）。 */
export function timestampFieldValues(meta = {}) {
  const out = []
  if (!meta || typeof meta !== 'object') return out
  if (meta.generated && typeof meta.generated === 'object' && !isEmptyValue(meta.generated.at)) {
    out.push({ field: 'generated.at', value: meta.generated.at })
  }
  asList(meta.verified).forEach((v, i) => {
    if (v && typeof v === 'object' && !isEmptyValue(v.at)) out.push({ field: `verified[${i}].at`, value: v.at })
  })
  if (!isEmptyValue(meta.stale_after)) out.push({ field: 'stale_after', value: meta.stale_after })
  asList(meta.sources).forEach((s, i) => {
    if (s && typeof s === 'object' && !isEmptyValue(s.last_modified)) {
      out.push({ field: `sources[${i}].last_modified`, value: s.last_modified })
    }
  })
  if (meta.usage_window && typeof meta.usage_window === 'object') {
    if (!isEmptyValue(meta.usage_window.from)) out.push({ field: 'usage_window.from', value: meta.usage_window.from })
    if (!isEmptyValue(meta.usage_window.to)) out.push({ field: 'usage_window.to', value: meta.usage_window.to })
  }
  return out
}

/** 是否带 URI scheme 或协议相对 URL（外部资源 / 非路径）。 */
export function hasUriScheme(value) {
  const s = String(value || '').trim()
  return URL_SCHEME.test(s) || s.startsWith('//')
}
