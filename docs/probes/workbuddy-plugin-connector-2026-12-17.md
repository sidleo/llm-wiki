# WorkBuddy 本地插件：hooks + MCP 连接器组合验证（2026-12-17 续）

> **2026-12-18 桌面 UI 复测更新**：桌面 WorkBuddy 能加载本插件并执行 hooks，但桌面会话启用了
> `strictMcpConfig`，会跳过所有插件的 `mcpServers`；因此桌面 UI 中调用不到插件的
> `wiki_list` / `wiki_local`。本文“hooks + MCP connector 可行”的结论只适用于 CLI runtime，
> **不代表桌面 UI 可用**。桌面复测过程与结论见文末。

## 结论

**在 WorkBuddy 5.13.1 自带 CLI（2.185.0）上，本地第三方插件可以同时加载 MCP 连接器和 hooks。** 在隔离 WorkBuddy 配置下，CLI 实测通过：

- 用官方插件格式（Agent Plugins 1.0.0 + `extensions["ai.workbuddy"]`）声明的 `mcp.json` + `connectors[]` 被 runtime 加载为 **MCP 服务 `plugin:llm-wiki-connector-probe:wiki`**；
- 实际连接、索引到 **15 个工具**（14 个 `wiki_*` + `wiki_local`）；
- 模型通过 MCP 调用 `wiki_list` 与 `wiki_local` 都成功；
- hooks（`SessionStart` / `UserPromptSubmit`）与 connector 在同一个本地插件中同时生效，两个 marker 都进入模型回复；
- 使用真实模型（本机 Magpie gateway）完成，不是 mock 模型；
- `mcp.json` 不写 `cwd` 时，WorkBuddy CLI 将 MCP 子进程 cwd 设为**会话工作区**，并注入 `CLAUDE_PROJECT_DIR` / `CODEBUDDY_PROJECT_DIR`；因此 `wiki_local` 可直接复用 `packages/claude` 的工作区实现（已验证临时工作区概念）。
- **桌面 UI 已补测（2026-12-18）：hooks 生效，但插件 connector 被跳过。** 桌面会话日志显示
  `skipped plugin mcpServers (... plugin:llm-wiki-connector-probe:wiki ...) because strictMcpConfig is enabled`；
  模型在桌面会话中找不到 `wiki_list` / `wiki_local`。桌面不能通过该插件的 connector 使用 15 工具。

这使 WorkBuddy 从上一轮“仅 CLI hook 探针”推进到“**CLI 上 hooks + MCP 15 工具 + 工作区 Wiki 的组合路线可行**”。是否落地为 `packages/workbuddy` 需要再决策；本报告只完成测试与评估，没有创建该包。

## 环境与时间

| 项 | 值 |
|---|---|
| 日期 / 时区 | 2026-12-17 20:50，Asia/Shanghai |
| 系统 | macOS 27.3，Apple Silicon |
| 应用 | WorkBuddy 5.13.1（`com.tencent.workbuddy.mac`） |
| 自带 CLI | `/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs`，`2.185.0` |
| 模型 | 本机 Magpie `http://127.0.0.1:3425/v1`，`xx/deepseek-v4-flash`（真实模型） |
| 配置隔离 | `CODEBUDDY_CONFIG_DIR=/tmp/wb-probe2/home` 或 `/tmp/wb-probe3/home`；未改 `~/.workbuddy` |
| 桌面 | `cua.getCapabilities().sessionLocked === true`，无法操作 UI |

插件用官方 `skill-plugin-creator` 的 `validate_plugin.py` 校验通过（`mcp.json` 有 “local-process connectors go through stricter review” 警告，不阻断），再用 `register_plugin.py` 注册。

## 探针插件

源码：[workbuddy-plugin-connector-probe/](workbuddy-plugin-connector-probe/README.md)。

- 插件清单：`.codebuddy-plugin/plugin.json`（name `llm-wiki-connector-probe`，`connectors[]` 中 `name: wiki`）。
- 连接器：`mcp.json` → `stdio`，`command: "node"`，`args: ["${PLUGIN_ROOT}/server/wiki-mcp.mjs"]`，**不写 `cwd`**。
- 服务端：第一轮用 `packages/codex` 的 14 工具 `wiki-mcp.mjs`；第二轮用 `packages/claude` 的 15 工具 `server/wiki-mcp.mjs` + `lib/` + `vendor-core/`（不修改源码）。
- hooks：沿用上一轮探针的 `hooks/hooks.json` + `run.mjs`，通过 `LLM_WIKI_HOOK_PROBE_DIR` 写临时证据，输出固定 marker。
- skill：一个最小的 `skills/llm-wiki-connector-probe/SKILL.md`；图标沿用探针图标。

