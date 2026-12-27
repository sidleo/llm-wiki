# @sidleo3/claude-wiki — Claude Code 插件（llm-wiki 知识库）

把 llm-wiki 的 OKF v0.3 知识库接入 Claude Code 的插件形态：

- **16 个 MCP 工具**：15 个与 DSH / Codex / Pi / MCP 同名的 `wiki_*`，加第 16 个工作区工具 `wiki_local`。
- **会话注入**：`SessionStart` / `UserPromptSubmit` hook 注入恒定引导 + 当前 bundle 名/路径/目录 + 各目录 `APPEND_SYSTEM_PROMPT.md` + 当前工作区上下文；规则变化后下一轮自动刷新。
- **打包 skill**：`skills/wiki/SKILL.md` 说明何时查库、怎么检索、何时主动记录、工作区 Wiki 用法与限制。
- **自包含**：`vendor-core/` 内嵌 `packages/core`，`lib/tools.mjs` / `lib/format.mjs` 同步自 `packages/mcp/lib`；零运行时依赖，只需 PATH 上有 Node.js ≥ 18。
- **同一份数据与注册表**：默认 `~/.agents/wiki`，多目录走共享的 `~/.agents/wiki-registry.json`；写入门控、trust、Git 同步仍只由 `packages/core` 实现。

## 安装与启用

先确认 `claude --version`（本包在 Claude Code 2.1.326 上验证）与 `node -v`（≥ 18）。两个入口任选其一：

### 方式 A：仅本次会话（`--plugin-dir`，不改任何配置）

```bash
claude --plugin-dir /absolute/path/to/llm-wiki/packages/claude
```

适合本地开发与试用；退出即不加载。

### 方式 B：本地 marketplace（持久安装）

`packages/claude` 既是插件根也是 marketplace 根（`.claude-plugin/plugin.json` 与
`.claude-plugin/marketplace.json` 同目录）：

```bash
claude plugin marketplace add /absolute/path/to/llm-wiki/packages/claude
claude plugin install llm-wiki@llm-wiki
```

安装后新开一个 Claude Code 会话。检查：

```bash
claude plugin list
# 应看到 llm-wiki@llm-wiki  enabled

claude plugin details llm-wiki@llm-wiki
# Skills (1) wiki / Hooks (2) SessionStart, UserPromptSubmit / MCP servers (1) wiki

claude mcp list
# plugin:llm-wiki:wiki  node .../server/wiki-mcp.mjs  ✔ Connected
```

卸载与移除：

```bash
claude plugin uninstall llm-wiki@llm-wiki
claude plugin marketplace remove llm-wiki
```

说明：

- 仓库根目录**没有**新增 `.claude-plugin/marketplace.json`（本次改动限定在 `packages/claude/**`）。
  从 GitHub / npm 远程安装属于后续仓库级入口；当前只支持 `--plugin-dir` 与上面的本地目录 marketplace。
- 没有制作对外目录上架用的 listing 图标；`claude plugin validate` 的插件目录附加检查会提示
  `ICON_MISSING`，不影响 manifest 校验、安装或加载。
- 安装或更新后请新开会话，让 Claude Code 重新加载 skill、MCP 工具与 hooks。

### 自检（不调用模型）

```bash
# 查看实际生效的数据目录、当前 bundle、工作区根、instructions 与 16 个工具
CLAUDE_PROJECT_DIR="$PWD" node packages/claude/server/wiki-mcp.mjs --check
```

## 工具

插件 `.claude-plugin/plugin.json` 的 `name` 是 `llm-wiki`，`.mcp.json` 的 server key 是 `wiki`。
按 Claude Code 的插件 MCP 命名规则，工具实际显示为
`mcp__plugin_<plugin>_<server>__<tool>`，即：

| 简名 | Claude Code 中的名字 |
|---|---|
| `wiki_list` `wiki_search` `wiki_get` `wiki_create` `wiki_update` `wiki_validate` `wiki_lint` `wiki_migrate` `wiki_ingest` `wiki_deprecate` `wiki_rules` `wiki_dirs` `wiki_use` `wiki_help` `wiki_sync` | `mcp__plugin_llm-wiki_wiki__` + 简名（如 `mcp__plugin_llm-wiki_wiki__wiki_list`） |
| `wiki_local` | `mcp__plugin_llm-wiki_wiki__wiki_local` |

