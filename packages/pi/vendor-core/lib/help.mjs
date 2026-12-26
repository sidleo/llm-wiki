/**
 * wiki_help —— 静态机制文档（零磁盘依赖的纯文本常量）。
 *
 * 用途：让 agent 在需要创建 AGENTS.md / APPEND_SYSTEM_PROMPT.md，或想了解
 * OKF 字段、门控写法时，可通过 `wiki help <主题>` 自助查阅官方答案，
 * 不依赖猜测。内容随本项目规范版本走（SPEC-EXTENSIONS.md 的执行摘要）。
 */

import { t } from './i18n.mjs'

export const HELP_TOPICS = ['quickstart', 'files', 'agents', 'append', 'frontmatter', 'gate', 'bundle', 'sync', 'prompt']

function doc(title, body) {
  return `# ${title}\n\n${body.trim()}\n`
}

const SECTIONS_ZH = {
  quickstart: doc(
    'llm-wiki 快速上手',
    `
知识库 = OKF v0.2 bundle：一个 markdown 目录树。每个概念 = 一个 .md 文件
（YAML frontmatter + 正文）。工作链路：

1. wiki_list —— 看全貌（目录树 + 概念清单，渐进披露第一步）
2. wiki_search <关键词> —— 检索（frontmatter + 正文）
3. wiki_get <id 或 title> —— 读单个概念完整正文（自动附 backlinks）
4. wiki_validate / wiki_lint —— 合规校验 / 体检
5. 写入：wiki_create / wiki_update；停用：wiki_deprecate；查规则：wiki_rules
6. 多目录：wiki_dirs 查看分支，wiki_use <name> 切换全局默认

更多主题：wiki help files | agents | append | frontmatter | gate | bundle | sync（Git 远端）| prompt（给宿主配常驻要求）`,
  ),

  files: doc(
    '保留文件一览',
    `
每个目录可放三类保留文件（任意层级，豁免 type 校验、不作 concept）：

| 文件名 | 读者 | 时机 | 语义 |
|--------|------|------|------|
| index.md | 人/agent | 按需读 | 目录索引（渐进披露入口；根可带 okf_version） |
| log.md | 人/agent | 按需读 | 时间线变更历史（ISO-8601 日期标题） |
| AGENTS.md | core 工具代码 | wiki_create/update 执行时 resolveRules；wiki_rules 调用时 | 目录规则：怎么写、写前是否需确认（「## 门控」节） |
| APPEND_SYSTEM_PROMPT.md | 正在用库的 agent | 描述层每轮注入 system prompt（pi 每回合注入；skill 用 \`wiki rules\` 载入 + 随 get/create/update 响应附带） | 该目录自定义的追加行为引导正文 |

其余所有 .md 都是概念文档（含 type 必填的 frontmatter）。`,
  ),

  agents: doc(
    '如何写 AGENTS.md（目录规则）',
    `
位置：任意目录（如 bundle 根、或 业务/sql/）。可多级：对目录 D 生效的是
D → bundle 根链上「最近」的 AGENTS.md，多条逐级叠加、子覆盖父。

用途：给写工具（wiki_create/update）的确定性门控读 —— 不是给 LLM 看的行为引导。

格式：普通 markdown，无 frontmatter。门控约定节（可选）：

## 门控

- 需 human 确认: Metric, Attested Computation
- 自动记录: Table, Pitfall

- 「需 human 确认」列出的 type：未带 confirmed:true 的写入会被拦回，要求先向用户展示并确认。
- 未列 / 无门控节：默认全部自动记录（通用库默认开放）。
- 子目录声明覆盖父目录（取链上最近含门控节的声明）。
- 除门控节外可自由写该目录的其他约定（由人读，或将来工具扩展解析）。`,
  ),

  append: doc(
    '如何写 APPEND_SYSTEM_PROMPT.md（目录提示词注入）',
    `
位置：任意目录（如 业务/sql/APPEND_SYSTEM_PROMPT.md）。正文是什么，就会
原样追加进使用该 bundle 的 agent 的 system prompt。

三形态的落地方式（内容一致，机制不同）：
- DSH 插件：system-prompt 瀑布每轮注入（描述层）。
- pi 扩展：before_agent_start 钩子每回合现读并替换本回合 system prompt。
- skill/CLI：宿主没有注入钩子 → 用 \`wiki rules\`（不带目录）一次性载入全部
  APPEND 全文，且 get/create/update 的响应末尾会自动附该目录生效规则
  （规则随数据到达，agent 不必记得先载入）。

用途：定义该分类的「行为规则」——比如主动记录约定（什么场景自动记、什么场景先确认）、
先查库再动手的约定、该分类的红线（口径 / 命名 / 权限 / 过期与复核）等。插件本身不含任何场景写死的提示词；
各分类的行为完全由这份文件决定。

格式：普通 markdown，无 frontmatter。建议结构：

# <分类>知识工作规则

做 <分类> 相关工作时遵循：

## 先查库，不凭印象写

1. 先 wiki_search 缩小范围，再 wiki_get 读明细（示例与数据都要读）。
2. 读明细时注意 backlinks 附带的相关条目，先读避免重复踩坑。

## 主动记录（不等用户吩咐）

- <触发场景1> → wiki_create（type: X）自动补录，无需确认
- <触发场景2 需确认> → 展示给用户，确认后 wiki_create（type: Y，带 confirmed）

## <该分类特有的红线/约定>

（写该分类特有的红线与约定；例：口径红线、命名规范、权限边界、过期与复核策略。）

生效：文件落盘后，描述层下个缓存窗口（约 30 秒）自动收录并注入，无需改插件、无需重启。
注意：每轮都注入，写精简有力的规则（建议 < 30 行），超长会被截断。`,
  ),

  frontmatter: doc(
    'OKF v0.2 frontmatter 字段速查',
    `
必填：type（种类名，自由值，例 Table / Attested Computation / Pitfall / Reference / Metric / Playbook）。

推荐：title（显示名，缺省用文件名）、description（一句话摘要）、tags（数组）、resource（底层资产 URI）。

可信与生命周期：sources（来源列表，{id, resource, title, author, usage_count, last_modified}；正文用 [^id] 脚注引用）、
generated（{by: agent:x/y 或 human:id 或 process:id, at: ISO8601}）、verified（[{by, at}] 列表）、
status（draft/stable/deprecated，缺省 stable）、stale_after（绝对过期时刻）。

Attested Computation 族：runtime（bigquery/postgres/dbt/python…）、parameters（[{name, type, required}]）、
computation（计算文件路径，缺省用正文 # Computation 代码块）、executor（{resource, receipt}）、attester（{resource}）。

规则：不引入任何上述之外的自定义 frontmatter 字段；正文引用用 markdown 链接 /path.md 或 [[wiki-link]]。

链接解析顺序（core，确定性）：完整 ID → 百分号解码后 → 短名唯一 → title 唯一；指向真实存在的
非概念文件（index.md 等）不算断链。靠短名/标题才命中的链接记为「模糊链接」（wiki_lint 报 fuzzy-link，
wiki_lint fix 可改写成 /id.md）。写入时 wiki_create / wiki_update 会自动自查本次写入的出链并返回结果。`,
  ),

  gate: doc(
    '门控判定逻辑（wiki_create/update 如何决定拦不拦）',
    `
判定完全由目标目录链 AGENTS.md 的「## 门控」声明决定（core.gateForType）：

1. resolveRules(dir) 读出 D → bundle 根链上全部 AGENTS.md（根在前、最近在后）。
2. 从最近往根找第一个含「## 门控」节的声明；该节「需 human 确认」列表含写入 type → 拦截（返回展示确认引导）。
3. 链上没有任何门控节 → 默认全部自动记录（不拦截）。

子目录声明覆盖父目录。confirmed:true 调用带 human verified 落盘。`,
  ),

  bundle: doc(
    'wiki 目录分支（多 bundle 注册与切换）',
    `
默认数据目录 ~/.agents/wiki；要管理多个 wiki 目录，用「命名 bundle」：

注册（二选一，可并存、同名宿主配置优先）：
- 注册表文件（跨三形态共用，默认 ~/.agents/wiki-registry.json，env WIKI_REGISTRY_FILE 覆盖）：
    { "bundles": { "工作": "/abs/path/a", "个人": "~/notes/wiki" }, "active": "工作" }
- DSH 插件配置声明式注册（与注册表合并）：
    config: { dataDirs: { 工作: '/abs/path/a', 个人: '~/notes/wiki' } }
- 隐式 default = config.dataDir || ~/.agents/wiki：未配置任何名字时的兜底。

切换：
- wiki_dirs —— 查看全部 bundle 与当前激活项
- DSH Web GUI：设置 → llm-wiki 知识库（或侧栏「插件」→ @sidleo3/dsh-wiki 页面）（命名目录增删改名/设默认、同步、
  体检与索引）——与 CLI/pi 共用同一份注册表；运行参数是部署级配置，改 profile 的 cordis.patch.yml
- wiki_use <name> —— 切换全局默认（写注册表 active，影响所有宿主与新会话）
- CLI：wiki dirs 查看 / wiki use NAME 切换全局默认（--local 写当前项目指针）；每条命令可 --wiki NAME 指定

解析顺序（无显式 name）：注册表 active（若为已知名字）→ default。`,
  ),

  sync: doc(
    '在线知识库（Git 远端同步）',
    `
bundle 仍是本地 markdown 目录树，远端同步让多台机器 / 多人 / 多个 agent 读写同一份知识库。

## 起步（二选一）

- 已有本地 bundle：在 bundle 根执行 wiki sync init --remote <仓库URL> [--name 名字] [--use]
  （git init + 最小 .gitignore + 首次提交 + push -u；--name 同时注册为命名 bundle）
- 还没有本地目录：wiki sync clone <仓库URL> <目录> [--name 名字] [--use]
  （clone 后注册命名 bundle，三形态共享同一注册表）

## 日常

- wiki sync status —— 只读：远端 / 分支 / ahead-behind / 脏文件 / 冲突 / 最后提交
- wiki sync [--message M] —— 提交本地改动 → fetch → 合并远端 → push（不 force）

## 冲突策略（关键）

- index.md：派生文件，同步时用 core 从合并后的目录树**重新生成**，永不阻塞。
- log.md：追加式且格式自有，冲突按「日期块 + 条目行」取并集去重，永不阻塞。
- 概念 / AGENTS.md / APPEND_SYSTEM_PROMPT.md：人工撰写的知识，**不自动合并**。
  此时同步会 merge --abort 并报冲突清单，工作区回到同步前状态（本地提交保留），
  人工解决后重跑即可。

## 安全边界

- 绝不 push --force、绝不 reset --hard、绝不代你 abort 进行中的 merge/rebase。
- bundle 必须是 git 仓库顶层；bundle 位于更大仓库子目录时直接拒绝（防止误提交他处文件）。
- 凭证完全交给 git（SSH agent / credential helper）；本项目不存储任何 token。
- 无交互执行：GIT_TERMINAL_PROMPT=0 + BatchMode，凭证缺失立即失败并透出 git 报错。
- 远端配置只存在 git 自己（.git/config）；知识库格式层零新增字段。
- 浏览器浏览直接用托管平台（GitHub/GitLab/Gitea）的 markdown 渲染，不另起服务。`,
  ),

  prompt: doc(
    '给没有注入能力的宿主配常驻要求（wiki prompt）',
    `
背景：DSH / pi / MiMo Code 插件能自动把规则注入 system prompt，MCP 服务端则经 instructions 下发（机制各异）。**但两处仍需常驻要求**：
(1) skill/CLI 形态的宿主（豆包 / WorkBuddy / 其他 GUI agent）没有注入钩子，
宿主只在它认为相关时才加载 SKILL.md，加载与否、加载后是否真去查库都不由我们决定；
(2) **MCP 宿主不一定读 instructions**（多数 GUI 只把工具列表给模型），
那时"何时必须查库"这类触发条件就没人告诉 agent——表现为「agent 从不主动调 wiki 工具，要我点名才调」。

做法：\`wiki prompt\` 打印一段可直接粘贴的常驻要求，把它写进**宿主自己的**
「自定义指令 / 系统提示词 / 项目 AGENTS.md」，就等于给宿主补上了每轮注入：

- \`wiki prompt\` —— 带使用说明的输出（虚线以下整段粘贴），**CLI 形态文案**
- \`wiki prompt --raw\` —— 只输出正文（便于脚本/agent 直接写文件）
- \`wiki prompt --mcp\` —— **MCP 形态文案**：说 \`wiki_*\` 工具名与「何时必须查库」的触发条件；
  宿主已配 wiki MCP 服务端时用这段，否则 CLI 文案会反向引导 agent 去 bash 调 \`wiki\`
- \`wiki prompt --full\` —— 追加在线同步与体检条款

正文覆盖：先查库再回答（不许凭记忆答库里有的事实与口径）、主动记录（新事实/坑点/确认过的口径）、
写入门控（需 human 确认的类型先征得同意再加 confirmed:true）、收尾 lint、多库切换。
默认库名与路径按当前注册表动态填入。

【通用性约定】文案只讲**通用机制**（怎么查、怎么写、门控、渐进披露），触发条件按「知识的类型」描述；
某个**具体领域**的触发条件（表/字段/取数口径、接口约定、审批流程…）属于数据，
写在库内各目录的 \`APPEND_SYSTEM_PROMPT.md\` 里随库分发，绝不写进这份文案——否则换个领域的库就会被误导。

常见位置：WorkBuddy 设置 → 个性化 → 自定义指令；GUI agent 的系统提示词；
CLI agent 的项目 AGENTS.md（Claude Code 用 ~/.claude/CLAUDE.md 或项目 CLAUDE.md，
Codex 用 ~/.codex/AGENTS.md）。DSH / pi 不需要（已自动注入同一套内容）。

换宿主时的通用姿势：新宿主里能跑命令的话，直接执行 \`wiki prompt [--mcp]\` 把输出贴进它的指令栏即可。`,
  ),
}