## 实测一：14 工具 connector + hooks（CLI，真实模型）

配置目录 `/tmp/wb-probe2/home`；插件版本 `0.1.0`。

```bash
node "$CLI" plugin marketplace add \
  /tmp/wb-probe2/home/plugins/marketplaces/workbuddy-plugins-local \
  --name workbuddy-plugins-local
node "$CLI" plugin install 'llm-wiki-connector-probe@workbuddy-plugins-local'

cd /tmp/wb-probe2/work
CODEBUDDY_CONFIG_DIR=/tmp/wb-probe2/home \
CODEBUDDY_BASE_URL=http://127.0.0.1:3425/v1 \
CODEBUDDY_API_KEY=magpie \
LLM_WIKI_HOOK_PROBE_DIR=/tmp/wb-probe2/evidence \
node "$CLI" -p '请只调用 wiki_list 工具（不要用 bash；不要修改文件），然后回复：1) wiki_list 返回内容第一行；2) 返回的目录数量。' \
  --model xx/deepseek-v4-flash --no-session-persistence \
  --session-id wb-connector-probe-20261217 \
  --dangerously-skip-permissions -d hooks,plugin
```

结果（exit 0）：

```text
serve 0
1) `知识库清单（34 个目录 / 696 个概念）`
2) 共 34 个目录；本次返回内容截断了 13 行，完整的是 34 个。

LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217
LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217
```

运行时日志（`/tmp/wb-probe2/home/logs/2026-12-17/work__*.log`）关键行：

```text
[PluginLoaderManager] Loading plugin components for llm-wiki-connector-probe@workbuddy-plugins-local from /tmp/wb-probe2/home/plugins/cache/workbuddy-plugins-local/llm-wiki-connector-probe/0.1.0
[HookExtensionLoader] Loaded hooks configuration from extension: llm-wiki-connector-probe@workbuddy-plugins-local
[MCPExtensionLoader] Loaded 1 MCP server(s) from extension: llm-wiki-connector-probe@workbuddy-plugins-local
[SkillExtensionLoader] Loaded 1 skill(s) from extension: llm-wiki-connector-probe@workbuddy-plugins-local [llm-wiki-connector-probe]
[PluginLoaderManager] Loaded plugin components for llm-wiki-connector-probe@workbuddy-plugins-local: 0 agent(s), 0 command(s), 1 skill(s), 2 hook(s), 1 MCP server(s), 0 LSP server(s), 0 output style(s)
[Startup] McpConfigManager: plugin llm-wiki-connector-probe has 1 MCP servers
[MCP][cacheDbg] doConnect OK: server=plugin:llm-wiki-connector-probe:wiki elapsed=117ms
[CapabilityPreparation] catalog session=wb-connector-probe-20261217 {"server":"plugin:llm-wiki-connector-probe:wiki","tools":14}
[McpServerManager] callTool OK | kind=mcp | server=plugin:llm-wiki-connector-probe:wiki | tool=mcp__plugin_llm_wiki_connector_probe_wiki__wiki_list | ... | elapsed=62ms
```

`plugin install` 的提示：安装后运行 `/reload-plugins` 或开新会话生效；本次用新 `--session-id` 直接运行。

## 实测二：15 工具 server + `wiki_local`（CLI，真实模型）

配置目录 `/tmp/wb-probe3/home`；插件版本 `0.2.0`；工作区 `/tmp/wb-probe3/work`，其中预置
`.llm-wiki/workspace/probe-workspace-note.md`（title `Probe workspace note`）。

同一插件改为复制 `packages/claude/{server,lib,vendor-core}`，`mcp.json` 仍不写 `cwd`。
提示要求只调用 `wiki_local` 且 `action="list"`。回复（exit 0）：

```text
serve 0
LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217
LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217

1) 出现了：返回结果中有 `probe-workspace-note` 对应的概念，显示为 `Probe workspace note  (probe-workspace-note)`
2) 返回内容开头：
Reference: Probe workspace note  (probe-workspace-note)  ->  </private/tmp/wb-probe3/work/.llm-wiki/workspace/probe-workspace-note.md>
```

