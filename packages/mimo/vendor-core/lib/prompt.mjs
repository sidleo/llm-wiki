/**
 * prompt.mjs —— 生成「宿主常驻要求」文本（给没有注入能力的 agent 宿主用）。
 *
 * 四形态里 DSH 插件、pi 扩展、MCP 服务端都能自己把规则下发给 agent，
 * 但豆包 / WorkBuddy / 其他 GUI agent 只能靠宿主自己的「自定义指令 / 系统提示词」。
 * 本模块产出那段可直接粘贴的文本（由 `wiki prompt` 打印），
 * 让 agent 或用户把它写进宿主指令——换任何宿主都能这么干。
 *
 * 两种形态的文案分开：`form: 'cli'`（默认）说 `wiki` CLI；`form: 'mcp'` 说 MCP 工具。
 * 混用会反向误导 agent（MCP 宿主里让它去 bash 调 CLI）。
 */

import { t } from './i18n.mjs'

/** 紧凑版：常驻要求正文（约 15 行；每轮都会进上下文，故保持简短）。 */
function shortBody({ name, path }) {
  const bundleLine = name
    ? t(`当前默认库：${name}（${path}）`, `Default wiki: ${name} (${path})`)
    : t(
        '当前默认库：（未解析到，先跑 `wiki dirs` 看）',
        'Default wiki: (not resolved; run `wiki dirs` first)',
      )
  return t(shortBodyZh(bundleLine), shortBodyEn(bundleLine))
}

function shortBodyZh(bundleLine) {
  return `【llm-wiki 知识库使用要求】
本机有工作知识库（收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点），用 \`wiki\` CLI 读写。${bundleLine}

1) 先查库再回答：要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、
   动手前有既有做法与红线、出现对不上或不一致要排查、或用户说「按我们的规定」「上次那个坑」时——
   先执行 \`wiki rules\`（不带参数＝载入全部分类行为规则，务必遵守），再 \`wiki search <关键词>\`，
   命中就 \`wiki get <id>\` 读全文。**不要凭记忆回答库里有的事实与口径。**
2) 主动记录：用到库里没有的事实/结构 → 探查后 \`wiki create <路径> --type <类型>\`（类型按库内约定，
   如 Table / Reference / Pitfall / Metric / Attested Computation…）；踩坑或查到根因 → 记 Pitfall；
   与用户确认过的口径/约定 → 记 Metric 或 Attested Computation。
3) 写入前看门控：\`wiki rules <目标目录>\` 的「## 门控」若要求 human 确认，必须先向用户展示并征得同意，
   再带 \`--confirmed\`（并把 WIKI_USER 设为用户名）写入。
4) 收尾自查：写入时 \`wiki_create\` / \`wiki_update\` 已自动回报本次写入的断链；收尾可 \`wiki lint\` 看全库断链 / 缺失清单（\`wiki lint --fix\` 改写失效路径）。
5) 命令不在 PATH 时（GUI 宿主常见）用绝对路径：\`node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <子命令>\`。
6) 多库：\`wiki dirs\` 查看已注册库，\`wiki use <名字>\` 切换全局默认。

（各库**领域相关**的触发条件与写入约定属于数据，写在库内各目录的 APPEND_SYSTEM_PROMPT.md / AGENTS.md 里，
第 1 步载入后照它执行；上面这段只讲通用机制。DSH 插件、pi 扩展与会读 instructions 的 MCP 宿主已自动下发，
无需再加。）`
}

function shortBodyEn(bundleLine) {
  return `[llm-wiki Knowledge Base Usage Requirements]
This machine has a working knowledge base (collecting knowledge that gets reused: facts and structures, conventions and definitions, workflows and standards, experience and pitfalls); read and write it with the \`wiki\` CLI. ${bundleLine}

1) Query the wiki before answering: when you need to cite existing facts or structures (fields/interfaces/checklists/glossaries), follow existing conventions or definitions (algorithms/naming/workflows/permissions),
   when prior practices and red lines apply before acting, when something doesn't add up or is inconsistent and needs investigation, or when the user says "per our rules" or "that pitfall from last time" —
   first run \`wiki rules\` (with no arguments = load every category's behavior rules; you must follow them), then \`wiki search <keyword>\`;
   on a hit, \`wiki get <id>\` to read it in full. **Never answer facts or definitions that live in the wiki from memory.**
2) Record proactively: when you use a fact/structure that isn't in the wiki → after investigating, \`wiki create <path> --type <type>\` (types follow the wiki's conventions,
   e.g. Table / Reference / Pitfall / Metric / Attested Computation…); when you hit a pitfall or find the root cause → record a Pitfall;
   definitions/conventions confirmed with the user → record as Metric or Attested Computation.
3) Check the gate before writing: if the \`## 门控\` section of \`wiki rules <target directory>\` requires human confirmation, show it to the user and get consent first,
   then write with \`--confirmed\` (and set WIKI_USER to the user name).
4) Final self-check: on write, \`wiki_create\` / \`wiki_update\` already report broken links from that write automatically; at the end you can run \`wiki lint\` to see broken links / missing entries across the whole wiki (\`wiki lint --fix\` rewrites stale paths).
5) If the command is not on PATH (common in GUI hosts), use the absolute path: \`node "$HOME/.agents/skills/wiki/scripts/wiki.mjs" <subcommand>\`.
6) Multiple bundles: \`wiki dirs\` lists registered bundles, \`wiki use <name>\` switches the global default.

(Each bundle's **domain-specific** triggers and writing conventions are data and belong in each directory's APPEND_SYSTEM_PROMPT.md / AGENTS.md;
follow them after loading rules in step 1; the text above covers only generic mechanisms. DSH plugins, pi extensions, and MCP hosts that read instructions already deliver this automatically,
so you don't need to add it again.)`
}

