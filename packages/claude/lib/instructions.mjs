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

/**
 * 恒定层正文：所有 bundle / 所有会话都适用。
 * 与 packages/dsh/wiki.mjs 的 SECTION_TEXT 逐句对齐，差异只有形态相关两处：
 * - 「图形化配置…」→ 本形态没有 GUI 配置入口；
 * - 工具名前缀与工作区工具说明（Claude Code 的 MCP 工具带 mcp__plugin_<plugin>_<server>__ 前缀）。
 */
export const SECTION_TEXT = [
  '## 通用知识库（llm-wiki · OKF v0.2）',
  '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
  '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
  '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
  `> Claude Code 中这些是 MCP 工具，显示名为 \`${MCP_TOOL_PREFIX}wiki_*\`（如 \`${MCP_TOOL_PREFIX}wiki_search\`），指向同一组工具；工作区 Wiki 用第 15 个工具 \`wiki_local\`（\`${MCP_TOOL_PREFIX}wiki_local\`）。`,
  '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
  '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
  '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
  '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
  '- wiki_validate — OKF v0.2 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）',
  '- wiki_ingest — 登记外部源文件进 bundle；wiki_deprecate — 目录级批量停用（status: deprecated）',
  '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
  '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
  '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 `WIKI_BUNDLES`（本形态无 GUI 配置）。',
  '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的行为规则）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
  '- 工作区 Wiki：当前工作区的 `.llm-wiki/workspace/` 用 `wiki_local`（action：list / search / get / rules / create / update / validate）读写，写入无需确认；规则看该目录 AGENTS.md。当前工作区上下文随本次注入附上。',
].join('\n')

/** 会话层标题（与 dsh / codex 插件同一句话，便于跨形态辨认）。 */
export const RULES_TITLE =
  '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的行为规则）：'

/** 截断提示：APPEND 规则超限时告诉模型去哪里看全文。 */
export const RULES_TRUNCATED_NOTE = '…（APPEND 规则超出注入上限，已截断；用 wiki_rules 查看完整规则）'

export const CONTEXT_TRUNCATED_NOTE = '…（上下文超限截断；用 wiki_rules 查看完整规则）'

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
export function clipText(text, maxChars, note = '…（超限截断）') {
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
  const lines = [`当前知识库：${active.name || 'default'}（${active.path}）`]
  try {
    const tree = await core.listBundle(active.path)
    if (tree.length) lines.push(`可用目录：${tree.map((t) => t.dir || '(root)').join('、')}`)
  } catch {
    // 读盘失败不影响规则注入
  }
  try {
    const prompts = await core.collectInjectPrompts(active.path)
    if (prompts.length) {
      lines.push('', RULES_TITLE, '')
      for (const p of prompts) {
        lines.push(p.dir ? `### [${p.dir}]` : '### (bundle 根规则)', '', p.content, '')
      }
    }
  } catch {
    // 注入失败不影响描述层（静默降级）
  }
  return clipText(lines.join('\n'), maxChars, CONTEXT_TRUNCATED_NOTE)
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
  return clipText(text, DEFAULTS.instructionsMaxChars, '…（instructions 超限截断；用 wiki_rules 查看完整规则）')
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
    overview = `当前知识库：${active.name || 'default'}（${active.path}）`
    try {
      const tree = await core.listBundle(active.path)
      if (tree.length) overview += `\n可用目录：${tree.map((t) => t.dir || '(root)').join('、')}`
    } catch {
      // 目录读完失败时保留 bundle 行
    }
    overview = clipText(overview, DEFAULTS.overviewMaxChars, '…（目录清单超限，用 wiki_list 查看全貌）')
  } else {
    overview = '当前知识库：未能解析（检查 WIKI_DATA_DIR、~/.agents/wiki-registry.json，或用 wiki_dirs 查看）。'
  }

  let local = ''
  if (typeof workspaceRoot === 'string' && workspaceRoot.trim()) {
    try {
      local = await core.buildLocalWikiContext(workspaceRoot, {
        label: '当前工作区',
        commands: '`wiki_local`',
        maxChars: DEFAULTS.localContextMaxChars,
      })
    } catch (error) {
      local = `【当前工作区 Wiki】无法读取 ${workspaceRoot}：${error && error.message ? error.message : String(error)}`
    }
    // wiki_local 的根是 CLAUDE_PROJECT_DIR；hook 的当前工作区上下文按 stdin.cwd 生成。
    // 两者不同（/cd、worktree、--add-dir）时明确说出来，不让模型悄悄写错库。
    if (projectRoot && resolve(projectRoot) !== resolve(workspaceRoot)) {
      local +=
        `\n\n注意：当前 cwd（${workspaceRoot}）≠ 会话项目根 CLAUDE_PROJECT_DIR（${projectRoot}）。` +
        '上面的工作区 Wiki 按 cwd 生成，而 wiki_local 按 CLAUDE_PROJECT_DIR 定位；写入前先用 wiki_local list 确认实际路径。'
    }
    local = clipText(local, DEFAULTS.localContextMaxChars + 400, '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）')
  }

  let rules = ''
  if (active) {
    try {
      const prompts = await core.collectInjectPrompts(active.path)
      if (prompts.length) {
        const lines = [RULES_TITLE, '']
        for (const p of prompts) {
          lines.push(p.dir ? `### [${p.dir}]` : '### (bundle 根规则)', '', p.content, '')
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
    text += sep + clipText(rules, rulesRoom, RULES_TRUNCATED_NOTE)
  }
  if (local) {
    const room = maxChars - text.length - sep.length
    if (room > 0) text += sep + clipText(local, room, '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）')
  }

  // 兜底：任何组合下都不超过 maxChars（同时保住恒定层在前）。
  if (text.length > maxChars) text = clipText(text, maxChars, '…（注入上下文超限截断；用 wiki_rules / wiki_local rules 查看完整内容）')
  return text
}
