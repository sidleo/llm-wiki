---
name: wiki
version: 0.11.0
description: 工作知识库（OKF v0.3 markdown bundle，用 `wiki` CLI 读写）：事实与结构、约定与口径、流程与规范、经验与坑点。引用既有事实/结构（表字段、接口、清单、术语、组织）、遵守既有约定/口径（指标算法、命名、流程、权限）、动手前遵循既有做法与红线（SQL、代码、环境、报表、发布）、排查不一致/报错/踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」、知识库、表口径文档、取数经验、SQL 知识库、接口文档、踩过的坑、llm-wiki、OKF、knowledge bundle、agent knowledge 时，先查库再回答或动手。也负责记录可复用知识、收录外部资料、体检（断链/过期/索引）与多机/多人同步。 Working knowledge base (OKF v0.3 markdown bundle, `wiki` CLI). Query the wiki before answering or acting when citing facts/structures (tables, fields, APIs, inventories, glossary, org), conventions/definitions (metrics, naming, workflows, permissions), practices/red lines (SQL, code, env setup, reports, releases), or investigating inconsistencies, errors, and pitfalls; or when the user mentions rules, a previous pitfall, wiki definitions, knowledge base, SQL knowledge base, knowledge bundle, agent knowledge, Open Knowledge Format, llm-wiki, or OKF. Also record reusable knowledge, ingest external sources, health-check (broken links, stale entries, index), and sync across machines or people.
metadata:
  requires:
    bins: ["wiki"]
  cliHelp: "wiki --help"
  bundle-format: "OKF v0.3 (https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)"
  data-dir-default: "~/.agents/wiki（可用 --dataDir 或 WIKI_DATA_DIR 覆盖 / override with --dataDir or WIKI_DATA_DIR）"
  multi-bundle: "命名 bundle：注册表 ~/.agents/wiki-registry.json；wiki dirs 查看、wiki use NAME（全局默认）/ --local（项目）切换、--wiki NAME 指定。Named bundles: registry ~/.agents/wiki-registry.json; wiki dirs lists, wiki use NAME (global default) / --local (project) switches, --wiki NAME selects."
---

# llm-wiki Skill

> **Language / 语言**：若用户使用中文，按下方「中文指南」执行；否则按「English Guide」执行。两套指令等价，命令、工具名、路径与格式字面量一致；静态文件不读取运行时 locale，只需按其中一套执行，不要混用。
> **Language / 语言**: If the user communicates in Chinese, follow the Chinese guide（中文指南）below; otherwise follow the English guide. Both guides are equivalent; commands, tool names, paths, and format literals are identical. This static file does not read the runtime locale; follow only one guide, not both.

# 中文指南

一个知识库（OKF v0.3 + llm-wiki 范式）的通用访问层。**格式与数据是唯一事实**：任何 agent（本 skill 只是其中之一）都能读写同一 bundle。

> CLI 位置：`wiki`（在 PATH 中时直接用；装法见 `~/.agents/skills/wiki/scripts/install.sh`）。
> 若宿主报 `command not found`（GUI 应用的 PATH 常不含 /usr/local/bin），
> 改用绝对路径调用：`node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <子命令>`。
>
> **宿主已装 llm-wiki MCP 服务端时优先用它**（`@sidleo3/mcp-wiki`，见 `packages/mcp/README.md`）：
> 同样 15 个 `wiki_*` 工具（同名/同参/同输出），少一次「先加载 SKILL.md 再拼 shell」的往返，
> 写入不必走临时文件与引号转义，规则还会经 MCP `instructions` 在连接时下发。
> 本 Skill 是无 MCP 宿主 / 未装 MCP 时的兜底。

## 0. 主动使用条款（本 skill 的核心价值）

**先查库、再动手**。以下情况**必须**先查库，不许凭记忆答（下列为**领域举例**，触发条件按「知识的类型」判断，你库里实际收录什么以 `wiki list` 与目录规则为准）：

