/**
 * instructions.mjs —— Claude Code 形态的注入文本。
 *
 * Claude Code 没有 DSH 的 system-prompt section 注入，可用通道有三个：
 *   1) hook 的 hookSpecificOutput.additionalContext（宿主包装成 system-reminder，
 *      SessionStart / UserPromptSubmit 逐事件注入；单条上限 10,000 字符，本包自截 9,500）；
 *   2) 插件 MCP server 的 initialize.instructions（静态一次；Claude Code 默认在
 *      4,096 字符处截断，本包自截到 4,000）；
 *   3) 随插件分发的 skill（按需加载）。
 *
 * 文本结构与 DSH / Codex 同源：
 *   - 恒定层 SECTION_TEXT（所有会话相同；只改形态相关的那两行）；
 *   - 会话层 buildContextText（当前 bundle 名+路径 / 目录清单 / APPEND_SYSTEM_PROMPT）；
 *   - 工作区层：core.buildLocalWikiContext(cwd, ...)。
 */

import { resolve } from 'node:path'
import { DEFAULTS, MCP_TOOL_PREFIX } from './config.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

/**
 * 恒定层正文：所有 bundle / 所有会话都适用。
 * 与 packages/dsh/wiki.mjs 的 SECTION_TEXT 逐句对齐，差异只有形态相关两处：
 * - 「图形化配置…」→ 本形态没有 GUI 配置入口；
 * - 工具名前缀与工作区工具说明（Claude Code 的 MCP 工具带 mcp__plugin_<plugin>_<server>__ 前缀）。
 */
const SECTION_LINES = [
  [
    '## 通用知识库（llm-wiki · OKF v0.3）',
    '## General Knowledge Base (llm-wiki · OKF v0.3)',
  ],
  [
    '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
    '> Collects knowledge that gets reused: facts and structures, conventions and definitions, workflows and standards, experience and pitfalls; directories may be layered freely (types are defined by each wiki), and concepts cross-reference each other with real links.',
  ],
  [
    '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
    '> [Mandatory] First step for any knowledge lookup or write: run `wiki_list` for the overview (progressive disclosure), then decide what to do next — never search or write from memory.',
  ],
  [
    '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
    '> [When you must query the wiki] When citing existing facts or structures (fields/interfaces/checklists/glossaries), following existing conventions or definitions (algorithms/naming/workflows/permissions), when prior practices and red lines apply before acting, when something doesn\'t add up or is inconsistent and needs investigation, or when the user says "per our rules" or "that pitfall from last time" — query the wiki before answering.',
  ],
  [
    `> Claude Code 中这些是 MCP 工具，显示名为 \`${MCP_TOOL_PREFIX}wiki_*\`（如 \`${MCP_TOOL_PREFIX}wiki_search\`），指向同一组工具；工作区 Wiki 用第 16 个工具 \`wiki_local\`（\`${MCP_TOOL_PREFIX}wiki_local\`）。`,
    `> In Claude Code these are MCP tools whose display names are \`${MCP_TOOL_PREFIX}wiki_*\` (e.g. \`${MCP_TOOL_PREFIX}wiki_search\`), pointing to the same tool set; the workspace Wiki uses the 16th tool \`wiki_local\` (\`${MCP_TOOL_PREFIX}wiki_local\`).`,
  ],
  [
    '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
    '- Step 1 wiki_list — directory tree + concept list (type/title/id)',
  ],
  [
    '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
    '- Step 2 wiki_search — keyword search (matches frontmatter + body)',
  ],
  [
    '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
    '- Step 3 wiki_get — read one concept\'s full text (backlinks attached automatically: concepts that reference it)',
  ],
  [
    '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
    '- wiki_create / wiki_update — writes (gate rules read from directory AGENTS.md; add human verified after confirmation)',
  ],
  [
    '- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）',
    '- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links/orphans/stale/missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)',
  ],
  [
    '- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）',
    '- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)',
  ],
  [
    '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
    '- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes registry active; affects all forms and new sessions)',
  ],
  [
    '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
    '- wiki_sync — online wiki sync (Git remote, status/sync/pull/push/init/clone): commit + pull/merge + push; on conflicts it stops and lists them, never forces/overwrites. See wiki_help sync.',
  ],
  [
    '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 `WIKI_BUNDLES`（本形态无 GUI 配置）。',
    '- Named directories: view with wiki_dirs, switch with wiki_use; to register a new directory edit `~/.agents/wiki-registry.json`, or use the environment variable `WIKI_BUNDLES` (this form has no GUI configuration).',
  ],
  [
    '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的行为规则）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
    '- wiki_help — mechanism docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules for a category → create APPEND_SYSTEM_PROMPT.md in that directory (its body is the appended behavior rules); to define write gating → add a `## 门控` section in that directory\'s AGENTS.md. Details: wiki help.',
  ],
  [
    '- 工作区 Wiki：当前工作区的 `.llm-wiki/workspace/` 用 `wiki_local`（action：list / search / get / rules / create / update / validate / migrate）读写，写入无需确认；规则看该目录 AGENTS.md。当前工作区上下文随本次注入附上。',
    '- Workspace Wiki: use `wiki_local` (actions: list / search / get / rules / create / update / validate / migrate) to read and write `.llm-wiki/workspace/` in the current workspace; writes need no confirmation; see that directory\'s AGENTS.md for rules. The current workspace context is attached to this injection.',
  ],
]

