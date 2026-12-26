/**
 * i18n.mjs —— 运行时语言判定与中英双语文案选择。
 *
 * 只识别中文与英文：中文环境用中文，其余环境统一英文兜底。
 * 语言判定顺序：进程内显式设置（如 DSH 客户端上报）→ WIKI_LANG → 终端 locale →
 * Intl 运行时 locale → 英文。
 *
 * 进程内显式设置放在 globalThis 上：各形态的 vendor-core 可能是不同的模块实例，
 * DSH 会以带查询串的 URL 重新 import；共享同一个 Symbol 才能让一次 setLocale
 * 对所有副本生效。环境变量与系统 locale 每次调用时重新读取，便于测试与宿主切换。
 */

const STATE = Symbol.for('@sidleo3/llm-wiki.i18n')

/** 把 BCP 47 / POSIX locale 归一化为 zh 或 en；无法判断时返回 undefined。 */
export function normalizeLocale(value) {
  if (!value) return undefined
  const raw = String(value).trim().toLowerCase()
  if (!raw) return undefined
  if (raw === 'zh' || raw.startsWith('zh-') || raw.startsWith('zh_') || raw.startsWith('zh.')) return 'zh'
  if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_') || raw.startsWith('en.')) return 'en'
  if (/^(c|posix)(\.|$)/.test(raw)) return undefined
  return 'en'
}

/** 从环境变量或 Intl 读取当前语言。 */
export function localeFromEnv(env = process.env) {
  const explicit = env.WIKI_LANG
  if (explicit && String(explicit).toLowerCase() !== 'auto') {
    const normalized = normalizeLocale(explicit)
    if (normalized) return normalized
  }
  const envLocale = env.LC_ALL || env.LC_MESSAGES || env.LANG
  if (envLocale) {
    const normalized = normalizeLocale(envLocale)
    if (normalized) return normalized
  }
  try {
    const intl = Intl.DateTimeFormat().resolvedOptions().locale
    const normalized = normalizeLocale(intl)
    if (normalized) return normalized
  } catch {
    // Intl 不可用时走英文兜底
  }
  return 'en'
}

/** 显式覆盖语言；传 null / undefined / 'auto' 清除覆盖，重新跟随环境。 */
export function setLocale(value) {
  const state = (globalThis[STATE] ||= { override: null })
  if (value == null || value === '' || String(value).toLowerCase() === 'auto') {
    state.override = null
  } else {
    state.override = normalizeLocale(value) || 'en'
  }
  return getLocale()
}

/** 当前生效语言：zh 或 en。 */
export function getLocale() {
  const state = globalThis[STATE]
  if (state && state.override) return state.override
  return localeFromEnv()
}

/** 选择中英两段文案；两个参数都已经是求值后的字符串。 */
export function t(zh, en) {
  return getLocale() === 'zh' ? zh : en
}
