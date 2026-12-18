# WorkBuddy 第三方本地插件 hooks 探针（2026-12-17）

> 后续补充（2026-12-17 20:50）：在同一 CLI runtime 上已进一步验证本地插件的
> `mcp.json` + `connectors[]`（MCP stdio 连接器）可与 hooks 同时加载，15 工具
> （含 `wiki_local`）实际调用成功，并确认 MCP 子进程拿到会话工作区目录与
> `CLAUDE_PROJECT_DIR`。桌面 UI 仍因会话锁定未实测。详见
> [workbuddy-plugin-connector-2026-12-17.md](workbuddy-plugin-connector-2026-12-17.md)。

## 结论

- **已在 WorkBuddy 5.13.1 自带的 CLI 运行时（2.185.0）上实测**：从 `workbuddy-plugins-local` 安装的第三方本地插件会被加载，`hooks/hooks.json` 中的 `SessionStart`、`UserPromptSubmit` 会执行，返回的 `hookSpecificOutput.additionalContext` 会以 `<system-reminder data-role="hook">` 插进发给模型的 user message。
- 插件清单是官方 `plugin-creator` 的 Agent Plugins 1.0.0 格式，**清单里没有 `hooks` 字段**；hooks 仍被加载。即运行时按插件根目录的 `hooks/hooks.json` 无条件发现 hooks，而不是按清单声明。**这与本机 builtin `plugin-creator` 文档“本地插件不支持 hooks/agents/commands”相矛盾**，属于未文档化行为。
- **WorkBuddy 5.13.1 桌面窗口发起的会话未实测**：应用能启动、主窗口能显示、插件处于 enabled，但用户当时占用了键盘焦点（切回微信），无法真实输入/发送消息；没有产生桌面窗口发起的会话 marker 或日志。桌面打包的 daemon 调用的正是同一份 `cli/dist/codebuddy-lite-wb.mjs`（`app.asar` 内 `server.js` 的 `resolveCLIPath`），所以 CLI 结果是强旁证；但**不能把“桌面 UI 端到端注入”写成已验证**。
- 判定：**本地第三方 hook 插件在 WorkBuddy 5.13.1 的共享运行时中可用（CLI 实测）；桌面 UI 会话级确认待补。** 因此不应把 MCP+Skill 降级当作首选，但在桌面会话实测前，也不应宣称 WorkBuddy 形态已端到端可用。

可机读的脱敏证据：[workbuddy-hook-probe-evidence-2026-12-17.json](workbuddy-hook-probe-evidence-2026-12-17.json)。探针源码：[workbuddy-hook-probe/](workbuddy-hook-probe/)。

## 环境

| 项 | 值 |
|---|---|
| 系统 | macOS（Apple Silicon） |
| 目标应用 | WorkBuddy 5.13.1（`com.tencent.workbuddy.mac`） |
| 自带 CLI | `node /Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs --version` → `2.185.0` |
| 配置目录 | `~/.workbuddy`（`$WORKBUDDY_CONFIG_DIR` 缺省值） |
| 未测试 | WorkBuddy AI 5.9.4 |

桌面 daemon 使用的 CLI 路径（`app.asar` 内 `server.js`）：

```
t(`cli`,`bin`,`codebuddy`) ?? t(`cli`,`dist`,`codebuddy-lite-wb.mjs`) ?? t(`cli`,`dist`,`codebuddy-headless.js`)
```

`~/.workbuddy/plugins/cache/workbuddy-builtin/skill-plugin-creator/5.13.1-wb.46203104.g61cd03a9.h4e1a2bba13af` 的文档明确写着本地插件只支持 Skills、连接器（MCP）、CLI，并写明“代理（agents）、钩子（hooks）、命令（commands）：不属于本规范的组件模型，不要生成”。其 `validate_plugin.py` 不检查 `hooks/` 目录，所以带 `hooks/hooks.json` 的插件仍然能通过校验、注册。

## 探针插件

源码在 `docs/probes/workbuddy-hook-probe/`，测试时复制到
`~/.workbuddy/plugins/marketplaces/workbuddy-plugins-local/llm-wiki-hook-probe/`（目录名必须等于清单 `name`）。

```
.codebuddy-plugin/plugin.json   # Agent Plugins 1.0.0 + extensions["ai.workbuddy"]；无 hooks 字段
hooks/hooks.json                # SessionStart + UserPromptSubmit
hooks/run.mjs                   # 记录 marker，输出 hookSpecificOutput.additionalContext
skills/llm-wiki-hook-probe/SKILL.md
ai.workbuddy/assets/icon.svg
```