- 要引用**既有事实或结构**（字段/接口/清单/术语表/组织架构）→ `wiki search <关键词>`，命中就读 `wiki get <id>` 全文
- 要遵守**既有约定或口径**（算法、命名、流程、权限、过滤与时间范围）→ 先 `wiki search`；没命中就先实际探查再回答，不臆造
- **动手之前**（写 SQL / 写代码 / 配环境 / 出报表 / 发布）→ 先读该分类的**规则与红线**；读到的坑点（Pitfall）必须遵守
- **对不上 / 不一致 / 报错要排查** → 先查同类踩坑记录，再排查、再下结论
- 用户说「按我们的规定」「上次那个坑」「库里的口径」→ 先查库

**主动记录**（不必等用户吩咐；细节规则以 `wiki rules` 的输出为准）：

- 用到库里没有的**事实/结构**（新表、新接口、新系统、新术语）→ 探查后用 `wiki create` 补录
- 踩了坑 / 查出根因 → 记 `Pitfall`；与用户确认过的口径/约定 → 记 `Metric` 或 `Attested Computation`
- 规则声明需 human 确认的类型 → 先向用户展示、确认后加 `--confirmed`
- 收尾可 `wiki lint` 看断链/缺失清单

**把上面这些变成宿主的常驻要求（建议做一次）**：本 skill 只在宿主加载它时才生效，
宿主是否加载、加载后会不会真去查库，不由我们决定。跑 `wiki prompt` 拿到一段可直接粘贴的
「宿主常驻要求」，写进**宿主自己的**「自定义指令 / 系统提示词 / 项目 AGENTS.md」——
相当于替这个宿主补上每轮注入（你有文件权限就直接写，没有就让用户粘贴）。
换任何新宿主都是同一招；DSH 插件、Codex 插件、pi 扩展与 MCP 形态会自动下发（MCP 经 `instructions`，见 packages/mcp/README.md），不需要。详见 `wiki help prompt`。

## 1. 何时使用本 Skill

以下场景应使用本 skill：

- 需要检索/查询工作环境的知识库（表结构、字段、口径、坑点、指标、流程）
- 用户提到「知识库」「表口径」「这个表怎么查」「踩过的坑」等，且存在 `~/.agents/wiki`（或 `WIKI_DATA_DIR`）bundle
- 需要把新的源资料/经验写入知识库（create / ingest）
- 需要体检知识库（validate / lint）或停用整块知识（deprecate）
- 需要多机/多人共享同一份知识库（`wiki sync`，Git 远端）

## 2. 前置条件

1. `wiki` CLI 已安装且可用（`metadata.requires.bins: ["wiki"]`）。安装：`bash ~/.agents/skills/wiki/scripts/install.sh`（软链到 /usr/local/bin）。
   **若宿主找不到 `wiki`**（GUI 应用的 PATH 常常没有 /usr/local/bin）：用绝对路径
   `node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <子命令>`，或让用户把 /usr/local/bin 加进宿主 PATH。
2. 默认数据目录 `~/.agents/wiki`；其他路径用 `--dataDir DIR` 或 `WIKI_DATA_DIR`。
3. 多目录：命名 bundle 注册在 `~/.agents/wiki-registry.json`（`{ "bundles": { "名字": "/path" }, "active": "名字" }`）；`wiki dirs` 查看分支、`wiki use NAME`（全局默认）或 `--local`（项目指针）切换、命令加 `--wiki NAME` 指定。
4. 若目录不存在或为空，可用 demo bundle 参考结构：仓库 `examples/demo-bundle/`。

## 3. 标准链路（渐进披露）

与 llm-wiki 的 index.md 渐进披露一致——**先看规则、再看全貌、再按需取明细**：

0. `wiki rules` —— **开工第一步**：载入各分类 `APPEND_SYSTEM_PROMPT.md` 行为规则全文
   （本 skill 无 system prompt 注入，这一步就是替代入口；`wiki get/create/update` 的响应
   也会自动附带目标目录的规则，兜住忘记的情况）
1. `wiki list [--dataDir DIR]` —— 目录树与全部概念（type/title/id）
2. `wiki search <关键词> [--type T] [--tag TAG]` —— 关键词检索（匹配 frontmatter + 正文）
3. `wiki get <id 或 title>` —— 读单个概念全文，**自动附 backlinks（谁引用了它 → 相关坑点/概念自然出现）+ 该目录生效规则**
4. 需要校验/体检：`wiki validate` / `wiki lint`

## 4. 命令速查

