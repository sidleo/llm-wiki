/**
 * local-wiki.mjs —— 第 15 个工具 wiki_local：读写当前会话工作区的 `.llm-wiki/workspace/`。
 *
 * 工作区根严格取**当前会话**的 location.directory（`ctx.session.get({ sessionID })`）：
 * OpenCode V2 文档明确 `ctx.location.directory` 是「插件实例加载的位置」，一个插件实例
 * 可以看到其他位置的会话，不能拿它当会话工作区。工具调用的 sessionID 来自 ToolContext；
 * context hook 的 sessionID 来自 SessionContext 事件。
 *
 * 不向上查找 .llm-wiki，也不自动切换其他目录；会话/工作区无法定位时明确报错，不回退
 * 到插件实例目录（避免悄悄写错库）。根下的范围路径由 core.local-wiki 的
 * wikiDirectories(undefined) 决定（`.llm-wiki/workspace`，与 DSH / Pi / MiMo / Claude 一致）。
 */

import { DEFAULTS, OPENCODE_VERSION, PRODUCER } from './config.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

/**
 * 解析当前会话的工作区目录。
 * @param {object} ctx OpenCode V2 插件上下文
 * @param {string} sessionID 会话 ID（ToolContext.sessionID / SessionContext.sessionID）
 * @returns {Promise<string>} 会话的 location.directory（绝对路径）
 */
export async function resolveSessionDirectory(ctx, sessionID) {
  if (!ctx || !ctx.session || typeof ctx.session.get !== 'function') {
    throw new Error(
      t(
        '当前宿主不支持 ctx.session.get，无法定位会话工作区',
        'The host does not support ctx.session.get; cannot locate the session workspace',
      ),
    )
  }
  if (typeof sessionID !== 'string' || !sessionID) {
    throw new Error(
      t(
        '当前调用缺少 sessionID，无法定位会话工作区',
        'This call is missing sessionID; cannot locate the session workspace',
      ),
    )
  }
  let session
  try {
    session = await ctx.session.get({ sessionID })
  } catch (error) {
    throw new Error(
      t(
        `无法读取会话 ${sessionID} 的工作区：${error && error.message ? error.message : String(error)}`,
        `Cannot read the workspace of session ${sessionID}: ${error && error.message ? error.message : String(error)}`,
      ),
    )
  }
  const directory = session && session.location && session.location.directory
  if (typeof directory !== 'string' || !directory) {
    throw new Error(
      t(
        `会话 ${sessionID} 没有 location.directory，无法定位工作区`,
        `Session ${sessionID} has no location.directory; cannot locate the workspace`,
      ),
    )
  }
  return directory
}

/**
 * 构造 V2 直连工具 `wiki_local`。
 * 参数 schema 逐字沿用 core.LOCAL_WIKI_TOOL（不新增字段）；
 * 返回 V2 Tool.Result 形态 `{ content: string }`；任何失败转成可读的 `错误：…` 文本。
 */
export function createLocalWikiTool({
  core,
  ctx,
  version = OPENCODE_VERSION,
  producer = PRODUCER,
  maxGetChars = DEFAULTS.maxGetChars,
} = {}) {
  const def = (core && core.buildLocalWikiTool && core.buildLocalWikiTool()) || (core && core.LOCAL_WIKI_TOOL)
  if (!def || !def.parameters) {
    throw new Error(
      t(
        '当前 llm-wiki-core 没有 LOCAL_WIKI_TOOL：请运行 packages/opencode/scripts/sync-vendor.mjs',
        'The current llm-wiki-core has no LOCAL_WIKI_TOOL: run packages/opencode/scripts/sync-vendor.mjs',
      ),
    )
  }
  return {
    name: def.name,
    description: [
      def.description,
      t(
        '工作区根取自当前会话的 location.directory（ctx.session.get）→ <工作区>/.llm-wiki/workspace/；不向上查找，也不会改用其他目录；无法定位时报错。',
        'The workspace root comes from the current session\'s location.directory (ctx.session.get) → <workspace>/.llm-wiki/workspace/; it does not search upwards or switch to another directory, and reports an error if it cannot be located.',
      ),
    ].join('\n'),
    input: def.parameters,
    options: { codemode: false },
    async execute(input, context) {
      try {
        const root = await resolveSessionDirectory(ctx, context && context.sessionID)
        const args = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
        const text = await core.runLocalWiki(root, args, { producer, version })
        const clipped =
          typeof core.truncateByLine === 'function'
            ? core.truncateByLine(text, maxGetChars)
            : text.slice(0, maxGetChars)
        return { content: clipped }
      } catch (error) {
        return {
          content: t(
            `错误：${error && error.message ? error.message : String(error)}`,
            `Error: ${error && error.message ? error.message : String(error)}`,
          ),
        }
      }
    },
  }
}
