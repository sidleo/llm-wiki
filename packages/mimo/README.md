# @sidleo3/mimo-wiki — MiMo Code 的 llm-wiki 知识库插件

为 [MiMo Code](https://github.com/XiaomiMiMo/MiMo-Code)（小米，OpenCode 系 CLI）提供 llm-wiki 通用知识库访问：
**内嵌 vendor-core，与 DSH 插件 `@sidleo3/dsh-wiki` / Codex 插件 `@sidleo3/codex-wiki` / Pi 扩展 `@sidleo3/pi-wiki` / MCP 服务端 `@sidleo3/mcp-wiki` / skill CLI 读写同一份
OKF v0.3 bundle（默认 `~/.agents/wiki`）**。

MiMo Code 里能用插件时优先用本形态，而不是 MCP：没有常驻 MCP 子进程，也不走「连接时一次性的 `instructions`」。

## 能力

MiMo Code server 插件，注册 15 个 `wiki_*` 工具（与 DSH / MCP 形态同名同参同输出）+ `wiki_local`（当前工作区 Wiki），
并通过 `experimental.chat.system.transform` **每次 LLM 调用前**注入：

- 恒定引导（何时必须查库、`wiki_list` → `wiki_search` → `wiki_get` 的步骤、写入与同步入口）；
- 当前 bundle（名 + 路径）、可用目录清单、各目录 `APPEND_SYSTEM_PROMPT.md` 规则正文（现读，改了下一次调用就生效）；
- 当前工作区 Wiki 上下文（以 `PluginInput.directory` 为根，落 `<项目>/.llm-wiki/workspace/`，提示 `wiki_local` 的用法）。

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
| `wiki_local` | 当前工作区 Wiki（`<项目>/.llm-wiki/workspace/`）：list/search/get/rules/create/update/validate/migrate |

`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_ingest` 支持 `allow_private`（仅可信内网 URL，默认拒绝环回/私网/保留地址）；`wiki_migrate` 与 `wiki_local` 的 `migrate` 都是默认干跑、`apply: true` 落盘。

## 安装

要求 **MiMo Code CLI ≥ 0.1.16**（`@mimo-ai/plugin` SDK 由宿主提供，见 [plugin-host-sdk](https://github.com/XiaomiMiMo/MiMo-Code/blob/main/docs/compose/spec/plugin-host-sdk.md)）；桌面端也可用，见下。

### CLI

在 `~/.config/mimocode/mimocode.jsonc` 的顶层加 `plugin`：

```jsonc
{
  "plugin": ["/absolute/path/to/llm-wiki/packages/mimo"]
}
```

路径相对声明它的配置文件解析；也可以用 `file://` URL。发布 npm 后可写包名
`@sidleo3/mimo-wiki`，或执行 `mimo plugin @sidleo3/mimo-wiki -g`。

### 桌面端（26.1209.91715 实测可用）

桌面端跑的是 Node 引擎，不提供宿主 SDK，且只加载 `MIMOCODE_CONFIG_DIR`
（macOS：`~/Library/Application Support/Xiaomi MiMo/engine-config/`）内配置文件声明的插件。
桌面每次启动会重写那里的 `mimocode.json`（只含它自带的工具插件），并清空
`engine-config/{tools,plugins,skills}`，但**不会删除同目录的 `mimocode.jsonc`**，会与
`mimocode.json` 合并加载。因此单独建一个：

```jsonc
// ~/Library/Application Support/Xiaomi MiMo/engine-config/mimocode.jsonc
{
  "plugin": ["/absolute/path/to/llm-wiki/packages/mimo"]
}
```

重启桌面端生效。全局 `~/.config/mimocode/mimocode.jsonc` 里的 `plugin` 在桌面端会被过滤掉
（来源不在 `MIMOCODE_CONFIG_DIR` 内），只认 engine-config 里声明的。

Node 下没有宿主注入的 SDK，`@mimo-ai/plugin` 要从插件自己的 `node_modules` 解析——本包已把它
列进 `dependencies`；本地源码目录先 `npm install`。这是一条未公开、由 app 自己管理的入口，
桌面版本升级后需回归。

如果之前为本机配了 `mcp.wiki`（`packages/mcp/bin/wiki-mcp.mjs`），**要把它停用**，
否则 MCP 与插件会同时注册一套 `wiki_*` 工具、重复占上下文。改完新开会话生效。

注意：MiMo Code 还会把 `~/.claude.json` 的 `mcpServers` 合并进来。若那里也有 `wiki`，
删掉 `mimocode.jsonc` 里的 `wiki` 后它会从 Claude 配置重新出现；要在 `mimocode.jsonc` 里保留一条
同名的 native `wiki` 并设 `"enabled": false`（同名 native 优先，Claude 的那条会被跳过），
这样只禁掉 wiki，`context7` 等其它 Claude MCP 仍照常导入：

```jsonc
{
  "plugin": ["/absolute/path/to/llm-wiki/packages/mimo"],
  "mcp": {
    "wiki": {
      "type": "local",
      "command": ["/absolute/path/to/node", "/absolute/path/to/llm-wiki/packages/mcp/bin/wiki-mcp.mjs"],
      "enabled": false
    }
  }
}
```

## 配置

- 数据目录默认 `~/.agents/wiki`；`WIKI_DATA_DIR` 覆盖。
- 多目录（命名 bundle）：注册表 `~/.agents/wiki-registry.json`（`WIKI_REGISTRY_FILE` 覆盖）；
  `WIKI_BUNDLES="名=路径,名2=路径2"` 或 plugin 的第二元素 `options.dataDirs`。
- plugin 配置可带 options（tuple 形式）：

```jsonc
{
  "plugin": [["/absolute/path/to/llm-wiki/packages/mimo", { "dataDir": "/absolute/wiki" }]]
}
```

- `wiki_use` 写注册表 `active`，切换全局默认，影响所有形态与新会话。

## 与 MCP 形态的对照

| | MCP 服务端 | MiMo Code 插件 |
|---|---|---|
| 15 个 `wiki_*` 工具 + `wiki_local` | ✅ | ✅ 同名同参同输出 |
| 规则下发 | `initialize` 的 `instructions`，只在连接时一次 | `system.transform` 每次 LLM 调用前现读，改了下一步生效 |
| 额外进程 | 一个 stdio Node 进程 | 无（在 MiMo 进程内） |
| 工具描述里的重复触发段 | 每个读类工具前都带「何时用」 | 去掉，恒定引导里已有同一段（省上下文） |
| `wiki_use` | 写注册表 `active`，全局默认 | 同左侧 |
| 图形化配置 | ❌ | ❌（改 `mimocode.jsonc` / 注册表 / 环境变量） |
| 工作区/项目级 `wiki_local` | ❌ | ✅（`input.directory` → `.llm-wiki/workspace/`） |

## 限制

- 插件的 `experimental.chat.system.transform` 等 hook 属于 MiMo Code 的实验 API（`@mimo-ai/plugin` 0.1.x），升级宿主后需回归。
- 桌面端入口依赖 app 管理的 `engine-config/mimocode.jsonc`（非公开契约，版本升级可能变）；桌面端会忽略全局配置里的 `plugin`。
- 只注册工具 + 注入；MiMo 的 TUI 插件本形态没有使用。

## 开发

```bash
node packages/mimo/scripts/sync-vendor.mjs     # 同步 packages/core 与 packages/mcp/lib/{tools,format,instructions}.mjs
(cd packages/mimo && npm install && npm test)   # mock MiMo host 测试
node --test tests/vendor-sync.test.mjs          # vendor/工具层漂移闸门
```

`index.mjs` 只做宿主接线（`import { tool } from "@mimo-ai/plugin"`）；可测试的逻辑在 `lib/plugin.mjs`，
它不直接 import SDK，由调用方传入 `tool`（`tool.schema` 是 zod）。
`lib/tools.mjs` / `format.mjs` / `instructions.mjs` 由 sync-vendor 从 MCP 形态同步，改它们请改 `packages/mcp/lib` 后重跑同步。