| 命令 | 作用 |
|------|------|
| `wiki list [--type T] [--status S]` | 列出全部概念（按目录分组） |
| `wiki search QUERY [--type T] [--tag TAG]` | 关键词检索 |
| `wiki get ID` | 读单概念（id 或 title），附 backlinks |
| `wiki create PATH --type TYPE [--title T] [--description D] [--body @file] [--tags a,b] [--sources JSON] [--confirmed]` | 新增概念（`--sources` 为 OKF sources 列表 JSON，每项含 `resource`） |
| `wiki update ID [--title T] [--description D] [--body @file] [--status S] [--sources JSON] [--clear-status] [--confirmed]` | 更新概念（只改传入字段） |
| `wiki validate` | OKF v0.3 合规校验 |
| `wiki migrate [--apply] [--to VER]` | 把当前 bundle 迁移到 OKF v0.3（默认干跑；`--apply` 落盘，保留根元数据、改写根相对裸路径、移除 `log.md` frontmatter） |
| `wiki lint [--fix [--apply]]` | 体检：断链/模糊链接/孤儿/过期/缺 index；`--fix` 把失效路径改写成规范 `/id.md`（缺省干跑，`--apply` 才落盘） |
| `wiki status` | 一屏健康摘要：概念/目录数、OKF、体检计数、在线同步 |
| `wiki ingest SOURCE [--ref-dir DIR] [--allow-private]` | 摄取文件 / 目录 / URL：不可变原件存入 `<ref_dir>/raw/`（原始 `.md` 存为 `.md.raw` 以免被当作概念页）、抽取文本缓存（按 sha256 + 抽取器版本增量）、生成带编译指引的来源页。支持 MD/文本/HTML/网页；目录输入只收可抽取的文本扩展名并跳过隐藏文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`（PDF/Office/OCR 适配器后置）；URL 默认拒绝本机/私网/保留地址与带凭据链接，需内网时显式 `--allow-private` |
| `wiki deprecate DIR` | 目录级批量标 `status: deprecated` |
| `wiki rules [DIR]` | **载入规则**：不带 DIR = 本 bundle 全部 `APPEND_SYSTEM_PROMPT.md` 正文（= 本应被注入的全文）+ 根 AGENTS.md；带 DIR = 该目录生效的 APPEND 链 + AGENTS.md 门控链 |
| `wiki prompt [--raw] [--full] [--mcp]` | 生成「宿主常驻要求」文本（贴进宿主的自定义指令/系统提示词）；`--mcp` 输出 MCP 工具版文案，见 `wiki help prompt` |
| `wiki index [DIR]` | 重生成目录 index.md（写操作已自动维护，手工修复时用） |
| `wiki sync [status\|pull\|push]` | 在线同步：Git 远端；`status` 只读 |
| `wiki sync init --remote URL [--name N] [--use]` | 本地 bundle 挂 Git 远端并首推 |
| `wiki sync clone URL DIR [--name N] [--use]` | 克隆 Git 远端知识库到本地并注册 |
| `wiki help [主题]` | 查机制文档：quickstart｜files｜agents（怎么写 AGENTS.md）｜append（怎么写 APPEND_SYSTEM_PROMPT.md）｜frontmatter｜gate｜bundle｜sync（在线同步与冲突策略）｜ingest（资料摄取与编译）｜migrate（OKF v0.2 → v0.3）｜prompt（给宿主配常驻要求） |
| `wiki local ... migrate [--apply]` | 将当前项目/工作区 Wiki 迁移到 OKF v0.3（默认干跑） |

摄取限制与安全：本地单个文件（及 URL 响应）上限 20 MB，显式指定的超大文件或疑似凭据/私钥文件直接拒绝；目录最多处理 1000 个可抽取文件（超过则拒绝），跳过隐藏项、`node_modules`、符号链接、非文本、超大文件与疑似凭据并分类计数。文本解码支持 UTF-8 / UTF-16 BOM、HTML `<meta charset>` 与 HTTP charset（非 UTF-8 回退 GB18030 / Windows-1252）；HTML 抽取按标签扫描，属性中的 `>` 不破坏正文。

想给某分类加行为规则 → 在该目录新建 `APPEND_SYSTEM_PROMPT.md`（正文即追加进 system prompt 的行为引导，写法见 `wiki help append`）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节（写法见 `wiki help agents`）。

## 5. 主动知识记录（分类自定义规则驱动）

本 skill 本身不写死任何场景的「主动记录」规则。行为由各分类目录的
`APPEND_SYSTEM_PROMPT.md`（system prompt 注入文件）决定：

- **本宿主的落地方式**：DSH/pi 形态由插件每轮（pi 每回合）注入 system prompt；
  **skill 形态没有注入钩子**，所以规则靠两条路到达：
  1. **开工先跑 `wiki rules`**（不带参数）——一次性载入全部 APPEND 规则全文；
  2. `wiki get` / `wiki create` / `wiki update` 的**响应末尾自动附带**该目录生效规则
     （行为规则 + AGENTS.md 门控），所以即使忘了第 1 步，读写时也一定会看到。
- 做某分类相关工作前，若该目录（或其祖先）有 `APPEND_SYSTEM_PROMPT.md`，
  其正文即该分类的追加行为规则——**照做**（例：sql 目录要求「用了库中
  不存在的表 → 自动建 Table；踩坑 → 直接记 Pitfall；新口径先确认后建 Metric」）。
- `SKILL.md` 与本 skill 只负责通用流程（rules→list→search→get→create）；具体
  「什么场景自动记、什么场景先确认」以各目录规则为准。
- 通用兜底（某分类无任何规则时）：检索未命中若确属缺失知识 → 可建概念
  补录；任务收尾可 `wiki lint` 看断链/缺失清单。

## 6. 写入规范（门控与 trust）

- **写前先 `wiki rules <目标目录>`**：看该目录 AGENTS.md 规则是否要求 human 确认。
- 需确认的（如口径类）：先向用户确认，用户同意后加 `--confirmed`（并把 `WIKI_USER` 设为用户名），写入会带 `verified: [{by: human:<user>}]`。
- 探查事实（表结构等）：可直接 `wiki create`（自动写 `generated: {by: agent…}`，无 verified = unverified 态，可消费但标未确认）。
- frontmatter 只用 OKF 字段：`type`(必填) / `title` / `description` / `tags` / `sources` / `generated` / `verified` / `status` / `stale_after`；Attested Computation 用 `runtime`/`parameters`/`computation`/`executor`/`attester`。**不引入自定义字段**。字段格式细节查 `wiki help frontmatter`。
- 分工：`generated`/`verified` 由 confirmed 自动维护（一般不用手写）；`sources`/`stale_after`/`status` 按需手写。
- 正文引用相关概念用 markdown 链接 `/path.md` 或 `[[wiki-link]]`；读到引用即代表关系。

## 7. 数据与格式约定

- bundle 结构：`index.md`/`log.md` 是 OKF 保留文件（`log.md` 不得有 frontmatter），`AGENTS.md`/`APPEND_SYSTEM_PROMPT.md` 是本项目扩展的目录规则文件，都不作概念。
- 概念 = YAML frontmatter（`type` 必填）+ markdown 正文；无 frontmatter 或无 `type` 的 `.md`（如 README、SKILL）不是概念，会被跳过；`# Schema` 放字段清单、`# Computation` 放口径 SQL、`# Gotchas` 放表级坑。
- 过期：`stale_after`（绝对时刻）；停用：`status: deprecated`；零删除，可恢复。
- 目录规则：AGENTS.md 向上遍历、子目录覆盖父目录——`wiki rules DIR` 可查生效结果。

