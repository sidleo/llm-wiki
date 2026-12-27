/**
 * instructions.mjs —— MCP 侧的「描述层注入」文本。
 *
 * MCP 没有 DSH 的 system-prompt/assemble 瀑布，也没有 pi 的 before_agent_start 钩子：
 * 唯一的下发通道是 initialize 响应的 `instructions` 字段（静态，连接时一次）。
 * 因此这里产出两段拼起来的文本，与 DSH 注入的两层同源同结构：
 *   1) 恒定层 SECTION_TEXT（与 DSH 逐句对应；仅 DSH 特有的 GUI 那行按形态改写）；
 *   2) 会话层 buildContextText（当前 bundle 名+路径 / 可用目录 / 各目录 APPEND_SYSTEM_PROMPT 正文）。
 *
 * 规则改动后 instructions 不会自动更新（协议限制）：靠 wiki_rules 工具兜住。
 */

import { DEFAULTS } from './config.mjs'
import { getLocale, t as tr } from '../vendor-core/lib/i18n.mjs'

/**
 * 恒定层正文：所有 bundle / 所有会话都适用。
 * 与 packages/dsh/wiki.mjs 的 SECTION_TEXT 逐句对齐，差异只有两处（形态相关）：
 * - 「图形化配置…卡片」→ 本形态的目录管理入口；
 * - 补一行 MCP 工具名前缀说明（宿主可能显示为 mcp__<server>__wiki_*）。
 */
const SECTION_ZH = [
  '## 通用知识库（llm-wiki · OKF v0.3）',
  '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
  '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
  '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查、或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
  '> 工具名以 `wiki_` 开头；部分宿主会给 MCP 工具加前缀（如 `mcp__<server>__wiki_search`），指向的是同一个工具。',
  '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
  '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
  '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
  '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
  '- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）',
  '- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）',
  '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
  '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
  '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 `WIKI_BUNDLES`（本形态无 GUI 配置）。',
  '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
]

const SECTION_EN = [
  '## Common knowledge base (llm-wiki · OKF v0.3)',
  '> Stores knowledge you will use repeatedly: facts and structures, conventions and definitions, processes and standards, experience and pitfalls. Directories are freely layered (each bundle defines its own types), and concepts cross-reference one another with real links.',
  '> 【Hard requirement】Whenever a task involves knowledge retrieval or writing, start by calling `wiki_list` to see the full picture (progressive disclosure), then decide the next step — do not search or write from memory.',
  '> 【When you must consult the knowledge base】When you need to cite existing facts or structures (fields, interfaces, lists, glossaries), follow established conventions or definitions (algorithms, naming, processes, permissions), respect existing practices or red lines before acting, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — consult the knowledge base before answering.',
  '> Tool names start with `wiki_`; some hosts prefix MCP tools (e.g. `mcp__<server>__wiki_search`) and still refer to the same tool.',
  '- Step 1 wiki_list — directory tree + concept index (type/title/id)',
  '- Step 2 wiki_search — keyword search (matches frontmatter + body)',
  '- Step 3 wiki_get — read one concept in full (automatically includes backlinks: pitfalls and concepts that reference it)',
  '- wiki_create / wiki_update — write (the gate reads the directory AGENTS.md rules; confirmed writes carry human verified)',
  '- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links, orphans, stale pages, missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)',
  '- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)',
  '- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes active to the registry; affects all forms and new sessions)',
  '- wiki_sync — online knowledge base sync (Git remote, status/sync/pull/push/init/clone): commit + fetch/merge + push; on conflicts, stop and report the list, never force or overwrite. See wiki_help sync.',
  '- Named directories: list with wiki_dirs, switch with wiki_use; to register a new directory, edit `~/.agents/wiki-registry.json` or set `WIKI_BUNDLES` (this form has no GUI configuration).',
  '- wiki_help — read mechanics docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules to a category, create APPEND_SYSTEM_PROMPT.md in that directory (its body is appended to the system prompt); to define a write gate, add a `## 门控` section to that directory’s AGENTS.md. Run wiki help for details.',
]

/** 恒定层正文（当前语言）。 */
export function buildSectionText() {
  return (getLocale() === 'zh' ? SECTION_ZH : SECTION_EN).join('\n')
}

export const SECTION_TEXT = buildSectionText()

/** 会话层标题（与 dsh 插件同一句话，便于跨形态辨认）。 */
const rulesTitle = () => tr(
  '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：',
  '【Knowledge base custom rules】The content below comes from each directory’s APPEND_SYSTEM_PROMPT.md (user-defined additions to the system prompt for that category):',
)

/**
 * 会话层正文：当前 bundle（名 + 路径）+ 目录名清单 + 各目录 APPEND_SYSTEM_PROMPT.md 规则。
 * 【不变量】只放「变化很慢」的事实：概念计数属高频 churn，绝不进这层（归 wiki_list）。
 * 与 packages/dsh/wiki.mjs 的 buildContext 同结构、同措辞。
 */
export async function buildContextText({ core, active, maxChars = DEFAULTS.maxContextChars }) {
  const lines = [tr(
    `当前知识库：${active.name || 'default'}（${active.path}）`,
    `Current knowledge base: ${active.name || 'default'} (${active.path})`,
  )]
  try {
    const tree = await core.listBundle(active.path)
    if (tree.length) lines.push(tr(
      `可用目录：${tree.map((t) => t.dir || '(root)').join('、')}`,
      `Available directories: ${tree.map((t) => t.dir || '(root)').join(', ')}`,
    ))
  } catch {
    // 读盘失败不影响规则注入
  }
  try {
    const prompts = await core.collectInjectPrompts(active.path)
    if (prompts.length) {
      lines.push('', rulesTitle(), '')
      for (const p of prompts) {
        lines.push(p.dir ? `### [${p.dir}]` : tr('### (bundle 根规则)', '### (bundle root rules)'), '', p.content, '')
      }
    }
  } catch {
    // 注入失败不影响描述层（静默降级）
  }
  let text = lines.join('\n')
  if (text.length > maxChars) text = text.slice(0, maxChars) + tr('\n…（instructions 超限截断）', '\n… (instructions truncated at limit)')
  return text
}

/** 完整的 instructions：恒定层 + 会话层。 */
export async function buildInstructions({ core, active, maxChars }) {
  const context = await buildContextText({ core, active, maxChars })
  return `${buildSectionText()}\n\n${context}`
}
