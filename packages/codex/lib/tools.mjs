/**
 * tools.mjs —— MCP 形态的 14 个 wiki_* 工具（与 dsh 插件同名同参同输出）。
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
const WHEN_TO_USE =
  '【何时用】要引用既有事实或结构、要遵守既有约定或口径、动手前有既有做法与红线、出现对不上或不一致要排查，或用户提到「按我们的规定」「上次那个坑」时 —— 必须先调用本工具查库，不要凭记忆回答。'

/**
 * `-> <路径>` 的用法说明（概念行尾那段的含义），**与 DSH 形态逐字一致**。
 *
 * MCP 形态没有保证注入通道，工具 description 是唯一能告知模型的地方；而这条约定此前
 * 只写在代码注释里，模型看不到 → 拿到绝对路径也可能不知道怎么用（尖括号常被丢掉，
 * 含空格的路径随即被 CommonMark 截断成死链）。parity.test.mjs 会逐字节对拍 DSH，
 * 所以这段文案必须与 `packages/dsh/wiki.mjs` 保持同一份（改一处必须同步另一处）。
 */
const REF_NOTE_TAIL =
  '的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。'

function strErr(e) {
  return { text: `错误：${e && e.message ? e.message : String(e)}` }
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
  lines.push(`\n共 ${total} 个概念。`)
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
 * 尖括号必加：真实 bundle 路径含空格（iCloud「Mobile Documents」），不加会被 CommonMark 截断。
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
    text: `该写入需用户确认（AGENTS.md 门控规则：${reason || '内容需 human 确认'}）。请先向用户展示拟改动内容并获得明确同意，同意后以 confirmed: true 重新调用（写入将带 verified: {by: human:<user>}）。`,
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
      WHEN_TO_USE,
      '列出 llm-wiki 知识库（OKF v0.2 bundle）的目录概览（目录 → 概念数 + 类型分布 + 少量示例）。',
      '【硬要求】做任何知识相关工作的第一步，必须先调用本工具看全貌，再决定下一步。',
      '本工具只给目录概览，不给全部条目：取具体内容用 wiki_search，已知 id 用 wiki_get。',
    ],
    {
      type: 'object',
      properties: {
        type: { type: 'string', description: '按 type 过滤（如 Table / Attested Computation / Pitfall）' },
        status: { type: 'string', description: '按 status 过滤（draft/stable/deprecated）' },
      },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const tree = await core.listBundle(dataDir, { type: args.type, status: args.status })
        if (!tree.length) return { text: '（知识库为空或过滤后无概念）' }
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
      WHEN_TO_USE,
      '搜索 llm-wiki 知识库：匹配 frontmatter（type/title/description/tags）+ 正文；支持词元拆分与量词后缀兜底；强匹配标 ★ 排前。',
      '支持 type 与 tag 过滤。未命中会提示用 wiki_list / wiki_lint。',
      `结果行尾${REF_NOTE_TAIL}`,
    ],
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词（可空格分隔多词，任一词命中即命中）' },
        type: { type: 'string', description: '限定 type' },
        tag: { type: 'string', description: '限定标签（tags 精确包含）' },
        limit: { type: 'number', description: '最多返回条数（默认 20）' },
      },
      required: ['query'],
    },
    async (args = {}) => {
      try {
        const q = String(args.query || '').trim()
        if (!q) return { text: 'query 不能为空' }
        const dataDir = (await resolveActive()).path
        const graph = await core.buildGraph(dataDir)
        const res = core.searchGraph(graph, q, { type: args.type, tag: args.tag, limit: Number(args.limit) || 20 })
        if (!res.length) return { text: '无匹配。若你正在用的知识确实不在库中，这是主动记录信号——用 wiki_create 建概念（探查类事实可直接记；口径/约定类先向用户展示确认）。也可 wiki_list 看全貌或 wiki_lint 看缺失清单。' }
        const lines = res.map((r) => `${ref(dataDir, r, { typePrefix: r.strong ? '★' : '' })}\n    ${r.description || ''}`)
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_get ────────────────────────────
  add(
    'wiki_get',
    `${WHEN_TO_USE}\n读取单个概念完整正文（id 或 title）。自动附 backlinks：引用它的概念（坑点/口径等），无需额外字段。\n标题行与 backlinks 行尾${REF_NOTE_TAIL}`,
    {
      type: 'object',
      properties: { id: { type: 'string', description: 'Concept ID（如 tables/orders）或 title' } },
      required: ['id'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const got = await core.getConcept(dataDir, args.id)
        if (!got) return { text: `未找到: ${args.id}。若这是你工作中真实存在的概念，可用 wiki_create 主动补录（探查类事实可直接记）。或 wiki_list 看全貌。` }
        if (got.ambiguous) return { text: `标题「${args.id}」有多个候选: ${got.candidates.join(', ')}。请用完整 id。` }
        const lines = [
          `${ref(dataDir, got, { typePrefix: '# ' })}`,
          `type: ${got.type}${got.meta.status ? ` | status: ${got.meta.status}` : ''}${got.meta.runtime ? ` | runtime: ${got.meta.runtime}` : ''}`,
          '',
          got.desc || '',
          '',
          `--- backlinks (${got.backlinks.length}) ---`,
          ...(got.backlinks.length ? got.backlinks.map((b) => `  ${ref(dataDir, b)}`) : ['  （无入链）']),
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
      '新增概念到 llm-wiki 知识库（纯 OKF frontmatter：type 必填 + title/description/tags/…）。',
      '完整字段说明查 wiki help frontmatter：sources（来源，{id,resource,…}，正文用[^id]引用）/ stale_after（绝对过期时刻 ISO8601）/ status 按需手写；generated 与 verified 由 confirmed 自动维护，一般不用手写。',
      '写入门控：是否需要用户确认，完全由目标目录 AGENTS.md 的「## 门控」声明决定（该声明列出需 human 确认的 type；未声明则全部自动记录）。各分类可自行定义；confirmed: true 调用带 human verified。',
      '写入后自动维护 log.md 与 index.md。',
    ],
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Concept ID（bundle 相对路径，不含 .md，如 tables/orders 或 术语表/发布流程）' },
        type: { type: 'string', description: 'OKF type，必填（Table / Attested Computation / Pitfall / Reference / Metric / Playbook…）' },
        title: { type: 'string', description: '显示名，缺省用文件名' },
        description: { type: 'string', description: '一句话摘要' },
        body: { type: 'string', description: 'markdown 正文（# Schema / # Computation / # Gotchas…）' },
        tags: { type: 'string', description: '逗号分隔标签' },
        status: { type: 'string', description: 'draft/stable/deprecated' },
        confirmed: { type: 'boolean', description: 'true=用户已确认（写入带 human verified）' },
        user: { type: 'string', description: '确认人标识，形如 zhang3' },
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
          return needConfirmed(gate.via ? `目录规则 ${gate.via} 要求 ${args.type} 类写入需 human 确认` : `${args.type} 类写入需 human 确认`)
        }
        const created = await core.createConcept(dataDir, {
          id: args.path,
          type: args.type,
          title: args.title,
          description: args.description,
          body: args.body,
          tags: args.tags ? args.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          status: args.status,
          opts: {
            confirmed: args.confirmed === true,
            user: args.user || 'human:unknown',
            producer,
            version,
          },
        })
        return { text: `已创建 ${created.id}${absSuffix(core, dataDir, created.id)}${core.formatLinkReport(created.linkReport)}` }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_update ────────────────────────────
  add(
    'wiki_update',
    '更新已有概念：只更新传入字段；trust 自动刷新；confirmed 追加 human verified。',
    {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Concept ID' },
        title: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' },
        type: { type: 'string' }, status: { type: 'string' }, tags: { type: 'string' },
        confirmed: { type: 'boolean', description: 'true=用户已确认' },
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
          tags: args.tags ? args.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          opts: { confirmed: args.confirmed === true, user: args.user || 'human:unknown', producer, version },
        }
        const updated = await core.updateConcept(dataDir, args.id, patch)
        return { text: `已更新 ${args.id}${absSuffix(core, dataDir, args.id)}${core.formatLinkReport(updated.linkReport)}` }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_validate ────────────────────────────
  add(
    'wiki_validate',
    '校验知识库是否 OKF v0.2 合规（每个非保留 .md 有 frontmatter + 非空 type；保留文件结构）。缺可选字段/断链不判失败。',
    { type: 'object', properties: {} },
    async () => {
      try {
        const dataDir = (await resolveActive()).path
        const v = await core.validateBundle(dataDir)
        const lines = [v.ok ? 'OKF v0.2 合规 ✓' : '不合规：']
        for (const e of v.errors) lines.push('ERROR ' + e)
        for (const w of v.warnings) lines.push('warn ' + w)
        return { text: lines.join('\n') }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_lint ────────────────────────────
  add(
    'wiki_lint',
    '知识库体检：断链（提及但无目标，=未写入知识）、模糊链接（路径已失效/靠短名命中，fix 可改写）、孤儿页、过期（stale_after）、缺 index、缺 description、重复标题。',
    {
      type: 'object',
      properties: {
        fix: { type: 'boolean', description: 'true=顺带改写模糊链接（默认只返回将改写的清单）' },
        apply: { type: 'boolean', description: '配合 fix：true 才真正落盘，缺省干跑' },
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
    '登记外部源文件进知识库（copy 不改源，生成 type: Reference 来源概念页），供后续提炼写入。',
    {
      type: 'object',
      properties: {
        source: { type: 'string', description: '外部源文件绝对路径' },
        ref_dir: { type: 'string', description: '登记目录（缺省 references）' },
      },
      required: ['source'],
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const r = await core.ingestSource(dataDir, { source: args.source, refDir: args.ref_dir }, { producer, version })
        return { text: `ingested → ${r.refPath}${r.existed ? ' (existed)' : ''}; 来源概念 ${r.sourceConceptId}` }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_deprecate ────────────────────────────
  add(
    'wiki_deprecate',
    '目录级批量停用：把某目录（含子目录）下全部概念标 status: deprecated（数据零删除，可恢复）。',
    {
      type: 'object',
      properties: { path: { type: 'string', description: '目录（bundle 相对，如 tables；空=全库）' } },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '').replace(/^\/+|\/+$/g, '')
        const r = await core.deprecateDir(dataDir, dir)
        return { text: `已停用 ${r.deprecated}/${r.total} 个概念` }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_rules ────────────────────────────
  add(
    'wiki_rules',
    `${WHEN_TO_USE}\n查看某目录生效的规则：APPEND_SYSTEM_PROMPT.md（行为规则，= 连接时经 instructions 下发的内容）+ AGENTS.md（门控/写入规则，向上遍历取最近、子覆盖父）。不带 path 时返回本 bundle 全部 APPEND + 根 AGENTS.md。写入前先看它确认门控。`,
    {
      type: 'object',
      properties: { path: { type: 'string', description: '目录（bundle 相对，空=根；不传则返回全部 APPEND）' } },
    },
    async (args = {}) => {
      try {
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '')
        const text = dir
          ? core.formatRuleContext(await core.ruleContextFor(dataDir, dir))
          : core.formatRuleContext(
              { dir: '', appends: await core.collectInjectPrompts(dataDir), rules: await core.resolveRules(dataDir, '') },
              { title: '【本 bundle 全部规则】（APPEND 为行为规则，= 连接时经 instructions 下发的全文）' },
            )
        return { text: (text || (dir ? `（${dir} 无生效规则）` : '（无规则：既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md）')).slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_dirs ────────────────────────────
  add(
    'wiki_dirs',
    [
      '查看全部 wiki 目录分支（命名 bundle）与当前激活项。',
      'bundle 来源：注册表 ~/.agents/wiki-registry.json ∪ 宿主配置 dataDirs / WIKI_BUNDLES（同名宿主配置优先）；隐式 default = dataDir 兜底。',
      '注册新目录：编辑注册表或宿主配置；切换用 wiki_use。详见 wiki_help bundle。',
    ],
    { type: 'object', properties: {} },
    async () => {
      try {
        const rows = await core.listBundles(config)
        const active = await globalActive()
        const lines = rows.map((r) => {
          const m = r.active ? '  ← 全局默认' : ''
          return `[${r.name}] ${r.path}${m}`
        })
        lines.push('', `当前生效目录：${active.path}`)
        lines.push('', '切换：wiki_use <name>；注册新目录：~/.agents/wiki-registry.json（详见 wiki_help bundle）。')
        return { text: lines.join('\n').slice(0, limits.maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  )

  // ──────────────────────────── wiki_use ────────────────────────────
  add(
    'wiki_use',
    [
      '切换当前 wiki 目录分支（全局默认）。name = bundle 名（wiki_dirs 查看）或 default。',
      '写注册表 active，影响所有形态与新会话。',
    ],
    {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'bundle 名（wiki_dirs 查看）或 default' },
      },
      required: ['name'],
    },
    async (args = {}) => {
      try {
        const resolved = await core.resolveBundleRoot(config, { name: String(args.name) })
        await core.writeRegistryActive(resolved.name)
        invalidateCaches()
        const lines = [`已切换到 ${resolved.name} → ${resolved.path}`, '（已设为全局默认，影响所有形态与新会话）']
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
    '查 llm-wiki 机制文档：保留文件一览 / 怎么写目录 AGENTS.md / 怎么写 APPEND_SYSTEM_PROMPT.md（分类行为注入）/ OKF frontmatter 速查 / 门控判定逻辑 / 在线同步（Git 远端）。想给某分类加行为规则或门控时先查它。',
    {
      type: 'object',
      properties: { topic: { type: 'string', description: '主题：quickstart | files | agents | append | frontmatter | gate | bundle | sync（缺省 quickstart）' } },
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
      '在线知识库同步（多台机器/多人/多个 agent 读写同一份 bundle）：本地目录 bundle 走 Git 远端。',
      'status 看远端/分支/ahead-behind/脏文件/冲突；sync 提交+拉取合并+推送；pull 只拉；push 只推；init 挂远端并首推；clone 克隆远端。',
      '冲突策略：index.md 本地重生成、log.md 取并集 → 永不阻塞；概念/AGENTS.md 两侧都改会停止同步并报清单，绝不 force/覆盖。',
      '凭证与认证交给 git。详见 wiki_help sync。',
    ],
    {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'status=只读 | sync=双向同步 | pull=只拉 | push=只推 | init=初始化（git 远端） | clone=克隆 git 远端', enum: ['status', 'sync', 'pull', 'push', 'init', 'clone'] },
        message: { type: 'string', description: 'git sync 时的提交信息（缺省自动生成）' },
        bundle: { type: 'string', description: '目标命名 bundle（缺省=当前生效目录）' },
        remote: { type: 'string', description: 'init：远端 URL' },
        url: { type: 'string', description: 'clone：远端 URL' },
        dir: { type: 'string', description: 'clone：本地目标目录（须不存在或为空）' },
        name: { type: 'string', description: 'init/clone：同时注册为命名 bundle（各形态共享注册表）' },
        use: { type: 'boolean', description: 'init/clone：注册后设为全局默认分支' },
        branch: { type: 'string', description: 'init：初始分支名（缺省 main）' },
      },
      required: ['action'],
    },
    async (args = {}) => {
      try {
        const action = String(args.action || '')

        if (action === 'clone') {
          if (!args.url || !args.dir) return { text: 'clone 需要 url 与 dir 参数。' }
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
        return { text: `未知 action「${args.action}」：可用 status | sync | pull | push | init | clone。` }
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
