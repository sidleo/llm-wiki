/**
 * @sidleo3/opencode-wiki —— OpenCode V2 原生 server 插件入口。
 *
 * 默认导出 `Plugin.define({ id, setup(ctx) })`（官方 V2 server plugin 契约）：
 *   - `ctx.tool.transform` 注册 14 个 wiki_* + wiki_local（直连工具，JSON Schema 参数）；
 *   - `ctx.session.hook("context", ...)` 每次模型请求前注入恒定引导 + 当前 bundle/目录/
 *     APPEND_SYSTEM_PROMPT 规则 + 当前工作区上下文；
 *   - `wiki_local` 用会话的 location.directory，落 `<工作区>/.llm-wiki/workspace/`。
 *
 * 加载方式：OpenCode 配置 `plugins` 列表（本地目录或 npm 包），见 README。
 */

import { Plugin } from "@opencode/plugin";
import { buildConfig, OPENCODE_VERSION, PRODUCER } from "./lib/config.mjs";
import { loadCore } from "./lib/core.mjs";
import { PLUGIN_ID, createOpenCodePlugin } from "./lib/plugin.mjs";

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const core = await loadCore();
    const config = buildConfig({ env: process.env, options: ctx.options || {} });
    const plugin = createOpenCodePlugin({
      ctx,
      core,
      config,
      version: OPENCODE_VERSION,
      producer: PRODUCER,
    });
    await plugin.setup();
  },
});
