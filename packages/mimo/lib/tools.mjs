/**
 * tools.mjs —— MCP 形态的 15 个 wiki_* 工具（与 dsh 插件同名同参同输出）。
 *
 * 与 packages/dsh/wiki.mjs 的关系：**同一批 core 函数、同一份参数 schema、同一套输出文本**。
 * `wiki_use` 一律写共享注册表的全局默认（没有临时切换）。
 *
 * 工具描述里凡涉及 DSH 特有的东西（图形化配置卡片、按对话隔离）都按本形态改写，
 * 其余逐字照搬；读类工具额外前置 WHEN_TO_USE 触发段（MCP 无保证注入通道，见其注释）——
 * 两件事都由 test/parity.test.mjs 盯住。
 */

import { dirname } from 'node:path'
import { DEFAULTS, MCP_VERSION, PRODUCER } from './config.mjs'
import { buildContextText } from './instructions.mjs'
import { formatGitResult } from './format.mjs'
import { t as tr } from '../vendor-core/lib/i18n.mjs'

/**
 * 「何时必须查库」触发段（MCP 独有，前置到读类工具描述的第一行）。
 *
 * 为什么 dsh/pi 不需要而 MCP 需要：那两个宿主每轮把引导注入 system prompt，
 * 触发条件必然到达 agent；MCP 只有 initialize 的 instructions，而**不少宿主只把
 * 工具列表交给模型、并不读 instructions**——那时 agent 唯一的线索就是工具描述。
 * 把触发条件放描述首行，「用户该查库时 agent 主动调 wiki」才成立。
 *
 * 【通用性】只按「知识的类型」描述触发条件，不假设库的领域：具体到某个领域
 * （表结构/取数口径/接口约定/审批流程…）的触发条件属于**数据**，写在 bundle 的
 * APPEND_SYSTEM_PROMPT.md 里，随库分发，不写进仓库文案。
 */
const whenToUse = () => tr(
  '【何时用】要引用既有事实或结构、要遵守既有约定或口径、动手前有既有做法与红线、出现对不上或不一致要排查，或用户提到「按我们的规定」「上次那个坑」时 —— 必须先调用本工具查库，不要凭记忆回答。',
  '【When to use】When you need to cite an existing fact or structure, follow an established convention or definition, act on a known practice or red line, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — you MUST consult the knowledge base with this tool first. Do not answer from memory.',
)

/**
 * `-> <路径>` 的用法说明（概念行尾那段的含义），**与 DSH 形态逐字一致**。
 *
 * MCP 形态没有保证注入通道，工具 description 是唯一能告知模型的地方；而这条约定此前
 * 只写在代码注释里，模型看不到 → 拿到绝对路径也可能不知道怎么用（尖括号常被丢掉，
 * 含空格的路径随即被 CommonMark 截断成死链）。parity.test.mjs 会逐字节对拍 DSH，
 * 所以这段文案必须与 `packages/dsh/wiki.mjs` 保持同一份（改一处必须同步另一处）。
 */
const refNoteTail = () => tr(
  '的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。',
  ' end with `-> <path>`, the entry’s real file path; when citing it, copy `[Title](<path>)` verbatim (keep the angle brackets).',
)

function strErr(e) {
  return { text: tr(`错误：${e && e.message ? e.message : String(e)}`, `Error: ${e && e.message ? e.message : String(e)}`) }
}

/**
 * 目录概览渲染（方案 A，见 core/lib/overview.mjs）。
 * `renderOverview` 同样来自 vendor-core / 开发态 core，旧 vendor 快照里可能缺失——
 * 那时退回「平铺 + 字符级截断」的旧行为（不抛错；只是仍会截断）。
 */
function overview(core, tree, scopeNote) {
  if (typeof core.renderOverview === 'function') {
    try {
      return core.renderOverview(tree, scopeNote ? { scopeNote } : {})
    } catch {
      // 渲染失败退回旧平铺（见下）
    }
  }
  const lines = []
  for (const t of Array.isArray(tree) ? tree : []) {
    lines.push(`[${t.dir || '(root)'}]`)
    for (const item of t.concepts || []) {
      lines.push(`  ${item.type ? `${item.type}: ` : ''}${item.title || ''}  (${item.id || ''})${item.status === 'deprecated' ? ' [deprecated]' : ''}`)
    }
  }
  const total = (Array.isArray(tree) ? tree : []).reduce((n, t) => n + (t.concepts ? t.concepts.length : 0), 0)
  lines.push(tr(`\n共 ${total} 个概念。`, `\n${total} ${total === 1 ? 'concept' : 'concepts'} in total.`))
  return lines.join('\n')
}

/** 按整行截断兜底（概念行含长路径，字符级 slice 会切出半条路径）。 */
function truncate(core, text, maxChars) {
  if (typeof core.truncateByLine === 'function') {
    try {
      return core.truncateByLine(text, maxChars)
    } catch {
      // 退回字符级截断（旧行为）
    }
  }
  return text.slice(0, maxChars)
}

