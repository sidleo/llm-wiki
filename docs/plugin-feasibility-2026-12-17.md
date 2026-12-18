# Claude Code / OpenCode / WorkBuddy / Trae CN 插件形态可行性

日期：2026-12-17。目标：判断这些本机已安装的 agent 能否新增 llm-wiki 插件形态，以及能否对齐 DSH（14 个 `wiki_*` 工具、每轮恒定引导 + 当前 bundle/目录/APPEND 注入、当前工作区 Wiki）。

依据：官方文档、官方 SDK 类型/源码；同时只读检查了本机版本和配置。

> **阅读提示**：前面的调研/建议是实施前的判断（当时未安装或运行测试），保留作决策背景；实际落地、最新版本与本机环境见文末「实施结果」。两者冲突时以文末为准。

## 结论速览

| Agent | 插件体系 | 对齐 DSH 的可行性 | 结论 |
|---|---|---|---|
| Claude Code / Claude | Claude Code plugin：`.claude-plugin/plugin.json` + skills / hooks / MCP / agents / commands | 高：MCP 工具 + SessionStart/UserPromptSubmit `additionalContext`；无 system prompt 注入 | **推荐做**，约 1–2 人日 |
| OpenCode | V2 原生 server plugin；V1 插件 API 与 V2 不兼容 | 高：V2 `context` hook 可每步注入、原生 JSON Schema 工具、会话级目录；本机 1.18.15 是 V1 | **推荐做 V2**；需先升级本机或加 V1 入口，约 1–2 人日（V2） |
| WorkBuddy / WorkBuddy AI | 本地插件包（Skills / MCP / CLI）+ 官方插件市场 | 低到中：可做 MCP + Skill 插件，但本地第三方插件规范没有 hooks/agents；动态每轮注入未确认 | 先做最小探针或接受降级 |
| Trae CN | `.trae-plugin`（Skills / MCP）；另有宿主级 hooks 与 rules | 中：MCP + skills 可打插件，每轮注入需单独装 host hooks（不在插件清单里） | 可做适配形态，但不是单一插件全量对齐；约 2–4 人日 |

## Claude Code / Claude

### 确认的能力