/** 按当前语言生成恒定层正文。 */
export function buildSectionText() {
  return SECTION_LINES.map(([zh, en]) => t(zh, en)).join('\n')
}

/** 模块导入时的恒定层快照（兼容旧导入）。 */
export const SECTION_TEXT = buildSectionText()

/** 会话层标题（与 dsh / codex 插件同一句话，便于跨形态辨认）。 */
export function buildRulesTitle() {
  return t(
    '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的行为规则）：',
    '[Custom wiki rules] The following content comes from each directory\'s APPEND_SYSTEM_PROMPT.md (behavior rules the user defined for that category):',
  )
}

export const RULES_TITLE = buildRulesTitle()

/** 截断提示：APPEND 规则超限时告诉模型去哪里看全文。 */
export function buildRulesTruncatedNote() {
  return t(
    '…（APPEND 规则超出注入上限，已截断；用 wiki_rules 查看完整规则）',
    '…(APPEND rules exceeded the injection limit and were truncated; use wiki_rules to see the full rules)',
  )
}

export function buildContextTruncatedNote() {
  return t(
    '…（上下文超限截断；用 wiki_rules 查看完整规则）',
    '…(context truncated due to length limit; use wiki_rules to see the full rules)',
  )
}

export const RULES_TRUNCATED_NOTE = buildRulesTruncatedNote()

export const CONTEXT_TRUNCATED_NOTE = buildContextTruncatedNote()

/** 不劈开 UTF-16 代理对的字符级切片。 */
function sliceSafe(text, maxChars) {
  if (maxChars <= 0) return ''
  let out = text.slice(0, maxChars)
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}

/**
 * 把 text 严格截到 maxChars 以内（含截断提示）。
 * 与 core.truncateByLine 的「截断必须自述」原则一致：提示行预留预算，不静默丢内容。
 */
export function clipText(
  text,
  maxChars,
  note = t('…（超限截断）', '…(truncated due to length limit)'),
) {
  if (typeof text !== 'string') return ''
  if (!Number.isFinite(maxChars) || maxChars <= 0) return ''
  if (text.length <= maxChars) return text
  const suffix = note ? `\n${note}` : ''
  if (maxChars <= suffix.length) return sliceSafe(text, maxChars)
  return sliceSafe(text, maxChars - suffix.length) + suffix
}

/**
 * 会话层正文：当前 bundle（名 + 路径）+ 目录名清单 + 各目录 APPEND_SYSTEM_PROMPT.md 规则。
 * 【不变量】只放「变化很慢」的事实：概念计数属高频 churn，绝不进这层（归 wiki_list）。
 * 与 packages/dsh/wiki.mjs / packages/codex/lib/instructions.mjs 同结构、同措辞。
 */