## 8. 坑与边界

- 断链不是错误：`[[未写概念]]` 代表尚未写入的知识，lint 归集提示，不必修。
- 数据目录若不存在，先 `wiki list` 会报错——此时用 demo bundle 参考或先 `wiki ingest` 建第一个概念。

# English Guide

A generic access layer for a knowledge base (OKF v0.3 + the llm-wiki paradigm). **Format and data are the single source of truth**: any agent (this skill is only one of them) can read and write the same bundle.

> CLI location: `wiki` (use directly when it is on PATH; install instructions at `~/.agents/skills/wiki/scripts/install.sh`).
> If the host reports `command not found` (GUI apps often do not have /usr/local/bin on PATH),
> call it by absolute path: `node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <subcommand>`.
>
> **Prefer the llm-wiki MCP server when the host has it installed** (`@sidleo3/mcp-wiki`, see `packages/mcp/README.md`):
> the same 15 `wiki_*` tools (same names / parameters / output), one fewer round trip of "load SKILL.md first, then assemble shell commands";
> writes do not need temporary files or shell quote escaping, and rules are also delivered via MCP `instructions` on connect.
> This Skill is the fallback for hosts without MCP / when MCP is not installed.

## 0. Proactive-use clause (core value of this skill)

**Query the wiki first, then act.** In the following cases you **must** query the wiki first; do not answer from memory (the domain examples below are only examples — judge triggers by the "kind of knowledge"; what your wiki actually contains is defined by `wiki list` and the directory rules):