/** 完整版：额外包含在线同步与体检。 */
function fullExtra() {
  return t(fullExtraZh(), fullExtraEn())
}

function fullExtraZh() {
  return `
7) 在线同步：\`wiki sync status\` 看远端状态，\`wiki sync\` 双向同步（本地目录走 Git 远端）。
   冲突会停下来报清单，绝不 force、绝不删任一端的文件；\`index.md\` 自动重生成、\`log.md\` 取并集。
8) 体检：\`wiki validate\`（OKF 合规）/ \`wiki lint\`（断链、模糊链接、孤儿、过期、缺 index）；\`wiki lint --fix [--apply]\` 把失效路径改写成规范 /id.md。`
}

function fullExtraEn() {
  return `
7) Online sync: \`wiki sync status\` shows remote status, \`wiki sync\` syncs both ways (a local directory synced through a Git remote).
   Conflicts stop and report a list; never force, never delete files from either side; \`index.md\` is regenerated automatically, \`log.md\` takes the union.
8) Health check: \`wiki validate\` (OKF compliance) / \`wiki lint\` (broken links, fuzzy links, orphans, stale entries, missing index); \`wiki lint --fix [--apply]\` rewrites stale paths to canonical /id.md.`
}

/** MCP 版：说 MCP 工具名（宿主已配 wiki MCP 服务端时用，混用 CLI 文案会反向误导）。 */
function mcpBody({ name, path }) {
  const bundleLine = name
    ? t(`当前默认库：${name}（${path}）`, `Default wiki: ${name} (${path})`)
    : t(
        '当前默认库：（未解析到，先调 wiki_dirs 看）',
        'Default wiki: (not resolved; call wiki_dirs first)',
      )
  return t(mcpBodyZh(bundleLine), mcpBodyEn(bundleLine))
}

function mcpBodyZh(bundleLine) {
  return `【llm-wiki 知识库使用要求（MCP 形态）】
本机已配置 wiki MCP 服务端，读写本机工作知识库（收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点）。${bundleLine}
工具名以 \`wiki_\` 开头；部分宿主会加前缀（如 \`mcp__wiki__wiki_search\`），指向同一个工具。

1) **何时必须查库**：要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、
   动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时 ——
   先调 \`wiki_list\` 看全貌或 \`wiki_search\` 检索，命中就 \`wiki_get\` 读全文。**不要凭记忆回答库里有的事实与口径。**
2) 读了概念就照它的口径执行：\`wiki_get\` / \`wiki_search\` 里带的「规则 / 门控」是硬约束。
3) 主动记录（不必等用户吩咐）：用到库里没有的事实/结构 → 探查后 \`wiki_create\`（type 按库内约定，
   如 Table / Reference / Pitfall / Metric / Attested Computation…）；踩坑或查到根因 → 记 Pitfall；
   与用户确认过的口径/约定 → 记 Metric 或 Attested Computation（带 confirmed: true）。
4) 写入前先 \`wiki_rules <目标目录>\`：门控要求 human 确认的，必须先向用户展示并征得同意再带 \`confirmed: true\`。
5) 写入时 \`wiki_create\` / \`wiki_update\` 自动回报本次写入的断链；收尾可 \`wiki_lint\` 看全库断链与模糊链接（带 \`fix: true\` 改写失效路径，\`apply: true\` 才落盘）；多库用 \`wiki_dirs\` / \`wiki_use\`。

（领域相关的触发条件与写入约定属于数据，写在库内各目录的 APPEND_SYSTEM_PROMPT.md / AGENTS.md 里，照它执行；
上面这段只讲通用机制。MCP 服务端连接时也经 instructions 下发同一套引导，这段是给不读 instructions 的宿主补的。）`
}

