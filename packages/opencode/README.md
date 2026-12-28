# @sidleo3/opencode-wiki — OpenCode V2 的 llm-wiki 知识库插件

[OpenCode](https://opencode.ai) **V2 原生 server 插件**：为 OpenCode 提供 llm-wiki 通用知识库访问。
**内嵌 vendor-core，与 DSH 插件 `@sidleo3/dsh-wiki` / Claude Code 插件 `@sidleo3/claude-wiki` / Codex 插件 `@sidleo3/codex-wiki` / Pi 扩展 `@sidleo3/pi-wiki` / MiMo Code 插件 `@sidleo3/mimo-wiki` / MCP 服务端 `@sidleo3/mcp-wiki` / skill CLI 读写同一份
OKF v0.3 bundle（默认 `~/.agents/wiki`）**。

> **版本要求**：OpenCode **2.6.0**（`opencode --version` → `opencode v2.6.0`，本机 `/Applications/OpenCode.app/Contents/Resources/opencode-cli` 2.6.0 实测）与 SDK **`@opencode/plugin@2.6.0`**（本包 `dependencies` 精确固定为 `"2.6.0"`，不带 `^`）。V1 的 `@opencode-ai/plugin`（1.x）与 V2 插件 API 不兼容，本包**不支持 V1 OpenCode**。
> 最后核对官方文档与 SDK：**2026-12-17**（[插件总览](https://opencode.ai/docs/build/plugins/)、[Server 插件](https://opencode.ai/docs/build/plugins/server/)、[迁移 V1](https://opencode.ai/docs/build/plugins/migrate-v1/)）。

## 能力

- **16 个直连工具**（`options: { codemode: false }`，JSON Schema 参数，注册在模型可直接调用的一层）：

| 工具 | 用途 |
|------|------|
| `wiki_list` | 目录树 + 概念清单（**知识工作第一步先调用**） |
| `wiki_search` | 关键词检索（frontmatter + 正文；type/tag 过滤） |
| `wiki_get` | 读单概念全文，自动附 backlinks |
| `wiki_create` / `wiki_update` | 写入（门控读目录 `AGENTS.md`，确认后带 human verified） |
| `wiki_validate` / `wiki_lint` | OKF 合规校验 / 体检 |
| `wiki_migrate` | OKF v0.2 → v0.3 迁移（默认干跑，`apply: true` 落盘） |
| `wiki_ingest` / `wiki_deprecate` | 摄取文件 / 目录 / URL（原件 + 抽取缓存 + 编译指引；目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`）/ 目录级批量停用 |
| `wiki_rules` / `wiki_help` | 生效规则 / 机制文档 |
| `wiki_dirs` / `wiki_use` | 命名目录分支 / 切换全局默认（写共享注册表 `active`） |
| `wiki_sync` | Git 远端的在线同步 |
| `wiki_local` | 当前会话工作区 Wiki（`<工作区>/.llm-wiki/workspace/`）：list/search/get/rules/create/update/validate/migrate |

  前 15 个 `wiki_*` 与 DSH / MCP 形态**同名、同参（JSON Schema）、同输出**（`lib/tools.mjs` 由 sync-vendor 从 `packages/mcp/lib` 同步，测试与 `packages/mcp/lib` 对拍）。第 16 个 `wiki_local` 参数逐字沿用 `core.LOCAL_WIKI_TOOL`，直接调 `core.runLocalWiki`。`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_ingest` 支持 `allow_private`（仅可信内网 URL，默认拒绝环回/私网/保留地址）；`wiki_migrate` 与 `wiki_local` 的 `migrate` 都是默认干跑、`apply: true` 落盘。

- **每个模型步骤（含工具续跑）注入上下文**：`ctx.session.hook("context", event => event.system.push({ type: "text", text }))`，
  每次出站模型请求前追加：
  1. 恒定引导 `SECTION_TEXT`（何时必须查库、`wiki_list → wiki_search → wiki_get` 步骤、写入/同步/工作区入口）；
  2. 当前 bundle（名 + 路径）、可用目录清单、各目录 `APPEND_SYSTEM_PROMPT.md` 规则正文（**每次现读盘，改了下一次模型调用即生效**）；
  3. 当前工作区上下文（`core.buildLocalWikiContext`，按**当前会话**的 `location.directory` 生成）。

  注入文本**只影响本次出站请求**，不写入会话历史或配置（官方文档约定）。`wiki_use` 写共享注册表全局默认，下一次请求即注入新库。

- **工作区 Wiki**：`wiki_local` 与工作区上下文都用**当前会话的 `location.directory`**（`ctx.session.get({ sessionID })`），
  不用插件实例的 `ctx.location.directory`——V2 官方文档明确前者是「插件实例加载的位置」，一个插件实例可以看到其他位置的会话。
  写入落 `<workspace>/.llm-wiki/workspace/`，不向上查找 `.llm-wiki`，无法定位时报错，不悄悄写错库。

## 安装

插件通过 OpenCode 配置顶层的 **`plugins`** 列表加载（V2 的键是 `plugins`，不是 V1 的 `plugin`；每个条目可以是包名、本地目录、`file://` URL，或 `{ package, options }` 对象）。本地路径必须指向**目录**（不是单个 `.ts`/`.js` 文件）。

### 本地目录（开发 / 本机）

在 `~/.config/opencode/opencode.jsonc`（或项目内 `opencode.jsonc`）加：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/llm-wiki/packages/opencode",
      "options": { "dataDir": "/absolute/path/to/your/wiki" }
    }
  ]
}
```

- 本包 `package.json` 声明了 `exports["."] = "./index.mjs"`（同一入口也导出为 `./server`），入口默认导出
  `Plugin.define({ id: "opencode-wiki", setup(ctx) })`。
- 本地开发跑测试前在 `packages/opencode` 执行 `npm install`（安装 `@opencode/plugin`，供 `node --test` 导入入口）；
  OpenCode 2.6.0 加载本地插件时由宿主解析 `@opencode/plugin`，实测不依赖本地 `node_modules` 也能加载。
- 改完插件文件后 OpenCode 会监听本地插件目录；改 `packages/core` 或 `packages/mcp/lib` 后要重跑
  `node packages/opencode/scripts/sync-vendor.mjs`，再新开会话或 reload。

### npm 包

插件是带 `exports` 的 npm 包，发布后用包名加载：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["@sidleo3/opencode-wiki"]
}
```

