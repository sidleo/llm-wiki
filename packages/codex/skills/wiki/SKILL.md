---
name: wiki
version: 0.11.0
description: 使用 Codex 插件的 llm-wiki 工作知识库（OKF v0.3 markdown bundle）检索与沉淀知识。当任务要引用既有事实或结构（表、字段、接口、清单、术语、组织）、遵守既有约定或口径（指标算法、命名、流程、权限、过滤范围）、按既有做法执行（写 SQL、写代码、配环境、出报表、发布）、排查数据或结果不一致、复盘踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」「知识库」「llm-wiki」「OKF」时，先查库再回答或动手。也负责把探查结论、业务规则和坑点主动写回库。 Use the llm-wiki working knowledge base (OKF v0.3 markdown bundle) from the Codex plugin to retrieve and record knowledge. Query the wiki before answering or acting when a task needs existing facts/structures (tables, fields, APIs, inventories, terminology, org), existing conventions/definitions (metric formulas, naming, workflows, permissions, filter scope), existing practices (SQL, code, environment setup, reports, releases), inconsistency investigation, or pitfall review; or when the user mentions rules, a previous pitfall, wiki definitions, knowledge base, llm-wiki, or OKF. Also proactively write investigation conclusions, business rules, and pitfalls back to the wiki.
---

# llm-wiki Codex Skill

> **Language / 语言**：若用户使用中文，按下方「中文指南」执行；否则按「English Guide」执行。两套指令等价，命令、工具名、路径与格式字面量一致；静态文件不读取运行时 locale，只需按其中一套执行，不要混用。
> **Language / 语言**: If the user communicates in Chinese, follow the Chinese guide（中文指南）below; otherwise follow the English guide. Both guides are equivalent; commands, tool names, paths, and format literals are identical. This static file does not read the runtime locale; follow only one guide, not both.

# 中文指南

本插件把同一个 OKF v0.3 知识库 bundle 接到 Codex，提供 15 个 `wiki_*` MCP 工具
（Codex 可能显示为 `mcp__wiki__wiki_*`，指向同一个工具）。数据目录默认
`~/.agents/wiki`，多目录注册表与 DSH、Pi、MCP、Skill 四种形态共用。

会话收到「当前项目 Wiki」提示时，优先用该提示里的命令查阅和自动记录当前项目知识。
项目 Wiki 的 `AGENTS.md` 约定知识内容和目录，写入直接执行。下文是通用 Wiki 的流程。

## 硬要求

1. 要做知识相关工作时，第一步先调用 `wiki_list` 看目录树与概念全貌，再按需
   `wiki_search`、`wiki_get`。不要凭记忆猜表结构、字段、指标口径或既有流程。
2. 读到的规则和坑点是约束。命中 Pitfall 时先按记录规避；口径、流程有冲突时，
   说明冲突并请用户确认，不要静默采用。
3. 写入前先调用 `wiki_rules <目标目录>`。目录链上的 AGENTS.md 若要求 human 确认，
   先向用户展示拟写内容并取得同意，再以 `confirmed: true` 写入。
4. 概念 frontmatter 只用 OKF 字段，不造自定义字段。`generated` / `verified`
   通常由 `confirmed` 自动维护。

## 检索流程

1. `wiki_list`：无参数看全貌；`type` / `status` 可选过滤。
2. `wiki_search`：先用任务里的业务词、表名、字段名、指标名或坑点关键词搜索。
3. `wiki_get`：读取命中的完整正文；响应自带 backlinks，优先继续查看引用它的坑点与口径。
4. 没命中并不等于没有事实。若这是需要实际探查的问题，先执行可验证的只读探查，
   再把结论写回；不要为了“有结果”编造知识。

## 主动记录

- 用到库里没有、且已通过实际探查确认的表/接口/系统/术语 → `wiki_create`，通常 type `Table` 或 `Reference`。
- 踩坑并查到根因 → `wiki_create`，type `Pitfall`，把触发条件与规避方式写清。
- 与用户确认过的新口径 → type `Metric` 或 `Attested Computation`，带 `confirmed: true`。
- 相关概念用 markdown 链接（`/path.md` 或 `[[wiki-link]]`）交叉引用；断链表示尚未写入，不影响保存。

## 维护与多目录

