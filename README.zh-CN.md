# llm-wiki

**给 AI agent 共用的 Markdown 知识库。**

[English](README.md) · [简体中文](README.zh-CN.md)

每个新会话，agent 都从零开始：上次弄明白的表结构、踩过的 SQL 坑、定下的口径，换一个会话或换一个工具就没了。llm-wiki 给 agent 一份本地、持久的纯 Markdown 知识库——一个 agent 把学到的写下来，其他 agent 之后都能查到；你自己也能用 Obsidian 打开、用 Git 管理，或者换一个工具继续用。

格式层严格遵循 **[Open Knowledge Format v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)**，维护方式沿用 [Karpathy 的 llm-wiki 范式](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)（ingest / query / lint + index / log）。十种宿主形态——DSH、Claude Code、Codex、OpenCode、pi、MiMo Code、豆包工作、Trae CLI、MCP 服务端、skill/CLI——共用同一个核心库，读写同一份 bundle。

![llm-wiki CLI 演示：list、search，以及自动附带 backlinks 的 get](docs/assets/demo.gif)

## 为什么用 llm-wiki

- **知识不跟着工具走。** bundle 就是一组 Markdown 文件。换 agent、换编辑器、换机器，知识都还在；需要多人多机就用 Git 同步。
- **为 agent 的使用方式而设计。** 渐进披露（`list → search → get`）、带自动 backlinks 的交叉链接、目录级规则（`AGENTS.md`、`APPEND_SYSTEM_PROMPT.md`）——通过各宿主支持的通道下发（有钩子的自动注入，没有的随 CLI 响应附带）。agent 不用每次重新交代，就知道去哪查、该怎么记。
- **知识库保持健康。** `wiki_validate` 校验 OKF 合规；`wiki_lint` 报断链、孤儿页、过期和缺 index；`index.md` / `log.md` 自动维护；`AGENTS.md` 写入门控和 `verified` 来源标记记录哪些内容经过人工确认。
- **零锁定、零魔法。** 严格 OKF v0.3，零自定义 frontmatter 字段。所有形态共用同一套核心实现，工具与规则处处一致。

## 快速开始

不用安装，只要有 Node，就能跑自带的 demo bundle：

```bash
git clone https://github.com/sidleo/llm-wiki.git
cd llm-wiki
export WIKI_DATA_DIR=examples/demo-bundle
node packages/skill/bin/wiki.mjs list                      # 先看全貌
node packages/skill/bin/wiki.mjs search revenue            # 再检索
node packages/skill/bin/wiki.mjs get computations/revenue  # 读明细，自动带 backlinks
```

