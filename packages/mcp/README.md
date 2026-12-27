# @sidleo3/mcp-wiki — MCP 服务端（llm-wiki 知识库）

给**任何支持 MCP 的 agent 宿主**（Claude Code / Cursor / Codex / …）提供 llm-wiki 通用知识库访问：
**内嵌 vendor-core，与 DSH 插件 `@sidleo3/dsh-wiki` / Codex 插件 `@sidleo3/codex-wiki` / Claude Code 插件 `@sidleo3/claude-wiki` / OpenCode 插件 `@sidleo3/opencode-wiki` / pi 扩展 `@sidleo3/pi-wiki` / MiMo Code 插件 `@sidleo3/mimo-wiki` / 豆包工作插件包 `@sidleo3/doubao-wiki` / skill CLI 完全相同的实现**
（`scripts/sync-vendor.mjs` 从 `packages/core` 同步），读写同一份 OKF v0.3 bundle（默认 `~/.agents/wiki`）。

设计目标：**在没有插件机制的宿主里，把体验做到尽量接近 DSH 版**——同样的 15 个 `wiki_*` 工具（同名/同参/同输出文本）、
同样的目录规则下发、同样的写入门控与 trust 语义。

工具一览（15 个）：`wiki_list` · `wiki_search` · `wiki_get` · `wiki_create` · `wiki_update` · `wiki_validate` · `wiki_lint` · `wiki_migrate` · `wiki_ingest` · `wiki_deprecate` · `wiki_rules` · `wiki_help` · `wiki_dirs` · `wiki_use` · `wiki_sync`。`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_ingest` 支持 `allow_private`（仅可信内网 URL，默认拒绝环回/私网/保留地址），目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`；`wiki_migrate` 默认干跑，`apply: true` 才落盘。

## 与 DSH 版的能力对照

| | DSH 插件 | MCP 形态 |
|---|---|---|
| 15 个 `wiki_*` 工具 | ✅ | ✅ 同名同参同输出（`test/parity.test.mjs` 逐字节对拍） |
| 恒定工具引导 | system-prompt section | `initialize` 的 `instructions` 字段 |
| 当前 bundle / 目录清单 / 各目录 `APPEND_SYSTEM_PROMPT.md` 规则 | runtime context 快照（每轮） | 同一段文本，随 `instructions` 一次下发 |
| 规则改动后即时生效 | 下一轮自动重读 | 需重连，或调 `wiki_rules` |
| `wiki_use` | 写注册表 `active`，切换全局默认 | 同左侧 |
| 命名目录 / 同步 / 体检的图形化面板 | Settings 卡片 | 无 GUI，用 `wiki_dirs` / `wiki_sync` / `wiki_lint` 工具 |
| 运行期网络 | 无（除 `wiki_sync`） | 无（除 `wiki_sync`），stdout 只走 JSON-RPC |

## 安装

### 方式 A：从本仓库直接跑（推荐，零额外步骤）

`bin/wiki-mcp.mjs` 已内嵌 vendor-core，只需装一次依赖（MCP SDK）：

```bash
cd packages/mcp && npm install --omit=dev
node "$PWD/bin/wiki-mcp.mjs" --check     # 自检：打印生效目录 / instructions / 15 个工具
```

### 方式 B：npm 安装

```bash
npm install -g @sidleo3/mcp-wiki     # 提供 wiki-mcp 命令
```

> **不要用 `npx -y` 启动。** 那样宿主会在首次运行/缓存失效时访问 npm registry——这是「完全本地运行」里唯一会漏网的地方。
> 宿主配置里请写**绝对路径的 node + 绝对路径的 `bin/wiki-mcp.mjs`**（顺带绕开 GUI 宿主 PATH 里没有 `/usr/local/bin` 的老问题）。

## 宿主配置

各宿主的字段名大同小异，核心就是「本地 stdio 服务 + 命令 + 参数」。下面三种为常见形态（**以各宿主文档为准**）：

**Claude Code**（项目根 `.mcp.json`，或 `claude mcp add wiki -s user -- node /abs/path/bin/wiki-mcp.mjs`）：

```json
{
  "mcpServers": {
    "wiki": {
      "command": "/usr/local/bin/node",
      "args": ["/abs/path/to/packages/mcp/bin/wiki-mcp.mjs"]
    }
  }
}
```

**Cursor**（`~/.cursor/mcp.json`，同一份 `mcpServers` 结构）：

```json
{
  "mcpServers": {
    "wiki": { "command": "/usr/local/bin/node", "args": ["/abs/path/to/packages/mcp/bin/wiki-mcp.mjs"] }
  }
}
```

**Codex**（`~/.codex/config.toml`）：

```toml
[mcp_servers.wiki]
command = "/usr/local/bin/node"
args = ["/abs/path/to/packages/mcp/bin/wiki-mcp.mjs"]
```

配好后重启宿主，模型侧应看到 15 个 `wiki_*` 工具（部分宿主会显示为 `mcp__wiki__wiki_list` 这类带前缀的名字，
指向的是同一个工具；`instructions` 里已说明这层映射）。

## 命令行参数与环境变量

```
wiki-mcp [--data-dir DIR] [--bundles 名=路径[,名=路径]] [--check]
```

| 项 | 说明 |
|---|---|
| `--data-dir` / `--dataDir` / `WIKI_DATA_DIR` | 数据目录，缺省 `~/.agents/wiki` |
| `--bundles` / `WIKI_BUNDLES` | 声明命名 bundle（如 `--bundles 工作=/abs/wiki,个人=~/notes/wiki`），与注册表合并、同名优先 |
| `--check` | 安装自检：打印生效目录 + `instructions` + 工具清单后退出 |
| `WIKI_REGISTRY_FILE` | 命名 bundle 注册表路径覆盖（默认 `~/.agents/wiki-registry.json`） |
| `WIKI_LANG` | 插件自有文案的语言：`zh` / `en` / `auto`；缺省依次跟随终端或系统 locale（非中文用英文）。用户 APPEND/AGENTS/知识条目不翻译 |

命名 bundle 注册表与其它形态**共享同一份**：`wiki_dirs` 查看、`wiki_use <名字>` 切换全局默认。

## 纯本地说明

- **传输**：stdio（宿主拉起的子进程 + stdin/stdout 管道），不开端口、不发心跳。
- **依赖**：`@modelcontextprotocol/sdk`（+ 其 peer `zod`）。core 本身零依赖，随包 vendor 进来。
- **网络**：只有 `wiki_sync` 会出网——本地库走外部 `git`（认证交给 git，core 不落 token）。
  不配远端时整库离线可用；要更硬的隔离，就别调用 `wiki_sync`。
- **stdout 是 JSON-RPC 通道**：本服务只往 stderr 写日志，`test/server.test.mjs` 有一项就是「stdout 每行都能 JSON.parse」。
- 「本地运行」不等于「数据不出本机」：检索命中的知识仍会作为工具返回内容进模型上下文——这与 skill/CLI 形态一致。

## 注入与规则：`instructions` 之外还有三条兜底

MCP 协议只在 `initialize` 时下发一次 `instructions`，因此规则送达有四条路，丢了哪条都不至于漏掉规则：

1. `instructions`：恒定工具引导 + 当前 bundle（名 + 路径）+ 可用目录 + 各目录 `APPEND_SYSTEM_PROMPT.md` 正文；
2. `wiki_rules`：随时取全库或某目录生效规则（含 `AGENTS.md` 门控链）；
3. `wiki get/create/update` 的响应末尾**自动附带**目标目录生效规则（这是 skill / 豆包 CLI 的行为，MCP 工具不附带）；
4. `wiki_use` 切库后，把新库的规则上下文直接附在切换结果里。

若你的宿主要求「常驻 system prompt」里必须出现使用要求，跑 `wiki prompt`（CLI）拿到一段可直接粘贴的文本，
写进宿主自己的「自定义指令 / 系统提示词 / 项目 AGENTS.md」即可——换任何宿主都是同一招。

## 测试

```bash
cd packages/mcp && npm install && npm test
# parity：15 个工具名/参数/描述与 DSH 插件对拍 + wiki_list/search/get/help 输出逐字节一致
# server：initialize instructions、tools/list、门控、（un)confirmed 写入、全局 wiki_use、非 git 库的 sync 报错、
#         MCP 写 → CLI 读回的跨形态一致性、手写协议帧验证 stdout 纯净
```

## 相关

- 数据格式：[`schema.md`](../../schema.md)（OKF v0.3 对齐）
- 目录规则与注入机制：[`SPEC-EXTENSIONS.md`](../../SPEC-EXTENSIONS.md)
- 其它形态：DSH 插件 [`packages/dsh`](../dsh)、Codex 插件 [`packages/codex`](../codex)、Claude Code 插件 [`packages/claude`](../claude)、OpenCode 插件 [`packages/opencode`](../opencode)、pi 扩展 [`packages/pi`](../pi)、MiMo Code 插件 [`packages/mimo`](../mimo)、Trae CLI 2.0 适配 [`packages/trae`](../trae)、skill + CLI [`packages/skill`](../skill)、豆包工作插件包 [`packages/doubao`](../doubao)
