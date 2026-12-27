/**
 * plugin.mjs —— MiMo Code server 插件适配层。
 *
 * 复用 MCP 形态的 15 个 wiki_* 工具实现（lib/tools.mjs，随 sync-vendor 从 packages/mcp/lib
 * 同步，同名同参同输出），MiMo 侧只做四件事：
 *   1) 把工具的 JSON Schema 参数转成 MiMo 要求的 zod raw shape（`tool({ args })`）；
 *   2) 把 `experimental.chat.system.transform` 当注入通道：每次 LLM 调用前追加恒定引导
 *      + 当前 bundle / 目录 / APPEND_SYSTEM_PROMPT.md 规则 + 当前工作区 Wiki 上下文；
 *   3) 用 `LOCAL_WIKI_TOOL` 额外注册 `wiki_local`（`input.directory` 为工作区根，落
 *      `.llm-wiki/workspace/`，与 DSH 的 wiki_local 同一 core 实现）；
 * `wiki_use` 一律写共享注册表的全局默认（没有临时切换）。
 *
 * 工具描述按 MiMo 形态改写：去掉 MCP 专用的「何时用」前缀（恒定引导里已有同一段触发条件），
 * 以及 MCP 专属的措辞。
 */

import { posix } from 'node:path'
import { DEFAULTS, MIMO_VERSION, PRODUCER, buildConfig } from './config.mjs'
import { loadCore } from './core.mjs'
import { createWiki } from './tools.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

/** 恒定层正文（与 DSH 的 SECTION_TEXT 同句，仅形态相关的那行不同）。 */
const SECTION_TEXT_ZH = [
  '## 通用知识库（llm-wiki · OKF v0.3）',
  '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
  '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
  '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查、或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
  '- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）',
  '- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）',
  '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
  '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
  '- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）',
  '- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）',
  '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
  '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
  '- wiki_local — 当前工作区/项目 Wiki（list/search/get/rules/create/update/validate/migrate）；有工作区时自动可用。',
  '- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或用环境变量 WIKI_BUNDLES。本形态无图形化配置。',
  '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
].join('\n')

const SECTION_TEXT_EN = [
  '## Common knowledge base (llm-wiki · OKF v0.3)',
  '> Stores knowledge you will use repeatedly: facts and structures, conventions and definitions, processes and standards, experience and pitfalls. Directories are freely layered (each bundle defines its own types), and concepts cross-reference one another with real links.',
  '> 【Hard requirement】Whenever a task involves knowledge retrieval or writing, start by calling `wiki_list` to see the full picture (progressive disclosure), then decide the next step — do not search or write from memory.',
  '> 【When you must consult the knowledge base】When you need to cite existing facts or structures (fields, interfaces, lists, glossaries), follow established conventions or definitions (algorithms, naming, processes, permissions), respect existing practices or red lines before acting, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — consult the knowledge base before answering.',
  '- Step 1 wiki_list — directory tree + concept index (type/title/id)',
  '- Step 2 wiki_search — keyword search (matches frontmatter + body)',
  '- Step 3 wiki_get — read one concept in full (automatically includes backlinks: pitfalls and concepts that reference it)',
  '- wiki_create / wiki_update — write (the gate reads the directory AGENTS.md rules; confirmed writes carry human verified)',
  '- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links, orphans, stale pages, missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)',
  '- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)',
  '- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes active to the registry; affects all forms and new sessions)',
  '- wiki_sync — online knowledge base sync (Git remote, status/sync/pull/push/init/clone): commit + fetch/merge + push; on conflicts, stop and report the list, never force or overwrite. See wiki_help sync.',
  '- wiki_local — current workspace/project Wiki (list/search/get/rules/create/update/validate/migrate); available automatically when a workspace exists.',
  '- Named directories: list with wiki_dirs, switch with wiki_use; to register a new directory, edit `~/.agents/wiki-registry.json` or set `WIKI_BUNDLES`. This form has no GUI configuration.',
  '- wiki_help — read mechanics docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules to a category, create APPEND_SYSTEM_PROMPT.md in that directory (its body is appended to the system prompt); to define a write gate, add a `## 门控` section to that directory’s AGENTS.md. Run wiki help for details.',
].join('\n')

function buildSectionText() {
  return t(SECTION_TEXT_ZH, SECTION_TEXT_EN)
}

function buildRulesTitle() {
  return t(
    '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：',
    '【Knowledge base custom rules】The content below comes from each directory’s APPEND_SYSTEM_PROMPT.md (user-defined additions to the system prompt for that category):',
  )
}

/** 只属于 MCP 形态的说法 → MiMo 形态的说法。 */
const DESCRIPTION_REPLACEMENTS = [
  ['（行为规则，= 连接时经 instructions 下发的内容）', '（行为规则，= 每轮注入 system prompt 的内容）'],
  [
    '(behavioral rules = what is delivered via instructions at connect time)',
    '(behavioral rules = injected into the system prompt every turn)',
  ],
]

/**
 * 工具描述改写。
 * MCP 形态的读类工具前置了「何时用」触发段（MCP 没有保证注入通道）；
 * MiMo 每次 LLM 调用都会注入同一段「何时必须查库」，所以这里去掉重复前缀。
 */
function adaptDescription(text) {
  let s = String(text || '')
  for (const prefix of ['【何时用】', '【When to use】']) {
    if (s.startsWith(prefix)) {
      const i = s.indexOf('\n')
      s = i >= 0 ? s.slice(i + 1) : ''
      break
    }
  }
  for (const [from, to] of DESCRIPTION_REPLACEMENTS) s = s.split(from).join(to)
  return s
}