- Need to cite **existing facts or structures** (fields / APIs / inventories / glossaries / org charts) → `wiki search <keyword>`; on a hit, read `wiki get <id>` in full
- Need to follow **existing conventions or definitions** (algorithms, naming, workflows, permissions, filters and time ranges) → `wiki search` first; if nothing matches, investigate for real before answering; do not invent
- **Before acting** (writing SQL / code / configuring environments / building reports / releasing) → first read that category's **rules and red lines**; any Pitfall you read must be followed
- **Mismatch / inconsistency / error to investigate** → check similar pitfall records first, then investigate, then conclude
- The user says "per our rules", "that pitfall from last time", or "the definition in the wiki" → query the wiki first

**Record proactively** (no need to wait for the user to ask; the detailed rules are defined by the `wiki rules` output):

- Use a **fact/structure** not yet in the wiki (new table, new API, new system, new term) → after investigating, add it with `wiki create`
- Hit a pitfall / find a root cause → record `Pitfall`; definitions/conventions confirmed with the user → record `Metric` or `Attested Computation`
- Types that the rules declare need human confirmation → show the user first; after consent add `--confirmed`
- At the end you may run `wiki lint` to see broken links / missing entries

**Turn the above into a persistent requirement of the host (recommended once)**: this skill only takes effect when the host loads it;
whether the host loads it and whether it then actually queries the wiki is not up to us. Run `wiki prompt` to get a paste-ready
"host persistent requirement" and write it into **the host's own** "custom instructions / system prompt / project AGENTS.md" —
equivalent to adding per-turn injection for that host (write it directly if you have file permission; otherwise ask the user to paste it).
The same approach works for any new host; DSH plugin, Codex plugin, pi extension, and MCP forms deliver it automatically (MCP via `instructions`, see packages/mcp/README.md), so no need there. See `wiki help prompt` for details.

## 1. When to use this Skill

Use this skill in these situations:

- Need to retrieve/query the work environment knowledge base (table structures, fields, definitions, pitfalls, metrics, workflows)
- The user mentions "knowledge base", "table definitions", "how to query this table", "past pitfalls", etc., and a bundle exists at `~/.agents/wiki` (or `WIKI_DATA_DIR`)
- Need to write new source material/experience into the wiki (create / ingest)
- Need to health-check the wiki (validate / lint) or deprecate a whole block of knowledge (deprecate)
- Need to share one wiki across multiple machines/people (`wiki sync`, Git remote)

## 2. Prerequisites

1. The `wiki` CLI is installed and usable (`metadata.requires.bins: ["wiki"]`). Install: `bash ~/.agents/skills/wiki/scripts/install.sh` (symlink into /usr/local/bin).
   **If the host cannot find `wiki`** (GUI app PATH often lacks /usr/local/bin): use the absolute path
   `node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <subcommand>`, or ask the user to add /usr/local/bin to the host PATH.
2. The default data directory is `~/.agents/wiki`; use `--dataDir DIR` or `WIKI_DATA_DIR` for other paths.
3. Multiple directories: named bundles are registered in `~/.agents/wiki-registry.json` (`{ "bundles": { "name": "/path" }, "active": "name" }`); `wiki dirs` lists branches, `wiki use NAME` (global default) or `--local` (project pointer) switches, and `--wiki NAME` selects one per command.
4. If the directory does not exist or is empty, see the demo bundle reference structure in the repository at `examples/demo-bundle/`.

## 3. Standard flow (progressive disclosure)

Consistent with llm-wiki's index.md progressive disclosure — **read rules first, then the overview, then details on demand**:

