# Trae CLI 2.0 的 Codex 兼容插件验证（2026-12-17）

## 结论

- **通过：Trae CLI 2.0（`traecli 0.223.0`）可以直接安装并使用未经修改的 `packages/codex` Codex 插件。** 一条 `traecli plugin install ... --name llm-wiki --yes` 同时带来 1 个 skill、1 个 MCP 服务（14 个 `wiki_*` 工具）和 2 个 hooks（`SessionStart`、`UserPromptSubmit`）。不需要单独安装 hooks，也没有采用 MCP+Skill 插件包 + 宿主级 hooks 的方案。
- **hooks 实际执行并注入成功**：`hookSpecificOutput.additionalContext` 被 Trae CLI 以 **developer message** 放进该轮发往模型的请求；`SessionStart` 注入恒定引导 + 当前 bundle/目录/APPEND 规则，`UserPromptSubmit` 在规则变化后的下一轮注入新内容。用本地 mock OpenAI Responses 端点验证了整条链路（无真实 Trae 账号登录）。
- **MCP 工具可见且可调用**：模型请求里列出 14 个 `mcp__wiki__wiki_*` 名称；mock 模型发出的 `mcp__wiki__wiki_list` 函数调用被 Trae CLI 交给 `wiki` MCP 服务执行，返回 `examples/demo-bundle` 的清单（7 个目录 / 11 个概念）。
- **只覆盖 Trae CLI 2.0，不覆盖 Trae CN IDE（GUI）3.4.22**。IDE 的插件清单是 `.trae-plugin/plugin.json`；其 workbench 主包没有 `.codex-plugin` 字符串。IDE 内置 `modules/ai-agent/libharness.dylib` 里能搜到 `.codex-plugin` 扫描相关字符串和用户级 hooks 子系统，但没有插件内 `hooks/hooks.json`/`PLUGIN_ROOT`/hooks 信任库的证据，也没有做 GUI 运行时测试。**不要把本结论外推到 GUI。**
- **未验证**：真实企业账号登录后的真实模型链路（本机 `traecli login status` 为 `Not logged in`）；`additionalContextLimit` 超限时的截断/落盘；真实 GUI 会话。

可机读的脱敏摘要：[trae-cli-codex-plugin-evidence-2026-12-17.json](trae-cli-codex-plugin-evidence-2026-12-17.json)。探针脚本：[trae-cli-2.0-probe/](trae-cli-2.0-probe/)。适配与安装说明：[packages/trae/README.md](../../packages/trae/README.md)。

## 环境

| 项 | 值 |
|---|---|
| 系统 | macOS 27.3（Darwin 27.3.0，arm64） |
| Node / Python | v24.24.0 / 3.14.3 |
| Trae CN IDE | 3.4.22（`/Applications/Trae CN.app` 的 `CFBundleShortVersionString`；`/usr/local/bin/trae-cn --version` 打印的 `1.107.1` 是 VS Code 内核版本） |
| Trae CLI | **0.223.0**，public 渠道，安装于 `~/.local/bin/traecli` → `~/.local/share/traecli/current/traex` |
| 插件 | `packages/codex` 原样（manifest 版本 `0.7.3+codex.20261116134114`） |
| 日期 / 时区 | 2026-12-17 / Asia/Shanghai |
| 登录 | 未登录；验证用本地 mock Responses 端点（非真实 Trae 账号） |

## 1. 官方安装方式与安装结果

