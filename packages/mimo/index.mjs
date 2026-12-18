/**
 * @sidleo3/mimo-wiki —— MiMo Code server 插件入口。
 *
 * MiMo Code 的插件默认导出 `{ id, server }`，`server(input, options)` 返回 Hooks：
 * `tool` 注册 14 个 wiki_* 工具，`experimental.chat.system.transform` 在每次 LLM 调用前
 * 注入「恒定引导 + 当前 bundle / 目录 / APPEND_SYSTEM_PROMPT.md 规则」。
 *
 * CLI（Bun，0.1.16+）由宿主提供 `@mimo-ai/plugin` 虚拟模块；桌面端（Node 引擎）没有宿主 SDK，
 * 从本包 dependencies 里的 `@mimo-ai/plugin` 解析，且只加载 engine-config 目录内配置声明的插件
 * （见 README「桌面端」一节）。
 */

import { tool } from "@mimo-ai/plugin";
import { createMimoPlugin } from "./lib/plugin.mjs";

export default {
  id: "mimo-wiki",
  server: (input, options) => createMimoPlugin({ tool, input, options }),
};