export async function buildContextText({ core, active, maxChars = DEFAULTS.maxContextChars }) {
  const lines = [
    t(
      `当前知识库：${active.name || 'default'}（${active.path}）`,
      `Current wiki: ${active.name || 'default'} (${active.path})`,
    ),
  ]
  try {
    const tree = await core.listBundle(active.path)
    if (tree.length) {
      lines.push(
        t(
          `可用目录：${tree.map((entry) => entry.dir || '(root)').join('、')}`,
          `Available directories: ${tree.map((entry) => entry.dir || '(root)').join(', ')}`,
        ),
      )
    }
  } catch {
    // 读盘失败不影响规则注入
  }
  try {
    const prompts = await core.collectInjectPrompts(active.path)
    if (prompts.length) {
      lines.push('', buildRulesTitle(), '')
      for (const p of prompts) {
        lines.push(p.dir ? `### [${p.dir}]` : t('### (bundle 根规则)', '### (bundle root rules)'), '', p.content, '')
      }
    }
  } catch {
    // 注入失败不影响描述层（静默降级）
  }
  return clipText(lines.join('\n'), maxChars, buildContextTruncatedNote())
}

/** 完整文本：恒定层 + 会话层（hook 与测试用）。 */
export async function buildInstructions({ core, active, maxChars = DEFAULTS.maxContextChars }) {
  const context = await buildContextText({ core, active, maxChars })
  return `${SECTION_TEXT}\n\n${context}`
}

/**
 * MCP initialize.instructions：恒定层 + 会话层，总长严格不超过 instructionsMaxChars。
 * Claude Code 会在 4,096 字符处硬切；先自己截断才能保证提示行不丢、关键信息在前。
 */
export async function buildServerInstructions({ core, active }) {
  const room = DEFAULTS.instructionsMaxChars - SECTION_TEXT.length - 2
  let context = ''
  if (active) {
    try {
      context = await buildContextText({ core, active, maxChars: room })
    } catch {
      // bundle 不可读时仍下发恒定层
    }
  }
  const text = context ? `${SECTION_TEXT}\n\n${context}` : SECTION_TEXT
  return clipText(
    text,
    DEFAULTS.instructionsMaxChars,
    t(
      '…（instructions 超限截断；用 wiki_rules 查看完整规则）',
      '…(instructions exceeded the length limit and were truncated; use wiki_rules to see the full rules)',
    ),
  )
}

/**
 * hook 注入正文：恒定层 + 当前 bundle/目录 + APPEND 规则 + 当前工作区上下文。
 *
 * 预算顺序（先保恒定层与工作区上下文，APPEND 规则吃剩余额度）：
 *   SECTION_TEXT（恒定，必须完整）
 *   → bundle 概览（≤ overviewMaxChars）
 *   → 工作区上下文（≤ localContextMaxChars，显式预留）
 *   → APPEND 规则（剩余额度，超限时写明用 wiki_rules 查看全文）
 * 最终总长严格 ≤ maxChars。
 */