固定版本写 `"@sidleo3/opencode-wiki@0.11.1"`；需要 options 时用对象形式：

```jsonc
{
  "plugins": [
    { "package": "@sidleo3/opencode-wiki", "options": { "dataDir": "/absolute/path/to/your/wiki" } }
  ]
}
```

### 自动发现（可选）

OpenCode V2 也会自动加载项目 `.opencode/plugins/`（注意 V2 目录名是复数 `plugins`，V1 的 `plugin/` 也兼容发现）。官方建议 V2 用 `.opencode/plugins/`；本包主推上面的 `plugins` 配置方式，自动发现目录需要把包内容放进该目录。

## 配置

- **数据目录**：`options.dataDir` > 环境变量 `WIKI_DATA_DIR` > `~/.agents/wiki`。
- **命名 bundle（多目录）**：共享注册表 `~/.agents/wiki-registry.json`（`WIKI_REGISTRY_FILE` 可覆盖）；另可用
  `WIKI_BUNDLES="名=路径,名2=路径2"` 或 `options.dataDirs = { 名: "/abs/path" }` 声明（同名 `options` 优先）。
- **`wiki_use`**：写注册表 `active`，切换**全局默认**，影响所有形态与新会话（没有会话级临时切换）。
- **无图形化配置**：本形态没有 DSH 的设置页；改 `opencode.jsonc` / 注册表 / 环境变量。

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/llm-wiki/packages/opencode",
      "options": {
        "dataDir": "/absolute/path/to/default-wiki",
        "dataDirs": { "second": "/absolute/path/to/second-wiki" }
      }
    }
  ]
}
```

## 注入与成本

- `context` hook 在**每个模型步骤**发出前执行（包含工具调用后的续跑）；OpenCode 每次请求的 `event.system` 都是新的，因此**每次请求都会注入一份**。本插件每个请求只 push 一个 `{ type: "text", text }` 块，不重复注册/重复追加。
- 恒定层放在最前且逐字节稳定，bundle/规则/工作区这些易变内容在后；前缀不变时 provider 的前缀缓存可继续命中稳定部分，规则改动只让尾部失效。
- 预算：恒定层完整保留；bundle 概览 + APPEND 规则 ≤ 12,000 字符；工作区上下文 ≤ 4,000 字符；单次注入总量 ≤ 20,000 字符，超限时截断并在末尾写明去哪里看全文（`wiki_rules` / `wiki_local rules`），不静默丢内容。实测空 APPEND 的 demo bundle 下一次注入约 14.3k 字符（含本插件 `SECTION_TEXT`、bundle 路径/目录、工作区上下文）。
- 规则正文每次现读，不缓存；`wiki_use` 会清掉全局 bundle 解析缓存，下一次请求即生效。
- 任何注入失败都静默降级，**不向宿主抛出**：会话查询失败仍注入恒定层 + 全局 bundle；bundle 无法解析仍注入恒定层 + 工作区上下文；最差只注入恒定层。
- `title` 生成、`compaction` 等辅助请求不在 `context` hook 范围内（官方按请求类型分开注册），本插件只注册 `context`。

## 与 DSH 的差异

| 能力 | DSH（基准） | OpenCode V2 插件 |
|---|---|---|
| 15 个 `wiki_*` 工具 | ✓ | ✓ 同名同参同输出 |
| `wiki_local` 工作区 Wiki | ✓（会话工作区服务） | ✓（当前会话 `location.directory` → `.llm-wiki/workspace/`） |
| 恒定引导 + 当前 bundle/目录/APPEND 注入 | ✓（system prompt section + runtime context） | ✓（`context` hook 追加本次出站 system 文本；不写入历史） |
| 规则改动下一次调用生效 | ✓ | ✓（每次请求现读；实测改动后下一次运行生效） |
| `wiki_use` 全局默认 | ✓ | ✓ 写共享注册表 `active` |
| 图形化配置页 | ✓ | — 无（改配置/注册表/环境变量） |
| 与 MCP 工具描述重复的触发段 | — | 去掉（恒定引导已含同一段） |
| 工具名 | `wiki_*` | `wiki_*`（原生注册，无 MCP 前缀） |

## 工作区定位与限制

- `wiki_local` 和注入的工作区上下文取 `ctx.session.get({ sessionID })` 的 **`location.directory`**：
  - 工具调用用 `ToolContext.sessionID`；
  - `context` hook 用事件的 `sessionID`。
- 不使用插件实例的 `ctx.location.directory`（官方文档：那是插件实例加载位置，不一定是会话位置）。
- 会话找不到 / `location.directory` 为空 / 缺少 `sessionID` 时：`wiki_local` 返回可读的 `错误：…` 文本（不抛到协议层），注入只省略工作区上下文。**不会回退到插件实例目录**，避免悄悄写错库。
- 会话的 `subpath` 字段本插件不使用，工作区根就是 `location.directory`。
- 未实测：`worktree`、`/cd`、session move 后正在运行的调用（实现上每次调用都重新查会话，应当跟随新的 `location.directory`）；OpenCode Desktop GUI（只实测了 CLI `opencode run --standalone`）；npx/全局 npm 安装后的加载。

## 开发

```bash
node packages/opencode/scripts/sync-vendor.mjs     # 同步 packages/core 与 packages/mcp/lib/{tools,format}.mjs
cd packages/opencode && npm install && npm test    # 14 项 mock 宿主测试 + 仓库级 vendor-sync 闸门（均含 vendor 逐字节校验）
cd packages/opencode && npm run check              # node --check 全部源文件
node --test tests/vendor-sync.test.mjs             # 单独跑仓库级 vendor 漂移闸门（VENDOR_FORMS 已含 opencode；npm test 已包含）
```

`lib/tools.mjs` / `lib/format.mjs` 由 sync-vendor 从 MCP 形态同步，改它们请改 `packages/mcp/lib` 后重跑同步；`config.mjs` /
`core.mjs` / `instructions.mjs` / `local-wiki.mjs` / `plugin.mjs` 是 OpenCode 适配层自己的文件。`index.mjs` 只做宿主接线
（`import { Plugin } from "@opencode/plugin"`，默认导出 `Plugin.define({ id, setup })`），可测试逻辑在 `lib/plugin.mjs`，不直接 import SDK。

### 真实 CLI smoke（2026-12-17，本机 OpenCode 2.6.0）

用隔离 `HOME`（不碰用户现有 `~/.config/opencode`）和本地 mock OpenAI-compatible provider 实测：

- 配置 `plugins: [{ "package": "<repo>/packages/opencode", "options": { "dataDir": "<tmp>/bundle" } }]`，`providers.mock.package = "@opencode/ai/providers/openai-compatible"`，`settings.baseURL = http://127.0.0.1:49401/v1`。
- `opencode run --standalone --model mock/mock-model "..."` → mock provider 首次请求返回 `wiki_local` 工具调用（create `smoke/note`），第二次请求返回最终文本；命令 exit 0，日志无 ERROR，日志显示
  `loading plugin ... entrypoint=file:///.../packages/opencode/index.mjs`。