- Claude Code 支持插件：插件根 `.claude-plugin/plugin.json`，插件可包含 `skills/`、`commands/`、`agents/`、`hooks/`、`.mcp.json`、`.lsp.json`；可通过 marketplace 或目录安装，开发期有 `--plugin-dir`。([插件概览](https://code.claude.com/docs/en/plugins/overview)、[插件组件](https://code.claude.com/docs/en/plugins/components)、[marketplace](https://code.claude.com/docs/en/plugins/marketplace-reference))
- 插件可附带本地 stdio MCP server，随插件启动；MCP 工具可调用，但工具名带 `mcp__plugin_<plugin>_<server>__<tool>` 前缀。默认 tool search 可能延迟加载工具定义，必要时用 `alwaysLoad: true` 或 `_meta."anthropic/alwaysLoad": true`。([MCP](https://code.claude.com/docs/en/mcp#scale-with-mcp-tool-search))
- `SessionStart` 与 `UserPromptSubmit` hook 都支持 `hookSpecificOutput.hookEventName` + `additionalContext`；注入是 system-reminder，不是 system prompt；单条 `additionalContext` 上限 10,000 字符，超限会落盘并只给预览。([Hooks](https://code.claude.com/docs/en/hooks#add-context-for-claude))
- hook stdin 有 `cwd`、`session_id` 等；`CLAUDE_PROJECT_DIR` 环境变量指向会话起始项目目录。([Hooks input](https://code.claude.com/docs/en/hooks#common-input-fields))
- 本机已装 Claude Code 2.1.326，`claude plugin --help` 确认有 install/list/marketplace/validate/enable/disable/update 等子命令；本机已安装的 `oh-my-claudecode` 插件里可直接看到 `SessionStart`/`UserPromptSubmit` 和 `hookSpecificOutput.additionalContext` 的用法。
- Claude Desktop（Claude app）也支持 plugins、Skills 和本地 MCP，但 **Chat 会话只加载 skills、commands、远程 connectors**，忽略本地 stdio MCP/hooks/agents；Cowork 本机任务和 Code tab 才能使用本地 hooks/MCP；完整本地体验落在 Claude Code 或 Claude Desktop 的 Code tab。([平台支持](https://claude.com/docs/plugins/platform-support)、[Desktop](https://code.claude.com/docs/en/desktop))

### 对 llm-wiki 的形态

推荐做成 **Claude Code 插件**：`skills/llm-wiki/` + `.mcp.json`（复用现有 MCP server 提供 14 个 `wiki_*`）+ `hooks/hooks.json`（复用 Codex 适配的注入脚本）+ 新增 `wiki_local`。恒定引导/当前库/目录/APPEND/工作区提示由 SessionStart/UserPromptSubmit hook 注入；工具从 MCP 暴露。工作区根可由 `cwd` 定位，`CLAUDE_PROJECT_DIR` 可作会话项目根补充。

差距：没有 DSH 的 system-prompt section 注入（只是 system-reminder）；工具名带前缀且可能被 tool search 延迟；`additionalContext` 有 10k 限制；工作区 `wiki_local` 需要新增（现有 MCP 没有），多根/动态 cwd 需实测。估约 1–2 人日，风险中低。**Claude Desktop Chat** 访问不了本地 `.llm-wiki`，只能走远程 MCP + skill；本地完整能力只应在 Claude Code / Desktop Code tab 宣称。

## OpenCode

### 确认的能力

- 截至 2026-12-17，OpenCode 官方主线已是 V2：插件包 `@opencode/plugin@2.6.0`，`plugins` 配置；V1 的 `@opencode-ai/plugin` 最新 1.19.6。V2 入口是默认导出的 `Plugin.define({id, setup(ctx)})`；V1 是 JS/TS 异步函数。两代 API 不兼容。([插件配置](https://opencode.ai/docs/plugins/)、[迁移 V1](https://opencode.ai/docs/build/plugins/migrate-v1/))
- V2 每步注入：`ctx.session.hook("context", e => e.system.push({type:"text", text:"..."}))`，在每次 agent 模型步骤（含工具续跑）前执行；同时有 `ctx.tool.transform`、`ctx.tool.hook("execute.before/after")`、`ctx.event.subscribe` 等。([V2 server plugins](https://opencode.ai/docs/build/plugins/server/))
- V2 工具参数用 JSON Schema，工具默认进入 Code Mode；传 `options: { codemode: false }` 才是直连工具。V2 插件级目录是 `ctx.location.directory`，但会话位置应 `ctx.session.get({ sessionID })` 取 `location.directory`。([V2 server plugins](https://opencode.ai/docs/build/plugins/server/))
- V1 的 `experimental.chat.system.transform(input, output)` 可原地修改 `output.system: string[]`，工具用 Zod raw shape；本机 `~/.opencode/node_modules/@opencode-ai/plugin` 的类型里确认有 `tool`、`chat.message`、`tool.execute.before/after` 等 hook。([V1 类型](https://unpkg.com/@opencode-ai/plugin@1.18.15/dist/index.d.ts))
- OpenCode 支持本地 stdio 和 remote Streamable HTTP MCP；skills/agents/commands 放 `.opencode/{skills,agents,commands}/`，V2 也支持随插件分发。([MCP](https://opencode.ai/docs/mcp-servers/))

### 本机版本问题

评估时本机 `OpenCode.app` 1.18.15 内置 server 也是 1.18.15，`~/.opencode` SDK 为 1.18.15（`~/.config/opencode` 为 1.15.6），是 **V1**；V2 插件不能直接在这版加载。实施时已把 OpenCode.app 升级到 2.6.0（SHA256 校验通过）；官方双兼容入口只保证 V1 ≥ 1.18.29，因此最终只按 V2 落地。

### 对 llm-wiki 的形态

推荐做 **OpenCode V2 原生 server plugin**：复用现有 14 个 `wiki_*` 的 JSON Schema 和 core（比 MiMo 的 Zod 转换更省），加 `wiki_local`（共 15 个）；用 `context` hook 注入恒定引导/当前 bundle/目录/APPEND/工作区提示；`wiki_local` 用会话 `location.directory`；`wiki_use` 继续写共享注册表。估 1–2 人日（V2），另 0.5–1 人日 V1 兼容。风险：V2 2.6.0 刚在 12-17 发布、未实测；V1/V2 分叉；每步注入动态 rule 的 token 与缓存成本需评估。

## WorkBuddy / WorkBuddy AI

### 确认的能力

- WorkBuddy（CN 5.13.1）与 WorkBuddy AI（5.9.4）同一代码线/引擎；AI 版本落后。CN 5.12.0（2026-11-23）起有统一插件市场。([WorkBuddy 更新日志](https://www.workbuddy.cn/docs/workbuddy/Changelog)、[WorkBuddy AI](https://www.workbuddy.ai/docs/workbuddy/Overview))
- 官方「插件系统」文档列 Skill/MCP/Hook/Agent/Rule 类型，并支持添加第三方插件市场。([插件系统](https://www.workbuddy.cn/docs/workbuddy/Plugins))
- 但本机 5.13.1 内置的 **plugin-creator** 明确规定：本地插件按 Agent Plugins 1.0.0 + `ai.workbuddy` 扩展，清单在 `.codebuddy-plugin/plugin.json`，只有三类组件：**Skills、连接器（MCP）、CLI（`ai.workbuddy/cli.json`）**，不含 hooks/agents/commands。安装目录 `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/<插件名>/`（缺省 `~/.workbuddy`）。本机 5.13.1 的 plugin-creator 文件确实只有 skill/connector/CLI 的生成与校验逻辑。
- MCP 支持本地 stdio 和远程 HTTPS；桌面级配置 `~/.workbuddy/mcp.json`，项目级 `<项目>/.workbuddy/mcp.json`；工具通过 MCP 提供。([MCP Guide](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide))
- 项目指令可进入模型上下文；代码开发项目支持 `.codebuddy/rules/*.md`、`AGENTS.md`、`CODEBUDDY.md`，可静态放 Wiki 规范。([项目](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project))
- 本机 WorkBuddy 内置官方插件确实带 hooks（如 `SessionStart`），`~/.workbuddy` 下能看到 `.codebuddy-plugin/plugin.json` 含 `hooks`/`agents` 的官方包；**第三方本地插件是否能安装 hooks 未证实**。WorkBuddy Code CLI 的 [hooks 文档](https://www.workbuddy.cn/docs/cli/hooks) 和 [插件参考](https://www.workbuddy.cn/docs/cli/plugins-reference) 有 `SessionStart`/`UserPromptSubmit` + additionalContext 的说明，但那是 Code CLI 契约，不应直接当作桌面版本地插件契约。

### 对 llm-wiki 的形态

可以打一个 **WorkBuddy 本地插件包**（Skills + MCP + 可选 CLI），但只能做到 **通用 MCP/skill 接入**：14 个 `wiki_*` 工具经 MCP 暴露，技能正文/Rules 静态提示；没有已公开的本地插件 hooks，不能稳定地每轮注入当前 bundle/目录/APPEND，也没有自动的工作区根（MCP 的 cwd 受限，需要把路径作为参数传入）。WorkBuddy 项目指令可放静态常驻要求，但不算插件能力。

建议：先不做完整 DSH 等价形态。若重视 WorkBuddy，先做最小探针：放一个含 `hooks/SessionStart` 的本地第三方插件，看 5.13.1 桌面是否加载并注入 `additionalContext`。如果平台开放了本地 hook 插件，再接动态注入；否则只提供 MCP+Skill 插件，并明确差距。WorkBuddy AI 5.9.4 无 plugin-creator，不作为首个目标。

## Trae CN

### 确认的能力

- 本机 Trae CN 3.4.22 的插件市场使用 `.trae-plugin/plugin.json`；已安装官方插件（如 context7、chrome-devtools）能带 `skills` 与 `mcp`，MCP 支持本地 stdio（`command`/`args`）和 HTTP。([Trae 插件市场](https://docs.trae.cn/ide_marketplace)、[MCP](https://docs.trae.cn/ide_add-mcp-servers))
- Trae CN 的规则在 `.trae/rules/`（递归 3 层，`project_rules.md` 只是默认名），全局 `~/.trae-cn/user_rules`；`alwaysApply: true` 常驻，规则总量 ≤ 32KB，仅可信目录加载；`AGENTS.md`/`CLAUDE.md` 需开关。([规则](https://docs.trae.cn/ide_rules))
- Trae CN 支持宿主级 hooks：`~/.trae-cn/hooks.json` / `.trae/hooks.json`；`SessionStart`/`UserPromptSubmit` 的 stdout 或 `hookSpecificOutput.additionalContext` 会附给模型；hook `cwd` 是项目根（多根取第一个，另有 `TRAE_PROJECT_DIR`）。([Hook 配置](https://docs.trae.cn/ide_hook-configuration-reference))
- **`.trae-plugin/plugin.json` 没有 hooks/rules 字段**（本机所有官方插件 manifest 只有 skills/mcp/connector 等）；官方也没有第三人插件开发/上架的公开契约（只有官方插件市场文档）。所以每轮上下文注入要单独装 hooks，而不是随 `.trae-plugin` 插件包交付。
- MCP 的 `${workspaceFolder}` 可替换为项目根，但 MCP 进程 `cwd` 未定义，若要 `wiki_local`，应显式传 `--workspace ${workspaceFolder}` 或新增工具参数。14 个 `wiki_*` 可直接复用；现有 MCP 不含 `wiki_local`。
- 另有 Trae CLI 2.0 的 `plugin` 子命令（[CLI 参数](https://docs.trae.cn/cli_command-line-parameters)）；评估时只有第三方集成称其兼容 Codex 插件格式（含 hooks），尚未验证；实施阶段已用 Trae CLI 2.0 验证通过（见文末），且不是 Trae CN GUI 插件路径。

### 对 llm-wiki 的形态

可做 **Trae CN 适配形态**：`.trae-plugin` 打包 MCP（14 + 新增 `wiki_local`）与 skill，另外安装 `~/.trae-cn/hooks.json` / 项目 `.trae/hooks.json`（复用 Codex 的 `inject-context.mjs`，`hookSpecificOutput.additionalContext` 结构相同），用 `ctx.cwd` 定位工作区。可对齐：14 工具、每轮恒定引导/当前库/目录/APPEND、`wiki_use`；差距：没有 system prompt 注入（只是附加提示）、注入内容可能被压缩、hooks 不在插件包内、只有本地任务可用。估 2–4 人日；可选花 0.5–1 天验证 Trae CLI 2.0 直接兼容 Codex 插件。

## 建议优先级

1. **Claude Code**（本机已装 CLI/扩展/桌面，插件规范成熟；1–2 人日）。
2. **OpenCode**（注意版本分叉：先确认升级到 V2 还是同时覆盖本机 V1；1–2 + 0.5–1 人日）。
3. **Trae CN**（如果接受“插件包 + 额外 hooks”的适配方式；2–4 人日；可先验证 CLI 2.0 的 Codex 兼容插件）。
4. **WorkBuddy / WorkBuddy AI**（先做本地插件 hooks 探针；否则只有 MCP+Skill 降级形态，暂不建议投入全量对齐）。

## 本机环境（实施时）

- Claude Code 2.1.326（Claude.app 1.46388.2，VS Code 扩展 2.1.322）；npm 最新 2.1.351
- OpenCode.app 2.6.0（bundle 内 `opencode-cli v2.6.0`；评估时为 1.18.15 V1）
- WorkBuddy 5.13.1 / WorkBuddy AI 5.9.4
- Trae CN 3.4.22（`/usr/local/bin/trae-cn`）；旧 `TRAE SOLO` 用户目录是版本迁移遗留

## 实施结果（2026-12-17 当日追加）

- **Claude Code**：已新增 `packages/claude`（`@sidleo3/claude-wiki`），Claude Code 插件名 `llm-wiki`（`claude` 是官方保留名），15 工具、hooks 注入、`CLAUDE_PROJECT_DIR` 工作区；25 项包内测试通过，真实 CLI + 本地 mock 模型验证通过。
- **OpenCode**：本机 OpenCode.app 已升级到 2.6.0（校验 SHA256），已新增 `packages/opencode`（`@sidleo3/opencode-wiki`）V2 插件，15 工具、`context` hook、会话 `location.directory` 工作区；12 项包内测试 + 本机 2.6.0 CLI mock provider smoke 通过。
- **Trae CN**：已安装 Trae CLI 2.0（`traecli 0.223.0`）；实测 **Trae CLI 2.0** 可直接安装未修改的 `packages/codex`，skill + 14 MCP 工具 + hooks 均可用；Trae CN IDE 3.4.22 未验证，无 `wiki_local`。适配说明与探针在 `packages/trae/README.md`、`docs/probes/trae-cli-codex-plugin-2026-12-17.md`。
- **WorkBuddy**：本地第三方 hook 插件在 WorkBuddy 5.13.1 自带 CLI 运行时验证成功（`additionalContext` 进入模型请求）；桌面 UI 会话未验证；尚无 `packages/workbuddy` 形态。证据：`docs/probes/workbuddy-hook-probe-2026-12-17.md`。