/**
 * 会话上下文（与 DSH 的 buildContext 同结构、同措辞）：
 * 当前 bundle（名 + 路径）+ 目录名清单 + 各目录 APPEND_SYSTEM_PROMPT.md 规则。
 * 用 scanConceptPaths 取目录名（只走目录，不解析概念正文），每次调用现读。
 */
async function buildContextText(core, active, maxChars) {
  const lines = [
    t(
      `当前知识库：${active.name || 'default'}（${active.path}）`,
      `Current knowledge base: ${active.name || 'default'} (${active.path})`,
    ),
  ]
  try {
    const paths = await core.scanConceptPaths(active.path)
    const dirs = [...new Set(paths.map((p) => posix.dirname(p)))].sort()
    if (dirs.length) {
      lines.push(
        t(
          `可用目录：${dirs.map((d) => (d === '.' ? '(root)' : d)).join('、')}`,
          `Available directories: ${dirs.map((d) => (d === '.' ? '(root)' : d)).join(', ')}`,
        ),
      )
    }
  } catch {
    // 目录读取失败不影响规则注入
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
    // 规则读取失败不影响恒定层注入（静默降级）
  }
  let text = lines.join('\n')
  if (text.length > maxChars) {
    text =
      text.slice(0, maxChars) +
      t('\n…（会话上下文快照超限截断）', '\n… (session context snapshot truncated at limit)')
  }
  return text
}

/** JSON Schema（MCP 工具参数用到的子集）→ zod schema。 */
function zodFromSchema(z, schema, required) {
  let s
  if (!schema || typeof schema !== 'object') s = z.any()
  else if (Array.isArray(schema.enum)) s = z.enum(schema.enum)
  else if (schema.type === 'string') s = z.string()
  else if (schema.type === 'number' || schema.type === 'integer') s = z.number()
  else if (schema.type === 'boolean') s = z.boolean()
  else if (schema.type === 'array') s = z.array(zodFromSchema(z, schema.items, true))
  else s = z.any()
  if (schema && schema.description) s = s.describe(schema.description)
  if (!required) s = s.optional()
  return s
}

function zodShapeFromParameters(parameters, z) {
  const params = parameters && typeof parameters === 'object' ? parameters : {}
  const properties = params.properties && typeof params.properties === 'object' ? params.properties : {}
  const required = new Set(Array.isArray(params.required) ? params.required : [])
  const shape = {}
  for (const [name, schema] of Object.entries(properties)) {
    shape[name] = zodFromSchema(z, schema, required.has(name))
  }
  return shape
}

/**
 * 构造 MiMo Code server 插件的 Hooks。
 * @param {{tool:Function, input?:object, options?:object, env?:object}} deps
 */
export async function createMimoPlugin({ tool, input, options, env = process.env } = {}) {
  const core = await loadCore()
  const config = buildConfig({ env, options })
  const proto = createWiki({ core, config, version: MIMO_VERSION, producer: PRODUCER })
  const workspaceRoot = input && typeof input.directory === 'string' && input.directory ? input.directory : ''

  const z = tool.schema
  const tools = {}
  for (const def of proto.tools.values()) {
    tools[def.name] = tool({
      description: adaptDescription(def.description),
      args: zodShapeFromParameters(def.parameters, z),
      async execute(args) {
        try {
          const r = await def.run(args || {})
          return r && typeof r.text === 'string' ? r.text : String(r && r.text)
        } catch (e) {
          return t(
            `错误：${e && e.message ? e.message : String(e)}`,
            `Error: ${e && e.message ? e.message : String(e)}`,
          )
        }
      },
    })
  }

  // wiki_local —— 当前工作区/项目 Wiki（与 DSH 的 wiki_local 同一 core 实现）
  const localDef = (core.buildLocalWikiTool && core.buildLocalWikiTool()) || core.LOCAL_WIKI_TOOL
  tools[localDef.name] = tool({
    description: localDef.description,
    args: zodShapeFromParameters(localDef.parameters, z),
    async execute(args) {
      try {
        if (!workspaceRoot) {
          return t('错误：当前会话没有工作区目录', 'Error: the current session has no workspace directory')
        }
        const text = await core.runLocalWiki(workspaceRoot, args || {}, { producer: PRODUCER, version: MIMO_VERSION })
        return core.truncateByLine(text, DEFAULTS.maxGetChars)
      } catch (e) {
        return t(
          `错误：${e && e.message ? e.message : String(e)}`,
          `Error: ${e && e.message ? e.message : String(e)}`,
        )
      }
    },
  })

  return {
    tool: tools,
    /**
     * 每次 LLM 调用前调用（session/llm.ts:375）。
     * 标题生成等没有 sessionID 的调用直接跳过；任何失败都静默降级（工具仍可用 wiki_rules 取规则）。
     */
    'experimental.chat.system.transform': async (hookInput, output) => {
      try {
        if (!hookInput || !hookInput.sessionID) return
        if (!output || !Array.isArray(output.system)) return
        const active = await proto.state.resolveActive()
        const context = await buildContextText(core, active, DEFAULTS.maxContextChars)
        const injected = [`${buildSectionText()}\n\n${context}`]
        if (workspaceRoot) {
          try {
            injected.push(
              await core.buildLocalWikiContext(workspaceRoot, {
                label: t('当前工作区', 'Current workspace'),
                commands: '`wiki_local`',
              }),
            )
          } catch {
            // 工作区上下文读取失败不影响全局规则注入
          }
        }
        output.system.push(injected.join('\n\n'))
      } catch {
        // 注入失败不影响本轮（agent 仍可用 wiki_rules 按需取规则）
      }
    },
  }
}