- 清单通过官方 `validate_plugin.py`：`✅ Plugin "llm-wiki-hook-probe" is valid.`
- 用官方 `register_plugin.py` 注册到 `workbuddy-plugins-local/.codebuddy-plugin/marketplace.json`。
- `hooks/hooks.json` 用 builtin 插件同样的命令形式：`node "${CODEBUDDY_PLUGIN_ROOT}/hooks/run.mjs" session-start` / `user-prompt-submit`。
- `run.mjs` 把一份不含 prompt 正文的调用记录写到
  `~/.workbuddy/llm-wiki-hook-probe-evidence/events.jsonl`，并写 `SessionStart.json` / `UserPromptSubmit.json`；
  对这两个事件输出：
  ```json
  {"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"[llm-wiki hook probe] LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217. ..."}}
  ```
- 为了分离“插件加载”和“模型鉴权”，`run.mjs` 的额外上下文指令要求模型在回复中包含对应 token；真实回复是否带 token 不是判定依据，判定依据是 runtime 接受了输出并写进模型请求（见下）。

## 实测步骤与结果（CLI 运行时）

1. 注册并安装探针（等价于桌面插件管理对本地市场所做的 `addPluginMarketplace` + `installPlugins`）：

   ```bash
   CLI=/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs
   export CODEBUDDY_CONFIG_DIR=$HOME/.workbuddy
   node "$CLI" plugin marketplace add "$HOME/.workbuddy/plugins/marketplaces/workbuddy-plugins-local" \
     --name workbuddy-plugins-local
   node "$CLI" plugin install 'llm-wiki-hook-probe@workbuddy-plugins-local'
   ```

   `plugin list` 显示 `llm-wiki-hook-probe@workbuddy-plugins-local`，`Status: enabled`；`settings.json` 的 `enabledPlugins` 被写入 `true`。安装缓存为
   `~/.workbuddy/plugins/cache/workbuddy-plugins-local/llm-wiki-hook-probe/0.0.1`。

2. 第一次 `-p` 运行（使用真实账号登录态）能触发两个 hook，但 CLI 返回
   `Authentication required`（401，访问令牌没能刷新；与 hook 无关）。marker 已经出现。

3. 第二次运行把模型地址指到本机 mock 服务，避免用真实账号发请求：

   ```bash
   export CODEBUDDY_CONFIG_DIR=$HOME/.workbuddy
   export CODEBUDDY_BASE_URL=http://127.0.0.1:18931
   export CODEBUDDY_API_KEY=local-dummy
   node "$CLI" -p "只回复 OK" --model deepseek-v4-flash --no-session-persistence \
     --session-id llm-wiki-hook-probe-20261217-2 -d hooks,plugin
   ```

   mock 服务只实现 `POST /chat/completions` 的 OpenAI 风格 SSE 响应，并原样记录请求体。结果：退出码 0，stdout 为 `OK`，stderr 为空。

### 证据 A：hook 被加载并执行

`~/.workbuddy/llm-wiki-hook-probe-evidence/events.jsonl`（实测后已归档、并从原位置清理）：

```json
{"seenAt":"2026-12-17T09:10:52.856Z","event":"SessionStart","argv":"session-start","sessionId":"llm-wiki-hook-probe-20261217-2","cwd":null,"source":"startup","promptLength":null,"hasAttachments":null,"pluginRoot":"<HOME>/.workbuddy/plugins/cache/workbuddy-plugins-local/llm-wiki-hook-probe/0.0.1","pluginData":"<HOME>/.workbuddy/plugins/data/llm-wiki-hook-probe-workbuddy-plugins-local"}
{"seenAt":"2026-12-17T09:10:52.876Z","event":"UserPromptSubmit","argv":"user-prompt-submit","sessionId":"llm-wiki-hook-probe-20261217-2","cwd":"/private/tmp","source":null,"promptLength":6,"hasAttachments":null,"pluginRoot":"<HOME>/.workbuddy/plugins/cache/workbuddy-plugins-local/llm-wiki-hook-probe/0.0.1","pluginData":"<HOME>/.workbuddy/plugins/data/llm-wiki-hook-probe-workbuddy-plugins-local"}
```

运行时日志 `~/.workbuddy/logs/2026-12-17/tmp__2b37db29235e4f3b3390565530c3f734.log`（脱敏节选，去掉了时间戳/pid）：