/** 过滤场景的说明文案（非空时概览会标注「这是子集」）。 */
function scopeNoteOf(args) {
  const parts = []
  if (args.type) parts.push(`type=${args.type}`)
  if (args.status) parts.push(`status=${args.status}`)
  return parts.join(' ')
}

/**
 * 概念行渲染：`type: title  (id)  ->  /abs/path.md`（见 core/lib/ref.mjs 的来由）。
 *
 * `formatConceptRef` 来自 vendor-core / 开发态 core——**自包含安装的 vendor 可能还是
 * 没有 ref.mjs 的旧快照**，那里 `core.formatConceptRef` 是 undefined。此时退回
 * 旧形态 `type: title  (id)`：输出少一段展示信息，但绝不抛错、绝不影响 id 语义。
 */
function formatRef(core, root, concept, opts) {
  if (typeof core.formatConceptRef === 'function') {
    try {
      return core.formatConceptRef(root, concept, opts)
    } catch {
      // 渲染失败（异常 root 等）不该拖垮整个工具调用
    }
  }
  const prefix = (opts && opts.typePrefix) || ''
  return `${prefix}${concept && concept.type ? `${concept.type}: ` : ''}${(concept && concept.title) || ''}  (${(concept && concept.id) || ''})`
}

/**
 * 概念 id → 附加在标题行尾的绝对路径后缀；拿不到就返回空串（旧输出）。
 * 与 DSH 形态的 withAbsRef 同形（`id  ->  </abs/path.md>`），只是这里拼在既有前缀之后。
 * 用 core 的 conceptLinkTarget（含尖括号、内部已含 `?`/控制字符降级）——
 * 尖括号必加：bundle 路径可能含空格（如 `My Documents/my wiki`），不加会被 CommonMark 截断。
 */
function absSuffix(core, root, id) {
  if (typeof core.conceptLinkTarget !== 'function') return ''
  try {
    const target = core.conceptLinkTarget(root, id)
    return target ? `  ->  ${target}` : ''
  } catch {
    return ''
  }
}

/**
 * 构造工具表。
 * @param {{core:object, config?:object, version?:string, producer?:string}} deps
 * @returns {{tools:Map<string,{name:string,description:string,parameters:object,run:(args?:object)=>Promise<{text:string}>}>, state:object}}
 */