- 15 个 `wiki_*` 与 DSH / Codex / MCP 形态同名、同参、同输出（来自同步的 `packages/mcp/lib/tools.mjs`）。
- `wiki_ingest` 支持文件 / 目录 / URL：原件 + 抽取缓存 + 编译指引；目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`；`allow_private` 仅用于可信内网 URL（默认拒绝环回/私网/保留地址）。`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_migrate` 默认干跑，`apply: true` 才落盘。
- `wiki_local` 参数逐字沿用 `core.LOCAL_WIKI_TOOL`：`action`（`list` / `search` / `get` / `rules` /
  `create` / `update` / `validate` / `migrate`）、`root`（目标库目录或 `primary`；省略时读全部已有库、写主库）、`path`、`query`、`type`、`title`、`description`、`body`、`apply`（仅 migrate）。
- `.mcp.json` 设了 `"alwaysLoad": true`，16 个工具定义随会话直接加载，不依赖 tool search
  才发现（已在 2.1.326 的请求体中验证：16 个工具无 `defer_loading`）。
- 手动调用 skill：`/llm-wiki:wiki`；skill 也会按 `description` 自动触发。

## 数据与配置

- **全局知识库**：默认 `~/.agents/wiki`。命名 bundle 走共享注册表
  `~/.agents/wiki-registry.json`（与 DSH、Codex、Pi、MCP 等形态共用）。
  当前生效项可用 `wiki_dirs` 查看；`wiki_use <name>` 写注册表 `active`（全局默认，影响所有形态与新会话）。
- **环境变量**（在启动 `claude` 的环境中设置，或写进 Claude Code 的 `settings.json` `env`；改后重开会话）：
  - `WIKI_DATA_DIR`：覆盖默认数据目录
  - `WIKI_BUNDLES`：`名=路径,名2=路径2` 声明命名 bundle（与注册表合并，同名优先）
  - `WIKI_REGISTRY_FILE`：覆盖注册表文件路径
- `--data-dir` / `--bundles` 只用于直接运行 `server/wiki-mcp.mjs`；`.mcp.json` 不传这两个开关，Claude Code 里用环境变量。
- **无 GUI 配置**：本形态没有设置页；注册目录编辑注册表或用 `WIKI_BUNDLES`，切换用 `wiki_use`。
- **工作区 Wiki**：工作区根下的 `.llm-wiki/workspace/`（core 默认作用域，与 DSH / Pi / MiMo 的
  `wiki_local` 一致）。首次写入时由 core 自动建目录；`AGENTS.md` 由用户维护，插件不自动创建。

## 工作区根定位（重要）

| 通道 | 用哪个目录 | 说明 |
|---|---|---|
| hook 注入的「当前工作区 Wiki」上下文 | hook 输入 JSON 的 `cwd` | 需求指定：`stdin.cwd` 传给 `core.buildLocalWikiContext`。缺失时退到 `CLAUDE_PROJECT_DIR`，再退到 hook 进程 cwd。 |
| `wiki_local` 工具（MCP 服务进程） | `CLAUDE_PROJECT_DIR` → 未设置时用 MCP 服务进程 cwd | Claude Code 为插件 stdio MCP 服务注入 `CLAUDE_PROJECT_DIR`（官方文档）；实测未手动设置该变量时，`wiki_local` 仍写入会话项目根。 |

两者可能不同的场景，以及处理方式：

- `CLAUDE_PROJECT_DIR` 指会话启动目录（`--worktree` 时为 worktree）；hook 的 `cwd` 会跟随
  `/cd` 或 worktree 切换，而 MCP 服务进程在会话开始时就已启动，拿不到后续变化。
- 当 hook 的 `cwd` 与 `CLAUDE_PROJECT_DIR` 不同，注入正文会写明：
  「当前 cwd（…）≠ 会话项目根 CLAUDE_PROJECT_DIR（…）」并提示先用 `wiki_local list` 确认目标路径。
- 不支持 `--add-dir` 的多个根，也不向上查找 `.llm-wiki`：只认工作区根。
- `CLAUDE_PROJECT_DIR` 已设置但不是可用目录（不存在 / 不是目录 / 非绝对路径）时，`wiki_local`
  返回明确错误「CLAUDE_PROJECT_DIR 不是可用的目录：…（不会回退到 cwd）」，不会悄悄写别的目录。
  只有未设置时才用 MCP 服务进程的 cwd 兜底，且该 cwd 也必须是可用目录。

## 规则注入与去重

- `SessionStart`（matcher `startup|resume|clear|compact|fork`）：每次强制注入当前快照，
  resume / clear / compact 后重建上下文。
- `UserPromptSubmit`：正文与上次已注入的相同就静默跳过；APPEND 规则、当前 bundle 或 cwd 任一变化
  都会改变 SHA-256 摘要，**下一轮**自动重注。
- 注入正文由四部分组成（总长严格 ≤ 9,500 字符，见下）：
  1. 恒定层 `SECTION_TEXT`（与 DSH 逐句对齐；把工具前缀与 `wiki_local` 写成 Claude Code 的实际名字）
  2. 当前 bundle 名 + 路径 + 可用目录
  3. 各目录 `APPEND_SYSTEM_PROMPT.md`（超限时截断并提示用 `wiki_rules`）
  4. 当前工作区上下文（`core.buildLocalWikiContext`，含工作区 `AGENTS.md`）
- 去重状态按 `session_id` 存在 `${CLAUDE_PLUGIN_DATA}/context/<sha256(session_id)>.json`；
  `CLAUDE_PLUGIN_DATA` 未设置时退到系统临时目录 `claude-wiki-hook/context/`。
  状态写失败只会导致下一轮重复注入，不会少注入。
- **上限**：Claude Code 把单条 `additionalContext` 限制在 10,000 字符（超限会落盘并把正文换成预览），
  本脚本自截到 9,500，并优先保恒定引导、bundle 路径与工作区上下文（APPEND 规则吃剩余额度）。
  MCP server 的 `instructions` 被 Claude Code 在 4,096 字符处截断，本包自截到 4,000。
- MCP `initialize.instructions` 还会下发一份恒定引导 + 当前 bundle 上下文（连接时一次，静态）；
  之后 bundle 切换靠 hook 刷新，或调用 `wiki_rules`。
- hook 任何错误都静默 exit 0，不阻塞会话；stdout 只输出协议 JSON。
- hook 被禁用 / 上下文被压缩丢失时，工具仍可用：调用 `wiki_rules`（全局）或 `wiki_local rules`（工作区）读取完整规则。

## 权限与信任

- 本插件本地运行、无遥测、不主动联网；只有 `wiki_sync` 通过 `git` 访问用户配置的远端（凭证交给 git）。
- **hooks 随插件启用自动运行**。Claude Code 的 workspace trust 等既有确认仍按其规则出现；
  组织的 managed settings 若禁用 hooks（如 `allowManagedHooksOnly`），自动注入不可用，其余能力仍在。
- **MCP 工具受 Claude Code 自己的权限系统管理**：如需免确认，按实际工具名加 allow 规则
  （例如 `mcp__plugin_llm-wiki_wiki__wiki_create`、`mcp__plugin_llm-wiki_wiki__wiki_local`）。
- **llm-wiki 自身的写入门控**：全局 `wiki_create` 读目标目录 `AGENTS.md` 的「## 门控」，
  需要确认时先向用户展示，同意后以 `confirmed: true` 重调；工作区 `wiki_local` 写入门控
  与 DSH / Pi / MiMo 一致——读工作区 `AGENTS.md` 后直接写入，不要求 human verified。
  「无需确认」指 llm-wiki 的门控语义，不免除 Claude Code 的工具权限。
- 只安装你信任的插件：它会在启用时启动 MCP 子进程并运行 hook 命令。

## 与 DSH 版的能力对照

| 能力 | DSH 插件 | Claude Code 插件（本包） | 说明 |
|---|---|---|---|
| 15 个 `wiki_*` 工具 | ✅ | ✅ | 同名、同参、同输出；Claude Code 中带 `mcp__plugin_llm-wiki_wiki__` 前缀 |
| 第 16 个 `wiki_local` | ✅ | ✅ | 参数逐字沿用 `core.LOCAL_WIKI_TOOL`；根定位见上 |
| 恒定工具引导 | system-prompt section | ✅ 等价 | hook `additionalContext`（system-reminder）+ 打包 skill + MCP `instructions`；**不是 system prompt** |
| 当前 bundle / 路径 / 目录 / APPEND | runtime context 每轮现读 | ✅ 等价 | SessionStart 每次注入；UserPromptSubmit 内容变了才注入（下一轮生效） |
| 当前工作区上下文 | ✅ | ✅ | `stdin.cwd` → `core.buildLocalWikiContext` |
| 规则改动下一轮生效 | ✅ | ✅ | 正文摘要变化即重新注入 |
| `wiki_use` 全局切换 | ✅ 写注册表 active | ✅ 同左 | 所有形态与新会话共享 |
| 写入沿用 AGENTS.md 门控 / trust | ✅ | ✅ | `wiki_local` 同样直接写（无需 human verified） |
| 注入失败兜底 | `wiki_rules` / `wiki_local rules` | ✅ 同左 | 工具本身不依赖注入 |
| 图形化设置 | ✅ | ❌ | 用注册表 / 环境变量 / 工具 |
| 单条注入上限 | 12,000 字符（core 默认） | 9,500 字符（宿主硬上限 10,000） | 自截并提示用 `wiki_rules` 看全文 |
| 工具搜索延迟 | — | 用 `alwaysLoad: true` 规避 | 16 个工具始终加载；用户若覆盖该设置可能改走 ToolSearch |
| Claude Desktop Chat | — | ❌ 本地能力不可用 | Chat 只加载 skills/commands/远程 connectors；本地 MCP/hooks 只在 Claude Code、Desktop 的 Code tab / Cowork 本机任务可用 |

## 与 DSH 的差异和已知限制

- **不是 system prompt 注入**：Claude Code 把 `additionalContext` 包装成 system-reminder 插入对话。
  它可能被长上下文的自动压缩丢掉；SessionStart 的 `compact` 事件会重新注入，也可随时调用 `wiki_rules`。
- **工具名带前缀**：`claude` 是 Claude Code 的保留插件名，不能使用；本插件 manifest `name` 为
  `llm-wiki`，所以工具名是 `mcp__plugin_llm-wiki_wiki__…`。Agent 与权限规则都按全名识别。
- **tool search**：默认工具搜索会延迟 MCP 工具定义；`.mcp.json` 设置了 `alwaysLoad: true`，实测
  16 个工具定义随请求直接出现（无 `defer_loading`）。若环境/策略把该设置覆盖掉，需先搜索或按全名调用。
- **`additionalContext` 上限 10,000 字符**（每字段单独计算）；`instructions` 上限 4,096 字符。
  两者都由本包先截断并写明去向，不静默丢。
- **工作区根**：`wiki_local` 看不到 `/cd` / worktree 切换 / `--add-dir`；与 hook 按 `cwd` 生成的
  工作区上下文不同时注入会明确提示。没有 `wiki_local` 的可选 workspace 参数（保持与
  `LOCAL_WIKI_TOOL` 参数一致）；根不可用时就报错。
- **项目隔离的 `.llm-wiki/projects/<id>/` 不适用**：Claude Code MCP 进程没有会话项目 ID；
  `wiki_local` 只用 `.llm-wiki/workspace/`。
- **Claude Desktop 的 Chat 会话**不加载本地 stdio MCP 与 hooks，也没有文件系统工作区；本插件
  不宣称在 Chat 中可用。完整能力位于 Claude Code CLI、IDE 扩展与 Claude Desktop 的
  Code tab / Cowork 本机任务。
- **平台**：在 macOS + Claude Code 2.1.326 + Node 24 上验证；Windows / Linux 与更早的
  Claude Code 版本未实测。hook 用 exec form（`node` + 参数）避免 shell 引号问题，但所需字段
  （`CLAUDE_PLUGIN_ROOT` / exec form / `hookSpecificOutput.additionalContext`）以官方 2.1.x 文档为准。
- **没有列目录图标**（不影响加载）；没有单独的 Claude Code 专属测试命令之外的发布流程。

## 目录结构

```text
packages/claude/
├── .claude-plugin/
│   ├── plugin.json              # Claude Code 插件 manifest（name = llm-wiki）
│   └── marketplace.json         # 同目录作为本地 marketplace 根
├── .mcp.json                    # 启动 server/wiki-mcp.mjs（${CLAUDE_PLUGIN_ROOT}），alwaysLoad
├── hooks/
│   ├── hooks.json               # SessionStart / UserPromptSubmit（exec form，timeout 5s）
│   └── inject-context.mjs       # additionalContext 注入 + 去重 + 自截
├── lib/
│   ├── config.mjs               # 数据目录 / 版本 / 上限 / 工具名前缀
│   ├── core.mjs                 # 优先 vendor-core，回退 packages/core
│   ├── instructions.mjs         # SECTION_TEXT + bundle 上下文 + hook 组装 + 截断
│   ├── local-wiki.mjs           # wiki_local 工具 + 工作区根解析
│   ├── claude-wiki.mjs          # 15 个 wiki_* + wiki_local 组合
│   ├── tools.mjs / format.mjs   # 同步自 packages/mcp/lib（不手改）
│   └── ...
├── server/wiki-mcp.mjs          # 零依赖 stdio MCP server（不放在 bin/，避免被加进 Bash PATH）
├── skills/wiki/SKILL.md         # Claude Code 工作流与工具名前缀说明
├── scripts/sync-vendor.mjs      # core / MCP 工具层同步
├── vendor-core/                 # 同步自 packages/core（不手改）
├── test/                        # node:test：结构 / hook / server / 工作区根 / 同步守卫
├── package.json
├── README.md
└── LICENSE
```

## 开发与验证

```bash
# 同步 core 与 MCP 工具层（改 packages/core 或 packages/mcp/lib 后必须跑）
node packages/claude/scripts/sync-vendor.mjs

