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
import { t } from '../vendor-core/lib/i18n.mjs'

/**
 * 恒定层正文：所有 bundle / 所有会话都适用。
 * 与 packages/dsh/wiki.mjs 的 SECTION_TEXT 逐句对齐，差异只有形态相关几处：
 * - 工具由 OpenCode V2 原生注册，无 MCP 前缀说明；
 * - 命名目录入口写 OpenCode 的 plugins options / 环境变量；
 * - 补一行 OpenCode 的工作区 Wiki 说明。
 */
const SECTION_LINES = [
  [
    '## 通用知识库（llm-wiki · OKF v0.3）',
    '## Common knowledge base (llm-wiki · OKF v0.3)',
  ],
  [
    '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
    '> Stores knowledge you will use repeatedly: facts and structures, conventions and definitions, processes and standards, experience and pitfalls. Directories are freely layered (each bundle defines its own types), and concepts cross-reference one another with real links.',
  ],
  [
    '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
    '> 【Hard requirement】Whenever a task involves knowledge retrieval or writing, start by calling `wiki_list` to see the full picture (progressive disclosure), then decide the next step — do not search or write from memory.',
  ],
  [
    '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
    '> 【When you must consult the knowledge base】When you need to cite existing facts or structures (fields, interfaces, lists, glossaries), follow established conventions or definitions (algorithms, naming, processes, permissions), respect existing practices or red lines before acting, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — consult the knowledge base before answering.',
  ],
  [
    '> OpenCode 中这些是插件直接注册的工具，名称就是 `wiki_*`；第 16 个工具 `wiki_local` 读写当前会话工作区的 `.llm-wiki/workspace/`。',
    '> In OpenCode these are tools registered directly by the plugin, named `wiki_*`; the 16th tool `wiki_local` reads and writes `.llm-wiki/workspace/` in the current session workspace.',
  ],
  [
    '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
    '- Step 1 wiki_list — directory tree + concept index (type/title/id)',
  ],
  [
    '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
    '- Step 2 wiki_search — keyword search (matches frontmatter + body)',
  ],
  [
    '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
    '- Step 3 wiki_get — read one concept in full (automatically includes backlinks: pitfalls and concepts that reference it)',
  ],
  [
    '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
    '- wiki_create / wiki_update — write (the gate reads the directory AGENTS.md rules; confirmed writes carry human verified)',
  ],
  [
    '- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）',
    '- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links, orphans, stale pages, missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)',
  ],
  [
    '- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）',
    '- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)',
  ],
  [
    '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
    '- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes active to the registry; affects all forms and new sessions)',
  ],
  [
    '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
    '- wiki_sync — online knowledge base sync (Git remote, status/sync/pull/push/init/clone): commit + fetch/merge + push; on conflicts, stop and report the list, never force or overwrite. See wiki_help sync.',
  ],
  [
    '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 `WIKI_BUNDLES` / OpenCode `plugins` 条目的 options（本形态无图形化配置）。',
    '- Named directories: list with wiki_dirs, switch with wiki_use; to register a new directory, edit `~/.agents/wiki-registry.json` or use `WIKI_BUNDLES` / the options of an OpenCode `plugins` entry (this form has no GUI configuration).',
  ],
  [
    '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
    '- wiki_help — read mechanics docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules to a category, create APPEND_SYSTEM_PROMPT.md in that directory (its body is appended to the system prompt); to define a write gate, add a `## 门控` section to that directory’s AGENTS.md. Run wiki help for details.',
  ],
  [
    '- 工作区 Wiki：当前会话工作区的 `.llm-wiki/workspace/` 用 `wiki_local`（action：list / search / get / rules / create / update / validate / migrate）读写；写入无需确认，规则看该目录 AGENTS.md。当前工作区上下文随本次注入附上。',
    '- Workspace Wiki: read and write `.llm-wiki/workspace/` in the current session workspace with `wiki_local` (actions: list / search / get / rules / create / update / validate / migrate); writes need no confirmation, and rules come from that directory’s AGENTS.md. The current workspace context is attached to this injection.',
  ],
]

/** 按当前语言生成恒定层正文。 */
export function buildSectionText() {
  return SECTION_LINES.map(([zh, en]) => t(zh, en)).join('\n')
}