接入你的 agent：在下方 [消费形态](#消费形态) 表格里选你的宿主。

## 语言

插件自有的文案全部提供中英文并自动切换。DSH 配置页与注入的提示词跟随 DSH 界面语言；其他形态依次读取 `WIKI_LANG`（`zh`、`en` 或 `auto`）、终端或系统 locale（`LC_ALL` / `LC_MESSAGES` / `LANG`，再回退系统 locale）。非中文环境统一使用英文。工具说明、结果、报错、帮助和 `wiki prompt` 输出同样适用。

用户撰写的内容不翻译：`APPEND_SYSTEM_PROMPT.md`、`AGENTS.md`、知识条目、库名与路径原样使用。宿主直接读取、没有运行时语言接口的静态文件（`SKILL.md`、hook 清单标签）同时提供中英文；运行时提示与消息自动切换。

## 消费形态

| 形态 | 安装 |
|------|------|
| DSH 插件 | `dsh plugin --profile web add @sidleo3/dsh-wiki` |
| Codex 插件 | `codex plugin add codex@personal`（见 packages/codex/README.md） |
| Claude Code 插件 | `claude --plugin-dir /path/to/packages/claude`，或从本地 marketplace 安装（见 packages/claude/README.md） |
| OpenCode 插件 | OpenCode 2.6.0+；把 `/path/to/packages/opencode` 加到 `~/.config/opencode/opencode.jsonc` 的 `plugins`（见 packages/opencode/README.md） |
| Trae CLI 2.0（复用 Codex 插件） | `traecli plugin install /path/to/packages/codex --name llm-wiki --yes`；仅 CLI（见 packages/trae/README.md） |
| pi 扩展 | `pi install npm:@sidleo3/pi-wiki` |
| MiMo Code 插件 | CLI：`~/.config/mimocode/mimocode.jsonc`；桌面端：`…/Xiaomi MiMo/engine-config/mimocode.jsonc` 的 `plugin` 加 `@sidleo3/mimo-wiki` 或本地路径（见 packages/mimo/README.md） |
| MCP 服务端 | 见 packages/mcp/README.md（宿主 MCP 配置里写绝对 node 路径） |
| skill + CLI | `~/.agents/skills/wiki/`（见 packages/skill/INSTALL.md） |
| 豆包工作插件 | `npx @sidleo3/doubao-wiki build` 出 ZIP，再在 豆包工作 → 市场/管理 → 添加 → 上传插件（见 packages/doubao/README.md） |

### 能力对照

最后核对：2026-12-24（DSH 0.4.0-alpha.1 与本地多目录 Wiki）；其余形态：2026-12-17。宿主 SDK 更新快，改动形态前先按 `AGENTS.md` 复查最新文档。

| 能力 | DSH 插件 | Codex 插件 | Trae CLI 2.0 | Claude Code 插件 | OpenCode 插件 | pi 扩展 | MiMo Code 插件 | MCP 服务端 | skill + CLI | 豆包工作插件 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| 15 个核心动作（list…migrate…sync） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 原生工具调用（不经 shell） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| 自动注入目录规则（`APPEND_SYSTEM_PROMPT`） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓¹ | — | — |
| 规则改动下一轮自动生效 | ✓² | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| 命名多库（`wiki_dirs` / `wiki_use`） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 工作区/项目 Wiki（`wiki_local` / `local`） | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| 多目录工作区/项目 Wiki（`root`） | ✓ | ✓ | — | — | — | — | — | — | — | — |
| Git 远端同步 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 读取/写入响应自动附带目录规则 | — | — | — | — | — | — | — | — | ✓ | ✓ |
| 图形化配置页（多库/同步/体检） | ✓ | — | — | — | — | — | — | — | — | — |

¹ MCP 只在 `initialize` 的 `instructions` 里下发一次（恒定引导 + 当前 bundle/目录/APPEND 规则），改动后要重连或调 `wiki_rules`。  
² DSH 的运行时上下文快照有 30 秒缓存，规则改动最迟约 30 秒进入下一轮。  
³ Claude Code 插件通过 `SessionStart` / `UserPromptSubmit` 的 `additionalContext` 注入（system-reminder，非 system prompt）；OpenCode 插件通过 V2 `ctx.session.hook("context")` 在每个模型步骤注入（含工具续跑）。Trae CLI 2.0 的能力来自未修改的 Codex 插件（15 个 `wiki_*` 工具 + hooks）；没有工作区 `wiki_local`，Trae CN GUI 3.4.22 未验证。
⁴ WorkBuddy 5.13.1 的本地第三方插件 hooks 已在自带 CLI 和桌面 UI 验证（`additionalContext` 进入模型请求）；MCP connector 在 CLI 可用（15 工具），但桌面会话启用 `strictMcpConfig` 会跳过插件 MCP，桌面 UI 中不可调用；目前没有 llm-wiki 形态包。  
多目录能力取决于宿主：DSH 提供有序的工作区环境资源，Codex 提供有序的项目根目录；其余宿主每个会话只有一个工作区/项目根，因此其 `wiki_local` / `local` 只读写一个库（仍接受 `root` 显式路径或 `primary`）。

工作区 Wiki：DSH、Claude Code、OpenCode、pi、MiMo 是 `wiki_local` 工具（DSH 按工作区注册；Claude Code 用 `CLAUDE_PROJECT_DIR`；OpenCode 用会话 `location.directory`；pi 用会话 `cwd`；MiMo 用 `input.directory`）；Codex 是 hook 告知的项目命令；skill / 豆包是 `wiki local`。`wiki_use` 在所有形态都是同一语义：写注册表 `active`，切换全局默认（CLI 另可用 `--local` 写当前项目指针）。Trae CLI 2.0 复用 Codex 插件，没有工作区 `wiki_local`。

所有形态读写**同一份 bundle**、行为一致——都复用 `packages/core`，无重复实现。

## 工作方式

```mermaid
flowchart LR
    A["DSH · Codex · Claude Code"] --> CORE["packages/core"]
    B["OpenCode · pi · MiMo Code · Trae CLI"] --> CORE
    C["MCP 客户端 · skill/CLI · 豆包工作"] --> CORE
    CORE --> BUNDLE["OKF v0.3 bundle<br/>Markdown + Git"]
    BUNDLE --> E["Obsidian · 编辑器 · Git 远端"]
```

所有 agent 通过同一组 15 个核心工具（`wiki_list`、`wiki_search`、`wiki_get`、`wiki_create` …）读写概念；部分宿主另有 `wiki_local` 管工作区或项目 Wiki。`index.md` 提供目录全貌，链接构成图，读取概念时自动显示 backlinks；`AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` 约定每个目录该怎么维护。

## 设计原则

1. **严格遵循 OKF v0.3**——官方规范是格式层的唯一事实源；零自定义 frontmatter 字段，消费层零魔法特性。
2. **通用、与业务无关**——不绑定任何领域或场景；同一份 bundle 任何 agent 都可读写。

## 特性

- **渐进披露**——每轮会话注入工具引导与当前 bundle / 分类清单；先 `wiki_list` 看全貌，再检索、再深入。
- **真实交叉链接 + 自动 backlinks**——概念用 Markdown 链接互相关联；读取一个概念时自动附带引用它的坑点与规则。
- **目录级规则（`AGENTS.md`）**——每个目录可定义写入门控（哪些概念类型需 human 确认）与行为约定，向上遍历取最近、子目录覆盖父目录。
- **目录级提示词注入（`APPEND_SYSTEM_PROMPT.md`）**——每个分类可自定义行为规则，所有形态规则内容一致、规则改动自动刷新（刷新时机见下方能力对照）：DSH 形态走「恒定 section + 运行时上下文快照」；pi 形态用 `before_agent_start` 钩子**每回合现读**并注入恒定引导 + 当前库/目录/APPEND + 工作区 Wiki 上下文；Codex 插件用 `SessionStart` / `UserPromptSubmit` hook 注入恒定引导 + 当前库/目录/APPEND（内容未变不重复，规则改动后在下一轮刷新，compact 后重建）；Claude Code 插件通过 `SessionStart` / `UserPromptSubmit` 的 `additionalContext` 注入恒定引导 + 当前库/目录/APPEND + 工作区上下文（system-reminder，非 system prompt；单条上限 10,000 字符）；OpenCode V2 插件用 `context` 会话 hook 在每个模型步骤（含工具续跑）前注入；Trae CLI 2.0 可直接安装未修改的 Codex 插件（仅 CLI；无 `wiki_local`；Trae CN GUI 3.4.22 未验证）；MCP 形态在 `initialize` 的 `instructions` 里下发同一段内容（协议只在连接时下发一次，改动后重连或调 `wiki rules`）；MiMo Code 插件用 `experimental.chat.system.transform` 在每次 LLM 调用前注入同一份恒定引导 + 当前 bundle/目录/APPEND 规则 + 当前工作区 Wiki 上下文（规则改了下一次调用就生效）；skill/CLI 形态宿主没有注入钩子，改用 `wiki rules`（不带参数 = 载入全部规则全文）+ `wiki get/create/update` 响应自动附带目标目录规则（规则随数据到达，不必记得先载入）；豆包工作插件包也没有可用的自动注入通道（个人插件虽有 hooks，但当前仅支持拦截/反馈，不支持注入上下文）：包里是一个自带 CLI 的技能，规则靠技能正文 + 项目 `AGENTS.md` 常驻要求 + 同样附带在响应里的规则。详见 [SPEC-EXTENSIONS.md](SPEC-EXTENSIONS.md)。
- **资料摄取 → 编译准备（`wiki_ingest`）**——文件 / 目录 / http(s) URL → 不可变原件 + 抽取文本缓存（按 sha256 + 抽取器版本增量）+ `type: Reference` 来源页（含预览与编译指引）；同一内容不重复抽取。core 不接模型：编译由宿主 agent 读抽取文本 → `wiki_search` 去重 → `wiki_create` 生成 `status: draft`、带 `sources` 与脚注的候选 → 人工确认后才 `confirmed`。显式指定的 PDF / Office / OCR 只登记原件并标 `unsupported`（适配器后置，零依赖不变）；目录输入只收可抽取的文本扩展名。
- **OKF v0.3 对齐**——概念 = 有 frontmatter 且 `type` 非空的 `.md`；根 `index.md` 可带 `okf_version` / `title` / `description` / `license`；信任层级只按当前验证事件（`verified.at >= generated.at`）；支持 `superseded_by`、path field 成图边、`x-*` 扩展键与未知键保留。旧 v0.2 / 未声明版本的 bundle 仍可读；`wiki_migrate`（CLI：`wiki migrate`，默认干跑，`--apply` 落盘）升级 `okf_version`、把根相对裸路径改为 `/` 开头、保留根元数据并移除 `log.md` frontmatter。
- **生命周期**——`stale_after` 过期、`status: deprecated` + `superseded_by`（概念级）与目录级批量停用、自动维护 `index.md` / `log.md`。
- **校验与体检**——`wiki_validate`（OKF 合规）与 `wiki_lint`（断链、模糊链接、孤儿页、过期、缺 index）。写入时自动自查本次写入的出链；`wiki_lint` 传 `fix: true`（CLI：`wiki lint --fix --apply`）把失效路径改写成规范 `/id.md`。
- **链接解析**——Markdown 链接（`/id.md`、相对路径）与 `[[wiki-link]]` 都按完整 id → 唯一短名 → 唯一标题依次解析；代码围栏内的链接忽略。失效路径仍可能靠短名命中，但会报为模糊链接以便改写。
- **多目录（命名 bundle）**——注册多个 wiki 目录为命名分支，可切换全局默认。
- **工作区与项目 Wiki**——DSH 工作区会话、ChatGPT Work / Codex 本地项目会话自动把可复用知识写进所属工作区或项目主目录。
- **在线知识库（Git 远端）**——`wiki_sync` / `wiki sync`：提交→拉取合并→推送，多机/多人协作；**绝不 force push**。`index.md` 本地重生成、`log.md` 取并集（不阻塞）；概念 / `AGENTS.md` 两侧都改则**停止同步并报清单**，绝不自动覆盖。
- **图形化配置（DSH Web GUI，DSH 0.1.7-rc.2 起；0.2.1-rc.2 已复核）**——同一个页面注册进两处：**设置 → llm-wiki**，以及**侧栏「插件」→ `@sidleo3/dsh-wiki`** 页面。知识库目录增删/改名/设默认、在线同步状态与同步/设置远端/克隆、检查与维护（校验/链接问题摘要 + 重建索引）；技术说明收进页面 infotip。运行参数属部署级配置（profile 的 `cordis.patch.yml`），页面刻意不提供编辑。

## 工作区与项目 Wiki

DSH 按会话所属工作区定位；pi 用会话 `cwd`、MiMo Code 用 `PluginInput.directory`、Claude Code 用 `CLAUDE_PROJECT_DIR`、OpenCode 用会话 `location.directory` 作工作区根——它们都使用 `<工作区>/.llm-wiki/workspace/`。ChatGPT Work / Codex 使用 `<主目录>/.llm-wiki/projects/<项目 ID>/`；共享主目录的不同项目按项目 ID 各有自己的 Wiki。Trae CLI 2.0 复用 Codex 插件，没有工作区 `wiki_local`。DSH 与 Codex 可配置多个目录：每个目录下已有的知识库默认都会被读取并标注来源，写入默认进主目录那份，次要目录只有已经建好知识库时才能用 `root` 写入；首次写副库时自动建好主目录的库骨架，拿不准就写主目录。其余形态仍只有一个工作区根。切换命令目录不改变落点；项目需要有本地运行时可访问的主目录。

符合条件的会话自动收到查阅和记录知识的提示，首次实际写入时建库。用户可在 Wiki 根目录及其子目录添加 `AGENTS.md`，约定知识内容和目录分工。项目内写入无需 Wiki 确认，使用 agent 来源标记。规则来源是内置提示和用户创建的 `AGENTS.md`。

## Wiki 目录结构（bundle）

一个知识库 = OKF v0.3 bundle：任意目录树；有 frontmatter 且 `type` 非空的 `.md` 是概念，其余 `.md`（README、SKILL 等）跳过。

```
my-wiki/
├── index.md                  # 保留文件：目录索引（渐进披露入口；根可带 okf_version）
├── log.md                    # 保留文件：时间线变更历史
├── AGENTS.md                 # 保留文件：写入门控（「## 门控」节）与目录约定
├── APPEND_SYSTEM_PROMPT.md   # 保留文件（可选）：注入 agent prompt 的分类行为规则
├── tables/
│   ├── orders.md             # 概念：YAML frontmatter（type: Table）+ 正文
│   └── customers.md
└── pitfalls/
    └── join-inflation.md     # type: Pitfall，交叉链接回 tables/orders.md
```

- **概念** = 一个 `.md` 文件：OKF 合规 frontmatter（`type` 必填）+ markdown 正文；概念 id = 相对 bundle 根的路径（如 `tables/orders`）。无 frontmatter 或无 `type` 的 `.md` 不是概念；非 `.md` 是 asset。
- **交叉链接**——用 `[label](/path.md)` 或 `[[wiki-link]]` 引用其他概念；读取一个概念时自动附带 backlinks（引用它的概念/坑点）。
- **保留文件**——OKF 保留名是 `index.md` / `log.md`（`log.md` 不得有 frontmatter）；`AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` 是本项目声明的目录规则扩展文件，也不作为概念。
- **资料摄取产物**——`references/raw/`（不可变原件）、`references/extracted/`（抽取缓存）、`references/ingest-manifest.json`（来源清单）都是 asset/缓存，不参与概念识别；`.md` 原件存为 `.md.raw` 以免被当作概念页。来源页本身是 `type: Reference` 概念（如 `references/<name>.md`）。
- **渐进披露**——从注入的 bundle/分类清单 → `wiki_list` → `wiki_search` → `wiki_get`。

## 仓库结构

```
llm-wiki/
├── schema.md               # 格式规范唯一事实源（OKF v0.3 对齐）
├── SPEC-EXTENSIONS.md      # 对 OKF 的扩展声明（AGENTS.md / APPEND_SYSTEM_PROMPT.md 保留文件）
├── packages/
│   ├── core/               # 共享核心：解析/链接图/检索/校验/lint/index-log/规则解析/摄取/迁移/同步
│   ├── dsh/                # DSH 插件 → npm @sidleo3/dsh-wiki
│   ├── pi/                 # pi 扩展 → npm @sidleo3/pi-wiki
│   ├── mcp/                # MCP 服务端（stdio）→ npm @sidleo3/mcp-wiki
│   ├── codex/              # Codex 插件（skill + 内置 MCP + hooks）→ npm @sidleo3/codex-wiki
│   ├── claude/             # Claude Code 插件（hooks + 内置 MCP + skill）→ npm @sidleo3/claude-wiki
│   ├── opencode/           # OpenCode V2 server 插件（JSON-Schema 工具 + context hook）→ npm @sidleo3/opencode-wiki
│   ├── trae/               # Trae CLI 2.0 适配（原样安装 Codex 插件）
│   ├── mimo/               # MiMo Code server 插件 → npm @sidleo3/mimo-wiki
│   ├── skill/              # skill 版 → SKILL.md + CLI `wiki`
│   └── doubao/             # 豆包工作插件包（plugin.json + 自带 CLI 的 skill + 图标）→ npm @sidleo3/doubao-wiki
├── examples/demo-bundle/   # 合成示例 bundle（Obsidian 可直接打开）
├── scripts/                # 开发辅助脚本
├── tests/fixtures/         # 合成测试数据
└── obsidian/               # Obsidian 模板 / Dataview 查询示例
```

## 工具（15 个）

`wiki_list` · `wiki_search` · `wiki_get`（附 backlinks）· `wiki_create` · `wiki_update` · `wiki_validate` · `wiki_lint` · `wiki_migrate` · `wiki_ingest` · `wiki_deprecate` · `wiki_rules` · `wiki_help` · `wiki_dirs` · `wiki_use` · `wiki_sync`

### 资料摄取与编译（`wiki_ingest` / `wiki ingest`）

`wiki_ingest` 接受本地文件、目录或 http(s) URL：原件写入 `references/raw/`（不可变），Markdown / 文本 / HTML / 网页正文进入 `references/extracted/`，来源清单在 `references/ingest-manifest.json`；同一内容按 sha256 + 抽取器版本跳过重复抽取，内容变化会新建原件与来源页并保留旧原件。每个来源还会生成 `references/<name>.md`（`type: Reference`），正文含预览与下一步编译指引。

```bash
wiki ingest ./docs/notes/             # 目录（跳过隐藏文件与非文本）
wiki ingest ./contract.md             # 单个文件
wiki ingest https://example.com/article
```

PDF / Office / 图片 / 扫描件当前只登记原件并标记 `unsupported`（不引入依赖，适配器后置）；目录输入只收可抽取的文本扩展名。编译由 agent 完成：读抽取文本 → `wiki_search` 去重 → `wiki_create` 生成 `status: draft`，通过 `sources` 参数指向原件、正文加 `[^raw]` 脚注的候选 → 展示给用户确认后才用 `confirmed: true`。

限制与安全：本地单个文件（及 URL 响应）上限 20 MB；显式指定的超大文件或疑似凭据/私钥文件直接拒绝。目录输入最多处理 1000 个可抽取文件（超过则拒绝，请拆分后分批摄取），跳过隐藏项、`node_modules`、符号链接、非文本、超大文件与疑似凭据，并在报告中分类计数。文本解码支持 UTF-8 / UTF-16 BOM、HTML `<meta charset>` 与 HTTP charset，非 UTF-8 回退 GB18030 / Windows-1252；HTML 抽取按标签扫描，属性中的 `>` 不会破坏正文。

URL 抓取默认拒绝环回/私网/保留地址与带凭据的 URL，重定向逐跳校验；确需内网页面时显式传 `allow_private`（工具）/ `--allow-private`（CLI）。查询参数除常见安全字段外全部脱敏。详见 `wiki help ingest`。

### 在线知识库（Git 远端同步）

```bash
# 已有本地 bundle：挂远端并首推（--name 同时注册为命名目录）
wiki sync init --remote git@host:group/wiki.git --name 团队库 --use

# 新机器：克隆并注册
wiki sync clone git@host:group/wiki.git ~/Documents/llm-wiki --name 团队库 --use

# 日常：先看状态，再同步（提交本地改动 → 拉取合并 → 推送）
wiki sync status
wiki sync --message "口径补充"
```

冲突策略：`index.md`（派生文件）同步时按目录树重新生成；`log.md`（追加式）按日期块取并集；概念 / `AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` 属人工撰写内容，冲突时同步停止、报冲突清单并把工作区恢复到同步前（本地提交保留），人工解决后重跑即可。凭证交给 git（SSH agent / credential helper），本工具不保存 token，也绝不 force push。详见 `wiki help sync`。

### 图形化配置（DSH Web GUI）

设置 → **llm-wiki**（或侧栏「插件」→ `@sidleo3/dsh-wiki` 页面；DSH 0.1.7 起同一页面注册进这两个 slot，slot 契约已在 0.2.1-rc.2 复核）：

| 区块 | 能改什么 | 落到哪 |
|------|----------|--------|
| 知识库目录 | 增删/改名/设默认、新增本地目录（表单展开） | `~/.agents/wiki-registry.json`（与 CLI/pi 共享，移除只取消登记不动数据） |
| 在线同步 | 同步状态（远端/分支/待推送/待拉取/未提交/冲突）+ 同步/设置远端/克隆 | 走 core `git.mjs`，与 `wiki_sync` 同一实现 |
| 检查与维护 | 格式与链接校验（通过或问题摘要）、重建索引 | core `validateBundle`/`lintBundle`/`refreshIndex` |

（运行参数不在配置页里：数据目录、注入 section 名/order、各上限、缓存 TTL 都是部署级配置，改 profile 的 `cordis.patch.yml`。）

## 多目录（命名 bundle）

默认数据目录 `~/.agents/wiki`；要管理多个 wiki 目录，用「命名 bundle」注册与切换：

- **注册表**（跨所有形态共用，默认 `~/.agents/wiki-registry.json`，env `WIKI_REGISTRY_FILE` 覆盖）：

  ```json
  { "bundles": { "工作": "/abs/path/a", "个人": "~/notes/wiki" }, "active": "工作" }
  ```

- **DSH 插件**也可在配置里声明式注册（与注册表合并、同名配置优先）：

  ```yaml
  - id: wiki-registry
    config:
      dataDirs:
        工作: /abs/path/a
        个人: ~/notes/wiki
  ```

- **切换**——`wiki_use <name>`：写注册表 `active`，切换全局默认（影响所有形态与新会话）。`wiki_dirs` 查看分支。CLI 用 `wiki dirs` / `wiki use NAME`（`--local` 写当前项目指针），每条命令可 `--wiki NAME` 指定。
- 解析顺序（无显式 name）：注册表 `active`（若为已知名字）→ `default`（`dataDir` 兜底）。详见 `wiki help bundle`。

## 测试

```bash
node --import ./tests/locale-zh.mjs --test --test-concurrency=1   # 全量 392 项 —— 不要用 `tests/*.test.mjs` 通配符：会静默跳过 `*-test.mjs` 的 DSH 测试文件
node scripts/smoke-test.mjs              # 37 项：core 工具链 + 注册表 + ingest/lint 端到端
node tests/dsh-mock-test.mjs             # 35 项：DSH 插件（mock 宿主）工具注册 + 注入分层 + 门控 + 多目录 + 同步诊断
node --test tests/dsh-config-test.mjs    # 9 项：配置页宿主半（/api/dsh-wiki/* 路由）
node --test tests/git-sync.test.mjs      # 9 项：Git 远端同步（顺序写/并发 log/index 冲突/概念冲突/错误路径）
node --test tests/dsh-client-bundle-test.mjs   # 8 项：配置页产物契约（两个 slot）+ jsdom 渲染冒烟
node --test tests/dsh-020-contract-test.mjs    # 10 项：DSH 0.2.0 契约离线固化（基线模块 / peer 门 / 两个 slot / 宿主半工具与路由）
node --test tests/i18n.test.mjs           # 6 项：core + MCP 中英自动切换
node --test tests/okf-v03.test.mjs        # 14 项：OKF v0.3 概念/信任/生命周期/路径/迁移
node --test tests/ingest-pipeline.test.mjs # 20 项：文件/目录/URL 摄取、原件与抽取缓存、编译指引、隐私、编码/HTML/凭据扫描与上限
node --test tests/p0-hardening.test.mjs  # 8 项：YAML/CRLF、并发锁、路径校验、sources 工具契约
node --test tests/p1-cli.test.mjs        # 4 项：CLI dirs、ingest 失败退出码、get trust/superseded_by、帮助输出
node --test tests/p1-okf.test.mjs        # 13 项：单值 sources/百分号编码迁移、path fields 确定解析、v0.2 回退、引用式链接、边界
node --test tests/p1-host.test.mjs       # 1 项：wiki_help 主题 schema（DSH/MCP）
node --test tests/p1-perf.test.mjs       # 2 项：链接图缓存失效、suggestTargets 近似名
node --test tests/p1-ref-links.test.mjs  # 3 项：引用式多行定义（解析、relink、migrate）
node --test packages/dsh/test/i18n.test.mjs   # 4 项：DSH 宿主/客户端语言切换
(cd packages/pi && npm install && npm test)   # 39 + 8 项：pi 扩展（mock pi，中英）+ vendor-sync
(cd packages/mcp && npm install && npm test)   # 19 + 8 项：MCP 形态（SDK stdio 客户端端到端 + 与 DSH 插件中英对拍 + stdout 纯净）+ vendor-sync
(cd packages/codex && npm test)               # 20 + 8 项：Codex 插件（manifest/hook、项目归属、零依赖 MCP 与中英工具契约对拍）+ vendor-sync
(cd packages/claude && npm test)              # 31 项：Claude Code 插件（hooks、16 工具 MCP、工作区 Wiki、中英、vendor 对拍）
(cd packages/opencode && npm install && npm test)  # 14 + 8 项：OpenCode V2 插件（context hook、16 个 JSON-Schema 工具、会话工作区、中英）+ vendor-sync
(cd packages/trae && npm test)               # 4 + 20 项：Trae CLI 2.0 Codex 兼容适配 + Codex 插件测试
(cd packages/mimo && npm install && npm test)   # 10 + 8 项：MiMo Code 插件（mock 宿主：工具注册/参数校验/每轮注入/全局默认切换、中英）+ vendor-sync
(cd packages/doubao && npm test)              # 21 + 8 项：豆包工作插件包（构建/ZIP/plugin.json/图标/校验/skill CLI 对拍、中英）+ vendor-sync
(cd packages/skill && npm test)               # 4 项：skill CLI 中英文输出
node --test tests/local-wiki.test.mjs    # 13 项：工作区隔离、OKF 写入、多目录 root/别名选择、主库骨架写入顺序、DSH 0.4 回退和并发日志
node --test tests/three-forms.test.mjs   # 5 项：三形态读写同一 bundle 一致性
node --test tests/ref-abs-path.test.mjs  # 19 项：概念引用带真实绝对路径（尖括号包裹）、id 语义未被污染、cwd 相对解析死链锁死
node --test tests/overview.test.mjs      # 24 项：wiki_list 全量清单（每条标题都列出、不带绝对路径、不静默截断、不切断半行）
node --test tests/new-forms.test.mjs      # 17 项：Claude Code / OpenCode / Trae 与真实 CLI 加载的独立验收测试
node --test tests/vendor-sync.test.mjs   # 8 项：vendor-core 快照与 packages/core 逐字节一致（dsh/mcp/pi/codex/claude/opencode/doubao/mimo + skill bin/wiki-core）+ 工具层对拍 + skill npm 文件清单（守「改 core 忘同步 vendor」的假绿）
#   ^ 同时追加进 packages/{mcp,pi,codex,mimo,doubao} 的 test script（claude / opencode 也有等价的包内 vendor/工具层对拍；OpenCode 的 npm test 还会跑本闸门）：这些形态优先加载 vendor-core，
#     快照落后就会静默跑旧逻辑 —— 闸门必须跑在它们跑的地方，否则形同虚设。
```

基线断言通过 `tests/locale-zh.mjs` 固定为中文；新增双语用例显式设置 `WIKI_LANG=en`。单独跑测试时若要验证英文，可在命令前设置 `WIKI_LANG=en`。

CI（`.github/workflows/ci.yml`）在 push / PR 上用 `npm ci` 按已提交的 `package-lock.json` 安装 mcp / opencode / pi / mimo 依赖，用 `pnpm install --frozen-lockfile` 按已提交的 `pnpm-lock.yaml` 安装 DSH 构建依赖，随后运行根测试、smoke、DSH i18n / typecheck 与各包测试。

可选：把 `WIKI_REAL_BUNDLE` 设为本地 bundle 路径后，`tests/overview.test.mjs` 与 `tests/ref-abs-path.test.mjs` 会运行只读的真实 bundle 抽查；未设置时自动跳过。

## 许可

MIT