function mcpBodyEn(bundleLine) {
  return `[llm-wiki Knowledge Base Usage Requirements (MCP)]
This machine has the wiki MCP server configured to read and write the local working knowledge base (collecting knowledge that gets reused: facts and structures, conventions and definitions, workflows and standards, experience and pitfalls). ${bundleLine}
Tool names start with \`wiki_\`; some hosts add a prefix (e.g. \`mcp__wiki__wiki_search\`) that points to the same tool.

1) **When you must query the wiki**: when you need to cite existing facts or structures (fields/interfaces/checklists/glossaries), follow existing conventions or definitions (algorithms/naming/workflows/permissions),
   when prior practices and red lines apply before acting, when something doesn't add up or is inconsistent and needs investigation, or when the user says "per our rules" or "that pitfall from last time" —
   first call \`wiki_list\` for the overview or \`wiki_search\` to search; on a hit, \`wiki_get\` to read it in full. **Never answer facts or definitions that live in the wiki from memory.**
2) Once you have read a concept, follow its definitions: the "rules / gates" included in \`wiki_get\` / \`wiki_search\` are hard constraints.
3) Record proactively (don't wait for the user to ask): when you use a fact/structure that isn't in the wiki → after investigating, \`wiki_create\` (types follow the wiki's conventions,
   e.g. Table / Reference / Pitfall / Metric / Attested Computation…); when you hit a pitfall or find the root cause → record a Pitfall;
   definitions/conventions confirmed with the user → record as Metric or Attested Computation (with confirmed: true).
4) Before writing, run \`wiki_rules <target directory>\` first: if the gate requires human confirmation, show it to the user and get consent, then write with \`confirmed: true\`.
5) On write, \`wiki_create\` / \`wiki_update\` automatically report broken links from that write; at the end you can run \`wiki_lint\` to see broken links and fuzzy links across the whole wiki (with \`fix: true\` to rewrite stale paths, \`apply: true\` to persist); for multiple bundles use \`wiki_dirs\` / \`wiki_use\`.

(Domain-specific triggers and writing conventions are data and belong in each directory's APPEND_SYSTEM_PROMPT.md / AGENTS.md; follow them;
the text above covers only generic mechanisms. When connected, the MCP server also delivers the same guidance via instructions; this block is for hosts that don't read instructions.)`
}

/**
 * 生成宿主常驻要求文本。
 * @param {{name?:string, path?:string, full?:boolean, form?:'cli'|'mcp'}} [opts]
 * @returns {string}
 */
export function buildAgentPrompt(opts = {}) {
  if (opts.form === 'mcp') return mcpBody({ name: opts.name || '', path: opts.path || '' })
  const body = shortBody({ name: opts.name || '', path: opts.path || '' }) + (opts.full ? fullExtra() : '')
  return body
}

/**
 * 带使用说明的完整输出（`wiki prompt` 默认形态；虚线以下可直接整段粘贴）。
 * @param {{name?:string, path?:string, full?:boolean, form?:'cli'|'mcp'}} [opts]
 * @returns {string}
 */
export function buildAgentPromptDoc(opts = {}) {
  const mcp = opts.form === 'mcp'
  const hint = [
    t(
      '# 把下面虚线以下的整段，加入宿主的「自定义指令 / 系统提示词 / 项目 AGENTS.md」',
      '# Paste the entire block below the dashed line into the host\'s "custom instructions / system prompt / project AGENTS.md"',
    ),
    t(
      '# 常见位置：WorkBuddy 设置 → 个性化 → 自定义指令；GUI agent 的系统提示词或 AGENTS.md；CLI agent 的项目 AGENTS.md',
      '# Common places: WorkBuddy Settings → Personalization → Custom Instructions; a GUI agent\'s system prompt or AGENTS.md; a CLI agent\'s project AGENTS.md',
    ),
    mcp
      ? t(
          '# 本段是 MCP 形态文案（宿主已配 wiki MCP 服务端）；纯 CLI 宿主用 wiki prompt（不带 --mcp）',
          '# This block is the MCP variant (the host has the wiki MCP server configured); pure CLI hosts should use wiki prompt (without --mcp)',
        )
      : t(
          '# 本段是 CLI 形态文案；宿主已配 wiki MCP 服务端时改用 wiki prompt --mcp（否则会引导 agent 去 bash 调 CLI）',
          '# This block is the CLI variant; if the host has the wiki MCP server configured, use wiki prompt --mcp instead (otherwise it would steer the agent to call the CLI via bash)',
        ),
    t(
      `# 重新生成：wiki prompt${mcp ? ' --mcp' : ''} [--full] [--raw]`,
      `# Regenerate: wiki prompt${mcp ? ' --mcp' : ''} [--full] [--raw]`,
    ),
    '# ------------------------------------------------------------------',
  ].join('\n')
  return `${hint}\n${buildAgentPrompt(opts)}\n`
}