```
[HookExtensionLoader]  Loaded hooks configuration from extension: llm-wiki-hook-probe@workbuddy-plugins-local
[PluginLoaderManager]  Loaded plugin components for llm-wiki-hook-probe@workbuddy-plugins-local: 0 agent(s), 0 command(s), 1 skill(s), 2 hook(s), 0 MCP server(s), 0 LSP server(s), 0 output style(s)
[HookExecutor] spawn pid=59432 ... cmd=node ".../hooks/run.mjs" session-start
[HookExecutor] spawn pid=59435 ... cmd=node ".../hooks/run.mjs" user-prompt-submit
SessionStart hook provided additional context
```

### 证据 B：additionalContext 进入模型请求

mock 服务只收到一次 `POST /chat/completions`，请求体：

- `model = deepseek-v4-flash`，`stream = true`
- `messages` 共 2 条：`role=system`（17,562 字符）与一条 `role=user`（content 是 4 个 text part）
- 两个探针 token **都只出现在 message index 1（user）**，各自位于一个独立的
  `<system-reminder data-role="hook">…</system-reminder>` part 中：

```text
<system-reminder data-role="hook">[llm-wiki hook probe] LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217. ...</system-reminder>
<system-reminder data-role="hook">[llm-wiki hook probe] LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217. ...</system-reminder>
```

- 第 4 个 part 是 `<user_query>只回复 OK</user_query>`；system prompt 中不含这两个 token。

这证明 `hookSpecificOutput.additionalContext` 不只被 runtime 接收，而且被 `injectHookContexts` 处理成 system-reminder、进入下一次真实模型请求的 user message。它**不是** system prompt 注入；也不会修改已有消息或工具 loop 中的每一步。

CLI 运行时关键代码（`codebuddy-lite-wb.mjs`）：

- `HookExtensionLoader.load()` 在插件根目录下**无条件**检查 `hooks/hooks.json`。
- `executeSessionStartHooks` / `executeUserPromptSubmitHooks` 把 `hookSpecificOutput.additionalContext`
  存入 `session.hookContexts.sessionStartContext` / `userPromptSubmitContext`。
- `injectHookContexts` 把它们包成 `<system-reminder data-role="hook">`，分别加在 user message 的最前/最后，再发给模型。

## 桌面版验证（未完成）

