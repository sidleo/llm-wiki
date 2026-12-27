---
name: llm-wiki
description: 使用 llm-wiki 工作知识库（OKF v0.3 markdown bundle，插件自带 CLI）检索与沉淀知识。当任务要引用既有事实或结构（表、字段、接口、清单、术语、组织）、遵守既有约定或口径（指标算法、命名、流程、权限、过滤范围）、按既有做法执行（写 SQL、写代码、配环境、出报表、发布）、排查数据或结果不一致、复盘踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」「知识库」「llm-wiki」「OKF」「豆包工作知识库」时，先查库再回答或动手。也负责把探查结论、业务规则和坑点主动写回库，以及维护当前项目/工作区自己的知识。 Use the llm-wiki working knowledge base (OKF v0.3 markdown bundle, bundled CLI) to retrieve and record knowledge. Query the wiki before answering or acting when a task needs existing facts or structures (tables, fields, APIs, lists, terms, org), existing conventions or definitions (metric formulas, naming, workflows, permissions, filters), existing practices (SQL, code, environment setup, reports, releases), inconsistency investigation, or pitfall review; or when the user mentions rules, a previous pitfall, wiki definitions, knowledge base, llm-wiki, OKF, or the Doubao work knowledge base. Also proactively write investigation conclusions, business rules, and pitfalls back to the wiki, and maintain the current project/workspace wiki.
metadata:
  display_name: llm-wiki 知识库 / Knowledge Base
  display_description: 检索与沉淀可复用的工作知识（表结构、指标口径、流程规范、踩坑）；自带命令行，先查库再动手，把确认过的结论写回库。 / Retrieve and record reusable work knowledge (table structures, metric definitions, workflows, pitfalls); bundled CLI; check the wiki before acting and write confirmed findings back.
---

# llm-wiki 知识库 / Knowledge Base

> **Language / 语言**：若用户使用中文，按下方「中文指南」执行；否则按「English Guide」执行。两套指令等价，命令、工具名、路径与格式字面量一致；静态文件不读取运行时 locale，只需按其中一套执行，不要混用。
> **Language / 语言**: If the user communicates in Chinese, follow the Chinese guide（中文指南）below; otherwise follow the English guide. Both guides are equivalent; commands, tool names, paths, and format literals are identical. This static file does not read the runtime locale; follow only one guide, not both.

# 中文指南

本插件把 llm-wiki 知识库接入豆包工作。**插件自带 CLI**：命令和 core 都在本技能目录的
`scripts/` 下，不需要额外安装、不需要网络或 API Key：

```bash
node "<本技能目录>/scripts/wiki.mjs" <子命令>
```

> 路径含空格（豆包应用的技能目录常带空格）时务必用双引号包住。
> 对照 `wiki` 命令的写法一致；若宿主的 PATH 里恰好有 `wiki`，也可以直接用。

数据目录默认 `~/.agents/wiki`（与 DSH / Codex / Pi / skill 形态同一份 bundle）；
多个命名库用注册表 `~/.agents/wiki-registry.json` 管理。

## 0. 主动使用条款（本技能的核心价值）

**先查库、再动手。** 以下情况**必须**先查库，不许凭记忆答：

- 要引用**既有事实或结构**（字段/接口/清单/术语表/组织架构）→ 先检索，命中就读全文
- 要遵守**既有约定或口径**（算法、命名、流程、权限、过滤与时间范围）→ 先检索；没命中就先实际探查再回答，不臆造
- **动手之前**（写 SQL / 写代码 / 配环境 / 出报表 / 发布）→ 先读该分类的规则与红线；读到的坑点（Pitfall）必须遵守
- **对不上 / 不一致 / 报错要排查** → 先查同类踩坑记录，再排查、再下结论
- 用户说「按我们的规定」「上次那个坑」「库里的口径」→ 先查库

**主动记录**（不必等用户吩咐；具体规则以 `rules` 的输出为准）：

- 用到库里没有的**事实/结构**（新表、新接口、新系统、新术语）→ 探查后用 `create` 补录
- 踩了坑 / 查出根因 → 记 `Pitfall`；与用户确认过的口径/约定 → 记 `Metric` 或 `Attested Computation`
- 规则声明需 human 确认的类型 → 先向用户展示、确认后加 `--confirmed`（并把 `WIKI_USER` 设为用户名）
- 收尾可 `lint` 看断链/缺失清单

