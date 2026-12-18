---
name: wiki
description: >-
  使用 Claude Code 插件的 llm-wiki 工作知识库（OKF v0.2 markdown bundle）检索与沉淀知识。
  当任务要引用既有事实或结构（表、字段、接口、清单、术语、组织）、遵守既有约定或口径
  （指标算法、命名、流程、权限、过滤范围）、按既有做法执行（写 SQL、写代码、配环境、出报表、发布）、
  排查数据或结果不一致、复盘踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」
  「知识库」「llm-wiki」「OKF」时，先查库再回答或动手。也负责把探查结论、业务规则和坑点主动写回库。
---

# llm-wiki for Claude Code

本插件把同一个 OKF v0.2 知识库 bundle 接入 Claude Code：14 个全局 `wiki_*` MCP 工具、
第 15 个工作区 `wiki_local` 工具、一个 skill，以及 SessionStart / UserPromptSubmit 两条 hook。

## 工具名

`.claude-plugin/plugin.json` 的 name 是 `llm-wiki`，`.mcp.json` 的 server key 是 `wiki`，
所以这些工具在 Claude Code 中显示为：

- `mcp__plugin_llm-wiki_wiki__wiki_list`、`mcp__plugin_llm-wiki_wiki__wiki_search` 等 14 个（下文的 `wiki_*` 简名）
- `mcp__plugin_llm-wiki_wiki__wiki_local`

下文一律用简名。`.mcp.json` 设了 `alwaysLoad: true`，15 个工具定义随会话直接加载。
若你的环境仍显示为延迟加载（tool search），先搜索 `wiki`，或直接用全名调用。

## 数据与工作区

- 全局知识库默认 `~/.agents/wiki`；命名 bundle 走共享注册表 `~/.agents/wiki-registry.json`
  （与 DSH、Codex、Pi、MCP 等形态共用）。当前生效目录以注入的 `当前知识库：名（路径）` 为准，
  也可用 `wiki_dirs` 查看；`wiki_use <name>` 写注册表 active（全局默认，影响所有形态与新会话）。
- 本形态没有图形化配置。设置 `WIKI_DATA_DIR` / `WIKI_BUNDLES` / `WIKI_REGISTRY_FILE` 后重开会话生效。
- 当前工作区 Wiki 位于工作区根下的 `.llm-wiki/workspace/`，用 `wiki_local` 读写：
  `list` / `search` / `get` / `rules` / `create` / `update` / `validate`。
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