运行时日志确认：

```text
[ToolSearch-Diag] ... toolNames:["mcp__plugin_llm_wiki_connector_probe_wiki__wiki_local"]
[McpUi] lookupUi miss tool=mcp__plugin_llm_wiki_connector_probe_wiki__wiki_local found=true count=15
[McpServerManager] callTool OK | kind=mcp | server=plugin:llm-wiki-connector-probe:wiki | tool=mcp__plugin_llm_wiki_connector_probe_wiki__wiki_local | ... result success
```

### MCP 子进程环境证据

用一个只记录环境再 import 原 `wiki-mcp.mjs` 的 wrapper，在 `0.1.1` 运行后得到
`/tmp/wb-probe2/mcp-start.json`（测试时 `mcp.json` 已去掉 `cwd`）：

```json
{
  "cwd": "/private/tmp/wb-probe2/work",
  "argv": ["/usr/local/bin/node", "/tmp/wb-probe2/home/plugins/cache/workbuddy-plugins-local/llm-wiki-connector-probe/0.1.1/bin/wiki-mcp-wrapper.mjs"],
  "env": {
    "CLAUDE_PLUGIN_ROOT": "/tmp/wb-probe2/home/plugins/cache/workbuddy-plugins-local/llm-wiki-connector-probe/0.1.1",
    "CODEBUDDY_PLUGIN_ROOT": "...",
    "CLAUDE_PLUGIN_DATA": "/tmp/wb-probe2/home/plugins/data/llm-wiki-connector-probe-workbuddy-plugins-local",
    "CODEBUDDY_PLUGIN_DATA": "...",
    "CLAUDE_PROJECT_DIR": "/private/tmp/wb-probe2/work",
    "CODEBUDDY_PROJECT_DIR": "/private/tmp/wb-probe2/work",
    "CODEBUDDY_CONFIG_DIR": "/tmp/wb-probe2/home",
    "PWD": "/tmp/wb-probe2/work"
  }
}
```

这解释了为什么 `wiki_local` 可直接工作：`packages/claude/lib/local-wiki.mjs` 优先读取
`CLAUDE_PROJECT_DIR`，WorkBuddy 已把会话工作区提供给它；即使不依赖该变量，MCP 进程 cwd
也被设为工作区。**此结论来自 CLI runtime；桌面 UI 的实测结果见文末。**

## 与上一轮 hooks 探针的关系

- 上一轮（[workbuddy-hook-probe-2026-12-17.md](workbuddy-hook-probe-2026-12-17.md)）证明：本地插件 hooks 可加载，`additionalContext` 以 user message 里的 `<system-reminder data-role="hook">` 进入模型请求。
- 本轮补充：`mcp.json` + `connectors[]` 的本地 stdio MCP 可被加载、工具可调用；hooks 和 connector 可在同一插件里同时生效；`CLAUDE_PROJECT_DIR`/`CODEBUDDY_PROJECT_DIR` 指向会话工作区；`wiki_local` 可用。
- 合并后的能力判断（CLI 证据）：**14 个 `wiki_*` 工具 + `wiki_local`、hooks 注入目录规则/当前库/工作区上下文、全局多库、工作区 Wiki** 均可实现；是当前最接近 DSH 的 WorkBuddy 路线。
- 仍有的差距/风险见下。

## 评估：CLI 路线可行；桌面 connector 受阻

### 可行（仅 CLI）

1. **工具**：直接复用 `packages/claude` 的 15 工具 MCP 服务端（或抽共享层）即可；CLI 日志确认 `tools:15`，`wiki_local` 实际调用成功。
2. **上下文注入**：`SessionStart` / `UserPromptSubmit` hooks 的 `additionalContext` 已被验证进入模型；可复用 `packages/codex` / `packages/claude` 的 instructions 逻辑。
3. **工作区**：`CLAUDE_PROJECT_DIR` 与 `cwd` 在 WorkBuddy CLI 里都是会话工作区；可直接沿用 Claude 的 `wiki_local` 解析逻辑（不需要改参数）。
4. **安装**：本地插件目录 + `workbuddy-plugins-local` 市场 + CLI `plugin install` 可重复；`validate_plugin.py` 通过。

### 限制 / 未验证