## 1. 标准链路（渐进披露）

先把下文 `$W` 替换成实际命令：

```bash
W='node "<本技能目录>/scripts/wiki.mjs"'
```

0. `$W rules` —— **开工第一步**：载入各分类 `APPEND_SYSTEM_PROMPT.md` 行为规则全文
   （本形态没有 system prompt 注入钩子，这一步就是替代入口；`get/create/update` 的响应
   也会自动附带目标目录规则，兜住忘记的情况）
1. `$W list` —— 目录树与全部概念（type/title/id）
2. `$W search <关键词> [--type T] [--tag TAG]` —— 关键词检索（frontmatter + 正文）
3. `$W get <id 或 title>` —— 读单个概念全文，**自动附 backlinks**（引用它的坑点/概念）+ 该目录生效规则
4. 需要校验/体检：`$W validate` / `$W lint`

## 2. 命令速查

| 命令 | 作用 |
|------|------|
| `$W rules [DIR]` | 载入规则：不带 DIR = 全部 APPEND 正文 + 根 AGENTS.md；带 DIR = 该目录生效的规则链 |
| `$W list [--type T] [--status S]` | 列出全部概念（按目录分组） |
| `$W search QUERY [--type T] [--tag TAG]` | 关键词检索 |
| `$W get ID` | 读单概念（id 或 title），附 backlinks |
| `$W create PATH --type TYPE [--title T] [--description D] [--body TEXT\|@file] [--tags a,b] [--sources JSON] [--confirmed]` | 新增概念（`--sources` 为 OKF sources 列表 JSON，每项含 `resource`） |
| `$W update ID [--title T] [--description D] [--body @file] [--status S] [--sources JSON] [--clear-status] [--confirmed]` | 更新概念（只改传入字段） |
| `$W validate` / `$W lint [--fix [--apply]]` | OKF v0.3 合规校验 / 体检（断链/模糊链接/孤儿/过期/缺 index）；`--fix` 把失效路径改写成规范 `/id.md`（缺省干跑，`--apply` 才落盘） |
| `$W migrate [--apply] [--to VER]` | 把当前 bundle 迁移到 OKF v0.3（默认干跑；`--apply` 落盘，保留根元数据、改写根相对裸路径、移除 `log.md` frontmatter） |
| `$W status` | 一屏健康摘要：概念/目录数、OKF、体检计数、在线同步 |
| `$W ingest SOURCE [--ref-dir DIR] [--allow-private]` | 摄取文件 / 目录 / URL：不可变原件 + 抽取缓存（sha256 + 抽取器版本增量）+ 编译指引；原始 `.md` 存为 `.md.raw`。目录输入只收可抽取的文本扩展名并跳过隐藏文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`（PDF/Office/OCR 适配器后置）；URL 默认拒绝本机/私网/保留地址与带凭据链接，需内网时显式 `--allow-private` |
| `$W prompt [--raw] [--full] [--mcp]` | 生成「宿主常驻要求」文本（贴进宿主的自定义指令/系统提示词）；`--mcp` 输出 MCP 工具版文案 |
| `$W deprecate DIR` | 目录级批量标 `status: deprecated` |
| `$W dirs` / `$W use NAME` / `$W use NAME --local` | 查看命名库 / 切换本机全局默认 / 切换**本项目**默认库（写 `<项目>/.llm-wiki/bundle`） |
| `$W sync [status\|pull\|push]` / `$W sync init --remote URL` | 在线同步（Git 远端） |
| `$W local <list\|search\|get\|rules\|create\|update\|validate\|migrate> [--root DIR] [--apply]` | **当前项目/工作区 Wiki**（见下节）；`migrate` 默认干跑，`--apply` 落盘 |

摄取限制与安全：本地单个文件（及 URL 响应）上限 20 MB，显式指定的超大文件或疑似凭据/私钥文件直接拒绝；目录最多处理 1000 个可抽取文件（超过则拒绝），跳过隐藏项、`node_modules`、符号链接、非文本、超大文件与疑似凭据并分类计数。文本解码支持 UTF-8 / UTF-16 BOM、HTML `<meta charset>` 与 HTTP charset（非 UTF-8 回退 GB18030 / Windows-1252）；HTML 抽取按标签扫描，属性中的 `>` 不破坏正文。

## 3. 写入规范（门控与 trust）

- **写前先 `$W rules <目标目录>`**：该目录 `AGENTS.md` 的「## 门控」若要求 human 确认，
  先向用户展示拟写内容并征得同意，再带 `--confirmed` 写入。
- 探查事实（表结构等）可直接 `create`（自动写 `generated: {by: agent:…}`，
  无 verified = 未确认态，可消费）；口径/约定类先确认。
- frontmatter 只用 OKF 字段：`type`(必填) / `title` / `description` / `tags` / `sources` /
  `generated` / `verified` / `status` / `stale_after`。**不引入自定义字段**。
- 正文引用相关概念用 markdown 链接 `/path.md` 或 `[[wiki-link]]`；断链 = 尚未写入，不阻断保存。
- 不要把密钥、完整对话、临时过程写进库。

## 4. 项目/工作区 Wiki（wiki local）

只属于**当前项目/工作区**的知识（该项目的约定、决策、踩坑）写这里，不要混进全局库：

- 落点：`<项目根>/.llm-wiki/workspace/`（与 DSH 工作区同一布局，首次写入时创建）；
- 用法：`$W local create notes/decision --type Reference --body "..." --root "<项目根>"`；
  检索/读取同理；不带 `--root` 时用当前目录；
- 写前用 `$W local rules --root "<项目根>"` 看该 Wiki 根/子目录 `AGENTS.md` 的内容约定；
  这里的写入**直接执行**（项目 Wiki 由 agent 自主维护，不做 human 门控）；
- 迁移到 OKF v0.3：`$W local migrate --root "<项目根>" [--apply]`（默认干跑）；
- 只有当前项目自己的事实才写这里；跨项目/团队反复要用的知识写全局库。

## 5. 常驻要求（可选，提高触发可靠性）

本插件没有会话注入 hook：技能靠 `description` 匹配触发；个人插件 hooks 当前只支持拦截/反馈、不支持注入上下文，规则靠 `rules` + 响应附带到达。
如果希望「每轮都先看库」，把一段常驻要求写进**项目主文件夹的 `AGENTS.md`**，
或豆包的「设置 → 自定义指令 / 系统提示词」。生成文本：

```bash
node "<本技能目录>/scripts/wiki.mjs" prompt
```

（宿主已配 wiki MCP 服务端时用 `prompt --mcp` 版本。）

## 6. 多库与同步

- `dirs` 看命名库与全局默认；`use NAME` 切换全局默认（`--local` 写当前项目指针）。
- `sync status` 只读；`sync` 双向同步；冲突会停下并报清单，**绝不 force / 绝不删任一端**。

## 7. 坑与边界

- **知识库在本机**：任务要在豆包工作里选「本地电脑」执行；云电脑看不到本机 `~/.agents/wiki` 和项目文件。
- 本机需要 Node.js（≥18）来执行 `scripts/wiki.mjs`；`node -v` 不可用时，改为让用户安装 Node 或改用 MCP 形态。
- 豆包工作的 Bash 直接跑在本机；`~/.agents/wiki` 与项目目录都可读写，但仍避免把私密内容写进库。
- 路径含空格时命令必须加引号；不确定技能目录时，先按本 SKILL.md 所在目录解析。
- 数据目录若不存在，先 `list` 会报错——用 demo bundle 参考，或先 `create` 建第一个概念。
- Git 远端写入冲突：同步会停下报清单，按提示人工处理一侧后重跑，不要绕过。

# English Guide

This plugin connects the llm-wiki knowledge base to Doubao Work. **The plugin bundles its own CLI**: the command and core live in
this skill directory's `scripts/`; no extra installation, network, or API key is required:

```bash
node "<this skill directory>/scripts/wiki.mjs" <subcommand>
```

> Always wrap the path in double quotes when it contains spaces (Doubao app skill directories often contain spaces).
> The syntax is the same as the `wiki` command; if the host PATH happens to contain `wiki`, you may use it directly.

The default data directory is `~/.agents/wiki` (the same bundle as DSH / Codex / Pi / skill forms);
manage multiple named libraries with the registry `~/.agents/wiki-registry.json`.

## 0. Proactive-use clause (core value of this skill)

**Query the wiki first, then act.** In the following cases you **must** query the wiki first; do not answer from memory:

- Need to cite **existing facts or structures** (fields / APIs / inventories / glossaries / org charts) → search first; on a hit, read the full text
- Need to follow **existing conventions or definitions** (algorithms, naming, workflows, permissions, filters and time ranges) → search first; if nothing matches, investigate for real before answering; do not invent
- **Before acting** (writing SQL / code / configuring environments / building reports / releasing) → first read that category's rules and red lines; any Pitfall you read must be followed
- **Mismatch / inconsistency / errors to investigate** → check similar pitfall records first, then investigate, then conclude
- The user says "per our rules", "that pitfall from last time", or "the definition in the wiki" → query the wiki first

**Record proactively** (no need to wait for the user to ask; the detailed rules are defined by the `rules` output):

- Use a **fact/structure** not in the wiki (new table, new API, new system, new term) → after investigating, add it with `create`
- Hit a pitfall / find a root cause → record `Pitfall`; definitions/conventions confirmed with the user → record `Metric` or `Attested Computation`
- Types that the rules declare need human confirmation → show the user first; after consent add `--confirmed` (and set `WIKI_USER` to the user name)
- At the end you may run `lint` to see broken links / missing entries

## 1. Standard flow (progressive disclosure)

First replace `$W` below with the actual command:

```bash
W='node "<this skill directory>/scripts/wiki.mjs"'
```

0. `$W rules` — **the first step of any work**: load the full behavior rules from each category's `APPEND_SYSTEM_PROMPT.md`
   (this form has no system prompt injection hook; this step is the replacement entry point; `get/create/update` responses
   also automatically attach the target directory's rules, as a safety net for forgetting)
1. `$W list` — directory tree and all concepts (type/title/id)
2. `$W search <keyword> [--type T] [--tag TAG]` — keyword search (frontmatter + body)
3. `$W get <id or title>` — read one concept in full, **with backlinks attached automatically** (pitfalls/concepts that reference it) + the directory's effective rules
4. Validation/health check when needed: `$W validate` / `$W lint`

## 2. Command cheat sheet

| Command | Purpose |
|---------|---------|
| `$W rules [DIR]` | Load rules: no DIR = all APPEND bodies + root AGENTS.md; with DIR = that directory's effective rule chain |
| `$W list [--type T] [--status S]` | List all concepts (grouped by directory) |
| `$W search QUERY [--type T] [--tag TAG]` | Keyword search |
| `$W get ID` | Read one concept (id or title), with backlinks |
| `$W create PATH --type TYPE [--title T] [--description D] [--body TEXT\|@file] [--tags a,b] [--sources JSON] [--confirmed]` | Create a concept (`--sources` is a JSON list of OKF sources, each requiring `resource`) |
| `$W update ID [--title T] [--description D] [--body @file] [--status S] [--sources JSON] [--clear-status] [--confirmed]` | Update a concept (only the passed fields change) |
| `$W validate` / `$W lint [--fix [--apply]]` | OKF v0.3 compliance validation / health check (broken links / fuzzy links / orphans / stale / missing index); `--fix` rewrites stale paths to canonical `/id.md` (dry run by default; `--apply` persists) |
| `$W migrate [--apply] [--to VER]` | Migrate the current bundle to OKF v0.3 (dry run by default; `--apply` writes — keeps root metadata, rewrites bare root-relative paths, removes `log.md` frontmatter) |
| `$W status` | One-screen health summary: concepts / directories, OKF, lint counts, online sync |
| `$W ingest SOURCE [--ref-dir DIR] [--allow-private]` | Ingest a file / directory / URL: immutable raw + extraction cache (sha256 + extractor version) + compilation guide; raw `.md` files are stored as `.md.raw`. Directory input only collects extractable text extensions and skips hidden files, while an explicitly given file/URL that cannot be extracted still registers the raw source and is marked `unsupported` (PDF/Office/OCR adapters deferred). URLs block local/private/reserved addresses and embedded credentials by default; pass `--allow-private` for trusted intranet pages |
| `$W prompt [--raw] [--full] [--mcp]` | Generate the "host persistent requirement" text (paste into the host's custom instructions / system prompt); `--mcp` outputs the MCP-tool variant |
| `$W deprecate DIR` | Batch-mark a directory as `status: deprecated` |
| `$W dirs` / `$W use NAME` / `$W use NAME --local` | List named libraries / switch the machine-wide global default / switch **this project's** default library (writes `<project>/.llm-wiki/bundle`) |
| `$W sync [status\|pull\|push]` / `$W sync init --remote URL` | Online sync (Git remote) |
| `$W local <list\|search\|get\|rules\|create\|update\|validate\|migrate> [--root DIR] [--apply]` | **Current project/workspace Wiki** (see next section); `migrate` is a dry run by default, `--apply` persists |

Ingest limits and safety: a local file (and URL response) is capped at 20 MB; an explicitly given oversized file or suspected credential/private-key file is refused. Directory input handles at most 1000 extractable files (more is refused), skipping hidden entries, `node_modules`, symlinks, non-text files, oversized files and suspected credentials, with per-category counts. Text decoding handles UTF-8 / UTF-16 BOMs, HTML `<meta charset>` and HTTP charset (falling back to GB18030 / Windows-1252); HTML extraction scans tags so a `>` inside an attribute does not break the text.

## 3. Writing conventions (gates and trust)

- **Before writing, run `$W rules <target directory>`**: if the `## 门控` section of that directory's `AGENTS.md` requires human confirmation,
  show the proposed content to the user and get consent, then write with `--confirmed`.