# 语法检查 + 31 个自检用例（hook 输出、16 个工具、CLAUDE_PROJECT_DIR 语义、宽度上限、vendor 无漂移、stdin 关闭时大响应完整刷出）
npm --prefix packages/claude run check
npm --prefix packages/claude test

# Claude Code 官方校验（2.1.326）
claude plugin validate packages/claude/.claude-plugin/plugin.json --strict
claude plugin validate packages/claude/.claude-plugin/marketplace.json --strict
```

2026-12-17 在本机（macOS / Claude Code 2.1.326 / Node 24.24.0）的验证结果：

- `npm --prefix packages/claude run check`：通过；`npm --prefix packages/claude test`：通过（当前 31 项，以实际运行结果为准）。
  其中包含「stdin 立即关闭时两个 39,000 字大响应仍完整输出且每行可 JSON.parse」的回归用例。
- `claude plugin validate`（plugin.json 与 marketplace.json，`--strict`）：`Validation passed`。
  插件目录附加检查只提示缺 listing 图标（非阻断）。
- 临时 `HOME` / `CLAUDE_CONFIG_DIR` 下（不改用户配置）：
  - `claude --plugin-dir packages/claude plugin list` → `llm-wiki@inline … loaded`；
    `claude --plugin-dir packages/claude mcp list` → `plugin:llm-wiki:wiki … ✔ Connected`；
    `claude plugin details llm-wiki@inline` → Skills (1) `wiki`、Hooks (2) SessionStart/UserPromptSubmit、MCP servers (1) `wiki`。
  - `claude plugin marketplace add packages/claude` + `claude plugin install llm-wiki@llm-wiki` → enabled；
    `claude plugin details` 同上；`claude mcp list` → `✔ Connected`。
  - 用本地 mock 的 `/v1/messages`（不调用真实模型、不发外网）跑 `claude --plugin-dir … -p`：
    请求体里出现 `SessionStart hook additional context`，包含恒定引导、bundle 路径/目录、
    APPEND 规则标记与当前工作区路径；请求工具表含 16 个 `mcp__plugin_llm-wiki_wiki__*` 且无 `defer_loading`。
    mock 返回一次 `tool_use` 后，Claude Code 实际调用了 `wiki_list` 并拿到知识库清单（2 轮，`subtype: success`）。
    另一次 mock 对 `wiki_local` 发 `create`：未手动设置 `CLAUDE_PROJECT_DIR` 时，文件落在
    `<项目根>/.llm-wiki/workspace/cli-local-fact.md`，证明 Claude Code 为插件 MCP 服务注入了该变量。
- 尚未进行：真实模型下的 skill 自动触发质量、Windows/Linux、Claude Desktop、跨会话并发去重状态压力测试。

## 官方规范复查（2026-12-17）

- 插件 manifest / 目录布局 / 环境变量：<https://code.claude.com/docs/en/plugins/manifest-reference>
- marketplace 字段：<https://code.claude.com/docs/en/plugins/marketplace-reference>
- hooks 事件、字段、`additionalContext` 上限与格式：<https://code.claude.com/docs/en/hooks>
- 插件 MCP、`alwaysLoad`、`CLAUDE_PROJECT_DIR`、工具名前缀：<https://code.claude.com/docs/en/mcp>
- skill frontmatter 与命名：<https://code.claude.com/docs/en/skills>

## 许可

MIT
