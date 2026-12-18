/**
 * claude-wiki.mjs —— 组合 Claude Code 形态的工具表：14 个共享 wiki_* + 第 15 个 wiki_local。
 *
 * 14 个 wiki_* 的工具层（tools.mjs）由 scripts/sync-vendor.mjs 从 packages/mcp/lib 同步，
 * 与 DSH / Codex / MCP 同名同参同输出；适配只在 wiki_local 与注入通道。
 */

import { createWiki } from './tools.mjs'
import { createLocalWikiTool } from './local-wiki.mjs'
import { DEFAULTS, MCP_VERSION, PRODUCER } from './config.mjs'

/**
 * @param {{core:object, config?:object, version?:string, producer?:string, resolveWorkspace?:Function}} deps
 */
export function createClaudeWiki({
  core,
  config = {},
  version = MCP_VERSION,
  producer = PRODUCER,
  resolveWorkspace,
} = {}) {
  const wiki = createWiki({ core, config, version, producer })
  const local = createLocalWikiTool({
    core,
    version,
    producer,
    maxGetChars: DEFAULTS.maxGetChars,
    ...(resolveWorkspace ? { resolve: resolveWorkspace } : {}),
  })
  wiki.tools.set(local.name, local)
  return wiki
}