- Investigated facts (table structures etc.) can be `create`d directly (automatically writes `generated: {by: agent:…}`,
  no verified = unconfirmed state, still consumable); definitions/conventions need confirmation first.
- Frontmatter uses only OKF fields: `type`(required) / `title` / `description` / `tags` / `sources` /
  `generated` / `verified` / `status` / `stale_after`. **Do not introduce custom fields**.
- Cross-reference related concepts in the body with markdown links `/path.md` or `[[wiki-link]]`; broken links = not yet written and do not block saving.
- Do not write secrets, full conversations, or temporary process notes into the wiki.

## 4. Project/workspace Wiki (wiki local)

Knowledge that belongs only to the **current project/workspace** (that project's conventions, decisions, pitfalls) goes here, not into the global library:

- Location: `<project root>/.llm-wiki/workspace/` (the same layout as DSH workspaces; created on first write);
- Usage: `$W local create notes/decision --type Reference --body "..." --root "<project root>"`;
  search/read similarly; without `--root`, use the current directory;
- Before writing, use `$W local rules --root "<project root>"` to read the content conventions in that Wiki root/subdirectory `AGENTS.md`;
  writes here **execute directly** (project Wikis are maintained autonomously by the agent, with no human gate);
- Migrate to OKF v0.3 with `$W local migrate --root "<project root>" [--apply]` (dry run by default);
- Only facts belonging to the current project go here; knowledge reused across projects/teams repeatedly goes into the global library.

## 5. Persistent requirements (optional, improves trigger reliability)

This plugin has no session injection hook: the skill triggers via `description` matching; personal plugin hooks currently only support interception/feedback, not context injection, so rules arrive via `rules` + response attachments.
If you want "check the wiki first every turn", put a persistent requirement into **the project's main folder `AGENTS.md`**,
or Doubao's "Settings → Custom Instructions / System Prompt". Generate the text:

```bash
node "<this skill directory>/scripts/wiki.mjs" prompt
```

(If the host has the wiki MCP server configured, use the `prompt --mcp` variant.)

## 6. Multiple libraries and sync

- `dirs` lists named libraries and the global default; `use NAME` switches the global default (`--local` writes the current project pointer).
- `sync status` is read-only; `sync` syncs both ways; conflicts stop and report a list; **never force / never delete either side**.

## 7. Pitfalls and boundaries

- **The knowledge base is local**: tasks must be run on "Local computer (本地电脑)" in Doubao Work; a cloud computer cannot see the local `~/.agents/wiki` or project files.
- Node.js (≥18) is required locally to run `scripts/wiki.mjs`; if `node -v` is unavailable, ask the user to install Node or switch to the MCP form.
- Doubao Work's Bash runs directly on the local machine; both `~/.agents/wiki` and project directories are readable/writable, but still avoid writing private content into the wiki.
- Quote commands when paths contain spaces; if unsure of the skill directory, resolve it from the directory containing this SKILL.md first.
- If the data directory does not exist, `list` errors first — use the demo bundle as a reference, or `create` the first concept first.
- Git remote write conflicts: sync stops and reports a list; follow the prompt to resolve one side manually and rerun; do not bypass.
