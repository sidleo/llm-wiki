/**
 * plugin.mjs —— OpenCode V2 原生 server 插件适配层。
 *
 * 复用 MCP 形态的 14 个 wiki_* 工具实现（lib/tools.mjs 由 scripts/sync-vendor.mjs 从
 * packages/mcp/lib 同步，与 DSH / MCP / Claude 同名同参同输出），OpenCode 侧只做四件事：
 *   1) 通过同步的 `ctx.tool.transform(editor => editor.add(...))` 注册 15 个工具
 *      （14 wiki_* + wiki_local），参数直接用 V2 原生 JSON Schema，不再转 zod；
 *   2) 每个工具设 `options: { codemode: false }`，成为模型可直接调用的直连工具
 *      （不显式关闭时 OpenCode V2 默认让工具走 Code Mode 的代码内调用）；
 *   3) `ctx.session.hook("context", event => event.system.push({type:"text",text}))`
 *      在每个模型步骤（含工具续跑）的出站请求前注入恒定引导 + 当前 bundle/路径/目录 +
 *      APPEND_SYSTEM_PROMPT 规则 + 当前工作区上下文（core.buildLocalWikiContext）；
 *   4) wiki_local 从 ToolContext.sessionID 经 ctx.session.get 取会话的
 *      location.directory（不是插件实例的 ctx.location.directory），落 `.llm-wiki/workspace/`。
 *
 * 工具描述按 OpenCode 形态改写：去掉 MCP 专用的「何时用」前缀（恒定引导里已有同一段
 * 触发条件），并把「连接时经 instructions 下发」改成「每轮注入 system prompt」。
 * wiki_use 一律写共享注册表的全局默认（没有临时切换）。
 */

import { DEFAULTS, OPENCODE_VERSION, PRODUCER } from './config.mjs'
import { createWiki } from './tools.mjs'
import { createLocalWikiTool, resolveSessionDirectory } from './local-wiki.mjs'
import { buildSectionText, buildInjectedContext } from './instructions.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

/** 插件稳定 ID（Plugin.define 的 id，同时是 OpenCode 诊断/存储里的插件标识）。 */
export const PLUGIN_ID = 'opencode-wiki'

/** 只属于 MCP 形态的说法 → OpenCode 形态的说法。 */
const DESCRIPTION_REPLACEMENTS = [
  ['（行为规则，= 连接时经 instructions 下发的内容）', '（行为规则，= 每轮注入 system prompt 的内容）'],
  [
    '(behavioral rules = what is delivered via instructions at connect time)',
    '(behavioral rules = injected into the system prompt every turn)',
  ],
]

/**
 * 工具描述改写（与 MiMo 形态同样的两条）。
 * MCP 形态的读类工具前置了「何时用」触发段（MCP 没有保证注入通道）；
 * OpenCode 每次模型请求都会注入同一段「何时必须查库」，这里去掉重复前缀。
 */
export function adaptDescription(text) {
  let s = String(text || '')
  for (const prefix of ['【何时用】', '【When to use】']) {
    if (s.startsWith(prefix)) {
      const i = s.indexOf('\n')
      s = i >= 0 ? s.slice(i + 1) : ''
      break
    }
  }
  for (const [from, to] of DESCRIPTION_REPLACEMENTS) s = s.split(from).join(to)
  return s
}

/** 把工具层返回的 `{text}` 转成 V2 Tool.Result 的 `{content}`；异常也转成文本不抛出。 */
function toContent(result) {
  return { content: result && typeof result.text === 'string' ? result.text : String(result && result.text) }
}

/**
 * 构造 OpenCode V2 插件对象（与 Plugin.define 的返回同形：`{ id, setup }`）。
 * 测试可直接传入 mock ctx；index.mjs 传入真实 ctx 并调用 setup()。
 *
 * @param {{ctx:object, core:object, config?:object, version?:string, producer?:string}} deps
 * @returns {{id:string, setup:()=>Promise<void>, tools:object[], onContext:Function}}
 */
export function createOpenCodePlugin({
  ctx,
  core,
  config = {},
  version = OPENCODE_VERSION,
  producer = PRODUCER,
} = {}) {
  if (!ctx || !ctx.tool || typeof ctx.tool.transform !== 'function') {
    throw new Error(
      t(
        'OpenCode V2 插件上下文缺少 ctx.tool.transform',
        'OpenCode V2 plugin context is missing ctx.tool.transform',
      ),
    )
  }
  if (!ctx.session || typeof ctx.session.hook !== 'function') {
    throw new Error(
      t(
        'OpenCode V2 插件上下文缺少 ctx.session.hook',
        'OpenCode V2 plugin context is missing ctx.session.hook',
      ),
    )
  }

  const wiki = createWiki({ core, config, version, producer })
  const tools = []

  for (const def of wiki.tools.values()) {
    tools.push({
      name: def.name,
      description: adaptDescription(def.description),
      input: def.parameters,
      options: { codemode: false },
      async execute(input) {
        try {
          const args = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
          return toContent(await def.run(args))
        } catch (error) {
          return {
            content: t(
              `错误：${error && error.message ? error.message : String(error)}`,
              `Error: ${error && error.message ? error.message : String(error)}`,
            ),
          }
        }
      },
    })
  }

  // 第 15 个工具：当前会话工作区 Wiki
  tools.push(createLocalWikiTool({ core, ctx, version, producer }))

  /**
   * context hook 回调：每个模型步骤（含工具驱动的续跑）出站请求前调用。
   * 每次请求的 event.system 都是新的，必须每次都注入（理由见 instructions.mjs 头注释）；
   * 任何失败都静默降级，绝不向宿主抛出（最差只注入恒定层）。
   */
  async function onContext(event) {
    try {
      if (!event || !Array.isArray(event.system)) return
      let active = null
      try {
        active = await wiki.state.resolveActive()
      } catch {
        // 当前 bundle 无法解析时仍注入恒定层（并提示未能解析）
      }
      let workspaceRoot = ''
      try {
        workspaceRoot = await resolveSessionDirectory(ctx, event.sessionID)
      } catch {
        // 会话工作区无法定位时只注入全局上下文（不阻断本轮）
      }
      const text = await buildInjectedContext({
        core,
        active,
        workspaceRoot,
        maxChars: DEFAULTS.maxInjectedChars,
      })
      event.system.push({ type: 'text', text })
    } catch {
      try {
        if (event && Array.isArray(event.system)) event.system.push({ type: 'text', text: buildSectionText() })
      } catch {
        // 连 system 都不可写时放弃本轮注入，不影响模型调用
      }
    }
  }

  async function setup() {
    await ctx.tool.transform((editor) => {
      for (const tool of tools) editor.add(tool)
    })
    await ctx.session.hook('context', onContext)
  }

  return { id: PLUGIN_ID, setup, tools, onContext }
}