1. **hooks 仍是未文档化行为**：WorkBuddy built-in `plugin-creator` 文档明确说本地插件只支持 Skills、连接器、CLI，不支持 hooks/agents/commands；实际 runtime 会无条件加载 `hooks/hooks.json`。后续版本可能改变，不能当稳定契约。
2. **桌面 UI 不能使用插件 connector**：桌面会话启用 `strictMcpConfig`，所有插件的
   `mcpServers` 都被跳过；桌面 UI 中 `wiki_list` / `wiki_local` 不可用。详见下节。
3. **未做 `packages/workbuddy`**：本轮只测试探针；没有写形态包。桌面测试期间临时安装过探针，
   结束后已恢复用户配置。
4. **用户级 `wiki` MCP 的关系未在桌面复测**：桌面测试时临时移除了 `~/.workbuddy/mcp.json`
   里的 user-level `wiki` MCP；桌面 `strictMcpConfig` 下它是否也会被跳过，尚未单独验证。
5. **注入是 user-message system-reminder，不是 system prompt**：与 Codex/Claude 同类。只在 SessionStart / UserPromptSubmit 时生效；工具调用循环中间步骤不会每步重注；`additionalContextLimit` 的 WorkBuddy 阈值未测。
6. **插件 MCP 工具名较长**：`mcp__plugin_llm_wiki_connector_probe_wiki__wiki_list` 这类前缀受插件名影响；正式插件名需要短且稳定，避免工具名/提示混乱。
7. **WorkBuddy AI 5.9.4 未验证**；只验证了 WorkBuddy 5.13.1（CLI 2.185.0）。
8. **测试未验证**：真实 WorkBuddy 账号登录下的模型调用（本次用本地 Magpie provider 避开账号 401）；桌面 UI 正常安装/启用本地插件的路径（plugins authority changed 历史观察）。

## 建议

- **不建议按完整桌面形态直接落地**：2026-12-18 桌面复测显示，插件 MCP connector 在桌面会话
  中不可用，无法交付与 DSH 对齐的原生 15 工具。
- 如果只考虑 **WorkBuddy 自带 CLI**（例如把 `codebuddy-lite-wb.mjs` 当 agent 用），可以沿用
  以下路线，但仍不能称桌面已对齐：
  - `.codebuddy-plugin/plugin.json`（官方 Agent Plugins 1.0.0 + `ai.workbuddy` 的 `connectors[]`）
  - `mcp.json`（`node` + `${PLUGIN_ROOT}/server/wiki-mcp.mjs`，不写 `cwd`，依赖 WorkBuddy 注入的 `CLAUDE_PROJECT_DIR`）
  - `server/` + `lib/`（复用 `packages/claude` 的 15 工具和 `wiki_local`，或抽出共享副本）
  - `hooks/`（`SessionStart` / `UserPromptSubmit`；`CODEBUDDY_PLUGIN_ROOT`/`CODEBUDDY_PLUGIN_DATA`）
  - `skills/` 最小 skill 说明（触发规则/工具用法）
  - 独立测试、README、同步脚本与能力表；
  - 安装前删除 `~/.workbuddy/mcp.json` 的独立 `wiki` MCP。
- 桌面若要继续推进，需要先解决 `strictMcpConfig` 下插件 connector 不可见的问题（确认是否有
  受支持的启用方式，或等待 WorkBuddy 新版本）；hooks + 自带 CLI/skill 的降级路线可另行设计，
  但不等于原生工具对齐。

## 2026-12-18 桌面 UI 复测

### 测试条件

- 2026-12-18 09:33，Asia/Shanghai；macOS；WorkBuddy 5.13.1 桌面 UI；CUA `sessionLocked=false`。
- 探针插件先通过 CLI 安装到真实 `CODEBUDDY_CONFIG_DIR=~/.workbuddy`（**应用已关闭时**安装），
  随后以去除 `ELECTRON_RUN_AS_NODE` 的环境重启 WorkBuddy；否则 CUA 直接 launcher 会因继承
  该环境变量立即退出。
- 桌面会话使用默认模型 `Hy4 flash`（即桌面 UI 显示的模型），不是本地 Magpie。
- 桌面新任务的默认工作区：`<HOME>/WorkBuddy/2026-12-18-09-33-27`。
- 为单独验证插件，测试时临时移除了 user-level `~/.workbuddy/mcp.json` 的 `wiki` MCP；
  测试后已恢复。