- `wiki_validate` 检查 OKF 合规；`wiki_lint` 看断链、孤儿页、过期与缺索引。
- `wiki_migrate` 把旧版 bundle 迁移到 OKF v0.3（默认干跑，`apply: true` 落盘）；`wiki_ingest` 摄取文件 / 目录 / URL（不可变原件 + 抽取缓存 + 编译指引；目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`；`allow_private` 仅用于可信内网 URL）；`wiki_create` / `wiki_update` 支持 `sources` 参数。
- `wiki_ingest` 限制：单文件（及 URL 响应）上限 20 MB，目录最多 1000 个可抽取文件并跳过隐藏项/`node_modules`/符号链接/非文本/超大/疑似凭据（分类计数）；显式超大或疑似凭据/私钥文件直接拒绝。文本支持 UTF-8/UTF-16 BOM、HTML `<meta charset>` 与 HTTP charset（回退 GB18030/Windows-1252）；HTML 按标签扫描，属性里的 `>` 不破坏正文。
- `wiki_dirs` 查看命名 bundle；`wiki_use` 直接切换全局默认。
- `wiki_help` 可查 frontmatter、AGENTS.md 门控、APPEND_SYSTEM_PROMPT.md、bundle 与同步说明。
- `wiki_sync`：本地 bundle 走 Git 远端。冲突必须停下处理，绝不覆盖或 force push。

## 规则注入

插件 hook 会在会话开始注入当前 bundle、目录清单和各目录 APPEND_SYSTEM_PROMPT.md；
规则修改后，下一轮用户提交会自动刷新。MCP `instructions` 还会提供固定工具引导。
即使注入失败，也必须通过 `wiki_rules` 主动读取适用规则。

# English Guide

This plugin connects the same OKF v0.3 knowledge base bundle to Codex, providing 15 `wiki_*` MCP tools
(Codex may display them as `mcp__wiki__wiki_*`, pointing to the same tools). The default data directory is
`~/.agents/wiki`; the multi-directory registry is shared with DSH, Pi, MCP, and Skill forms.

When the session receives a "当前项目 Wiki" notice, prioritize using the commands in that notice to consult and automatically record current-project knowledge.
The project Wiki's `AGENTS.md` defines knowledge content and directory conventions; writes execute directly. The following is the generic Wiki workflow.

## Hard requirements

1. When doing knowledge-related work, first call `wiki_list` to see the directory tree and concept overview, then
   `wiki_search`, `wiki_get` as needed. Do not guess table structures, fields, metric definitions, or existing workflows from memory.
2. Rules and pitfalls you read are constraints. When you hit a Pitfall, follow its recorded workaround first; if definitions or workflows conflict,
   explain the conflict and ask the user to confirm; do not silently adopt one.
3. Before writing, call `wiki_rules <target directory>`. If an AGENTS.md on the directory chain requires human confirmation,
   show the proposed content to the user and get consent, then write with `confirmed: true`.
4. Concept frontmatter uses only OKF fields; do not invent custom fields. `generated` / `verified`
   are normally maintained automatically by `confirmed`.

## Retrieval flow

1. `wiki_list`: no arguments for the overview; optional `type` / `status` filters.
2. `wiki_search`: search first with the task's business terms, table names, field names, metric names, or pitfall keywords.
3. `wiki_get`: read the full body of a hit; the response includes backlinks, so prioritize reviewing pitfalls and definitions that reference it.
4. No hit does not mean no fact exists. If this question needs real investigation, perform verifiable read-only investigation first,
   then write the conclusion back; do not fabricate knowledge just to "have a result".

## Proactive recording

- A table/API/system/term not in the wiki and confirmed by real investigation → `wiki_create`, usually type `Table` or `Reference`.
- Hit a pitfall and found the root cause → `wiki_create`, type `Pitfall`, clearly stating trigger conditions and workarounds.
- A new definition confirmed with the user → type `Metric` or `Attested Computation`, with `confirmed: true`.
- Cross-reference related concepts with markdown links (`/path.md` or `[[wiki-link]]`); a broken link means not yet written and does not prevent saving.

## Maintenance and multiple directories

- `wiki_validate` checks OKF compliance; `wiki_lint` shows broken links, orphan pages, stale entries, and missing indexes.
- `wiki_migrate` upgrades an older bundle to OKF v0.3 (dry run by default; `apply: true` writes changes); `wiki_ingest` ingests a file / directory / URL (immutable raw + extraction cache + compilation guidance; directory input skips non-extractable files, while an explicitly given file/URL that cannot be extracted still registers the raw source and is marked `unsupported`; `allow_private` is only for trusted intranet URLs); `wiki_create` / `wiki_update` support the `sources` parameter.
- `wiki_ingest` limits: a file (and URL response) is capped at 20 MB; directory input handles at most 1000 extractable files and skips hidden entries / `node_modules` / symlinks / non-text files / oversized files / suspected credentials (counted by category); an explicitly given oversized file or suspected credential/private-key file is refused. Text decoding supports UTF-8/UTF-16 BOMs, HTML `<meta charset>` and HTTP charset (falling back to GB18030/Windows-1252); HTML extraction scans tags, so a `>` inside an attribute does not break the text.
- `wiki_dirs` lists named bundles; `wiki_use` switches the global default directly.
- `wiki_help` covers frontmatter, AGENTS.md gates, APPEND_SYSTEM_PROMPT.md, bundles, and sync.
- `wiki_sync`: a local bundle is synced via a Git remote. Conflicts must be stopped and handled; never overwrite or force push.

## Rule injection

The plugin hook injects the current bundle, directory list, and each directory's APPEND_SYSTEM_PROMPT.md at session start;
after rules change, the next user submission refreshes automatically. MCP `instructions` also provides fixed tool guidance.
Even if injection fails, you must actively read the applicable rules via `wiki_rules`.