- 开始时 WorkBuddy 未运行。当前沙箱环境继承了 `ELECTRON_RUN_AS_NODE=1`，用 CUA `getApp` 启动时 Electron 以 Node 模式立即退出；用 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS /Applications/WorkBuddy.app/Contents/MacOS/Electron` 启动后，进程与主窗口正常出现，截图确认窗口显示 `WorkBuddy 5.13.1`。
- 主窗口里能看到空白“新建任务”；通过 CUA `setValue` 放进了一段草稿“请只回复 OK”。`setValue` 没有触发输入框的 React 状态，发送按钮仍为 disabled。
- 根 agent 的尝试：激活 WorkBuddy 后焦点立刻被用户切回微信，`typeText` / `pressKey` 均未生效。按“不抢用户焦点”的规则停止。
- 因此**没有发送出任何桌面会话消息**：`~/.workbuddy/llm-wiki-hook-probe-evidence/` 没有桌面会话新建的 marker，桌面日志里也没有 `llm-wiki-hook-probe` 的会话加载记录。桌面 5.13.1 应用随后已退出，恢复为测试前的“未运行”状态。
- 保留的静态联系：桌面打包的 daemon 调用的 CLI 与本次实测的二进制是同一路径（`server.js` 的 `resolveCLIPath`）。这不等于桌面会话实测。
- 另外观察到 `~/.workbuddy/mcp.json` 里本来就有用户配置的 user 级 `wiki` MCP（14 个工具）；本次未修改它。未来插件若也用同名 `wiki` 连接器，需要先验证冲突/覆盖行为。

## 清理与回滚

测试前备份了下列文件（临时目录 `/tmp/wb-probe-backup-20261217T170845`，含原始 SHA-256）：

- `~/.workbuddy/settings.json`
- `~/.workbuddy/plugins/installed_plugins.json`
- `~/.workbuddy/plugins/known_marketplaces.json`
- `~/.workbuddy/plugins/configured-plugins.json`

测试后已移除：

- `~/.workbuddy/plugins/marketplaces/workbuddy-plugins-local/`（测试前不存在）
- `~/.workbuddy/plugins/cache/workbuddy-plugins-local/`
- `~/.workbuddy/plugins/data/llm-wiki-hook-probe-workbuddy-plugins-local/`
- `~/.workbuddy/llm-wiki-hook-probe-evidence/`
- `~/.workbuddy/debug/llm-wiki-hook-probe-20261217-*.txt`

四个 JSON 文件已恢复为备份版本，SHA-256 与测试前一致（`known_marketplaces.json` 里应用自动刷新过的 `lastUpdated` 也一并回退）。保留的痕迹是 WorkBuddy 运行日志（含探针插件名
、`hooks/run.mjs` 路径和测试 session id）以及 `/tmp` 下的临时证据归档；没有把用户 prompt/系统上下文写入仓库。启动 CLI 的第一次只读调用（未设 `CODEBUDDY_CONFIG_DIR`）还在 `~/.codebuddy/` 留下常规日志/local_storage 变更，未修改其设置或插件。

## 实现建议（如果决定继续做 WorkBuddy 形态）

1. **先补一次桌面会话实测**：打开 WorkBuddy 5.13.1 桌面 → 发送一条消息 → 确认
   `~/.workbuddy/plugins/cache/...` 中的插件被加载并写出 hook 标记。桌面窗口用户占用的环境里，这一步要等用户配合或换一个无焦点冲突的时段。
2. **单独验证插件 MCP 的声明方式**：本次只验证了官方 Agent Plugins 清单 + 根目录 `mcp.json` 不存在时的 hooks；没有验证 `mcp.json`（`$schema` 格式）或 `extensions["ai.workbuddy"].connectors` 是否会被 WorkBuddy runtime 转成 MCP 服务。备选是 builtin 插件使用的 legacy 清单字段（顶层 `mcpServers`、`skills`、`hooks`），runtime 的 `validatePluginManifestFile` 接受它，但官方 `validate_plugin.py` 会拒绝；两条路都必须实测后再选。
3. 若 MCP 可加载，`packages/workbuddy` 可以对齐 `packages/claude` / `packages/codex` 的 15 工具形态：
   - 复用 `packages/codex` 的 hooks 注入逻辑，适配 WorkBuddy 的事件/环境：
     - 插件根：`CODEBUDDY_PLUGIN_ROOT`；数据目录：`CODEBUDDY_PLUGIN_DATA`；
     - hook 输入带 `cwd`、`session_id`、`hook_event_name`、`source`；输出用 `hookSpecificOutput.additionalContext`；
     - `SessionStart` 只在首条/恢复消息时应用；`UserPromptSubmit` 每次提示都会触发；
     - 建议用 `session_id` 摘要做去重，规则/当前库/cwd 变化时自然重注；不要每轮重复塞相同文本。
   - 复用 14 个 `wiki_*` MCP 工具并加第 15 个 `wiki_local`；工作区根（MCP 进程的 `cwd` / WorkBuddy 是否注入项目根环境变量）需要在 WorkBuddy 里单独实测，不能直接照搬 Claude Code 的 `CLAUDE_PROJECT_DIR`。
   - 注入内容按 DSH 顺序：恒定引导 → 当前 bundle/目录/APPEND → 当前工作区上下文；注意这里的上下文是 system-reminder，不是 system prompt，且只在 session start / 用户提示时出现，工具循环的中间步骤不会重新注入。
4. 分发/安装：插件必须位于 `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/<name>/`，并在本地市场清单登记后由客户端安装/启用；本环境里桌面端插件管理启动时已出现 `Plugin authority changed` 错误（应用启动早期即存在），所以**通过桌面 UI 正常完成本地插件安装/启用的路径也没有验证**。我们是用 CLI `plugin marketplace add` + `plugin install` 把状态写进注册表/设置后启动桌面的。

## 限制与风险

- hooks 可用是**未文档化行为**：`plugin-creator` 文档明确说本地插件不支持 hooks。后续 WorkBuddy 升级可能封堵或改变读取路径/清单校验；不能当作稳定契约发布。
- 只验证了 `SessionStart` 与 `UserPromptSubmit` 两个事件、`type: "command"` 的 Node 脚本、`hookSpecificOutput.additionalContext` 字符串。其它 hook 事件、`additionalContext` 长度上限、matcher/source 取值、timeout 行为没有系统验证（runtime 代码里有 `additionalContextLimit` 之类限制的痕迹，WorkBuddy 的实际阈值未知）。
- `additionalContext` 是对话内 system-reminder，不是 system prompt；不能对齐 DSH 的 system-prompt section。每轮/每步的实时上下文（工具调用循环内部、压缩后重建）没有验证。
- 没有验证真实 WorkBuddy 账号下的桌面会话是否鉴权成功、是否接受本地 hooks 注入到真实模型。CLI 侧的 mock 模型只证明请求体层面。
- 模型请求里用户已有的 `wiki` MCP 与插件内连接器同名时的去重/覆盖行为未知。