export function createWiki({ core, config = {}, version = MCP_VERSION, producer = PRODUCER }) {
  const limits = {
    maxGetChars: DEFAULTS.maxGetChars,
    maxContextChars: DEFAULTS.maxContextChars,
    cacheTtlMs: DEFAULTS.cacheTtlMs,
  }

  let cachedGlobal = null // 全局默认（注册表 active 或 default）短缓存
  let cachedGlobalAt = 0

  async function globalActive() {
    const now = Date.now()
    if (cachedGlobal && now - cachedGlobalAt < limits.cacheTtlMs) return cachedGlobal
    cachedGlobal = await core.resolveBundleRoot(config, {})
    cachedGlobalAt = now
    return cachedGlobal
  }

  /** 当前生效 bundle：读注册表 active / config 默认（无临时 override）。 */
  async function resolveActive() {
    return globalActive()
  }

  /** 配置 / bundle 变更后让全局解析缓存失效。 */
  function invalidateCaches() {
    cachedGlobal = null
  }

  const needConfirmed = (reason) => ({
    text: tr(
      `该写入需用户确认（AGENTS.md 门控规则：${reason || '内容需 human 确认'}）。请先向用户展示拟改动内容并获得明确同意，同意后以 confirmed: true 重新调用（写入将带 verified: {by: human:<user>}）。`,
      `This write requires user confirmation (AGENTS.md gate rule: ${reason || 'content requires human confirmation'}). First show the proposed change to the user and get explicit consent; then call again with confirmed: true (the write will include verified: {by: human:<user>}).`,
    ),
  })

  const tools = new Map()
  const add = (name, description, parameters, run) =>
    tools.set(name, { name, description: Array.isArray(description) ? description.join('\n') : description, parameters, run })

  /** 以某个 bundle 根渲染概念行（root 为空时 core 自然退回旧格式）。 */
  const ref = (root, concept, opts) => formatRef(core, root, concept, opts)

  // ──────────────────────────── wiki_list ────────────────────────────
  add(
    'wiki_list',
    [
      whenToUse(),
      tr(
        '列出 llm-wiki 知识库（OKF v0.3 bundle）的目录概览（目录 → 概念数 + 类型分布 + 少量示例）。',
        'Show a directory overview of the llm-wiki knowledge base (OKF v0.3 bundle): directories → concept counts, type distribution, and a few examples.',
      ),
      tr(
        '【硬要求】做任何知识相关工作的第一步，必须先调用本工具看全貌，再决定下一步。',
        '【Hard requirement】As the first step of any knowledge-related work, call this tool to see the full picture before deciding what to do next.',
      ),
      tr(
        '本工具只给目录概览，不给全部条目：取具体内容用 wiki_search，已知 id 用 wiki_get。',
        'This tool only returns the directory overview, not every entry: use wiki_search for specific content, and wiki_get when you already know the id.',
      ),
    ],
    {
      type: 'object',
      properties: {
        type: { type: 'string', description: tr('按 type 过滤（如 Table / Attested Computation / Pitfall）', 'Filter by type (e.g. Table / Attested Computation / Pitfall)') },
        status: { type: 'string', description: tr('按 status 过滤（draft/stable/deprecated）', 'Filter by status (draft/stable/deprecated)') },
      },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const tree = await core.listBundle(dataDir, { type: args.type, status: args.status })
        if (!tree.length) return { text: tr('（知识库为空或过滤后无概念）', '(The knowledge base is empty or no concepts match the filter)') }
        // 目录概览而非平铺：平铺会撞 maxGetChars 被**字符级硬切**（实测真实库 364 概念
        // 只完整给出 184 个，180 个静默丢失），违背「第一步看全貌」的定位。渲染层改，
        // listBundle 结构不变（config 页体检与 wiki_lint 仍依赖完整 tree）。
        const text = overview(core, tree, scopeNoteOf(args))
        return { text: truncate(core, text, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_search ────────────────────────────
  add(
    'wiki_search',
    [
      whenToUse(),
      tr(
        '搜索 llm-wiki 知识库：匹配 frontmatter（type/title/description/tags）+ 正文；支持词元拆分与量词后缀兜底；强匹配标 ★ 排前。',
        'Search the llm-wiki knowledge base across frontmatter (type/title/description/tags) and body text; supports token splitting and a suffix fallback for unit words; strong matches are marked ★ and ranked first.',
      ),
      tr(
        '支持 type 与 tag 过滤。未命中会提示用 wiki_list / wiki_lint。',
        'Supports type and tag filters. On no match, suggests wiki_list / wiki_lint.',
      ),
      tr(
        `结果行尾${refNoteTail()}`,
        `Each result line ends with \`-> <path>\`, the entry’s real file path; when citing it, copy \`[Title](<path>)\` verbatim (keep the angle brackets).`,
      ),
    ],
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: tr('关键词（可空格分隔多词，任一词命中即命中）', 'Keywords (space-separated; any term may match)') },
        type: { type: 'string', description: tr('限定 type', 'Restrict to this type') },
        tag: { type: 'string', description: tr('限定标签（tags 精确包含）', 'Restrict to this tag (exact membership in tags)') },
        limit: { type: 'number', description: tr('最多返回条数（默认 20）', 'Maximum number of results (default 20)') },
      },
      required: ['query'],
    },
    async (args = {}) => {
      try {
        const q = String(args.query || '').trim()
        if (!q) return { text: tr('query 不能为空', 'query must not be empty') }
        const dataDir = (await resolveActive()).path
        const graph = await core.buildGraph(dataDir)
        const res = core.searchGraph(graph, q, { type: args.type, tag: args.tag, limit: Number(args.limit) || 20 })
        if (!res.length) return { text: tr(
          '无匹配。若你正在用的知识确实不在库中，这是主动记录信号——用 wiki_create 建概念（探查类事实可直接记；口径/约定类先向用户展示确认）。也可 wiki_list 看全貌或 wiki_lint 看缺失清单。',
          'No matches. If the knowledge you need is genuinely not in the base, treat this as a signal to record it — use wiki_create to add a concept (exploratory facts can be recorded directly; metrics and conventions should be shown to the user for confirmation first). You can also use wiki_list for an overview or wiki_lint for a gap list.',
        ) }
        const lines = res.map((r) => `${ref(dataDir, r, { typePrefix: r.strong ? '★' : '' })}\n    ${r.description || ''}`)
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_get ────────────────────────────
  add(
    'wiki_get',
    tr(
      `${whenToUse()}\n读取单个概念完整正文（id 或 title）。自动附 backlinks：引用它的概念（坑点/口径等），无需额外字段。\n标题行与 backlinks 行尾${refNoteTail()}`,
      `${whenToUse()}\nRead a full concept by id or title. Automatically includes backlinks: concepts that reference it (pitfalls, definitions, etc.), with no extra fields needed.\nTitle and backlink lines${refNoteTail()}`,
    ),
    {
      type: 'object',
      properties: { id: { type: 'string', description: tr('Concept ID（如 tables/orders）或 title', 'Concept ID (e.g. tables/orders) or title') } },
      required: ['id'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const got = await core.getConcept(dataDir, args.id)
        if (!got) return { text: tr(
          `未找到: ${args.id}。若这是你工作中真实存在的概念，可用 wiki_create 主动补录（探查类事实可直接记）。或 wiki_list 看全貌。`,
          `Not found: ${args.id}. If this concept genuinely exists in your work, use wiki_create to add it (exploratory facts can be recorded directly). Or use wiki_list for an overview.`,
        ) }
        if (got.ambiguous) return { text: tr(
          `标题「${args.id}」有多个候选: ${got.candidates.join(', ')}。请用完整 id。`,
          `Title "${args.id}" has multiple candidates: ${got.candidates.join(', ')}. Please use the full id.`,
        ) }
        const lines = [
          `${ref(dataDir, got, { typePrefix: '# ' })}`,
          `type: ${got.type}${got.meta.status ? ` | status: ${got.meta.status}` : ''}${got.meta.runtime ? ` | runtime: ${got.meta.runtime}` : ''}${(got.meta.generated || got.meta.verified) ? ` | trust: ${got.trust}` : ''}${got.supersededBy ? ` | superseded_by: ${got.supersededBy}` : ''}`,
          '',
          got.desc || '',
          '',
          `--- backlinks (${got.backlinks.length}) ---`,
          ...(got.backlinks.length ? got.backlinks.map((b) => `  ${ref(dataDir, b)}`) : [tr('  （无入链）', '  (no incoming links)')]),
          '',
          '--- body ---',
          got.body.trim(),
        ]
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_create ────────────────────────────
  add(
    'wiki_create',
    [
      tr(
        '新增概念到 llm-wiki 知识库（纯 OKF frontmatter：type 必填 + title/description/tags/…）。',
        'Add a concept to the llm-wiki knowledge base (pure OKF frontmatter: type required + title/description/tags/…).',
      ),
      tr(
        '完整字段说明查 wiki help frontmatter：sources 可通过 sources 参数传入（每项 {id,resource,title?…}，正文用[^id]引用）；其余 OKF 字段按需手写；generated 与 verified 由 confirmed 自动维护，一般不用手写。',
        'For full field docs, run wiki help frontmatter: pass sources via the sources parameter (each {id, resource, title?, …}; cite with [^id] in the body); other OKF fields can be written by hand when needed; generated and verified are maintained automatically via confirmed.',
      ),
      tr(
        '写入门控：是否需要用户确认，完全由目标目录 AGENTS.md 的「## 门控」声明决定（该声明列出需 human 确认的 type；未声明则全部自动记录）。各分类可自行定义；confirmed: true 调用带 human verified。',
        'Write gate: whether user confirmation is required is determined entirely by the `## 门控` declaration in the target directory’s AGENTS.md (it lists the types requiring human confirmation; if absent, everything is auto-recorded). Each category can define its own rules; confirmed: true writes human verified.',
      ),
      tr('写入后自动维护 log.md 与 index.md。', 'Automatically maintains log.md and index.md after writing.'),
    ],
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: tr('Concept ID（bundle 相对路径，不含 .md，如 tables/orders 或 术语表/发布流程）', 'Concept ID (bundle-relative path, omit .md, e.g. tables/orders or glossary/release-process)') },
        type: { type: 'string', description: tr('OKF type，必填（Table / Attested Computation / Pitfall / Reference / Metric / Playbook…）', 'OKF type, required (Table / Attested Computation / Pitfall / Reference / Metric / Playbook…)') },
        title: { type: 'string', description: tr('显示名，缺省用文件名', 'Display name; defaults to the file name') },
        description: { type: 'string', description: tr('一句话摘要', 'One-sentence summary') },
        body: { type: 'string', description: tr('markdown 正文（# Schema / # Computation / # Gotchas…）', 'Markdown body (# Schema / # Computation / # Gotchas…)') },
        tags: { type: 'string', description: tr('逗号分隔标签', 'Comma-separated tags') },
        status: { type: 'string', description: 'draft/stable/deprecated' },
        sources: {
          type: 'array',
          description: tr('来源列表（OKF sources）：每项必须含 resource，可含 id/title 等；正文用 [^id] 脚注引用。', 'Sources list (OKF sources): each item requires resource and may include id/title, etc.; cite with [^id] in the body.'),
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              resource: { type: 'string' },
              title: { type: 'string' },
            },
            required: ['resource'],
          },
        },
        superseded_by: { type: 'string', description: tr('仅 deprecated 时使用：替代概念的路径（如 /metrics/gross-margin.md）', 'Only with deprecated: path to the replacement concept (e.g. /metrics/gross-margin.md)') },
        confirmed: { type: 'boolean', description: tr('true=用户已确认（写入带 human verified）', 'true = user confirmed (writes human verified)') },
        user: { type: 'string', description: tr('确认人标识，形如 alice', 'Confirmer identifier, e.g. alice') },
      },
      required: ['path', 'type'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const dir = dirname(args.path).replace(/\\/g, '/') === '.' ? '' : dirname(args.path).replace(/\\/g, '/')
        // 门控：完全由目标目录链 AGENTS.md 的「## 门控」声明决定（子目录覆盖父目录；
        // 链上无声明则默认全部自动记录——通用库不做任何 type 硬编码假设）
        const gate = await core.gateForType(dataDir, dir, args.type)
        if (gate.needConfirm && !args.confirmed) {
          return needConfirmed(gate.via
            ? tr(`目录规则 ${gate.via} 要求 ${args.type} 类写入需 human 确认`, `Directory rule ${gate.via} requires human confirmation for writes of type ${args.type}`)
            : tr(`${args.type} 类写入需 human 确认`, `Writes of type ${args.type} require human confirmation`))
        }
        const created = await core.createConcept(dataDir, {
          id: args.path,
          type: args.type,
          title: args.title,
          description: args.description,
          body: args.body,
          tags: args.tags ? args.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          status: args.status,
          sources: args.sources,
          supersededBy: args.superseded_by,
          opts: {
            confirmed: args.confirmed === true,
            user: args.user || 'human:unknown',
            producer,
            version,
          },
        })
        return { text: tr(`已创建 ${created.id}${absSuffix(core, dataDir, created.id)}${core.formatLinkReport(created.linkReport)}`, `Created ${created.id}${absSuffix(core, dataDir, created.id)}${core.formatLinkReport(created.linkReport)}`) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_update ────────────────────────────
  add(
    'wiki_update',
    tr('更新已有概念：只更新传入字段；trust 自动刷新；confirmed 追加 human verified。', 'Update an existing concept: only supplied fields change; trust is refreshed automatically; confirmed appends human verified.'),
    {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Concept ID' },
        title: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' },
        type: { type: 'string' }, status: { type: 'string' }, tags: { type: 'string' },
        sources: {
          type: 'array',
          description: tr('来源列表（OKF sources）：每项必须含 resource，可含 id/title 等；正文用 [^id] 脚注引用。', 'Sources list (OKF sources): each item requires resource and may include id/title, etc.; cite with [^id] in the body.'),
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              resource: { type: 'string' },
              title: { type: 'string' },
            },
            required: ['resource'],
          },
        },
        superseded_by: { type: 'string', description: tr('仅 deprecated 时使用：替代概念的路径', 'Only with deprecated: path to the replacement concept') },
        confirmed: { type: 'boolean', description: tr('true=用户已确认', 'true = user confirmed') },
        user: { type: 'string' },
      },
      required: ['id'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const patch = {
          title: args.title, description: args.description, body: args.body,
          type: args.type, status: args.status,
          sources: args.sources,
          supersededBy: args.superseded_by,
          tags: args.tags ? args.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          opts: { confirmed: args.confirmed === true, user: args.user || 'human:unknown', producer, version },
        }
        const updated = await core.updateConcept(dataDir, args.id, patch)
        return { text: tr(`已更新 ${args.id}${absSuffix(core, dataDir, args.id)}${core.formatLinkReport(updated.linkReport)}`, `Updated ${args.id}${absSuffix(core, dataDir, args.id)}${core.formatLinkReport(updated.linkReport)}`) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_validate ────────────────────────────
  add(
    'wiki_validate',
    tr(
      '校验知识库是否 OKF v0.3 合规（frontmatter 可解析为 YAML mapping；index/log 结构正确；无 type 的 .md 不算概念）。缺可选字段/断链不判失败。',
      'Validate that the knowledge base complies with OKF v0.3 (frontmatter parses as a YAML mapping; index/log structure is valid; .md files without type are not concepts). Missing optional fields or broken links do not fail validation.',
    ),
    { type: 'object', properties: {} },
    async () => {
      try {
        const dataDir = (await resolveActive()).path
        const v = await core.validateBundle(dataDir)
        const lines = [v.ok ? tr('OKF v0.3 合规 ✓', 'OKF v0.3 compliant ✓') : tr('不合规：', 'Not compliant:')]
        for (const e of v.errors) lines.push('ERROR ' + e)
        for (const w of v.warnings) lines.push('warn ' + w)
        return { text: lines.join('\n') }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_lint ────────────────────────────
  add(
    'wiki_lint',
    tr(
      '知识库体检：断链（提及但无目标，=未写入知识）、模糊链接（路径已失效/靠短名命中，fix 可改写）、孤儿页、过期（stale_after）、缺 index、缺 description、重复标题。',
      'Knowledge base health check: broken links (mentioned but no target = knowledge not yet written), fuzzy links (stale path / matched by short name; fix can rewrite them), orphan pages, stale pages (stale_after), missing index, missing description, duplicate titles.',
    ),
    {
      type: 'object',
      properties: {
        fix: { type: 'boolean', description: tr('true=顺带改写模糊链接（默认只返回将改写的清单）', 'true = also rewrite fuzzy links (by default only returns the pending list)') },
        apply: { type: 'boolean', description: tr('配合 fix：true 才真正落盘，缺省干跑', 'With fix: true writes changes to disk; default is a dry run') },
      },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        // fix 先跑，再体检——摘要与清单反映的是改后状态
        const fixed = args.fix ? await core.relinkBundle(dataDir, { apply: args.apply === true }) : null
        const l = await core.lintBundle(dataDir)
        const lines = l.issues.length ? l.issues.map((i) => `${i.sev === 'warn' ? 'WARN' : 'info'} [${i.kind}] ${i.msg}`) : ['lint clean ✓']
        if (fixed) lines.push(core.formatRelinkReport(fixed))
        lines.push(`\nsummary: ${JSON.stringify(l.summary)}`)
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_ingest ────────────────────────────
  add(
    'wiki_ingest',
    tr(
      '登记外部源文件、目录或 http(s) URL：保存不可变原件、抽取文本缓存（按内容哈希 + 抽取器版本跳过未变内容），生成带编译指引的 type: Reference 来源页。下一步由宿主 agent 用 wiki_create 生成 status: draft、带 sources 与脚注的候选概念；人工确认后带 confirmed: true。',
      'Register an external source file, directory, or http(s) URL: store an immutable raw copy, extract text into a cache (content hash + extractor version skip unchanged input), and create a type: Reference source page with compilation guidance. Next, the host agent uses wiki_create for status: draft candidates with sources and footnotes; after human confirmation use confirmed: true.',
    ),
    {
      type: 'object',
      properties: {
        source: { type: 'string', description: tr('本地文件路径、目录路径或 http(s) URL', 'Local file path, directory path, or http(s) URL') },
        ref_dir: { type: 'string', description: tr('登记目录（缺省 references）', 'Reference directory (default references)') },
        allow_private: { type: 'boolean', description: tr('true=允许本机/内网 URL（默认拒绝私网/环回/保留地址；仅在可信场景使用）', 'true = allow local/intranet URLs (private/loopback/reserved addresses are blocked by default; use only in trusted settings)') },
      },
      required: ['source'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const r = await core.ingestSource(dataDir, { source: args.source, refDir: args.ref_dir, allowPrivate: args.allow_private === true }, { producer, version })
        return { text: core.formatIngestReport(r) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_deprecate ────────────────────────────
  add(
    'wiki_deprecate',
    tr(
      '目录级批量停用：把某目录（含子目录）下全部概念标 status: deprecated（数据零删除，可恢复）。',
      'Directory-level deprecation: mark all concepts in a directory (including subdirectories) status: deprecated (no data deleted; reversible).',
    ),
    {
      type: 'object',
      properties: { path: { type: 'string', description: tr('目录（bundle 相对，如 tables；空=全库）', 'Directory (bundle-relative, e.g. tables; empty = entire bundle)') } },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '').replace(/^\/+|\/+$/g, '')
        const r = await core.deprecateDir(dataDir, dir)
        return { text: tr(`已停用 ${r.deprecated}/${r.total} 个概念`, `Deprecated ${r.deprecated}/${r.total} ${r.total === 1 ? 'concept' : 'concepts'}`) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_migrate ────────────────────────────
  add(
    'wiki_migrate',
    tr(
      '把当前知识库迁移到 OKF v0.3：升级根 index.md 的 okf_version（保留 title/description/license 等既有元数据）、把按文件目录解析不到但按 bundle 根可解析的裸路径改成 / 开头、移除 log.md frontmatter，并报告信任层级降级。默认干跑；apply: true 才落盘，落盘后自动校验。',
      'Migrate the current knowledge base to OKF v0.3: upgrade okf_version in root index.md (keeping title/description/license and other metadata), rewrite bare paths that resolve only from the bundle root to /-prefixed paths, remove log.md frontmatter, and report trust tier downgrades. Dry run by default; apply: true writes changes and validates.',
    ),
    {
      type: 'object',
      properties: {
        apply: { type: 'boolean', description: tr('true=落盘（默认干跑，只返回将改写的清单）', 'true = write changes (default is a dry run that lists pending rewrites)') },
      },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const r = await core.migrateBundle(dataDir, { apply: args.apply === true })
        if (args.apply === true && r.ok) invalidateCaches()
        return { text: core.formatMigrateReport(r) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_rules ────────────────────────────
  add(
    'wiki_rules',
    tr(
      `${whenToUse()}\n查看某目录生效的规则：APPEND_SYSTEM_PROMPT.md（行为规则，= 连接时经 instructions 下发的内容）+ AGENTS.md（门控/写入规则，向上遍历取最近、子覆盖父）。不带 path 时返回本 bundle 全部 APPEND + 根 AGENTS.md。写入前先看它确认门控。`,
      `${whenToUse()}\nView the effective rules for a directory: APPEND_SYSTEM_PROMPT.md (behavioral rules = what is delivered via instructions at connect time) + AGENTS.md (gate/write rules, resolved upward to the nearest and overridden by children). With no path, returns all APPENDs in this bundle + the root AGENTS.md. Check it before writing to confirm the gate.`,
    ),
    {
      type: 'object',
      properties: { path: { type: 'string', description: tr('目录（bundle 相对，空=根；不传则返回全部 APPEND）', 'Directory (bundle-relative; empty = root; omit to return all APPENDs)') } },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '')
        const text = dir
          ? core.formatRuleContext(await core.ruleContextFor(dataDir, dir))
          : core.formatRuleContext(
              { dir: '', appends: await core.collectInjectPrompts(dataDir), rules: await core.resolveRules(dataDir, '') },
              { title: tr(
                '【本 bundle 全部规则】（APPEND 为行为规则，= 连接时经 instructions 下发的全文）',
                '[All rules in this bundle] (APPEND files are behavioral rules = full text delivered via instructions at connect time)',
              ) },
            )
        return { text: (text || (dir
          ? tr(`（${dir} 无生效规则）`, `(no effective rules for ${dir})`)
          : tr('（无规则：既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md）', '(no rules: neither APPEND_SYSTEM_PROMPT.md nor AGENTS.md exists)'))).slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_dirs ────────────────────────────
  add(
    'wiki_dirs',
    [
      tr('查看全部 wiki 目录分支（命名 bundle）与当前激活项。', 'List all wiki directory branches (named bundles) and the currently active one.'),
      tr(
        'bundle 来源：注册表 ~/.agents/wiki-registry.json ∪ 宿主配置 dataDirs / WIKI_BUNDLES（同名宿主配置优先）；隐式 default = dataDir 兜底。',
        'Bundle sources: registry ~/.agents/wiki-registry.json ∪ host config dataDirs / WIKI_BUNDLES (host config wins on duplicate names); implicit default = dataDir fallback.',
      ),
      tr(
        '注册新目录：编辑注册表或宿主配置；切换用 wiki_use。详见 wiki_help bundle。',
        'Register a new directory: edit the registry or host config; switch with wiki_use. See wiki_help bundle.',
      ),
    ],
    { type: 'object', properties: {} },
    async () => {
      try {
        const rows = await core.listBundles(config)
        const active = await globalActive()
        const lines = rows.map((r) => {
          const m = r.active ? tr('  ← 全局默认', '  ← global default') : ''
          return `[${r.name}] ${r.path}${m}`
        })
        lines.push('', tr(`当前生效目录：${active.path}`, `Active directory: ${active.path}`))
        lines.push('', tr(
          '切换：wiki_use <name>；注册新目录：~/.agents/wiki-registry.json（详见 wiki_help bundle）。',
          'Switch: wiki_use <name>; register a new directory: ~/.agents/wiki-registry.json (see wiki_help bundle).',
        ))
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_use ────────────────────────────
  add(
    'wiki_use',
    [
      tr('切换当前 wiki 目录分支（全局默认）。name = bundle 名（wiki_dirs 查看）或 default。', 'Switch the current wiki directory branch (global default). name = bundle name (see wiki_dirs) or default.'),
      tr('写注册表 active，影响所有形态与新会话。', 'Writes active to the registry; affects all forms and new sessions.'),
    ],
    {
      type: 'object',
      properties: {
        name: { type: 'string', description: tr('bundle 名（wiki_dirs 查看）或 default', 'Bundle name (see wiki_dirs) or default') },
      },
      required: ['name'],
    },
    async (args = {}) => {
      try {
        const resolved = await core.resolveBundleRoot(config, { name: String(args.name) })
        await core.writeRegistryActive(resolved.name)
        invalidateCaches()
        const lines = [
          tr(`已切换到 ${resolved.name} → ${resolved.path}`, `Switched to ${resolved.name} → ${resolved.path}`),
          tr('（已设为全局默认，影响所有形态与新会话）', '(set as the global default; affects all forms and new sessions)'),
        ]
        // MCP 的 instructions 只在连接时下发一次：把新库的规则随本次结果送达
        try {
          lines.push('', await buildContextText({ core, active: resolved, maxChars: limits.maxContextChars }))
        } catch {
          // 规则读取失败不影响切换本身
        }
        return { text: lines.join('\n') }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_help ────────────────────────────
  add(
    'wiki_help',
    tr(
      '查 llm-wiki 机制文档：保留文件一览 / 怎么写目录 AGENTS.md / 怎么写 APPEND_SYSTEM_PROMPT.md（分类行为注入）/ OKF frontmatter 速查 / 门控判定逻辑 / 在线同步（Git 远端）。想给某分类加行为规则或门控时先查它。',
      'Look up llm-wiki mechanics documentation: reserved files / how to write directory AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md (category behavior injection) / OKF frontmatter cheat sheet / gate logic / online sync (Git remote). Check it before adding behavior rules or gates to a category.',
    ),
    {
      type: 'object',
      properties: { topic: { type: 'string', description: tr('主题：quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt（缺省 quickstart）', 'Topic: quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt (default quickstart)') } },
    },
    async (args = {}) => {
      try {
        return { text: core.getHelp(args.topic).slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_sync ────────────────────────────
  add(
    'wiki_sync',
    [
      tr('在线知识库同步（多台机器/多人/多个 agent 读写同一份 bundle）：本地目录 bundle 走 Git 远端。', 'Online knowledge base sync (multiple machines / people / agents read and write the same bundle): local directory bundles use a Git remote.'),
      tr(
        'status 看远端/分支/ahead-behind/脏文件/冲突；sync 提交+拉取合并+推送；pull 只拉；push 只推；init 挂远端并首推；clone 克隆远端。',
        'status shows remote/branch/ahead-behind/dirty files/conflicts; sync commits + fetches/merges + pushes; pull only pulls; push only pushes; init attaches a remote and pushes the first time; clone clones a remote.',
      ),
      tr(
        '冲突策略：index.md 本地重生成、log.md 取并集 → 永不阻塞；概念/AGENTS.md 两侧都改会停止同步并报清单，绝不 force/覆盖。',
        'Conflict strategy: index.md is regenerated locally and log.md is merged as a union → never blocks; if concepts/AGENTS.md changed on both sides, sync stops and reports the list, never forcing or overwriting.',
      ),
      tr('凭证与认证交给 git。详见 wiki_help sync。', 'Credentials and authentication are left to git. See wiki_help sync.'),
    ],
    {
      type: 'object',
      properties: {
        action: { type: 'string', description: tr('status=只读 | sync=双向同步 | pull=只拉 | push=只推 | init=初始化（git 远端） | clone=克隆 git 远端', 'status=read-only | sync=two-way sync | pull=pull only | push=push only | init=initialize (Git remote) | clone=clone Git remote'), enum: ['status', 'sync', 'pull', 'push', 'init', 'clone'] },
        message: { type: 'string', description: tr('git sync 时的提交信息（缺省自动生成）', 'Commit message for git sync (auto-generated if omitted)') },
        bundle: { type: 'string', description: tr('目标命名 bundle（缺省=当前生效目录）', 'Target named bundle (default = currently active directory)') },
        remote: { type: 'string', description: tr('init：远端 URL', 'init: remote URL') },
        url: { type: 'string', description: tr('clone：远端 URL', 'clone: remote URL') },
        dir: { type: 'string', description: tr('clone：本地目标目录（须不存在或为空）', 'clone: local target directory (must not exist or must be empty)') },
        name: { type: 'string', description: tr('init/clone：同时注册为命名 bundle（各形态共享注册表）', 'init/clone: also register as a named bundle (shared registry across forms)') },
        use: { type: 'boolean', description: tr('init/clone：注册后设为全局默认分支', 'init/clone: set as global default after registering') },
        branch: { type: 'string', description: tr('init：初始分支名（缺省 main）', 'init: initial branch name (default main)') },
      },
      required: ['action'],
    },
    async (args = {}) => {
      try {
        const action = String(args.action || '')

        if (action === 'clone') {
          if (!args.url || !args.dir) return { text: tr('clone 需要 url 与 dir 参数。', 'clone requires url and dir.') }
          const r = await core.gitClone(String(args.url), String(args.dir), { name: args.name, use: args.use === true })
          if (r.ok) invalidateCaches()
          return { text: formatGitResult(action, r) }
        }

        const active = args.bundle
          ? await core.resolveBundleRoot(config, { name: String(args.bundle) })
          : await resolveActive()

        if (action === 'status') {
          return { text: formatGitResult('status', await core.gitStatus(active.path)) }
        }
        if (action === 'sync' || action === 'push' || action === 'pull') {
          const r = await core.gitSync(active.path, { message: args.message, push: action !== 'pull' })
          invalidateCaches()
          return { text: formatGitResult(action, { ...r, bundle: active }) }
        }
        if (action === 'init') {
          const r = await core.gitInit(active.path, { remote: args.remote, branch: args.branch, name: args.name, use: args.use === true })
          invalidateCaches()
          return { text: formatGitResult('init', { ...r, bundle: active }) }
        }
        return { text: tr(
          `未知 action「${args.action}」：可用 status | sync | pull | push | init | clone。`,
          `Unknown action "${args.action}": use status | sync | pull | push | init | clone.`,
        ) }
      } catch (e) { return strErr(e) }
    },
  )

  return {
    tools,
    state: {
      resolveActive,
      globalActive,
      invalidateCaches,
      limits,
    },
  }
}
