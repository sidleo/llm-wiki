/**
 * config.mjs —— MiMo Code 插件配置面，与 DSH / Pi / MCP / Codex / Skill 使用同一注册表。
 *
 * 来源优先级：
 *   dataDir   = options.dataDir（plugin 的第二个元素）> WIKI_DATA_DIR > ~/.agents/wiki
 *   dataDirs  = WIKI_BUNDLES（名=路径，逗号分隔）∪ options.dataDirs
 * 命名 bundle 注册表默认读 ~/.agents/wiki-registry.json（WIKI_REGISTRY_FILE 可覆盖，由 core 读）。
 */

import { join } from 'node:path'
import { homedir } from 'node:os'

/** 插件版本（写入门控的 producer 版本；与 package.json 保持一致）。 */
export const MIMO_VERSION = '0.10.0'

/** 兼容从 MCP 工具层同步来的 tools.mjs 的导入名。 */
export const MCP_VERSION = MIMO_VERSION

/** 写入记录里的 producer 标识（区分形态）。 */
export const PRODUCER = 'mimo-wiki'

/** 与 DSH / MCP 同一套输出上限。 */
export const DEFAULTS = {
  dataDir: join(homedir(), '.agents', 'wiki'),
  maxGetChars: 40000,
  maxContextChars: 12000,
  cacheTtlMs: 30000,
}

/** `名=路径,名2=路径2` → dataDirs 对象（忽略无 = 的片段）。 */
function parseBundles(spec) {
  const out = {}
  for (const part of String(spec || '').split(',')) {
    const s = part.trim()
    if (!s) continue
    const i = s.indexOf('=')
    if (i > 0) out[s.slice(0, i).trim()] = s.slice(i + 1).trim()
  }
  return out
}

/** 生成 core 认得的 config（resolveBundleRoot / effectiveBundles 直接使用）。 */
export function buildConfig({ env = process.env, options = {} } = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const dataDir =
    (typeof opts.dataDir === 'string' && opts.dataDir) || env.WIKI_DATA_DIR || DEFAULTS.dataDir
  const dataDirs = { ...parseBundles(env.WIKI_BUNDLES) }
  if (opts.dataDirs && typeof opts.dataDirs === 'object') {
    for (const [name, dir] of Object.entries(opts.dataDirs)) {
      if (typeof dir === 'string' && dir) dataDirs[name] = dir
    }
  }
  return { dataDir, dataDirs }
}
