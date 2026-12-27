---
name: wiki
description: 使用 Claude Code 插件的 llm-wiki 工作知识库（OKF v0.3 markdown bundle）检索与沉淀知识。当任务要引用既有事实或结构（表、字段、接口、清单、术语、组织）、遵守既有约定或口径（指标算法、命名、流程、权限、过滤范围）、按既有做法执行（写 SQL、写代码、配环境、出报表、发布）、排查数据或结果不一致、复盘踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」「知识库」「llm-wiki」「OKF」时，先查库再回答或动手。也负责把探查结论、业务规则和坑点主动写回库。 Use the llm-wiki working knowledge base (OKF v0.3 markdown bundle) from the Claude Code plugin to retrieve and record knowledge. Query the wiki before answering or acting when a task needs existing facts/structures (tables, fields, APIs, inventories, terminology, org), existing conventions/definitions (metric formulas, naming, workflows, permissions, filter scope), existing practices (SQL, code, environment setup, reports, releases), inconsistency investigation, or pitfall review; or when the user mentions rules, a previous pitfall, wiki definitions, knowledge base, llm-wiki, or OKF. Also proactively write investigation conclusions, business rules, and pitfalls back to the wiki.
---

# llm-wiki for Claude Code

> **Language / 语言**：若用户使用中文，按下方「中文指南」执行；否则按「English Guide」执行。两套指令等价，命令、工具名、路径与格式字面量一致；静态文件不读取运行时 locale，只需按其中一套执行，不要混用。
> **Language / 语言**: If the user communicates in Chinese, follow the Chinese guide（中文指南）below; otherwise follow the English guide. Both guides are equivalent; commands, tool names, paths, and format literals are identical. This static file does not read the runtime locale; follow only one guide, not both.

# 中文指南

本插件把同一个 OKF v0.3 知识库 bundle 接入 Claude Code：15 个全局 `wiki_*` MCP 工具、
第 16 个工作区 `wiki_local` 工具、一个 skill，以及 SessionStart / UserPromptSubmit 两条 hook。

## 工具名

`.claude-plugin/plugin.json` 的 name 是 `llm-wiki`，`.mcp.json` 的 server key 是 `wiki`，
所以这些工具在 Claude Code 中显示为：

- `mcp__plugin_llm-wiki_wiki__wiki_list`、`mcp__plugin_llm-wiki_wiki__wiki_search` 等 15 个（下文的 `wiki_*` 简名）
- `mcp__plugin_llm-wiki_wiki__wiki_local`

下文一律用简名。`.mcp.json` 设了 `alwaysLoad: true`，16 个工具定义随会话直接加载。
若你的环境仍显示为延迟加载（tool search），先搜索 `wiki`，或直接用全名调用。

## 数据与工作区

- 全局知识库默认 `~/.agents/wiki`；命名 bundle 走共享注册表 `~/.agents/wiki-registry.json`
  （与 DSH、Codex、Pi、MCP 等形态共用）。当前生效目录以注入的 `当前知识库：名（路径）` 为准，
  也可用 `wiki_dirs` 查看；`wiki_use <name>` 写注册表 active（全局默认，影响所有形态与新会话）。
- 本形态没有图形化配置。设置 `WIKI_DATA_DIR` / `WIKI_BUNDLES` / `WIKI_REGISTRY_FILE` 后重开会话生效。
- 当前工作区 Wiki 位于工作区根下的 `.llm-wiki/workspace/`，用 `wiki_local` 读写：
  `list` / `search` / `get` / `rules` / `create` / `update` / `validate` / `migrate`（`migrate` 默认干跑，`apply: true` 落盘）。
  写入直接执行、无需确认；先 `rules` 读 `AGENTS.md` 约定，`AGENTS.md` 由用户维护。
- `wiki_local` 的工作区根 = `CLAUDE_PROJECT_DIR`（Claude Code 为插件 MCP 服务注入）；
  未设置时取 MCP 服务进程的 cwd。`CLAUDE_PROJECT_DIR` 已设置但不可用会明确报错，不会回退到 cwd，
  也不向上查找 `.llm-wiki`。