export async function buildHookContext({
  core,
  active,
  workspaceRoot,
  projectRoot,
  maxChars = DEFAULTS.hookMaxChars,
}) {
  const sep = '\n\n'

  let overview
  if (active) {
    overview = t(
      `当前知识库：${active.name || 'default'}（${active.path}）`,
      `Current wiki: ${active.name || 'default'} (${active.path})`,
    )
    try {
      const tree = await core.listBundle(active.path)
      if (tree.length) {
        overview += '\n' + t(
          `可用目录：${tree.map((entry) => entry.dir || '(root)').join('、')}`,
          `Available directories: ${tree.map((entry) => entry.dir || '(root)').join(', ')}`,
        )
      }
    } catch {
      // 目录读完失败时保留 bundle 行
    }
    overview = clipText(
      overview,
      DEFAULTS.overviewMaxChars,
      t(
        '…（目录清单超限，用 wiki_list 查看全貌）',
        '…(directory list exceeded the limit; use wiki_list to see the full picture)',
      ),
    )
  } else {
    overview = t(
      '当前知识库：未能解析（检查 WIKI_DATA_DIR、~/.agents/wiki-registry.json，或用 wiki_dirs 查看）。',
      'Current wiki: could not be resolved (check WIKI_DATA_DIR, ~/.agents/wiki-registry.json, or run wiki_dirs).',
    )
  }

  let local = ''
  if (typeof workspaceRoot === 'string' && workspaceRoot.trim()) {
    try {
      local = await core.buildLocalWikiContext(workspaceRoot, {
        label: t('当前工作区', 'Current Workspace'),
        commands: '`wiki_local`',
        maxChars: DEFAULTS.localContextMaxChars,
      })
    } catch (error) {
      local = t(
        `【当前工作区 Wiki】无法读取 ${workspaceRoot}：${error && error.message ? error.message : String(error)}`,
        `[Current Workspace Wiki] Could not read ${workspaceRoot}: ${error && error.message ? error.message : String(error)}`,
      )
    }
    // wiki_local 的根是 CLAUDE_PROJECT_DIR；hook 的当前工作区上下文按 stdin.cwd 生成。
    // 两者不同（/cd、worktree、--add-dir）时明确说出来，不让模型悄悄写错库。
    if (projectRoot && resolve(projectRoot) !== resolve(workspaceRoot)) {
      local +=
        t(
          `\n\n注意：当前 cwd（${workspaceRoot}）≠ 会话项目根 CLAUDE_PROJECT_DIR（${projectRoot}）。` +
            '上面的工作区 Wiki 按 cwd 生成，而 wiki_local 按 CLAUDE_PROJECT_DIR 定位；写入前先用 wiki_local list 确认实际路径。',
          `\n\nNote: current cwd (${workspaceRoot}) ≠ session project root CLAUDE_PROJECT_DIR (${projectRoot}). ` +
            'The workspace Wiki above was generated from cwd, while wiki_local locates it via CLAUDE_PROJECT_DIR; run wiki_local list to confirm the actual path before writing.',
        )
    }
    local = clipText(
      local,
      DEFAULTS.localContextMaxChars + 400,
      t(
        '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）',
        '…(workspace context truncated due to length limit; use wiki_local rules to read the full rules)',
      ),
    )
  }

  let rules = ''
  if (active) {
    try {
      const prompts = await core.collectInjectPrompts(active.path)
      if (prompts.length) {
        const lines = [buildRulesTitle(), '']
        for (const p of prompts) {
          lines.push(p.dir ? `### [${p.dir}]` : t('### (bundle 根规则)', '### (bundle root rules)'), '', p.content, '')
        }
        rules = lines.join('\n')
      }
    } catch {
      // 规则读取失败不阻塞注入
    }
  }

  // 先拼恒定层 + 概览；给工作区上下文预留额度，APPEND 规则吃剩下的。
  let text = [SECTION_TEXT, overview].filter(Boolean).join(sep)
  const reservedForLocal = local ? local.length + sep.length : 0
  const rulesRoom = maxChars - text.length - reservedForLocal - (rules ? sep.length : 0)
  if (rules && rulesRoom > 0) {
    text += sep + clipText(rules, rulesRoom, buildRulesTruncatedNote())
  }
  if (local) {
    const room = maxChars - text.length - sep.length
    if (room > 0) {
      text += sep + clipText(
        local,
        room,
        t(
          '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）',
          '…(workspace context truncated due to length limit; use wiki_local rules to read the full rules)',
        ),
      )
    }
  }

  // 兜底：任何组合下都不超过 maxChars（同时保住恒定层在前）。
  if (text.length > maxChars) {
    text = clipText(
      text,
      maxChars,
      t(
        '…（注入上下文超限截断；用 wiki_rules / wiki_local rules 查看完整内容）',
        '…(injected context truncated due to length limit; use wiki_rules / wiki_local rules to see the full content)',
      ),
    )
  }
  return text
}
