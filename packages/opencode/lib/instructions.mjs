/**
 * instructions.mjs —— OpenCode V2 形态的注入文本。
 *
 * OpenCode V2 的 `ctx.session.hook("context", event => ...)` 在每个模型步骤（含工具续跑的
 * 下一次模型请求）发出前运行，`event.system` 是该次请求的 system 列表；push
 * `{ type: "text", text }` 只影响本次出站请求，不写入会话历史或配置（官方文档：
 * https://opencode.ai/docs/build/plugins/server/ "Hooks → Sessions"）。
 *
 * 注入分三层（与 DSH / Claude 同源同结构）：
 *   1) 恒定层 SECTION_TEXT（所有会话相同，与 DSH 逐句对齐，仅形态相关句子不同）；
 *   2) 会话层 buildContextText（当前 bundle 名+路径 / 目录清单 / APPEND_SYSTEM_PROMPT 规则）；
 *   3) 工作区层 core.buildLocalWikiContext(会话 location.directory, ...)。
 *
 * 【token / 缓存】context hook 每次模型请求拿到的 `event.system` 都是新的（只改出站
 * 请求），所以每次请求都必须注入一次——按请求内容做跨请求去重会让后续步骤丢失引导。
 * 本钩子每次只 push 一个 text 块（不重复注册/不重复 push）；恒定层放在最前、逐字节
 * 稳定，规则/工作区等易变内容在后，provider 的前缀缓存仍可命中稳定前缀；规则改了只
 * 影响后续请求的尾部，下一次模型调用即生效。
 */

import { DEFAULTS } from './config.mjs'

/**
 * 恒定层正文：所有 bundle / 所有会话都适用。
 * 与 packages/dsh/wiki.mjs 的 SECTION_TEXT 逐句对齐，差异只有形态相关几处：
 * - 工具由 OpenCode V2 原生注册，无 MCP 前缀说明；
 * - 命名目录入口写 OpenCode 的 plugins options / 环境变量；
 * - 补一行 OpenCode 的工作区 Wiki 说明。
 */
export const SECTION_TEXT = [
  '## 通用知识库（llm-wiki · OKF v0.2）',
  '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
  '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
  '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
  '> OpenCode 中这些是插件直接注册的工具，名称就是 `wiki_*`；第 15 个工具 `wiki_local` 读写当前会话工作区的 `.llm-wiki/workspace/`。',
  '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
  '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
  '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
  '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
  '- wiki_validate — OKF v0.2 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）',
  '- wiki_ingest — 登记外部源文件进 bundle；wiki_deprecate — 目录级批量停用（status: deprecated）',
  '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
  '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
  '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 `WIKI_BUNDLES` / OpenCode `plugins` 条目的 options（本形态无图形化配置）。',
  '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
  '- 工作区 Wiki：当前会话工作区的 `.llm-wiki/workspace/` 用 `wiki_local`（action：list / search / get / rules / create / update / validate）读写；写入无需确认，规则看该目录 AGENTS.md。当前工作区上下文随本次注入附上。',
].join('\n')

/** 会话层标题（与 DSH / MCP 同一句话，便于跨形态辨认）。 */
export const RULES_TITLE =
  '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：'

export const CONTEXT_TRUNCATED_NOTE = '…（上下文超限截断；用 wiki_rules 查看完整规则）'

export const INJECTED_TRUNCATED_NOTE =
  '…（注入上下文超限截断；用 wiki_rules / wiki_local rules 查看完整内容）'

/** 不劈开 UTF-16 代理对的字符级切片。 */
function sliceSafe(text, maxChars) {
  if (maxChars <= 0) return ''
  let out = text.slice(0, maxChars)
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}

/** 把 text 严格截到 maxChars 以内（含截断提示），不静默丢内容。 */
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
 * 每次调用现读盘，不缓存 → 规则文件改了，下一次模型调用即生效。
 * 与 packages/dsh/wiki.mjs / packages/mcp/lib/instructions.mjs 同结构、同措辞。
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

/**
 * 一次 context hook 注入的完整正文：
 *   SECTION_TEXT（恒定层）
 *   + 当前 bundle 名/路径 + 目录清单 + APPEND 规则（≤ maxContextChars）
 *   + 当前工作区上下文（core.buildLocalWikiContext，≤ localContextMaxChars）
 * 任何一段读盘失败都只影响那一段，整体不抛出；总长 ≤ maxInjectedChars。
 */
export async function buildInjectedContext({
  core,
  active,
  workspaceRoot,
  maxChars = DEFAULTS.maxInjectedChars,
}) {
  const sections = [SECTION_TEXT]
  if (active) {
    try {
      sections.push(await buildContextText({ core, active, maxChars: DEFAULTS.maxContextChars }))
    } catch {
      // 会话层生成失败时仍保留恒定层
    }
  } else {
    sections.push('当前知识库：未能解析（检查 WIKI_DATA_DIR、~/.agents/wiki-registry.json，或用 wiki_dirs 查看）。')
  }
  if (typeof workspaceRoot === 'string' && workspaceRoot.trim()) {
    try {
      const local = await core.buildLocalWikiContext(workspaceRoot, {
        label: '当前工作区',
        commands: '`wiki_local`',
        maxChars: DEFAULTS.localContextMaxChars,
      })
      if (local) {
        sections.push(
          clipText(local, DEFAULTS.localContextMaxChars, '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）'),
        )
      }
    } catch (error) {
      sections.push(
        `【当前工作区 Wiki】无法读取 ${workspaceRoot}：${error && error.message ? error.message : String(error)}`,
      )
    }
  }
  return clipText(sections.join('\n\n'), maxChars, INJECTED_TRUNCATED_NOTE)
}