0. `wiki rules` — **the first step of any work**: load the full behavior rules from each category's `APPEND_SYSTEM_PROMPT.md`
   (this skill has no system prompt injection; this step is the replacement entry point; `wiki get/create/update` responses
   also automatically attach the target directory's rules, as a safety net for forgetting)
1. `wiki list [--dataDir DIR]` — directory tree and all concepts (type/title/id)
2. `wiki search <keyword> [--type T] [--tag TAG]` — keyword search (matches frontmatter + body)
3. `wiki get <id or title>` — read one concept in full, **with backlinks attached automatically (who references it → related pitfalls/concepts surface naturally) + the directory's effective rules**
4. Validation/health check when needed: `wiki validate` / `wiki lint`

## 4. Command cheat sheet

| Command | Purpose |
|---------|---------|
| `wiki list [--type T] [--status S]` | List all concepts (grouped by directory) |
| `wiki search QUERY [--type T] [--tag TAG]` | Keyword search |
| `wiki get ID` | Read one concept (id or title), with backlinks |
| `wiki create PATH --type TYPE [--title T] [--description D] [--body @file] [--tags a,b] [--sources JSON] [--confirmed]` | Create a concept (`--sources` is a JSON list of OKF sources, each requiring `resource`) |
| `wiki update ID [--title T] [--description D] [--body @file] [--status S] [--sources JSON] [--clear-status] [--confirmed]` | Update a concept (only the passed fields change) |
| `wiki validate` | OKF v0.3 compliance validation |
| `wiki migrate [--apply] [--to VER]` | Migrate the current bundle to OKF v0.3 (dry run by default; `--apply` writes — keeps root metadata, rewrites bare root-relative paths, removes `log.md` frontmatter) |
| `wiki lint [--fix [--apply]]` | Health check: broken links / fuzzy links / orphans / stale / missing index; `--fix` rewrites stale paths to canonical `/id.md` (dry run by default; `--apply` persists) |
| `wiki status` | One-screen health summary: concepts / directories, OKF, lint counts, online sync |
| `wiki ingest SOURCE [--ref-dir DIR] [--allow-private]` | Ingest a file / directory / URL: immutable raw under `<ref_dir>/raw/` (raw `.md` files are stored as `.md.raw` so they are not treated as concept pages), extracted-text cache (incremental by sha256 + extractor version), and a source page with compilation guidance. Supports MD/text/HTML/web pages; directory input only collects extractable text extensions and skips hidden files, while an explicitly given file/URL that cannot be extracted still registers the raw source and is marked `unsupported` (PDF/Office/OCR adapters deferred). URLs block local/private/reserved addresses and embedded credentials by default; pass `--allow-private` for trusted intranet pages |
| `wiki deprecate DIR` | Batch-mark a directory as `status: deprecated` |
| `wiki rules [DIR]` | **Load rules**: no DIR = all `APPEND_SYSTEM_PROMPT.md` bodies in this bundle (= the full text that would be injected) + root AGENTS.md; with DIR = the effective APPEND chain + AGENTS.md gate chain for that directory |
| `wiki prompt [--raw] [--full] [--mcp]` | Generate the "host persistent requirement" text (paste into the host's custom instructions / system prompt); `--mcp` outputs the MCP-tool variant, see `wiki help prompt` |
| `wiki index [DIR]` | Regenerate the directory index.md (write operations maintain it automatically; use this for manual repair) |
| `wiki sync [status\|pull\|push]` | Online sync: Git remote; `status` is read-only |
| `wiki sync init --remote URL [--name N] [--use]` | Attach a local bundle to a Git remote and push for the first time |
| `wiki sync clone URL DIR [--name N] [--use]` | Clone a remote Git knowledge base locally and register it |
| `wiki help [topic]` | Mechanism docs: quickstart｜files｜agents (how to write AGENTS.md)｜append (how to write APPEND_SYSTEM_PROMPT.md)｜frontmatter｜gate｜bundle｜sync (online sync and conflict policy)｜ingest (source ingestion and compilation)｜migrate (OKF v0.2 → v0.3)｜prompt (configure persistent instructions for a host) |
| `wiki local ... migrate [--apply]` | Migrate the current project/workspace Wiki to OKF v0.3 (dry run by default) |

Ingest limits and safety: a local file (and URL response) is capped at 20 MB; an explicitly given oversized file or suspected credential/private-key file is refused. Directory input handles at most 1000 extractable files (more is refused), skipping hidden entries, `node_modules`, symlinks, non-text files, oversized files and suspected credentials, with per-category counts in the report. Text decoding handles UTF-8 / UTF-16 BOMs, HTML `<meta charset>` and HTTP charset (falling back to GB18030 / Windows-1252); HTML extraction scans tags so a `>` inside an attribute does not break the text.

To add behavior rules for a category → create `APPEND_SYSTEM_PROMPT.md` in that directory (the body is appended to the system prompt as behavior guidance; see `wiki help append`); to define a write gate → write a `## 门控` section in that directory's AGENTS.md (see `wiki help agents`).

## 5. Proactive knowledge recording (driven by category-specific rules)

This skill itself hardcodes no scenario-specific "proactive recording" rules. Behavior is determined by each category directory's
`APPEND_SYSTEM_PROMPT.md` (the system prompt injection file):

- **How this host delivers it**: DSH/pi forms inject into the system prompt every turn (pi every turn);
  **the skill form has no injection hook**, so rules reach the agent by two paths:
  1. **Run `wiki rules` (without arguments) first when starting work** — load all APPEND rule bodies in full at once;
  2. The **end of `wiki get` / `wiki create` / `wiki update` responses automatically attaches** the directory's effective rules
     (behavior rules + AGENTS.md gate), so even if step 1 is forgotten, you will always see them when reading or writing.
- Before working on a category, if that directory (or an ancestor) has `APPEND_SYSTEM_PROMPT.md`,
  its body is that category's appended behavior rules — **follow them** (e.g. the sql directory requires: "used a table not in the
  wiki → automatically create a Table; hit a pitfall → record a Pitfall directly; new definition → confirm first, then create a Metric").
- `SKILL.md` and this skill only handle the generic flow (rules→list→search→get→create); the specifics of
  "what to record automatically and what to confirm first" follow each directory's rules.
- Generic fallback (when a category has no rules at all): if a search misses and this is genuinely missing knowledge → you may create a concept
  to record it; at the end of a task you may run `wiki lint` to see broken links / missing entries.

## 6. Writing conventions (gates and trust)

- **Before writing, run `wiki rules <target directory>`**: check whether that directory's AGENTS.md rules require human confirmation.
- For types that need confirmation (e.g. definitions): confirm with the user first; after consent add `--confirmed` (and set `WIKI_USER` to the user name); the write carries `verified: [{by: human:<user>}]`.
- Investigated facts (table structures etc.): `wiki create` directly (automatically writes `generated: {by: agent…}`, no verified = unverified state; consumable but marked unconfirmed).
- Frontmatter uses only OKF fields: `type`(required) / `title` / `description` / `tags` / `sources` / `generated` / `verified` / `status` / `stale_after`; Attested Computation uses `runtime`/`parameters`/`computation`/`executor`/`attester`. **Do not introduce custom fields**. For field format details see `wiki help frontmatter`.
- Division of labor: `generated`/`verified` are maintained automatically by `confirmed` (normally no need to hand-write them); `sources`/`stale_after`/`status` are hand-written as needed.
- Link related concepts in the body with markdown links `/path.md` or `[[wiki-link]]`; a reference you read expresses a relationship.

## 7. Data and format conventions

- Bundle structure: `index.md`/`log.md` are OKF reserved files (`log.md` must not have frontmatter); `AGENTS.md`/`APPEND_SYSTEM_PROMPT.md` are this project's declared directory-rule extensions, and none of them is a concept.
- Concept = YAML frontmatter (`type` required) + markdown body; a `.md` without frontmatter or `type` (e.g. README, SKILL) is not a concept and is skipped; `# Schema` holds the field list, `# Computation` holds definition SQL, `# Gotchas` holds table-level pitfalls.
- Staleness: `stale_after` (absolute time); deprecation: `status: deprecated`; zero deletion, recoverable.
- Directory rules: AGENTS.md is resolved upward and a child overrides its parent — `wiki rules DIR` shows the effective result.

## 8. Pitfalls and boundaries

- Broken links are not errors: `[[unwritten concept]]` represents knowledge not yet written; lint collects them as hints, no need to fix them.
- If the data directory does not exist, `wiki list` errors first — use the demo bundle as a reference or run `wiki ingest` to create the first concept.