const SECTIONS_EN = {
  quickstart: doc(
    'llm-wiki Quickstart',
    `
A knowledge base = an OKF v0.2 bundle: a directory tree of markdown. Each concept = one .md file
(YAML frontmatter + body). Workflow:

1. wiki_list — get the overview (directory tree + concept list; the first step of progressive disclosure)
2. wiki_search <keyword> — search (frontmatter + body)
3. wiki_get <id or title> — read one concept in full (backlinks are attached automatically)
4. wiki_validate / wiki_lint — schema validation / health check
5. Write: wiki_create / wiki_update; deprecate: wiki_deprecate; check rules: wiki_rules
6. Multiple directories: wiki_dirs lists bundles, wiki_use <name> switches the global default

More topics: wiki help files | agents | append | frontmatter | gate | bundle | sync (Git remotes) | prompt (configure persistent instructions for a host)`,
  ),

  files: doc(
    'Reserved Files at a Glance',
    `
Each directory may contain three types of reserved files (at any level; exempt from the type check, not treated as concepts):

| Filename | Reader | When | Purpose |
|----------|--------|------|---------|
| index.md | humans/agents | read on demand | directory index (entry point for progressive disclosure; the root file may carry okf_version) |
| log.md | humans/agents | read on demand | chronological change history (ISO-8601 date headings) |
| AGENTS.md | core tool code | resolveRules during wiki_create/update; when wiki_rules is called | directory rules: how to write, whether confirmation is required before writing (the \`## 门控\` section) |
| APPEND_SYSTEM_PROMPT.md | the agent using the bundle | injected into the system prompt every turn on the description layer (pi injects every turn; the skill loads it with \`wiki rules\` and attaches it to get/create/update responses) | custom appended behavior guidance for that directory |

Every other .md file is a concept document (with frontmatter where type is required).`,
  ),

  agents: doc(
    'How to Write AGENTS.md (Directory Rules)',
    `
Location: any directory (e.g. the bundle root, or 业务/sql/). Multiple levels are allowed: for a directory D,
the effective rules are the nearest AGENTS.md along the D → bundle root chain; multiple files stack level by level, and child overrides parent.

Purpose: read by the write tools (wiki_create/update) as a deterministic gate — not behavior guidance for the LLM.

Format: plain markdown, no frontmatter. Optional gate convention section (the heading must stay literally \`## 门控\`):

## 门控

- 需 human 确认: Metric, Attested Computation
- 自动记录: Table, Pitfall

- Types listed under \`需 human 确认\`: writes without confirmed:true are rejected, requiring you to show them to the user and get confirmation first.
- Not listed / no gate section: everything is recorded automatically by default (generic bundles are open by default).
- A child directory's declaration overrides the parent's (the nearest declaration with a gate section on the chain is used).
- Beyond the gate section, you may freely write other conventions for that directory (for humans to read, or for future tool extensions to parse).`,
  ),

  append: doc(
    'How to Write APPEND_SYSTEM_PROMPT.md (Directory Prompt Injection)',
    `
Location: any directory (e.g. 业务/sql/APPEND_SYSTEM_PROMPT.md). Whatever the body contains is appended
verbatim to the system prompt of any agent using the bundle.

How it lands in the three forms (same content, different mechanisms):
- DSH plugin: injected every turn on the system-prompt waterfall (description layer).
- pi extension: the before_agent_start hook reads it fresh each turn and replaces the system prompt for that turn.
- skill/CLI: the host has no injection hook → \`wiki rules\` (without a directory) loads the full text of all
  APPEND files at once, and get/create/update responses automatically append the effective rules for that directory
  (rules arrive with the data, so the agent does not have to remember to load them first).

Purpose: define the category's "behavior rules" — for example proactive recording conventions (when to record automatically
vs. when to ask first), conventions to query the wiki before acting, and red lines for that category (definitions / naming / permissions / staleness and review). The plugin itself hardcodes no domain-specific prompts;
every category's behavior is determined solely by this file.

Format: plain markdown, no frontmatter. Suggested structure:

# <category> knowledge work rules

When working on <category> tasks, follow:

## Query the wiki first; don't write from memory

1. Narrow the scope with wiki_search, then read details with wiki_get (read both examples and data).
2. When reading details, pay attention to related entries attached via backlinks; read them first to avoid repeating known pitfalls.

## Record proactively (don't wait for the user to ask)

- <trigger 1> → wiki_create (type: X) to record automatically, no confirmation needed
- <trigger 2, needs confirmation> → show the user; after confirmation, wiki_create (type: Y, with confirmed)

## <category-specific red lines / conventions>

(Write the category-specific red lines and conventions; e.g. definition red lines, naming conventions, permission boundaries, staleness and review policy.)

Effective: once the file is on disk, the description layer picks it up and injects it within the next cache window (about 30 seconds); no plugin changes or restarts needed.
Note: it is injected every turn, so write concise, high-signal rules (under 30 lines recommended); overly long content will be truncated.`,
  ),

  frontmatter: doc(
    'OKF v0.2 frontmatter Field Reference',
    `
Required: type (kind name, free-form; e.g. Table / Attested Computation / Pitfall / Reference / Metric / Playbook).

Recommended: title (display name; defaults to the filename), description (one-sentence summary), tags (array), resource (underlying asset URI).

Trust and lifecycle: sources (source list, {id, resource, title, author, usage_count, last_modified}; reference them in the body with [^id] footnotes),
generated ({by: agent:x/y or human:id or process:id, at: ISO8601}), verified ([{by, at}] list),
status (draft/stable/deprecated, default stable), stale_after (absolute expiry time).

Attested Computation family: runtime (bigquery/postgres/dbt/python…), parameters ([{name, type, required}]),
computation (path to the computation file; defaults to the # Computation code block in the body), executor ({resource, receipt}), attester ({resource}).

Rules: do not introduce any custom frontmatter fields beyond those above; link in the body with markdown links /path.md or [[wiki-link]].

Link resolution order (core, deterministic): exact ID → percent-decoded → unique short name → unique title; links pointing to an existing
non-concept file (index.md etc.) are not broken links. Links that only resolve via short name/title are recorded as "fuzzy links" (wiki_lint reports fuzzy-link;
wiki_lint fix can rewrite them to /id.md). On write, wiki_create / wiki_update automatically self-check the outgoing links from that write and return the result.`,
  ),

  gate: doc(
    'Gate Logic (How wiki_create/update Decides Whether to Block)',
    `
The decision is made solely by the \`## 门控\` declaration in AGENTS.md along the target directory chain (core.gateForType):

1. resolveRules(dir) reads all AGENTS.md files along the D → bundle root chain (root first, nearest last).
2. Walk from the nearest toward the root to find the first declaration containing a \`## 门控\` section; if that section's \`需 human 确认\` list contains the write type → block (return guidance to show and confirm).
3. No gate section anywhere on the chain → everything is recorded automatically by default (no blocking).

A child directory's declaration overrides the parent's. A confirmed:true call writes with human verified.`,
  ),

  bundle: doc(
    'Wiki Directory Branches (Registering and Switching Multiple Bundles)',
    `
Default data directory: ~/.agents/wiki. To manage multiple wiki directories, use "named bundles":

Register (choose one or both; host config wins on name conflicts):
- Registry file (shared across all three forms; default ~/.agents/wiki-registry.json, env WIKI_REGISTRY_FILE overrides):
    { "bundles": { "工作": "/abs/path/a", "个人": "~/notes/wiki" }, "active": "工作" }
- Declarative registration in DSH plugin config (merged with the registry):
    config: { dataDirs: { 工作: '/abs/path/a', 个人: '~/notes/wiki' } }
- Implicit default = config.dataDir || ~/.agents/wiki: fallback when no name is configured.

Switch:
- wiki_dirs — list all bundles and the currently active one
- DSH Web GUI: Settings → llm-wiki 知识库 (Knowledge Base) (or the sidebar "插件" (Plugins) → @sidleo3/dsh-wiki page) (add/remove/rename named directories, set the default, sync,
  health check and index) — shares the same registry with CLI/pi; runtime parameters are deployment-level config, edited in the profile's cordis.patch.yml
- wiki_use <name> — switch the global default (writes the registry's active, affecting all hosts and new sessions)
- CLI: wiki dirs to list / wiki use NAME to switch the global default (--local writes the current project pointer); every command accepts --wiki NAME

Resolution order (when no explicit name is given): registry active (if it is a known name) → default.`,
  ),

  sync: doc(
    'Online Knowledge Base (Git Remote Sync)',
    `
A bundle is still a local markdown directory tree; remote sync lets multiple machines / people / agents read and write the same knowledge base.

## Getting Started (choose one)

- Existing local bundle: run wiki sync init --remote <repo URL> [--name name] [--use] at the bundle root
  (git init + minimal .gitignore + first commit + push -u; --name also registers it as a named bundle)
- No local directory yet: wiki sync clone <repo URL> <directory> [--name name] [--use]
  (clones, then registers a named bundle; all three forms share the same registry)

## Everyday Use

- wiki sync status — read-only: remote / branch / ahead-behind / dirty files / conflicts / last commit
- wiki sync [--message M] — commit local changes → fetch → merge remote → push (never force)

## Conflict Policy (Key)

- index.md: a derived file; on sync, core **regenerates** it from the merged directory tree, so it never blocks.
- log.md: append-only with its own format; conflicts take the union of "date blocks + entry lines" with deduplication, so it never blocks.
- Concepts / AGENTS.md / APPEND_SYSTEM_PROMPT.md: human-authored knowledge, **not auto-merged**.
  Sync then runs merge --abort and reports the conflict list; the working tree returns to its pre-sync state (local commits are kept),
  and you can rerun after resolving conflicts manually.

## Safety Boundaries

- Never push --force, never reset --hard, never abort an in-progress merge/rebase on your behalf.
- The bundle must be the top level of a git repository; if the bundle sits in a subdirectory of a larger repository, it is refused outright (to avoid accidentally committing files elsewhere).
- Credentials are left entirely to git (SSH agent / credential helper); this project stores no tokens.
- Non-interactive execution: GIT_TERMINAL_PROMPT=0 + BatchMode; missing credentials fail immediately and surface the git error.
- Remote configuration lives only in git itself (.git/config); zero new fields in the knowledge base format layer.
- For browsing, use the markdown rendering of your hosting platform (GitHub/GitLab/Gitea) directly; no extra service is started.`,
  ),

  prompt: doc(
    'Configure Persistent Instructions for Hosts Without Injection (wiki prompt)',
    `
Background: DSH / pi / MiMo Code plugins can inject rules into the system prompt automatically; the MCP server delivers them via instructions (mechanisms differ). **But two places still need persistent instructions**:
(1) skill/CLI hosts (Doubao (豆包) / WorkBuddy / other GUI agents) have no injection hook; the host loads SKILL.md only when it thinks it is relevant, so whether it loads and whether the agent actually queries the wiki afterwards are not under our control;
(2) **MCP hosts do not necessarily read instructions** (most GUIs only give the model a tool list), so trigger conditions like "when you must query the wiki" never reach the agent — the symptom is "the agent never calls wiki tools proactively; it only does when I name one".

Approach: \`wiki prompt\` prints a block of persistent instructions you can paste directly into the **host's own**
"custom instructions / system prompt / project AGENTS.md"; that fills in per-turn injection for the host:

- \`wiki prompt\` — output with usage instructions (paste the whole block below the dashed line), **CLI variant**
- \`wiki prompt --raw\` — body only (handy for scripts/agents writing directly to a file)
- \`wiki prompt --mcp\` — **MCP variant**: refers to \`wiki_*\` tool names and "when you must query the wiki" triggers;
  use it when the host has the wiki MCP server configured; otherwise the CLI text would steer the agent toward bash and the \`wiki\` CLI
- \`wiki prompt --full\` — adds online sync and health-check clauses

Body covers: query the wiki before answering (don't answer facts and definitions that live in the wiki from memory), record proactively (new facts / pitfalls / confirmed definitions),
write gates (types requiring human confirmation need consent first, then confirmed:true), final lint, switching between multiple bundles.
Default bundle name and path are filled in dynamically from the current registry.

[Generality Convention] The copy discusses only **generic mechanisms** (how to query, how to write, gates, progressive disclosure); triggers are described by "kind of knowledge";
domain-specific triggers (tables/fields/query definitions, API conventions, approval flows…) are data and
belong in each directory's \`APPEND_SYSTEM_PROMPT.md\`, shipped with the bundle, never written into this copy — otherwise a bundle from another domain would be misled.

Common places: WorkBuddy Settings → Personalization → Custom Instructions; a GUI agent's system prompt;
a CLI agent's project AGENTS.md (Claude Code uses ~/.claude/CLAUDE.md or the project CLAUDE.md;
Codex uses ~/.codex/AGENTS.md). DSH / pi need none (the same content is injected automatically).

General approach when switching hosts: if the new host can run commands, run \`wiki prompt [--mcp]\` and paste the output into its instructions field.`,
  ),
}

/**
 * @param {string} topic quickstart|files|agents|append|frontmatter|gate|bundle|sync|prompt（大小写不敏感；缺省 quickstart）
 */
export function getHelp(topic) {
  const key = String(topic || 'quickstart').trim().toLowerCase()
  if (SECTIONS_ZH[key]) return t(SECTIONS_ZH[key], SECTIONS_EN[key])
  const names = HELP_TOPICS.join(' | ')
  return doc('wiki help', t(
    `未知主题「${topic}」。可用主题：${names}\n例：wiki help append`,
    `Unknown topic "${topic}". Available topics: ${names}\nExample: wiki help append`,
  ))
}