- 局限：MCP 服务进程在会话开始时就启动，看不到之后的 `/cd`、worktree 切换或 `--add-dir`。
  hook 注入的当前工作区上下文按当时的 cwd 生成；两者不同时 hook 会写明差异，
  写入前先用 `wiki_local list` 确认目标路径。

## 硬要求

1. 要做知识相关工作时，第一步先调用 `wiki_list` 看目录树与概念全貌，再按需
   `wiki_search`、`wiki_get`。不要凭记忆猜表结构、字段、指标口径或既有流程。
2. 读到的规则和坑点是约束。命中 Pitfall 时先按记录规避；口径、流程有冲突时，
   说明冲突并请用户确认，不要静默采用。
3. 写入前先调用 `wiki_rules <目标目录>`（全局 Wiki）或 `wiki_local rules`（工作区 Wiki）。
   目录链上的 AGENTS.md 若要求 human 确认，先向用户展示拟写内容并取得同意，
   再以 `confirmed: true` 写入。
4. 概念 frontmatter 只用 OKF 字段，不造自定义字段。`generated` / `verified`
   通常由 `confirmed` 自动维护。

## 检索流程

1. `wiki_list`：无参数看全貌；`type` / `status` 可选过滤。
2. `wiki_search`：先用任务里的业务词、表名、字段名、指标名或坑点关键词搜索。
3. `wiki_get`：读取命中的完整正文；响应自带 backlinks，优先继续查看引用它的坑点与口径。
4. 没命中并不等于没有事实。若这是需要实际探查的问题，先执行可验证的只读探查，
   再把结论写回；不要为了“有结果”编造知识。
5. 工作区的既有知识用 `wiki_local` 的 `list` / `search` / `get`，步骤同上；工作区的
   `AGENTS.md` 约定通过 `wiki_local rules` 读取。

## 主动记录

- 用到库里没有、且已通过实际探查确认的表/接口/系统/术语 → `wiki_create`，通常 type `Table` 或 `Reference`。
- 踩坑并查到根因 → `wiki_create`，type `Pitfall`，把触发条件与规避方式写清。
- 与用户确认过的新口径 → type `Metric` 或 `Attested Computation`，带 `confirmed: true`。
- 相关概念用 markdown 链接（`/path.md` 或 `[[wiki-link]]`）交叉引用；断链表示尚未写入，不影响保存。
- 当前工作区的经验、约定与坑点用 `wiki_local create/update` 写进工作区 `.llm-wiki/workspace/`；
  写入规则同「先检索、已有条目就 update，否则 create」，并遵守该目录的 AGENTS.md。

## 维护与多目录

