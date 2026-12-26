/**
 * core.mjs —— 加载 @sidleo3/llm-wiki-core。
 *
 * 优先同包 vendor-core（本地 marketplace / 插件缓存安装后自包含），回退仓库
 * packages/core（开发态直接运行）。与 DSH / Pi / MCP / Codex 的加载策略一致。
 */

import { access } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
let core = null

/** vendor 与开发态 core 都缺失时也要给出当前语言的报错；i18n 也按同一顺序回退。 */
async function missingCoreMessage() {
  for (const candidate of ['../vendor-core/lib/i18n.mjs', '../../core/lib/i18n.mjs']) {
    try {
      const { t } = await import(candidate)
      return t(
        'llm-wiki-core 未找到：请运行 packages/claude/scripts/sync-vendor.mjs',
        'llm-wiki-core not found: run packages/claude/scripts/sync-vendor.mjs',
      )
    } catch {
      // 换下一个候选路径
    }
  }
  return 'llm-wiki-core not found: run packages/claude/scripts/sync-vendor.mjs'
}

export async function loadCore() {
  if (core) return core
  const vendor = join(here, '..', 'vendor-core', 'index.mjs')
  try {
    await access(vendor)
    core = await import(vendor + '?t=' + Date.now())
    return core
  } catch {
    // vendor 缺失 → 回退开发态
  }
  const dev = join(here, '..', '..', 'core', 'index.mjs')
  try {
    await access(dev)
    core = await import(dev + '?t=' + Date.now())
    return core
  } catch {
    throw new Error(await missingCoreMessage())
  }
}
