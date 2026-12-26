/** 轻量 DSH 客户端 locale 服务桩：按 DSH 的 zh/en 字典与参数插值契约工作。 */
export function makeLocaleService(initial = 'zh') {
  const dictionaries = new Map()
  const listeners = new Set()
  const state = { active: initial, revision: 1 }

  const service = {
    register(ns, dicts) {
      dictionaries.set(ns, dicts)
      return () => dictionaries.delete(ns)
    },
    bind(ns) {
      return (key, params = {}) => {
        const dicts = dictionaries.get(ns) || {}
        const dict = state.active.startsWith('zh') ? dicts.zh : dicts.en
        const picked = (dict && dict[key]) ?? (dicts.en && dicts.en[key]) ?? key
        return String(picked).replace(/\{(\w+)\}/g, (_, name) => (
          params[name] === undefined || params[name] === null ? '' : String(params[name])
        ))
      }
    },
    getSnapshot() {
      return { ...state }
    },
    getLocale() {
      return { ...state }
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    setLocale(next) {
      state.active = next
      state.revision++
      for (const fn of [...listeners]) fn()
    },
  }
  return service
}