- `wiki_validate` 检查 OKF 合规；`wiki_lint` 看断链、孤儿页、过期与缺索引。
- `wiki_migrate` 把旧版 bundle 迁移到 OKF v0.3（默认干跑，`apply: true` 落盘）；`wiki_ingest` 摄取文件 / 目录 / URL（不可变原件 + 抽取缓存 + 编译指引；目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`；`allow_private` 仅用于可信内网 URL）；`wiki_create` / `wiki_update` 支持 `sources` 参数。
- `wiki_ingest` 限制：单文件（及 URL 响应）上限 20 MB，目录最多 1000 个可抽取文件并跳过隐藏项/`node_modules`/符号链接/非文本/超大/疑似凭据（分类计数）；显式超大或疑似凭据/私钥文件直接拒绝。文本支持 UTF-8/UTF-16 BOM、HTML `<meta charset>` 与 HTTP charset（回退 GB18030/Windows-1252）；HTML 按标签扫描，属性里的 `>` 不破坏正文。
- `wiki_dirs` 查看命名 bundle；`wiki_use` 直接切换全局默认。
- `wiki_help` 可查 frontmatter、AGENTS.md 门控、APPEND_SYSTEM_PROMPT.md、bundle 与同步说明。
- `wiki_sync`：本地 bundle 走 Git 远端。冲突必须停下处理，绝不覆盖或 force push。

## 规则注入与限制

- SessionStart（startup / resume / clear / compact / fork）hook 每次注入：恒定引导 +
  当前 bundle 名/路径/目录 + 各目录 `APPEND_SYSTEM_PROMPT.md` + 当前工作区上下文。
- UserPromptSubmit hook 在正文未变时不重复注入；APPEND 规则、当前 bundle 或 cwd 变化后，
  下一轮自动重注。内容未变就不会占用上下文。
- MCP server 的 initialize `instructions` 还会下发一份恒定引导 + 当前 bundle 上下文。
  Claude Code 会把 server instructions 截在 4,096 字符，本插件自己截在 4,000。
- hook 的 `additionalContext` 被 Claude Code 包装成 system-reminder（不是 system prompt），
  单条上限 10,000 字符；本插件自己截在 9,500，并在截断处提示用 `wiki_rules` 看全文。
- 注入缺失或被压缩掉时（例如 hooks 被禁用、长上下文被摘要），必须主动调用 `wiki_rules`
  或 `wiki_local rules` 读取完整规则。SessionStart 的 compact 事件会重新注入。
- Claude Desktop 的 Chat 会话不加载本地 stdio MCP 与 hooks；本地完整能力只在
  Claude Code CLI、Claude Desktop 的 Code tab / Cowork 本机任务中可用。

# English Guide

This plugin connects the same OKF v0.3 knowledge base bundle to Claude Code: 15 global `wiki_*` MCP tools,
a 16th, workspace-scoped `wiki_local` tool, one skill, and two hooks (SessionStart / UserPromptSubmit).

## Tool names

The `name` in `.claude-plugin/plugin.json` is `llm-wiki`, and the server key in `.mcp.json` is `wiki`,
so these tools appear in Claude Code as:

- `mcp__plugin_llm-wiki_wiki__wiki_list`, `mcp__plugin_llm-wiki_wiki__wiki_search`, and 13 more (referred to as `wiki_*` below)
- `mcp__plugin_llm-wiki_wiki__wiki_local`

Below we always use the short names. `.mcp.json` sets `alwaysLoad: true`, so all 16 tool definitions load directly with the session.
If your environment still shows them as deferred (tool search), search for `wiki` first, or call them by full name.

## Data and workspaces

- The global wiki defaults to `~/.agents/wiki`; named bundles use the shared registry `~/.agents/wiki-registry.json`
  (shared with DSH, Codex, Pi, MCP, and other forms). The currently active directory is defined by the injected `当前知识库：名（路径）` notice;
  you can also check with `wiki_dirs`; `wiki_use <name>` writes the registry's active (global default, affecting all forms and new sessions).
- This form has no graphical configuration. After setting `WIKI_DATA_DIR` / `WIKI_BUNDLES` / `WIKI_REGISTRY_FILE`, reopen the session for it to take effect.
- The current workspace Wiki lives at `.llm-wiki/workspace/` under the workspace root; read and write it with `wiki_local`:
  `list` / `search` / `get` / `rules` / `create` / `update` / `validate` / `migrate` (`migrate` is a dry run by default; `apply: true` writes changes).
  Writes execute directly with no confirmation; run `rules` first to read the `AGENTS.md` conventions; `AGENTS.md` is maintained by the user.
- The workspace root for `wiki_local` = `CLAUDE_PROJECT_DIR` (injected by Claude Code for plugin MCP servers);
  when unset, use the MCP server process's cwd. If `CLAUDE_PROJECT_DIR` is set but unusable, it reports a clear error, does not fall back to cwd,
  and does not search upward for `.llm-wiki`.
- Limitation: the MCP server process starts when the session starts and cannot see later `/cd`, worktree switches, or `--add-dir`.
  The current-workspace context injected by the hook is generated from the cwd at that time; when the two differ, the hook states the difference;
  confirm the target path with `wiki_local list` before writing.

## Hard requirements

1. When doing knowledge-related work, first call `wiki_list` to see the directory tree and concept overview, then
   `wiki_search`, `wiki_get` as needed. Do not guess table structures, fields, metric definitions, or existing workflows from memory.
2. Rules and pitfalls you read are constraints. When you hit a Pitfall, follow its recorded workaround first; if definitions or workflows conflict,
   explain the conflict and ask the user to confirm; do not silently adopt one.
3. Before writing, call `wiki_rules <target directory>` (global Wiki) or `wiki_local rules` (workspace Wiki).
   If an AGENTS.md on the directory chain requires human confirmation, show the proposed content to the user and get consent,
   then write with `confirmed: true`.
4. Concept frontmatter uses only OKF fields; do not invent custom fields. `generated` / `verified`
   are normally maintained automatically by `confirmed`.

## Retrieval flow

1. `wiki_list`: no arguments for the overview; optional `type` / `status` filters.
2. `wiki_search`: search first with the task's business terms, table names, field names, metric names, or pitfall keywords.
3. `wiki_get`: read the full body of a hit; the response includes backlinks, so prioritize reviewing pitfalls and definitions that reference it.
4. No hit does not mean no fact exists. If this question needs real investigation, perform verifiable read-only investigation first,
   then write the conclusion back; do not fabricate knowledge just to "have a result".
5. For existing workspace knowledge use `wiki_local`'s `list` / `search` / `get`, with the same steps; read the workspace's
   `AGENTS.md` conventions via `wiki_local rules`.

## Proactive recording

- A table/API/system/term not in the wiki and confirmed by real investigation → `wiki_create`, usually type `Table` or `Reference`.
- Hit a pitfall and found the root cause → `wiki_create`, type `Pitfall`, clearly stating trigger conditions and workarounds.
- A new definition confirmed with the user → type `Metric` or `Attested Computation`, with `confirmed: true`.
- Cross-reference related concepts with markdown links (`/path.md` or `[[wiki-link]]`); a broken link means not yet written and does not prevent saving.
- Write the current workspace's experience, conventions, and pitfalls to `.llm-wiki/workspace/` with `wiki_local create/update`;
  the writing rule is the same as "search first; update if an entry exists, otherwise create", and follow that directory's AGENTS.md.

## Maintenance and multiple directories

- `wiki_validate` checks OKF compliance; `wiki_lint` shows broken links, orphan pages, stale entries, and missing indexes.
- `wiki_migrate` upgrades an older bundle to OKF v0.3 (dry run by default; `apply: true` writes changes); `wiki_ingest` ingests a file / directory / URL (immutable raw + extraction cache + compilation guidance; directory input skips non-extractable files, while an explicitly given file/URL that cannot be extracted still registers the raw source and is marked `unsupported`; `allow_private` is only for trusted intranet URLs); `wiki_create` / `wiki_update` support the `sources` parameter.
- `wiki_ingest` limits: a file (and URL response) is capped at 20 MB; directory input handles at most 1000 extractable files and skips hidden entries / `node_modules` / symlinks / non-text files / oversized files / suspected credentials (counted by category); an explicitly given oversized file or suspected credential/private-key file is refused. Text decoding supports UTF-8/UTF-16 BOMs, HTML `<meta charset>` and HTTP charset (falling back to GB18030/Windows-1252); HTML extraction scans tags, so a `>` inside an attribute does not break the text.
- `wiki_dirs` lists named bundles; `wiki_use` switches the global default directly.
- `wiki_help` covers frontmatter, AGENTS.md gates, APPEND_SYSTEM_PROMPT.md, bundles, and sync.
- `wiki_sync`: a local bundle is synced via a Git remote. Conflicts must be stopped and handled; never overwrite or force push.

## Rule injection and limitations

- The SessionStart (startup / resume / clear / compact / fork) hook injects every time: the constant guidance +
  current bundle name/path/directory + each directory's `APPEND_SYSTEM_PROMPT.md` + current workspace context.
- The UserPromptSubmit hook does not re-inject when the body is unchanged; after APPEND rules, current bundle, or cwd change,
  it re-injects on the next turn. Unchanged content does not consume context.
- The MCP server's initialize `instructions` also delivers a constant guidance + current bundle context.
  Claude Code truncates server instructions at 4,096 characters; this plugin truncates at 4,000 itself.
- The hook's `additionalContext` is wrapped by Claude Code as a system-reminder (not a system prompt),
  with a 10,000-character limit per entry; this plugin truncates at 9,500 itself and notes at the truncation point to use `wiki_rules` for the full text.
- When injection is missing or compressed away (e.g. hooks disabled, long context summarized), you must actively call `wiki_rules`
  or `wiki_local rules` to read the full rules. The SessionStart compact event re-injects them.
- Claude Desktop Chat sessions do not load local stdio MCP or hooks; full local capability is available only in
  Claude Code CLI and Claude Desktop's Code tab / Cowork local tasks.