/** 模块导入时的恒定层快照（兼容旧导入；运行期请调用 buildSectionText）。 */
export const SECTION_TEXT = buildSectionText()

/** 会话层标题（与 DSH / MCP 同一句话，便于跨形态辨认）。 */
export function buildRulesTitle() {
  return t(
    '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：',
    '【Knowledge base custom rules】The content below comes from each directory’s APPEND_SYSTEM_PROMPT.md (user-defined additions to the system prompt for that category):',
  )
}

export const RULES_TITLE = buildRulesTitle()

export function buildContextTruncatedNote() {
  return t(
    '…（上下文超限截断；用 wiki_rules 查看完整规则）',
    '… (context truncated at limit; use wiki_rules to see the full rules)',
  )
}

export function buildInjectedTruncatedNote() {
  return t(
    '…（注入上下文超限截断；用 wiki_rules / wiki_local rules 查看完整内容）',
    '… (injected context truncated at limit; use wiki_rules / wiki_local rules to see the full content)',
  )
}

export const CONTEXT_TRUNCATED_NOTE = buildContextTruncatedNote()
export const INJECTED_TRUNCATED_NOTE = buildInjectedTruncatedNote()

/** 不劈开 UTF-16 代理对的字符级切片。 */
function sliceSafe(text, maxChars) {
  if (maxChars <= 0) return ''
  let out = text.slice(0, maxChars)
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}

/** 把 text 严格截到 maxChars 以内（含截断提示），不静默丢内容。 */
export function clipText(
  text,
  maxChars,
  note = t('…（超限截断）', '… (truncated at limit)'),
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
 * 每次调用现读盘，不缓存 → 规则文件改了，下一次模型调用即生效。
 * 与 packages/dsh/wiki.mjs / packages/mcp/lib/instructions.mjs 同结构、同措辞。
 */
export async function buildContextText({ core, active, maxChars = DEFAULTS.maxContextChars }) {
  const lines = [
    t(
      `当前知识库：${active.name || 'default'}（${active.path}）`,
      `Current knowledge base: ${active.name || 'default'} (${active.path})`,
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
        lines.push(
          p.dir ? `### [${p.dir}]` : t('### (bundle 根规则)', '### (bundle root rules)'),
          '',
          p.content,
          '',
        )
      }
    }
  } catch {
    // 注入失败不影响描述层（静默降级）
  }
  return clipText(lines.join('\n'), maxChars, buildContextTruncatedNote())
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
  const sections = [buildSectionText()]
  if (active) {
    try {
      sections.push(await buildContextText({ core, active, maxChars: DEFAULTS.maxContextChars }))
    } catch {
      // 会话层生成失败时仍保留恒定层
    }
  } else {
    sections.push(
      t(
        '当前知识库：未能解析（检查 WIKI_DATA_DIR、~/.agents/wiki-registry.json，或用 wiki_dirs 查看）。',
        'Current knowledge base: could not be resolved (check WIKI_DATA_DIR, ~/.agents/wiki-registry.json, or use wiki_dirs to list knowledge bases).',
      ),
    )
  }
  if (typeof workspaceRoot === 'string' && workspaceRoot.trim()) {
    try {
      const local = await core.buildLocalWikiContext(workspaceRoot, {
        label: t('当前工作区', 'Current workspace'),
        commands: '`wiki_local`',
        maxChars: DEFAULTS.localContextMaxChars,
      })
      if (local) {
        sections.push(
          clipText(
            local,
            DEFAULTS.localContextMaxChars,
            t(
              '…（当前工作区上下文超限截断；用 wiki_local rules 读完整规则）',
              '… (current workspace context truncated at limit; use wiki_local rules to read the full rules)',
            ),
          ),
        )
      }
    } catch (error) {
      sections.push(
        t(
          `【当前工作区 Wiki】无法读取 ${workspaceRoot}：${error && error.message ? error.message : String(error)}`,
          `[Current workspace Wiki] Cannot read ${workspaceRoot}: ${error && error.message ? error.message : String(error)}`,
        ),
      )
    }
  }
  return clipText(sections.join('\n\n'), maxChars, buildInjectedTruncatedNote())
}