官方文档 [TRAE CLI 2.0 快速开始](https://docs.trae.cn/cli_get-started-with-trae-cli-2) 给出的安装命令是：

```bash
sh -c "$(curl -fsSL https://trae.cn/trae-cli/install_v2.sh)"
```

本机把脚本下载到 `/tmp/trae-probe/install_v2.sh`（脚本 SHA-256 `c590d87beff1edea59da26329ab452fa4aa7fbb35c7c8d0184d2bcd4ba0f5b18`）后执行：

```bash
sh install_v2.sh --no-auto-update --keep-existing-commands
```

- 第一次下载在默认 600 秒超时，收到 136,163,120 / 195,854,402 字节后失败；设置 `TRAECLI_DOWNLOAD_TIMEOUT_SEC=3600` 重试后成功。这只是本机网络慢，不是安装器错误。
- 版本信息来自 `https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/releases/0.223.0/manifest.json`：`version: 0.223.0`、`released_at: 2026-12-16T13:01:38Z`、`macos-aarch64` 制品大小 195,854,402 字节、SHA-256 `6c4997ad87351c6b4cfa5a94d0519d3dda5a97eca1c6ac7ffa951103e3f4f190`。安装器会校验这个哈希。
- 安装输出（`install.log`）：

  ```text
  ==> Installing TRAE CLI 0.223.0 (macos-aarch64)
    Installed to <HOME>/.local/bin/traecli
  ✓ TRAE CLI 0.223.0 installed.
  ```

- `traecli --version`：

  ```text
  traecli 0.223.0
  installation: public
  ```

- 安装器**新增**了 `~/.local/bin` 下的 `traex`（本体链接）与 `traecli`、`trae-cli`、`trae-agent`、`ta`、`coco` 五个别名链接，并安装了 `~/.local/bin/rg`。安装前这些命令都不存在；使用了 `--keep-existing-commands`，没有覆盖已有命令。
- 本体位于 `~/.local/share/traecli/releases/0.223.0-aarch64-apple-darwin/`（`current` 符号链接指向它），约 494 MB。

### 对现有 Trae CN 配置的影响

- 所有会读写配置的命令都使用了隔离的 `TRAE_HOME=/tmp/trae-probe/trae-home`（及 `TRAECLI_HOME=/tmp/trae-probe/trae-home/cli`）。`~/.trae/traecli.toml` 未被创建或修改，`~/.trae` 下原有文件与验证前一致。
- `traecli` 默认会在 `~/.trae/cli/tmp` 下创建 arg0 辅助文件；本验证结束后已删除这个新建目录（验证前不存在）。以后直接运行 `traecli` 会重新创建它。
- `~/.trae-cn` 未被修改；没有安装或覆盖任何用户已有插件。验证用的插件只存在于 `/tmp/trae-probe/*` 下的临时 `TRAE_HOME`。
- 为便于后续独立核验，**保留了 CLI 安装**（`~/.local/bin` 的链接与 `~/.local/share/traecli`，约 494 MB）以及安装器附带的 `rg`；如不再需要，可用安装器/手工删除这些新增项。
- 验证结束后已删除 `/tmp/trae-probe` 全部临时数据（含 mock 抓包）；早期一次隔离不完整的 `wiki_list` 调用曾返回用户默认知识库内容，相关临时日志未进仓库，并在清理时删除。

## 2. 插件安装与清单识别

先用只读方式校验源目录：

```text
$ TRAE_HOME=/tmp/trae-probe/trae-home traecli plugin validate --path <repo>/packages/codex
✓ codex
  From local: <repo>/packages/codex
  provides: 1 skill, MCP server config
```

注意：`--path` 方式在 0.223.0 上**不显示 hooks**（不加 manifest 字段的目录与加了 hooks 字段的探针目录都是这个输出）；不能把它当成 hook 不被识别的证据。安装后 `plugin validate <name>` 才会列出 hook。

安装用的是 `packages/codex` 的临时副本（避免向源目录写入；对比确认安装器只改了缓存里的 manifest `name`）：

```text
$ TRAE_HOME=/tmp/trae-probe/trae-home traecli plugin install /tmp/trae-probe/plugin-llm-wiki --name llm-wiki-plain --yes
Installed native plugin `llm-wiki-plain` as `llm-wiki-plain@local`.
Local marketplace manifest: /private/tmp/trae-probe/trae-home/.tmp/marketplaces/local/.agents/plugins/marketplace.json
Installed plugin root: /private/tmp/trae-probe/trae-home/plugins/cache/local/llm-wiki-plain/0.7.3+codex.20261116134114

$ TRAE_HOME=/tmp/trae-probe/trae-home traecli plugin validate llm-wiki-plain
✓ llm-wiki-plain
  From marketplace: local
  provides: 1 skill, 1 MCP server, 2 hooks

Skills (1)
  ⏺ llm-wiki-plain:wiki

MCP Servers (1)
  ⏺ wiki

Hooks (2)
  · SessionStart
  · UserPromptSubmit
```

- `traecli plugin list` 显示 `✓ llm-wiki-plain`、`id: llm-wiki-plain@local`。
- 清单里的 `name` 被安装器改写成 `--name` 的值（缓存里的 `.codex-plugin/plugin.json` 中 `name: llm-wiki-plain`），其余字段不变。因此技能名带上前缀：`llm-wiki-plain:wiki`；用 `--name llm-wiki` 安装就是 `llm-wiki:wiki`。
- 插件被放到 `$TRAE_HOME/plugins/cache/local/<name>/<version>/`。`$TRAE_HOME/traecli.toml` 写入 `[marketplaces.local]`、`[plugins."llm-wiki-plain@local"] enabled = true`，以及 hooks 的信任记录。
- **未修改的 `packages/codex` 清单里没有 `hooks` 字段**（Codex 默认路径 `hooks/hooks.json`）。0.223.0 安装时照样识别为 **2 个 hooks**，说明不需要为了 Trae 改 manifest。
- 用 `--yes` 安装后，`traecli.toml` 已写入两条 `[hooks.state."<name>@local:hooks/hooks.json:<event>:0:0"]` 记录（`trusted_hash` + `trusted_content_hash`）。通过 app-server 的 `hooks/list` 查看（脚本：[appserver_hooks.py](trae-cli-2.0-probe/appserver_hooks.py)）：

  ```json
  {
    "key": "llm-wiki-demo@local:hooks/hooks.json:session_start:0:0",
    "eventName": "sessionStart",
    "handlerType": "command",
    "command": "node \"/private/tmp/trae-probe/home-demo/plugins/cache/local/llm-wiki-demo/0.7.3+codex.20261116134114/hooks/inject-context.mjs\"",
    "async": false,
    "matcher": "startup|resume|clear|compact",
    "timeoutSec": 5,
    "statusMessage": "加载 llm-wiki 规则",
    "additionalContextLimit": 3500,
    "source": "plugin",
    "pluginId": "llm-wiki-demo@local",
    "enabled": true,
    "trustStatus": "trusted"
  }
  ```

  `hooks/list` 里两条 hook 的 `eventName` 是 `sessionStart` / `userPromptSubmit`（小驼峰，与 hooks.json 里的大驼峰写法不同），`enabled=true`、`trustStatus=trusted`、`command` 中的 `${PLUGIN_ROOT}` 已替换成缓存目录绝对路径，`additionalContextLimit: 3500` 被保留。`UserPromptSubmit` 的 `matcher` 为 `null`。
- 修改缓存内任意文件后（验证中改过 `.mcp.json`），`hooks/list` 的 `trustStatus` 变成 `modified`；重新安装或在 `/hooks` 重新信任后恢复。**发布/更新插件后要确认 hooks 仍为 trusted。**
- `/hooks` 里既能启用也能信任 hook；`plugin validate` 只做内容检查，不代表 hook 已信任执行。

## 3. Hook 执行与注入（端到端）

### 3.1 没有真实登录时的运行方式

未登录时的真实结果：

```text
$ traecli login status
Not logged in

$ traecli exec --skip-git-repo-check --json --ephemeral -C /tmp/trae-probe/work "Reply..."
Error: headless Codebase Git authentication failed: ... code.byted.org ... (git ls-remote 失败)

$ traecli acp serve   # initialize 成功
# session/new 响应：{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"Authentication required"}}
```

为了在没有 Trae 账号的情况下验证插件机制本身，在隔离的 `TRAE_HOME` 的 `traecli.toml` 里加了自定义 Responses 端点（**只写在临时配置里**）：

```toml
model = "mock-model"
model_provider = "mock"
approval_policy = "never"
sandbox_mode = "workspace-write"

[model_providers.mock]
name = "Local Mock Responses"
base_url = "http://127.0.0.1:8799/v1"
wire_api = "responses"
env_key = "MOCK_API_KEY"
```

本地 mock（[mock_responses.py](trae-cli-2.0-probe/mock_responses.py)）监听 `127.0.0.1:8799`，记录每个 `/v1/responses` 请求体并返回 SSE。运行：

```bash
TRAE_HOME=/tmp/trae-probe/home-demo \
TRAECLI_HOME=/tmp/trae-probe/home-demo/cli \
MOCK_API_KEY=test-mock-key \
traecli exec --skip-git-repo-check --json --ephemeral \
  -C /tmp/trae-probe/work "Call wiki_list and summarize."
```

（调工具时另加了 `--dangerously-bypass-approvals-and-sandbox`，原因见 4。）

**边界**：这证明 Trae CLI 2.0 的插件加载、hook 执行、消息注入与 MCP 调用机制可用；没有验证真实 Trae 企业账号的登录/模型调用。

### 3.2 SessionStart / UserPromptSubmit 被调用

用一个仅用于测试的探针插件（`packages/codex` 的临时副本：多加一个 `hooks/probe-log.mjs`，并把它作为第二个 command 加到两个事件里；源文件 [hook-probe.mjs](trae-cli-2.0-probe/hook-probe.mjs)）记录到原始 hook 输入与环境变量：

- `SessionStart` 输入字段：`session_id`、`transcript_path`、`cwd`、`hook_event_name`、`model`、`permission_mode`、`source`（实测 `source: "startup"`、`cwd: /tmp/trae-probe/work`）。
- `UserPromptSubmit` 输入字段：上述字段加 `turn_id`、`prompt`、`event_type`、`user_prompt_submit`（`prompt` 是用户原话）。
- hook 进程环境：`PLUGIN_ROOT`、`PLUGIN_DATA`、`CLAUDE_PLUGIN_ROOT` 被设置；`TRAE_HOME` 设为 `$TRAE_HOME`；`PLUGIN_DATA` 指向 `$TRAE_HOME/plugins/data/<插件名>-local`（`--name llm-wiki` → `llm-wiki-local`）。`TRAE_PLUGIN_ROOT` / `TRAE_PLUGIN_DATA` 没有设置（为 null）。（`traecli mcp list` 里 MCP 子进程还显示有 `CLAUDE_PLUGIN_DATA`。）
- 探针 hook 对两个事件都输出 `hookSpecificOutput.additionalContext = "LLM_WIKI_TRAE_PROBE: ..."`。实际抓到的模型请求 input 数组里：

  | input 下标 | role | 内容 |
  |---|---|---|
  | 1 | developer | `packages/codex` 的 `inject-context.mjs` 在 SessionStart 产出的 llm-wiki 恒定引导 + 当前知识库 |
  | 2 | developer | 探针 SessionStart 的 additionalContext |
  | 6 | developer | 探针 UserPromptSubmit 的 additionalContext |
  | 8 | developer | “Additional tools are available through exec …”的 14 个 `mcp__wiki__*` 名称 |

  （该次请求带探针插件，所以出现两个 marker；正式插件同位置的 SessionStart 注入见 3.3。）

### 3.3 正式插件：SessionStart 注入 + 下一轮刷新

未修改的插件（只把 `packages/codex` 当源码，用 `--name llm-wiki-demo` 安装）在干净的隔离 `TRAE_HOME=/tmp/trae-probe/home-demo` 下运行上面的 `exec`（测试副本的 `.mcp.json` 预先加了 demo bundle 的 env，其他内容原样）：

- 首个发往 mock 的 Responses 请求（当次抓包为 `mock/req-018.json`）共 10 个 input：
  - `input[1]`（developer，1596 字符）是 SessionStart hook 产出的完整 llm-wiki 引导：`## 通用知识库（llm-wiki · OKF v0.2）`、`wiki_list` 步骤、`当前知识库：default（/tmp/trae-probe/demo-bundle）`、目录清单等。
  - `input[4]` 是用户 prompt；`input[6]` 是 14 个 `mcp__wiki__*` 工具名；`input[9]` 的技能清单包含 `llm-wiki-demo:wiki`。
- `PLUGIN_DATA` 下出现 `.../plugins/data/llm-wiki-demo-local/context/<sha256(session_id)>.json` 状态文件（`inject-context.mjs` 用它在 UserPromptSubmit 时去重）。
- **UserPromptSubmit 的下一轮刷新**另用 ACP 多轮验证（脚本 [acp_multiturn.py](trae-cli-2.0-probe/acp_multiturn.py)，环境为 `/tmp/trae-probe/trae-home` 里安装的未修改插件 `llm-wiki-plain`，不是 home-demo）：`initialize` → `session/new` → 两次 `session/prompt`。第一轮后往 bundle 新增 `tables/APPEND_SYSTEM_PROMPT.md`（正文含 `TRAE_WIKI_RULE_REFRESH_20261217`），再发第二轮。第二轮对应的模型请求从 10 个 input 变为 13 个，新增的 `input[12]`（developer）就是 `inject-context.mjs` 的 UserPromptSubmit 输出，包含恒定引导、当前库、新规则标题和 marker。两轮 `session/prompt` 都拿到了 `stopReason: "end_turn"`。
- 规则未变时 UserPromptSubmit 不重复注入（`packages/trae/test/compat.test.mjs` 用 Trae hook 事件字段直接驱动原 hook 验证，返回空 stdout）。 
- 另外实测：`--dangerously-bypass-hook-trust` 会在 `--json` 事件流里产生一条 `item.completed` 的 error 消息（`... is enabled. Enabled hooks may run without review ...`）。在 hooks 已 trusted 的情况下，**不带**该开关运行也能正常注入与调用（`--json` 输出里无这条警告）。

## 4. MCP 工具：可见、可调用、审批与数据目录

`traecli mcp list`（原样插件，未改缓存）：

```text
Name  Command  Args                Env                                                                                       Cwd                                                              Status   Auth
wiki  node     ./bin/wiki-mcp.mjs  CLAUDE_PLUGIN_DATA=*****, CLAUDE_PLUGIN_ROOT=*****, PLUGIN_DATA=*****, PLUGIN_ROOT=*****  /private/tmp/trae-probe/trae-home/plugins/cache/local/llm-wiki-plain/0.7.3+codex.20261116134114/.  enabled  Unsupported
```

- `cwd: "."` 解析为**插件缓存根目录**，不是会话工作区；`Args` 为 `./bin/wiki-mcp.mjs`。`mcp list` 显示 `enabled`，`Auth: Unsupported`（本地 stdio 无需认证）。
- 模型请求的 input[6] 列出 14 个 `mcp__wiki__wiki_list` 等名称（`wiki_create`、`wiki_deprecate`、`wiki_dirs`、`wiki_get`、`wiki_help`、`wiki_ingest`、`wiki_lint`、`wiki_list`、`wiki_rules`、`wiki_search`、`wiki_sync`、`wiki_update`、`wiki_use`、`wiki_validate`）。顶层 `tools` 数组里没有这些名字（本版本 Codex 式代码模式把其它工具折叠在 `exec`/ALL_TOOLS 下）；但 mock 模型直接返回 `function_call` 名称 `mcp__wiki__wiki_list` 时，Trae CLI 确实执行了：
  - 第一次：`approval_policy = "never"`，结果 `type: mcp_tool_call, server: wiki, tool: wiki_list, status: failed, error: "MCP tool call requires approval, but approval policy is never"`。
  - 加 `--dangerously-bypass-approvals-and-sandbox` 后：`mcp_tool_call` 先 `in_progress` 再 `completed`，结果文本以 `知识库清单（7 个目录 / 11 个概念）` 开头；下一轮请求的 `input[11]` 里带 `function_call_output`（`call_id: call_mock_18`），随后模型收到该结果。测试环境的 `wiki_list` 数据来自演示 bundle，未夹带用户私有知识库。
- **环境变量继承差异（实测）**：父 shell 的 `WIKI_DATA_DIR` / `WIKI_REGISTRY_FILE` 被 hook 继承（注入文本里出现 `/tmp/trae-probe/demo-bundle`），但**没有被 Trae 启动的插件 MCP 子进程继承**；`$TRAE_HOME/.env` 里的同名变量也不生效；把 `env` 写进该插件 `.mcp.json` 的 `mcpServers.wiki.env` 才生效。默认 `~/.agents/wiki` 不需要任何 env，正常使用不受影响；只在用环境变量切换数据目录时需要知道这一点。验证把 env 预先写进测试副本 `.mcp.json` 后再安装，所以 hooks 的 trust 状态保持 trusted。
- 宿主在测试中还发了一个后台的“Consolidate the supplied rollout summaries into memory_summary.md”请求（Trae CLI 自带记忆整理，不属于本插件）；它和本插件注入无关。

## 5. 工作目录 / workspace 根行为

- `traecli exec -C /tmp/trae-probe/work`：hook 输入的 `cwd` 是 `/tmp/trae-probe/work`；模型请求的 `<environment_context>` 里 `<workspace_roots><root>/tmp/trae-probe/work</root>…`；`PWD` 也是该目录。**hook 拿到的就是工作区根**。
- `wiki` MCP 进程的 cwd 是**插件缓存根目录**（`.mcp.json` 的 `cwd: "."`），与工作区根无关。因此依赖 MCP 进程 cwd 定位工作区的功能不能靠这个插件实现。
- Codex 插件的 `project-wiki`（`bin/project-wiki.mjs` + `resolveProjectWiki(event.session_id)`，读 Codex 桌面/CLI 会话 SQLite 状态库）在 Trae CLI 会话里没有对应记录：`CODEX_HOME`/`CODEX_SQLITE_HOME` 下没有该 session 的项目归属，hook 只注入全局 bundle，没有“项目 Wiki”提示。没有 `wiki_local` 工具。该能力在 Trae 形态**未对齐**（不是本次改动的目标）。

## 6. Trae CN IDE 3.4.22 的区分

- `CFBundleShortVersionString = 3.4.22`；`/usr/local/bin/trae-cn` 是指向 `/Applications/Trae CN.app/.../bin/trae-cn` 的符号链接（VS Code 内核 1.107.1）。
- 应用内置 workbench `out/vs/workbench/workbench.desktop.main.js` 与 `...solo-lite-slim.js` 中，`.trae-plugin/plugin.json` 各出现 1 次，`.codex-plugin` 各 0 次。
- `~/.trae-cn/plugins/**/.trae-plugin/plugin.json` 17 个官方插件 manifest 的字段并集不含 `hooks`（字段为 author/binaries/composerIcon/connector/description/displayName/displayNameEn/env/homepage/i18n/interface/keywords/license/logo/mcp/name/repository/skills/version）。
- IDE 的 AI Agent 运行时 `modules/ai-agent/libharness.dylib`（以及 `libai_agent.dylib`、`agent-tool-host` 等）里存在 `crates/plugin-scanner/src/trae.rs` 的 `.trae-plugin`/`.codex-plugin` 扫描字符串，以及用户级 hooks 子系统（`SessionStart`、`UserPromptSubmit`、`hookSpecificOutput`、`additionalContext` 等）。但同一组二进制里搜不到 `hooks/hooks.json`、`PLUGIN_ROOT`、`hooks.state`、`trusted_hash` 这些插件内 hooks/信任库字符串。**只能说明 IDE 内置运行时可能能扫描 Codex 格式的插件清单（skills/MCP），不能证明它加载插件内 hooks。** 未做 GUI 运行时验证。
- 因此：**Codex 兼容插件 + 插件内 hooks 的路线，实测仅支持 Trae CLI 2.0（0.223.0）。** GUI 3.4.22 仍没有证据支持这条路线；它自己的 `.trae-plugin` 插件市场 + 宿主 `~/.trae-cn/hooks.json` 属于另一种（且被排除）的方案。

## 7. 复现步骤摘要

```bash
# 1) 隔离 TRAE_HOME（不要动用户 ~/.trae）
export TRAE_HOME=/tmp/trae-probe/home-demo
export TRAECLI_HOME=$TRAE_HOME/cli

# 2) 需要登录；或按 3.1 在 $TRAE_HOME/traecli.toml 配本地 mock provider
traecli login status

# 3) 安装原样 packages/codex
traecli plugin install /absolute/path/to/llm-wiki/packages/codex --name llm-wiki --yes
traecli plugin validate llm-wiki
traecli plugin list
traecli mcp list

# 4) 查看已启用/已信任的 hooks（不需要登录）
python3 docs/probes/trae-cli-2.0-probe/appserver_hooks.py /path/to/workspace

# 5) 有登录时直接开会话；无登录时用 mock 端点
traecli exec --skip-git-repo-check --json --ephemeral -C /path/to/workspace "使用知识库"
```

测试脚本与探针：

- `docs/probes/trae-cli-2.0-probe/mock_responses.py`：本地 mock OpenAI Responses 端点（记录请求体到 `/tmp/trae-probe/mock`）。
- `docs/probes/trae-cli-2.0-probe/acp_multiturn.py`：两轮 ACP 会话（验证 UserPromptSubmit 刷新）。
- `docs/probes/trae-cli-2.0-probe/appserver_hooks.py`：读取 `hooks/list`。
- `docs/probes/trae-cli-2.0-probe/hook-probe.mjs`：给临时插件副本加的探针 hook（记录原始事件并输出 marker）。
- 这些脚本沿用验证时的 `/tmp/trae-probe` 路径与 `TRAE_HOME` 布局；复制到别处运行时改一下路径即可。

## 8. 风险与未验证

| 项 | 状态 / 依据 |
|---|---|
| 真实 Trae 企业账号登录后的端到端 | **未验证**（`Not logged in`；官方文档要求账号权限，论坛称目前面向企业版） |
| 真实模型看到的注入与模型行为 | 未用真实模型；只用本地 mock Responses 端点看到了宿主发给模型的请求体 |
| 登录要求 | 官方文档：需要账号权限；本机无账号 |
| GUI 3.4.22 的 Codex 插件/hook 支持 | 未验证；仅静态检查，不能宣称支持 |
| `additionalContextLimit` 超限 | 未测试（hooks/list 保留 3500） |
| 环境变量配置 MCP 数据目录 | 父 env 与 `$TRAE_HOME/.env` 不传给插件 MCP 子进程；需要写进 `.mcp.json` 的 env（实测） |
| 项目/工作区 Wiki | 未对齐；Codex 的 project-wiki 读 Codex 会话 DB，Trae 下无记录 |
| 升级/插件改动后 hooks 信任 | 改动缓存文件后 trustStatus 变 `modified`，需重新信任；更新插件后请检查 `/hooks` |
| CLI 保留 | 保留 `~/.local/bin/{traecli,trae-cli,traex,trae-agent,ta,coco}`、`~/.local/share/traecli`、`~/.local/bin/rg`（安装器附带），供后续核验；约 494 MB |

## 9. 与既有判断的差异

[插件形态可行性（2026-12-17）](../plugin-feasibility-2026-12-17.md) 中关于 Trae 的记录是“`.trae-plugin` 市场；CLI 2.0 的 Codex 兼容只是第三方说法，未验证”。本次实测把 **Trae CLI 2.0 的 Codex 兼容插件路线**确认为可用（0.223.0）；GUI 的 `.trae-plugin` 判断仍成立。原先提出的“可做 `.trae-plugin` + 额外宿主 hooks”的降级路线**不采用**。