- 抓到的出站请求：27 个工具（12 个内置 + 16 个 `wiki_*`，含 `wiki_local`，schema 与 core 一致）；`wiki_local` 被模型直接调用成功，文件实际创建在
  `<workspace>/.llm-wiki/workspace/smoke/note.md`，`generated.by: agent:opencode-wiki/0.11.1`（不是插件实例目录）。
- 工具续跑的第二次模型请求（`messages` 含 `tool` 角色）中 `system` **再次**包含完整注入（14,152 字符，含 `SECTION_TEXT`、`当前知识库：default（<tmp>/bundle）`、工作区路径与 `【当前工作区 Wiki】`）；`options.dataDir` 生效。
- 加入 bundle 根 `APPEND_SYSTEM_PROMPT.md`（`SMOKE-APPEND-V1`）与 `<workspace>/.llm-wiki/workspace/AGENTS.md`（`SMOKE-LOCAL-RULE`）后重跑：两次模型请求的 `system` 都含 `SMOKE-APPEND-V1` 与 `SMOKE-LOCAL-RULE`（14,311 字符）；把 APPEND 改成 `SMOKE-APPEND-V2` 后下一次运行只含 V2（14,311 字符），规则刷新在真实宿主生效。

未验证项：OpenCode 2.6.0 桌面 GUI、Windows/Linux、npm 发布后的实际安装、worktree/`/cd`、`compaction`/`title` 注入（后者官方归类为不同 hook，本插件不注册）。

## 许可

MIT