- 输入的提示与 CLI 相同：请只调用 `wiki_list`，回答第一行与目录数。

### 结果

1. **桌面 daemon 确实加载了插件**：日志
   `PluginsProductProvider.provide active=12, ids=[...,llm-wiki-connector-probe@workbuddy-plugins-local]`；
   MCP 连接成功 `doConnect OK: server=plugin:llm-wiki-connector-probe:wiki elapsed=118ms`；
   插件组件统计为 `1 skill(s), 2 hook(s), 1 MCP server(s)`。
2. **hooks 在桌面会话里生效**：SessionStart / UserPromptSubmit 均执行（session
   `9a9b583a-1678-4a77-8a48-fbdd93228632`，UserPromptSubmit 的 cwd 为上述工作区）；
   模型回复末尾出现两个 marker：
   `LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217`、`LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217`。
3. **但插件 MCP server 被会话跳过**：

   ```text
   [Warning] [cbc-kw=MCP] [server] session 9a9b583a-1678-4a77-8a48-fbdd93228632:
   skipped plugin mcpServers (plugin:github:github, plugin:ima-mcp:ima-mcp,
   plugin:llm-wiki-connector-probe:wiki, plugin:tencent-docs:tencent-docs,
   plugin:weixinpay:weixinpay, plugin:workbuddy-sheetagent:sheetagent)
   because strictMcpConfig is enabled.
   ```

4. **桌面模型因此拿不到 wiki 工具**：等待约 34 秒后，模型回复
   「wiki_list 工具在当前会话不可用……工具检索也找不到它」，没有返回目录数；
   同时它仍按 hooks 的要求带上了两个 marker。说明 hooks 生效与 connector 被跳过同时发生。

### 原因（从 WorkBuddy 5.13.1 app.asar 读到的实现）

- 桌面会话会构造 `mcpConfigJson`；CLI 侧看到 `mcpConfigJson` 时会强制
  `strictMcpConfig: true`，只使用这一份 MCP 配置，忽略其他 MCP 来源。
- 桌面构造的 `mcpConfigJson` 来自它的项目/连接器/builtin 状态，不包含本地插件的
  `mcp.json` 声明。因此日志把 **所有** 插件 MCP（包括 github、tencent-docs 等）都跳过了，
  不是本探针的 manifest 或启动命令错误。
- 这属于桌面 5.13.1 的运行机制，不是 CLI 的问题：同一插件在 CLI 下仍能完整加载 15 工具。

### 结论修订

- WorkBuddy **CLI**：hooks + 15 工具 connector + 工作区 `wiki_local` 的路线已实测可行（见前文）。
- WorkBuddy **桌面 UI**：插件 hooks 可以运行，但插件 MCP connector 不可用；因此**不能**在桌面
  会话中提供 15 个原生 wiki 工具。此前“本地插件可行”的评估不能直接用于桌面形态落地。
- 仍未创建 `packages/workbuddy`；是否要做成仅 CLI 的形态包，或另设计 hooks + 自带 CLI/skill
  的桌面降级方案，需要进一步决定。

## 证据与清理

- 可机读证据：[workbuddy-plugin-connector-evidence-2026-12-17.json](workbuddy-plugin-connector-evidence-2026-12-17.json)。
- 桌面复测证据：[workbuddy-desktop-evaluation-evidence-2026-12-18.json](workbuddy-desktop-evaluation-evidence-2026-12-18.json)。
- 探针源码：[workbuddy-plugin-connector-probe/](workbuddy-plugin-connector-probe/README.md)。
- CLI 测试在 `/tmp/wb-probe2`、`/tmp/wb-probe3` 的隔离 `CODEBUDDY_CONFIG_DIR` 下进行。
- 桌面复测时曾临时安装探针到 `~/.workbuddy`（并清理了 `~/.codebuddy` 的误安装）；结束后已从
  `/tmp/wb-desktop-backup-20261218` 恢复 settings / installed_plugins / known_marketplaces /
  configured-plugins / mcp.json，并删除探针的 marketplace、cache、data 目录；当前
  `~/.workbuddy/mcp.json` 仍有原先的 user-level `wiki` MCP。
- 测试产生的两个桌面会话（“调用 wiki_list 工具并统计目录数量”“调用 wiki_list 工具查看目录数量”）
  仍留在 WorkBuddy 的最近会话列表中。
