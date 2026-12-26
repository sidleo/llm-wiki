/**
 * local-wiki.mjs —— 第 15 个工具 wiki_local：读写当前工作区的 `.llm-wiki/workspace/`。
 *
 * 工作区根（与 DSH 的会话工作区对齐，但 Claude Code 没有会话目录对象可用）：
 *   1. CLAUDE_PROJECT_DIR —— Claude Code 为插件 stdio MCP 服务注入的会话项目根；
 *      它就是 `claude` 启动时的目录（--worktree 时为 worktree）。
 *   2. 未设置时，用 MCP 服务进程的 cwd（要求是可用目录）。
 *   3. CLAUDE_PROJECT_DIR 已设置但不可用 → 明确报错，不回退 cwd（不悄悄写错库）。
 * 不向上查找 .llm-wiki，也不自动切换其他目录。根下的范围路径由 core.local-wiki 的
 * wikiDirectories(undefined) 决定（`.llm-wiki/workspace`，与 DSH / Pi / MiMo 的默认范围一致）。
 *
 * 局限：MCP 服务进程在会话开始时启动，看不到之后的 `/cd`、worktree 切换或 --add-dir
 * 目录；hook 注入的当前工作区上下文按 hook 事件的 cwd 生成。两者不同时，hook 会明确
 * 注入一条差异提示，README 也有说明。
 */

import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { DEFAULTS, MCP_VERSION, PRODUCER } from './config.mjs'
import { clipText } from './instructions.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

/** 只接受绝对路径且确实是目录的值；其他一律视为不可用（返回空串）。 */
function usableDirectory(value) {
  if (typeof value !== 'string') return ''
  const path = value.trim()
  if (!path || !isAbsolute(path)) return ''
  try {
    return statSync(path).isDirectory() ? path : ''
  } catch {
    return ''
  }
}

/**
 * 解析 wiki_local 的工作区根。
 * @param {{env?:Record<string,string|undefined>, cwd?:string}} opts
 * @returns {{root:string, source:'CLAUDE_PROJECT_DIR'|'cwd'}}
 */
export function resolveWorkspaceRoot({ env = process.env, cwd } = {}) {
  const configured = env.CLAUDE_PROJECT_DIR
  if (typeof configured === 'string' && configured.trim()) {
    const root = usableDirectory(configured)
    if (!root) {
      throw new Error(t(
        `CLAUDE_PROJECT_DIR 不是可用的目录：${configured}（不会回退到 cwd，请修复环境变量后重开会话）`,
        `CLAUDE_PROJECT_DIR is not a usable directory: ${configured} (will not fall back to cwd; fix the environment variable and restart the session)`,
      ))
    }
    return { root, source: 'CLAUDE_PROJECT_DIR' }
  }
  let current = ''
  try {
    current = cwd === undefined ? process.cwd() : cwd
  } catch {
    current = ''
  }
  const root = usableDirectory(current)
  if (!root) {
    throw new Error(t(
      `无法定位当前工作区：CLAUDE_PROJECT_DIR 未设置，MCP 服务进程的 cwd 也不可用（${current || '不可读'}）`,
      `Cannot locate the current workspace: CLAUDE_PROJECT_DIR is not set and the MCP server process cwd is unavailable (${current || 'unreadable'})`,
    ))
  }
  return { root, source: 'cwd' }
}

/**
 * 构造 wiki_local 工具（参数 schema 逐字沿用 core.LOCAL_WIKI_TOOL，不新增字段）。
 * 无法定位根目录时返回可读错误（与 wiki_* 工具的 `错误：…` 文案一致），不抛到协议层。
 */
export function createLocalWikiTool({
  core,
  version = MCP_VERSION,
  producer = PRODUCER,
  maxGetChars = DEFAULTS.maxGetChars,
  resolve = resolveWorkspaceRoot,
} = {}) {
  const def = core && (core.buildLocalWikiTool?.() || core.LOCAL_WIKI_TOOL)
  if (!def || !def.parameters) {
    throw new Error(t(
      '当前 llm-wiki-core 没有 LOCAL_WIKI_TOOL：请运行 packages/claude/scripts/sync-vendor.mjs',
      'The current llm-wiki-core has no LOCAL_WIKI_TOOL: run packages/claude/scripts/sync-vendor.mjs',
    ))
  }
  return {
    name: def.name,
    description: [
      def.description,
      t(
        '工作区根取自 CLAUDE_PROJECT_DIR（Claude Code 为插件 stdio MCP 服务注入）；未设置时取 MCP 服务进程的 cwd。',
        'The workspace root comes from CLAUDE_PROJECT_DIR (injected by Claude Code for the plugin\'s stdio MCP server); when unset, the MCP server process cwd is used.',
      ),
      t(
        '读写工作区根下的 .llm-wiki/workspace/；不向上查找，也不会改用其他目录；无法定位时报错。',
        'Reads and writes .llm-wiki/workspace/ under the workspace root; never searches upward and never switches to another directory; reports an error when it cannot be located.',
      ),
    ].join('\n'),
    parameters: def.parameters,
    async run(args = {}) {
      try {
        const { root } = resolve()
        const text = await core.runLocalWiki(root, args, { producer, version })
        return {
          text: clipText(
            text,
            maxGetChars,
            t(
              '…（输出超限截断；用 wiki_local list / search 缩小范围）',
              '…(output truncated due to length limit; use wiki_local list / search to narrow the scope)',
            ),
          ),
        }
      } catch (error) {
        return {
          text: t('错误：', 'Error: ') + (error && error.message ? error.message : String(error)),
        }
      }
    },
  }
}
