/**
 * dsh-wiki —— DSH 宿主插件（llm-wiki 通用知识库，纯 OKF v0.3）。
 *
 * 复用 @sidleo3/llm-wiki-core（packages/core）的全部逻辑；本文件只做宿主适配：
 * - 描述层注入（system-prompt/assemble 瀑布，可选宿主优化）
 * - 注册 15 个通用 wiki_* 工具，工作区服务可用时注册 wiki_local
 * - 写入门控：读 AGENTS.md 规则后由 agent 交互确认（无代码强制弹窗）
 *
 * 注入分两层（前缀缓存决定，勿混）：
 * - 恒定层：工具引导 section（order 62），模块级常量，任何会话/分支/用户逐字节相同；
 *   system prompt 渲染不变 → DSH 的 SystemPromptProjection 恒为 no-op（不追加、不改写）。
 * - 会话层：当前 bundle/目录清单/APPEND_SYSTEM_PROMPT 规则 → runtime context 快照，
 *   由宿主追加在会话尾部，只在内容真变化时产生新消息；绝不放 system prompt——
 *   否则最小代价是「追加一整份完整 prompt」，在请求序列边界（如 goal round）是「整段前缀作废」。
 *   因此计数（共 N 个概念 / N concepts）不进注入：它是每次写入都变的高频 churn 源，
 *   清单归 wiki_list / wiki_dirs。
 *
 * 数据目录默认 ~/.agents/wiki（os.homedir() 计算，可经 profile 补丁 config
 * dataDir 覆盖）。多目录：config.dataDirs 声明命名 bundle（与注册表
 * ~/.agents/wiki-registry.json 合并，同名 config 优先）；wiki_use 直接写注册表的全局默认。
 *
 * 图形化配置（设置 → llm-wiki 知识库；侧栏「插件」→ 本 bundle 页面）：
 * - 注册 /api/dsh-wiki/* 只读/写路由（webServer 可选接入）：命名 bundle 管理、
 *   在线同步（core git）、体检（validate/lint/index）；
 *   运行参数（dataDir/注入 section/上限/缓存 TTL）是部署级配置，只读 profile 的 cordis.patch.yml。
 * - 页面本体在浏览器半 lib/client.js（src/client/index.ts 构建，见 tsdown.config.ts），
 *   注册进 DSH 0.1.7 的两个 slot：settings.section（设置里的独立区块）与
 *   plugins.bundle.config（侧栏「插件」→ bundle 页面，key = 包名）。
 *
 * 在线同步：本地目录 bundle 用 core git.mjs（Git 远端）；agent 侧入口 wiki_sync。
 */

import { readFile, readdir, stat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as vendorLocalWiki from './vendor-core/lib/local-wiki.mjs'
import { t, setLocale, normalizeLocale, getLocale } from './vendor-core/lib/i18n.mjs'

export const name = 'wiki-registry'
export const inject = ['systemPrompt', 'tools']

/** 插件版本（写入门控的 producer 版本、配置页状态展示共用）。 */
const PLUGIN_VERSION = '0.11.1'

// core 加载：优先同包 vendor-core（自包含安装），回退本仓库 packages/core（开发态）
const __dirname = dirname(fileURLToPath(import.meta.url))
let core
async function loadCore() {
  if (core) return core
  const vendor = join(__dirname, 'vendor-core', 'index.mjs')
  try {
    await import('node:fs/promises').then((fs) => fs.access(vendor))
    core = await import(pathToFileURL(vendor).href + '?t=' + Date.now())
  } catch {
    const dev = join(__dirname, '..', 'core', 'index.mjs')
    try {
      await import('node:fs/promises').then((fs) => fs.access(dev))
      core = await import(pathToFileURL(dev).href + '?t=' + Date.now())
    } catch {
      throw new Error(t(
        'llm-wiki-core 未找到：请运行 packages/dsh/scripts/sync-vendor.mjs 同步 vendor-core',
        'llm-wiki-core not found: run packages/dsh/scripts/sync-vendor.mjs to sync vendor-core',
      ))
    }
  }
  return core
}

/** wiki_local 工具定义按当前语言生成；旧 vendor-core 缺 buildLocalWikiTool 时回退常量。 */
function buildLocalWikiToolNow() {
  return typeof vendorLocalWiki.buildLocalWikiTool === 'function'
    ? vendorLocalWiki.buildLocalWikiTool()
    : vendorLocalWiki.LOCAL_WIKI_TOOL
}

/**
 * 回执里的概念引用：`id  ->  </abs/path.md>`（无 root / 不可链接时退回裸 id，不抛错）。
 * id 仍是概念身份，绝对路径只作展示，供模型贴链接时被宿主正确解析。
 */
async function withAbsRef(root, id) {
  try {
    const c = await loadCore()
    const target = c.conceptLinkTarget(root, id)
    return target ? `${id}  ->  ${target}` : id
  } catch {
    return String(id)
  }
}

const DEFAULTS = {
  dataDir: join(homedir(), '.agents', 'wiki'),
  sectionName: 'wiki-registry',
  sectionOrder: 62,
  maxSectionChars: 6000,
  contextOrder: 130,
  maxContextChars: 12000,
  maxGetChars: 40000,
  cacheTtlMs: 30000,
}

/** 会话层 runtime context 的稳定名（第一方约定 `ns:name`，见 sandbox:policy / subagent:delegation）。 */
const CONTEXT_NAME = 'wiki-registry:bundle'
const WORKSPACE_CONTEXT_NAME = 'wiki-registry:workspace'

/**
 * 恒定层正文：同一语言下所有会话、所有 bundle 分支、所有用户逐字节相同。
 * 【不变量】禁止加入任何会话/机器可变值（路径、计数、时间戳、bundle 名、版本号）——
 * 一个字节的差异就会让整个 system prompt 前缀失去复用。
 * 语言是可变量：每次 assemble 按当前 getLocale() 取对应语言版本。
 */
function buildSectionText() {
  return [
    t('## 通用知识库（llm-wiki · OKF v0.3）', '## Common knowledge base (llm-wiki · OKF v0.3)'),
    t(
      '> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。',
      '> Stores knowledge you will use repeatedly: facts and structures, conventions and definitions, processes and standards, experience and pitfalls. Directories are freely layered (each bundle defines its own types), and concepts cross-reference one another with real links.',
    ),
    t(
      '> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。',
      '> 【Hard requirement】Whenever a task involves knowledge retrieval or writing, start by calling `wiki_list` to see the full picture (progressive disclosure), then decide the next step — do not search or write from memory.',
    ),
    t(
      '> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查、或用户说「按我们的规定」「上次那个坑」时——先查库再回答。',
      '> 【When you must consult the knowledge base】When you need to cite existing facts or structures (fields, interfaces, lists, glossaries), follow established conventions or definitions (algorithms, naming, processes, permissions), respect existing practices or red lines before acting, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — consult the knowledge base before answering.',
    ),
    t('- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）', '- Step 1 wiki_list — directory tree + concept index (type/title/id)'),
    t('- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）', '- Step 2 wiki_search — keyword search (matches frontmatter + body)'),
    t(
      '- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）',
      '- Step 3 wiki_get — read one concept in full (automatically includes backlinks: pitfalls and concepts that reference it)',
    ),
    t(
      '- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）',
      '- wiki_create / wiki_update — write (the gate reads the directory AGENTS.md rules; confirmed writes carry human verified)',
    ),
    t(
      '- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）',
      '- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links, orphans, stale pages, missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)',
    ),
    t(
      '- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）',
      '- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)',
    ),
    t(
      '- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）',
      '- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes active to the registry; affects all forms and new sessions)',
    ),
    t(
      '- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。',
      '- wiki_sync — online knowledge base sync (Git remote, status/sync/pull/push/init/clone): commit + fetch/merge + push; on conflicts, stop and report the list, never force or overwrite. See wiki_help sync.',
    ),
    t(
      '- 图形化配置：设置 → llm-wiki 知识库（或侧栏「插件」→ @sidleo3/dsh-wiki 页面）——命名目录管理 / 在线同步 / 体检与索引；运行参数属部署级，改 profile 的 cordis.patch.yml。',
      '- Graphical configuration: Settings → llm-wiki knowledge base (or the sidebar Plugins → @sidleo3/dsh-wiki page) — named bundle management / online sync / health check and index; runtime parameters are deployment-level, edit cordis.patch.yml in the profile.',
    ),
    t(
      '- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。',
      '- wiki_help — read mechanics docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules to a category, create APPEND_SYSTEM_PROMPT.md in that directory (its body is appended to the system prompt); to define a write gate, add a `## 门控` section to that directory’s AGENTS.md. Run wiki help for details.',
    ),
  ].join('\n')
}

function listVal(v) {
  if (v === undefined || v === null || v === '') return []
  return String(v).split(/\s*,\s*/).filter(Boolean)
}

function parseArgs(args) {
  return {
    type: args?.type,
    tag: args?.tag,
    status: args?.status,
    query: args?.query,
    id: args?.id,
    path: args?.path,
    title: args?.title,
    description: args?.description,
    body: args?.body,
    tags: listVal(args?.tags),
    user_approved: args?.user_approved === true,
    confirmed: args?.confirmed === true,
  }
}

/** 工具统一输出为文本。 */
function textOutput() {
  return {
    schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
    render: (_a, v) => [{ type: 'text', text: v.text }],
  }
}

function strErr(e) {
  return { text: t(`错误：${e && e.message ? e.message : String(e)}`, `Error: ${e && e.message ? e.message : String(e)}`) }
}

// ──────────────────────────── 配置页支撑（宿主半）────────────────────────────

/** bundle 名（注册表 key）合法性与保留名。 */
function validateBundleName(name) {
  const n = String(name || '').trim()
  if (!n) return t('名称不能为空', 'Name must not be empty')
  if (n === 'default') return t('「default」是兜底入口名，不能注册', '“default” is the fallback entry name and cannot be registered')
  if (/[\\/]/.test(n)) return t('名称不能含路径分隔符', 'Name must not contain path separators')
  if (n.length > 64) return t('名称过长（≤64 字符）', 'Name is too long (≤64 characters)')
  return null
}

/** 目录探查：存在？是目录？像不像 bundle（有 .md 或子目录）？ */
async function probeBundlePath(path) {
  try {
    const st = await stat(path)
    if (!st.isDirectory()) return { exists: true, isDir: false, isBundle: false }
    const entries = await readdir(path, { withFileTypes: true })
    const isBundle = entries.some((e) => e.isFile() && e.name.endsWith('.md')) || entries.some((e) => e.isDirectory() && !e.name.startsWith('.'))
    return { exists: true, isDir: true, isBundle }
  } catch {
    return { exists: false, isDir: false, isBundle: false }
  }
}

async function readJsonBody(req) {
  const chunks = []
  await new Promise((resolve, reject) => {
    if (typeof req.on !== 'function') return resolve()
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))))
    req.on('end', resolve)
    req.on('error', reject)
  })
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(t('请求体不是合法 JSON', 'Request body is not valid JSON'))
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(t('请求体必须是 JSON 对象', 'Request body must be a JSON object'))
  }
  return parsed
}

function jsonResponse(res, body, code = 200) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/** git 结果文本化（wiki_sync 工具与诊断共用）。 */
function formatGitResult(action, r) {
  const lines = []
  if (action === 'status') {
    if (!r.ok) return t(
      `同步状态：不可用\n- ${r.error}${r.next ? `\n- 下一步：${r.next}` : ''}`,
      `Sync status: unavailable\n- ${r.error}${r.next ? `\n- Next step: ${r.next}` : ''}`,
    )
    lines.push(t(`同步状态：${r.remote || '(未配置远端)'}`, `Sync status: ${r.remote || '(no remote configured)'}`))
    lines.push(t(
      `- 分支：${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : '（未设 upstream）'}`,
      `- Branch: ${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : ' (no upstream)'}`,
    ))
    lines.push(t(`- 领先 ${r.ahead} / 落后 ${r.behind}`, `- Ahead ${r.ahead} / behind ${r.behind}`))
    lines.push(t(
      `- 工作区改动：${r.dirty.length} 个文件`,
      `- Working tree changes: ${r.dirty.length} ${r.dirty.length === 1 ? 'file' : 'files'}`,
    ))
    if (r.conflicts.length) lines.push(t(`- 冲突：${r.conflicts.join('、')}`, `- Conflicts: ${r.conflicts.join(', ')}`))
    lines.push(t(`- 最后提交：${r.lastCommit || '(无)'}`, `- Last commit: ${r.lastCommit || '(none)'}`))
    return lines.join('\n')
  }
  if (r.ok) {
    if (action === 'clone') return t(
      `已克隆：${r.dir}${r.registered ? `（注册为「${r.registered}」）` : ''}\n${(r.steps || []).join('\n')}`,
      `Cloned: ${r.dir}${r.registered ? ` (registered as "${r.registered}")` : ''}\n${(r.steps || []).join('\n')}`,
    )
    lines.push(t(
      `${action === 'init' ? '初始化完成' : '同步完成'}${r.bundle ? `：${r.bundle.name} → ${r.bundle.path}` : ''}`,
      `${action === 'init' ? 'Initialized' : 'Sync complete'}${r.bundle ? `: ${r.bundle.name} → ${r.bundle.path}` : ''}`,
    ))
    if (r.committed) lines.push(t(`- 本地提交：${r.committed} 个文件`, `- Local commit: ${r.committed} ${r.committed === 1 ? 'file' : 'files'}`))
    if (r.merged) lines.push(t('- 已合并远端变更', '- Merged remote changes'))
    if (r.pushed) lines.push(t('- 已推送', '- Pushed'))
    if (r.status) lines.push(t(`- 现在：领先 ${r.status.ahead} / 落后 ${r.status.behind}`, `- Now: ahead ${r.status.ahead} / behind ${r.status.behind}`))
    if (r.files) lines.push(t(`- 重建 index：${r.files.length} 个文件`, `- Rebuilt index: ${r.files.length} ${r.files.length === 1 ? 'file' : 'files'}`))
    if (r.steps && r.steps.length) lines.push(...r.steps.map((s) => `  · ${s}`))
    return lines.join('\n')
  }
  lines.push(t(
    `${action === 'init' ? '初始化' : '同步'}失败（${r.step || 'unknown'}）：${r.error || '未知错误'}`,
    `${action === 'init' ? 'Initialization' : 'Sync'} failed (${r.step || 'unknown'}): ${r.error || 'unknown error'}`,
  ))
  if (r.conflicts && r.conflicts.length) lines.push(t(`- 冲突文件：${r.conflicts.join('、')}`, `- Conflict files: ${r.conflicts.join(', ')}`))
  if (r.next) lines.push(t(`- 下一步：${r.next}`, `- Next step: ${r.next}`))
  return lines.join('\n')
}

/**
 * 注册 /api/dsh-wiki/* 路由（webServer 可选接入；非 web 部署不注册，插件照常工作）。
 * 配置页（lib/client.js）只跟这些端点对话：命名 bundle 管理 / 参数 / 体检 / index / 在线同步。
 */
/** 把注册动作绑到当前 fiber：宿主卸载 / 原地热替换时自动释放；没有 effect 能力的宿主（测试桩）直接执行。 */
function bindLifecycle(ctx, register) {
  return typeof ctx.effect === 'function' ? ctx.effect(register) : register()
}

function registerWebRoutes(ctx, deps) {
  const { effectiveConfig, loadCore, invalidateCaches, refreshToolDefinitions } = deps
  const webServer = ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function') return

  const route = (path, handler) => bindLifecycle(ctx, () => webServer.register({ kind: 'exact', path, handler }))

  /** 解析目标 bundle：显式 name > 当前激活；未知名字抛错（配置页显示原文）。 */
  async function target(core, name) {
    const cfg = effectiveConfig()
    return name ? core.resolveBundleRoot(cfg, { name: String(name) }) : core.resolveBundleRoot(cfg, {})
  }

  // GET /api/dsh-wiki/state —— 注册表 + 部署声明 + 生效参数 + 目录探查
  route('/api/dsh-wiki/state', async (_req, res) => {
    try {
      const c = await loadCore()
      const cfg = effectiveConfig()
      const reg = await c.readRegistry()
      const declared = cfg.dataDirs && typeof cfg.dataDirs === 'object' ? cfg.dataDirs : {}
      const active = await c.resolveBundleRoot(cfg, {})
      const names = [...new Set([...Object.keys(reg.bundles || {}), ...Object.keys(declared)])].sort((a, b) => a.localeCompare(b, 'zh'))
      const entries = []
      for (const n of names) {
        const fromConfig = Object.prototype.hasOwnProperty.call(declared, n)
        const raw = fromConfig ? declared[n] : reg.bundles[n]
        const spec = c.normalizeBundleSpec(raw, { name: n })
        if (!spec) continue
        const path = spec.path
        entries.push({
          name: n,
          kind: spec.kind,
          path,
          source: fromConfig ? 'config' : 'registry',
          shadowed: fromConfig && Object.prototype.hasOwnProperty.call(reg.bundles || {}, n),
          active: n === active.name,
          ...(await probeBundlePath(path)),
        })
      }
      jsonResponse(res, {
        ok: true,
        active: { name: active.name, path: active.path },
        registryPath: c.registryFile(),
        entries,
        git: await c.gitAvailable(),
      })
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 500)
    }
  })

  // POST /api/dsh-wiki/bundles —— 命名 bundle 增删改名/设默认（只写注册表，不删数据）
  route('/api/dsh-wiki/bundles', async (req, res) => {
    try {
      const c = await loadCore()
      const body = await readJsonBody(req)
      const op = String(body.op || '')
      const reg = await c.readRegistry()
      const declared = effectiveConfig().dataDirs || {}
      const isConfigDeclared = (n) => Object.prototype.hasOwnProperty.call(declared, n)

      if (op === 'add' || op === 'rename') {
        const name = String(body.name || '').trim()
        const nextName = op === 'rename' ? String(body.newName || '').trim() : name
        for (const [n, labelZh, labelEn] of [[name, '名称', 'Name'], [nextName, '新名称', 'New name']]) {
          const err = validateBundleName(n)
          if (err) return jsonResponse(res, { ok: false, error: t(`${labelZh}：${err}`, `${labelEn}: ${err}`) }, 400)
        }
        const prevDecl = op === 'rename' ? reg.bundles[name] : undefined
        const prevSpec = op === 'rename' ? c.normalizeBundleSpec(prevDecl, { name }) : null
        if (op === 'rename') {
          if (!Object.prototype.hasOwnProperty.call(reg.bundles || {}, name)) {
            return jsonResponse(res, { ok: false, error: t(
              `注册表里没有「${name}」（部署配置声明的目录不可改名）`,
              `No "${name}" in the registry (directories declared in deployment config cannot be renamed)`,
            ) }, 400)
          }
          if (isConfigDeclared(name)) {
            return jsonResponse(res, { ok: false, error: t(
              `「${name}」由部署配置声明，不能在线改名或删除`,
              `"${name}" is declared in deployment config and cannot be renamed or removed online`,
            ) }, 400)
          }
        }
        // 目标名冲突直接拒绝：避免静默覆盖注册表条目，或被部署配置遮蔽而"看起来没生效"
        if (nextName !== name || op === 'add') {
          if (isConfigDeclared(nextName)) return jsonResponse(res, { ok: false, error: t(
            `「${nextName}」已由部署配置声明（profile 的 dataDirs），不能重名`,
            `"${nextName}" is already declared in deployment config (profile dataDirs); duplicate names are not allowed`,
          ) }, 400)
          if (Object.prototype.hasOwnProperty.call(reg.bundles || {}, nextName)) {
            return jsonResponse(res, { ok: false, error: t(
              `「${nextName}」已存在：改用改名，或先删除该条目`,
              `"${nextName}" already exists: rename it, or remove that entry first`,
            ) }, 400)
          }
        }

        const path = c.expandTilde(String(body.path || (prevSpec ? prevSpec.path : '')).trim())
        if (!path) return jsonResponse(res, { ok: false, error: t('目录路径不能为空', 'Directory path must not be empty') }, 400)
        const spec = path

        if (op === 'rename') await c.removeBundle(name)
        await c.writeRegistry({ bundles: { [nextName]: spec }, ...(op === 'rename' && reg.active === name ? { active: nextName } : {}) })
        invalidateCaches()
        const resolved = await c.resolveBundleRoot(effectiveConfig(), { name: nextName })
        const probe = await probeBundlePath(resolved.path)
        return jsonResponse(res, { ok: true, name: nextName, kind: resolved.kind, path: resolved.path, ...probe })
      }

      if (op === 'remove') {
        const name = String(body.name || '').trim()
        if (!name) return jsonResponse(res, { ok: false, error: t('名称不能为空', 'Name must not be empty') }, 400)
        if (isConfigDeclared(name)) return jsonResponse(res, { ok: false, error: t(
          `「${name}」由部署配置声明，不能在线删除`,
          `"${name}" is declared in deployment config and cannot be removed online`,
        ) }, 400)
        if (reg.active === name) return jsonResponse(res, { ok: false, error: t(
          `「${name}」是当前默认分支：先把其它分支设为默认，再删除`,
          `"${name}" is the current default branch: set another branch as default before removing it`,
        ) }, 400)
        const r = await c.removeBundle(name)
        invalidateCaches()
        return jsonResponse(res, { ok: true, removed: r.removed, active: r.active })
      }

      if (op === 'activate') {
        const name = String(body.name || '').trim()
        const resolved = await c.resolveBundleRoot(effectiveConfig(), { name })
        await c.writeRegistryActive(resolved.name)
        invalidateCaches()
        return jsonResponse(res, { ok: true, active: resolved })
      }

      jsonResponse(res, { ok: false, error: t(`未知操作：${op}`, `Unknown operation: ${op}`) }, 400)
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 400)
    }
  })

  // GET /api/dsh-wiki/health?bundle=NAME —— validate + lint + 树统计
  route('/api/dsh-wiki/health', async (req, res) => {
    try {
      const c = await loadCore()
      const url = new URL(req.url || '/', 'http://localhost')
      const bundle = await target(c, url.searchParams.get('bundle'))
      const [validate, lint, tree] = await Promise.all([c.validateBundle(bundle.path), c.lintBundle(bundle.path), c.listBundle(bundle.path)])
      jsonResponse(res, {
        ok: true,
        bundle,
        validate,
        lint,
        tree: { dirs: tree.length, concepts: tree.reduce((n, x) => n + x.concepts.length, 0), dirList: tree.map((x) => x.dir) },
      })
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 400)
    }
  })

  // POST /api/dsh-wiki/index —— 重建 index.md（派生文件，显式触发）
  route('/api/dsh-wiki/index', async (req, res) => {
    try {
      const c = await loadCore()
      const body = await readJsonBody(req)
      const bundle = await target(c, body.bundle)
      const r = await c.refreshIndex(bundle.path)
      invalidateCaches()
      jsonResponse(res, { ok: true, bundle, files: r.files })
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 400)
    }
  })

  // GET/POST /api/dsh-wiki/sync —— 在线同步（Git 远端）
  // （同一路径只能注册一条路由：宿主按路径匹配，handler 内自行按 method 分派）
  route('/api/dsh-wiki/sync', async (req, res) => {
    try {
      const c = await loadCore()
      const method = String((req && req.method) || 'GET').toUpperCase()

      if (method === 'GET') {
        const url = new URL(req.url || '/', 'http://localhost')
        const bundle = await target(c, url.searchParams.get('bundle'))
        return jsonResponse(res, { ok: true, bundle, backend: 'git', git: await c.gitStatus(bundle.path) })
      }

      const body = await readJsonBody(req)
      const op = String(body.op || 'sync')

      if (op === 'clone') {
        if (!body.url) return jsonResponse(res, { ok: false, error: t('clone 需要 url', 'clone requires url') }, 400)
        if (!body.dir) return jsonResponse(res, { ok: false, error: t('clone 需要目标目录 dir', 'clone requires a target directory (dir)') }, 400)
        const r = await c.gitClone(String(body.url), String(body.dir), { name: body.name, use: body.use === true })
        invalidateCaches()
        return jsonResponse(res, r, r.ok ? 200 : 400)
      }

      const bundle = await target(c, body.bundle)

      if (op === 'sync' || op === 'push' || op === 'pull') {
        const r = await c.gitSync(bundle.path, { message: body.message, push: op !== 'pull' })
        invalidateCaches()
        return jsonResponse(res, { ...r, bundle, backend: 'git' }, r.ok ? 200 : 409)
      }
      if (op === 'init') {
        const r = await c.gitInit(bundle.path, { remote: body.remote, branch: body.branch, name: body.name, use: body.use === true })
        invalidateCaches()
        return jsonResponse(res, { ...r, bundle, backend: 'git' }, r.ok ? 200 : 400)
      }
      jsonResponse(res, { ok: false, error: t(`未知操作：${op}`, `Unknown operation: ${op}`) }, 400)
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 400)
    }
  })

  // POST /api/dsh-wiki/locale —— 客户端把当前 DSH locale 同步给宿主（zh* → zh，其他 → en）
  route('/api/dsh-wiki/locale', async (req, res) => {
    try {
      const method = String((req && req.method) || 'GET').toUpperCase()
      if (method !== 'POST') {
        return jsonResponse(res, { ok: false, error: t('locale 接口只支持 POST', 'locale endpoint only supports POST') }, 405)
      }
      const body = await readJsonBody(req)
      const raw = body.locale
      if (typeof raw !== 'string' || raw.length > 64 || !/^[A-Za-z0-9._-]+$/.test(raw)) {
        return jsonResponse(res, { ok: false, error: t(
          'locale 必须是合法语言标记（如 zh、en、zh-CN）',
          'locale must be a valid language tag (e.g. zh, en, zh-CN)',
        ) }, 400)
      }
      const next = normalizeLocale(raw)
      if (!next) {
        return jsonResponse(res, { ok: false, error: t(
          'locale 必须是合法语言标记（如 zh、en、zh-CN）',
          'locale must be a valid language tag (e.g. zh, en, zh-CN)',
        ) }, 400)
      }
      setLocale(next)
      invalidateCaches()
      refreshToolDefinitions()
      return jsonResponse(res, { ok: true, locale: getLocale() })
    } catch (e) {
      jsonResponse(res, { ok: false, error: e && e.message ? e.message : String(e) }, 400)
    }
  })
}

export function apply(ctx, config) {
  // —— 配置：cordis config 为 base 层，设置界面（dsh-wiki 命名空间）为用户层覆盖 ——
  const baseConfig = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  let configEpoch = 0 // bundle 变更代数：使上下文快照缓存失效

  /** 生效配置：cordis 配置（profile 的 cordis.patch.yml）→ 内置默认；运行参数不在这里改。 */
  function effectiveConfig() {
    const merged = { ...baseConfig }
    for (const k of ['sectionOrder', 'maxSectionChars', 'contextOrder', 'maxContextChars', 'maxGetChars', 'cacheTtlMs']) {
      if (!Number.isFinite(merged[k])) merged[k] = DEFAULTS[k]
    }
    merged.sectionName = String(merged.sectionName || DEFAULTS.sectionName)
    // 空字符串 = 清除该字段的用户覆盖，回落到部署配置（base）而不是内置默认
    merged.dataDir = String(merged.dataDir || baseConfig.dataDir || DEFAULTS.dataDir)
    return merged
  }

  /** 恒定层正文：按当前 maxSectionChars 截断（内容仍与会话/分支无关）。 */
  function sectionTextNow() {
    const max = effectiveConfig().maxSectionChars
    const text = buildSectionText()
    return text.length > max
      ? text.slice(0, max) + t('\n…（描述层超限截断）', '\n… (section truncated at limit)')
      : text
  }

  let cachedGlobal = null // 全局默认（注册表 active 或 default）短缓存
  let cachedGlobalAt = 0
  let contextCache = null // 运行时上下文快照（当前 bundle/目录/规则）短缓存

  /** 全局默认 bundle（注册表 active 或 default），TTL 内复用。 */
  async function globalActive() {
    const now = Date.now()
    const ttl = effectiveConfig().cacheTtlMs
    if (cachedGlobal && now - cachedGlobalAt < ttl) return cachedGlobal
    const c = await loadCore()
    cachedGlobal = await c.resolveBundleRoot(effectiveConfig(), {})
    cachedGlobalAt = now
    return cachedGlobal
  }

  /** 当前生效 bundle：读注册表 active / config 默认（无临时 override）。 */
  async function resolveActive() {
    return globalActive()
  }

  /**
   * 会话层正文：当前 bundle（名 + 路径）+ 目录名清单 + 各目录 APPEND_SYSTEM_PROMPT.md 规则。
   * 【不变量】只放「变化很慢」的事实：目录**计数**属高频 churn，绝不进快照（归 wiki_list）。
   */
  async function buildContext(active) {
    const c = await loadCore()
    const lines = [t(
      `当前知识库：${active.name || 'default'}（${active.path}）`,
      `Current knowledge base: ${active.name || 'default'} (${active.path})`,
    )]
    try {
      const tree = await c.listBundle(active.path)
      if (tree.length) {
        const dirs = tree.map((entry) => entry.dir || '(root)').join(t('、', ', '))
        lines.push(t(`可用目录：${dirs}`, `Available directories: ${dirs}`))
      }
    } catch {
      // 读盘失败不影响规则注入
    }
    // 目录自定注入：各目录 APPEND_SYSTEM_PROMPT.md 内容（根 + 全部子目录）
    // 通用插件本身不含任何场景写死的提示词；各分类自己决定注入什么规则
    try {
      const prompts = await c.collectInjectPrompts(active.path)
      if (prompts.length) {
        lines.push('', t(
          '【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：',
          '【Knowledge base custom rules】The content below comes from each directory’s APPEND_SYSTEM_PROMPT.md (user-defined additions to the system prompt for that category):',
        ), '')
        for (const p of prompts) {
          lines.push(p.dir ? `### [${p.dir}]` : t('### (bundle 根规则)', '### (bundle root rules)'), '', p.content, '')
        }
      }
    } catch {
      // 注入失败不影响描述层（静默降级）
    }
    let text = lines.join('\n')
    const maxContext = effectiveConfig().maxContextChars
    if (text.length > maxContext) text = text.slice(0, maxContext) + t(
      '\n…（会话上下文快照超限截断）',
      '\n… (session context snapshot truncated at limit)',
    )
    return text
  }

  async function getContextText(active) {
    const now = Date.now()
    const cfg = effectiveConfig()
    const hit = contextCache
    if (hit && hit.name === active.name && hit.path === active.path && hit.epoch === configEpoch && hit.locale === getLocale() && now - hit.at < cfg.cacheTtlMs) return hit.text
    const text = await buildContext(active)
    contextCache = { name: active.name, path: active.path, text, at: now, epoch: configEpoch, locale: getLocale() }
    return text
  }

  async function workspaceDirs(agent) {
    const header = agent?.session?.header
    if (!header?.id) return null
    try {
      const registry = agent.ctx?.get('workspaceRegistry')
      if (!registry) return null
      // DSH 0.4.0+：会话归属看 workspace 账目里的 sessionIds；主目录是默认环境的第一个目录。
      if (typeof registry.resolveBySession === 'function') {
        const workspace = await registry.resolveBySession(header.id)
        if (!workspace) return null
        const environments = registry.environments
        let main = null
        if (workspace.defaultEnvironmentId && typeof environments?.mainDirectory === 'function') {
          try {
            main = environments.mainDirectory(workspace.defaultEnvironmentId)
          } catch {
            main = null
          }
        }
        let environment
        if (workspace.defaultEnvironmentId) {
          if (typeof environments?.require === 'function') {
            try {
              environment = environments.require(workspace.defaultEnvironmentId)
            } catch {
              environment = undefined
            }
          }
          if (!environment && typeof environments?.get === 'function') {
            try {
              environment = environments.get(workspace.defaultEnvironmentId)
            } catch {
              environment = undefined
            }
          }
        }
        const exists = async (value) => {
          if (typeof value !== 'string' || !value) return false
          try {
            return (await stat(value)).isDirectory()
          } catch {
            return false
          }
        }
        let primary = await exists(main) ? main : null
        if (!primary && await exists(workspace.path)) primary = workspace.path
        if (!primary) return null
        const dirs = [primary]
        for (const resource of environment?.resources || []) {
          if (resource?.kind === 'dir' && typeof resource.path === 'string' && resource.path && !dirs.includes(resource.path)) {
            dirs.push(resource.path)
          }
        }
        return dirs
      }
      // DSH < 0.4.0：按会话目录找主目录等于该目录的工作区，再确认会话在其账目中。
      if (!header.cwd) return null
      const workspace = await registry.resolveByPath(header.cwd)
      return workspace?.sessionIds.includes(header.id) && typeof workspace.path === 'string' && workspace.path ? [workspace.path] : null
    } catch {
      return null
    }
  }

  // —— 描述层注入（同步注册监听器；异步读盘包 try/catch；绝不在回调后调 section）——
  ctx.on('system-prompt/assemble', async (assembly, assembleContext, next) => {
    try {
      const agent = (assembleContext && (assembleContext.agent || assembleContext.scope)) || null
      const cfg = effectiveConfig()
      // 恒定层：不读盘、无会话态 → 任何会话渲染结果逐字节相同，投影恒为 no-op
      if (assembly && Array.isArray(assembly.sections)) {
        const existing = assembly.sections.findIndex((s) => s && s.name === cfg.sectionName)
        const section = { name: cfg.sectionName, text: sectionTextNow(), order: cfg.sectionOrder }
        if (existing >= 0) assembly.sections[existing] = section
        else assembly.sections.push(section)
      }
      // 会话层：交给 runtime context 快照（会话尾部追加；内容未变则宿主不产生消息）
      const active = await globalActive()
      const text = await getContextText(active)
      if (text && assembly && Array.isArray(assembly.contexts)) {
        const existing = assembly.contexts.findIndex((c) => c && c.name === CONTEXT_NAME)
        // 正文含用户可写的 APPEND 规则：禁止宿主做 {{var}} 插值（0.2.1 起 context 支持该开关）
        const context = { name: CONTEXT_NAME, order: cfg.contextOrder, text, interpolate: false }
        if (existing >= 0) assembly.contexts[existing] = context
        else assembly.contexts.push(context)
      }
    } catch {
      // 静默降级（恒定层已在上方写入，不因会话态解析失败而丢失）
    }
    try {
      if (Array.isArray(assembly?.contexts)) {
        const dirs = await workspaceDirs(assembleContext?.agent || assembleContext?.scope)
        const existing = assembly.contexts.findIndex((c) => c?.name === WORKSPACE_CONTEXT_NAME)
        if (dirs) {
          const c = await loadCore()
          const text = await c.buildLocalWikiContext(dirs, {
            label: t('当前工作区', 'Current working directory'),
            commands: '`wiki_local`',
          })
          const context = { name: WORKSPACE_CONTEXT_NAME, order: effectiveConfig().contextOrder + 1, text, interpolate: false }
          if (existing >= 0) assembly.contexts[existing] = context
          else assembly.contexts.push(context)
        } else if (existing >= 0) {
          assembly.contexts.splice(existing, 1)
        }
      }
    } catch {
      // 工作区服务不可用时，继续处理当前会话。
    }
    return next()
  })

  const out = textOutput()
  // 工具定义（description / parameters）是注册时字段：语言切换后 dispose 旧注册并重注册，
  // 下一模型步骤读到新定义；已捕获的 ToolStep/在途调用仍按其捕获的定义执行，不受影响。
  const registeredTools = []
  function registerTool(registry, build, options) {
    const entry = { registry, build, options, dispose: null }
    entry.dispose = registry.register(build(), options)
    registeredTools.push(entry)
    return entry
  }
  function refreshToolDefinitions() {
    for (const entry of registeredTools) {
      try { if (typeof entry.dispose === 'function') entry.dispose() } catch { /* 已释放的宿主注册 */ }
      try {
        entry.dispose = entry.registry.register(entry.build(), entry.options)
      } catch (error) {
        entry.dispose = null
        if (ctx.logger && typeof ctx.logger.warn === 'function') {
          ctx.logger.warn(`dsh-wiki: failed to refresh tool definition: ${error && error.message ? error.message : String(error)}`)
        }
      }
    }
  }

  let localToolEntry = null
  ctx.inject(['workspaceRegistry', 'tools'], (workspaceCtx) => {
    if (!workspaceCtx.get?.('workspaceRegistry')) return
    if (localToolEntry) {
      const idx = registeredTools.indexOf(localToolEntry)
      if (idx >= 0) registeredTools.splice(idx, 1)
      try { if (typeof localToolEntry.dispose === 'function') localToolEntry.dispose() } catch { /* 已释放 */ }
    }
    localToolEntry = registerTool(workspaceCtx.tools, () => ({
      ...buildLocalWikiToolNow(),
      output: out,
      async execute(args, exec) {
        try {
          const dirs = await workspaceDirs(exec?.agent)
          if (!dirs) return { text: t('当前会话未加入 DSH 工作区', 'This session is not part of a DSH workspace') }
          const c = await loadCore()
          const text = await c.runLocalWiki(dirs, args, { producer: 'dsh-wiki', version: PLUGIN_VERSION })
          return { text: c.truncateByLine(text, effectiveConfig().maxGetChars) }
        } catch (error) {
          return strErr(error)
        }
      },
    }), { when: async ({ agent }) => Boolean(await workspaceDirs(agent)) })
  })
  const needConfirmed = (reason) => {
    const fallback = t('内容需 human 确认', 'content requires human confirmation')
    const why = reason || fallback
    return {
      text: t(
        `该写入需用户确认（AGENTS.md 门控规则：${why}）。请先向用户展示拟改动内容并获得明确同意，同意后以 confirmed: true 重新调用（写入将带 verified: {by: human:<user>}）。`,
        `This write requires user confirmation (AGENTS.md gate rule: ${why}). First show the proposed change to the user and get explicit consent; then call again with confirmed: true (the write will include verified: {by: human:<user>}).`,
      ),
    }
  }

  /** 配置 / bundle 变更后让注入缓存与全局解析缓存失效（下轮 assemble 重建）。 */
  function invalidateCaches() {
    configEpoch++
    cachedGlobal = null
    contextCache = null
  }

  // —— 配置页 RPC（可选服务 webServer；非 web 部署不注册）——
  ctx.inject(['webServer'], (webCtx) => {
    registerWebRoutes(webCtx, { effectiveConfig, loadCore, invalidateCaches, refreshToolDefinitions })
  })

  // —— wiki_list ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_list',
    description: [
      t(
        '列出 llm-wiki 知识库（OKF v0.3 bundle）的目录概览（目录 → 概念数 + 类型分布 + 少量示例）。',
        'Show a directory overview of the llm-wiki knowledge base (OKF v0.3 bundle): directories → concept counts, type distribution, and a few examples.',
      ),
      t(
        '【硬要求】做任何知识相关工作的第一步，必须先调用本工具看全貌，再决定下一步。',
        '【Hard requirement】As the first step of any knowledge-related work, call this tool to see the full picture before deciding what to do next.',
      ),
      t(
        '本工具只给目录概览，不给全部条目：取具体内容用 wiki_search，已知 id 用 wiki_get。',
        'This tool only returns the directory overview, not every entry: use wiki_search for specific content, and wiki_get when you already know the id.',
      ),
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', description: t('按 type 过滤（如 Table / Attested Computation / Pitfall）', 'Filter by type (e.g. Table / Attested Computation / Pitfall)') },
        status: { type: 'string', description: t('按 status 过滤（draft/stable/deprecated）', 'Filter by status (draft/stable/deprecated)') },
      },
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const tree = await c.listBundle(dataDir, { type: args.type, status: args.status })
        if (!tree.length) return { text: t('（知识库为空或过滤后无概念）', '(The knowledge base is empty or no concepts match the filter)') }
        const scopeNote = [args.type ? `type=${args.type}` : '', args.status ? `status=${args.status}` : ''].filter(Boolean).join(' ')
        const text = c.renderOverview(tree, { scopeNote })
        return { text: c.truncateByLine(text, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_search ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_search',
    description: [
      t(
        '搜索 llm-wiki 知识库：匹配 frontmatter（type/title/description/tags）+ 正文；支持词元拆分与量词后缀兜底；强匹配标 ★ 排前。',
        'Search the llm-wiki knowledge base across frontmatter (type/title/description/tags) and body text; supports token splitting and a suffix fallback for unit words; strong matches are marked ★ and ranked first.',
      ),
      t(
        '支持 type 与 tag 过滤。未命中会提示用 wiki_list / wiki_lint。',
        'Supports type and tag filters. On no match, suggests wiki_list / wiki_lint.',
      ),
      t(
        '结果行尾的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。',
        'Each result line ends with `-> <path>`, the entry’s real file path; when citing it, copy `[Title](<path>)` verbatim (keep the angle brackets).',
      ),
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: t('关键词（可空格分隔多词，任一词命中即命中）', 'Keywords (space-separated; any term may match)') },
        type: { type: 'string', description: t('限定 type', 'Restrict to this type') },
        tag: { type: 'string', description: t('限定标签（tags 精确包含）', 'Restrict to this tag (exact membership in tags)') },
        limit: { type: 'number', description: t('最多返回条数（默认 20）', 'Maximum number of results (default 20)') },
      },
      required: ['query'],
    },
    output: out,
    async execute(args, exec) {
      try {
        const q = String(args.query || '').trim()
        if (!q) return { text: t('query 不能为空', 'query must not be empty') }
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const graph = await c.buildGraph(dataDir)
        const res = c.searchGraph(graph, q, { type: args.type, tag: args.tag, limit: Number(args.limit) || 20 })
        if (!res.length) return { text: t(
          '无匹配。若你正在用的知识确实不在库中，这是主动记录信号——用 wiki_create 建概念（探查类事实可直接记；口径/约定类先向用户展示确认）。也可 wiki_list 看全貌或 wiki_lint 看缺失清单。',
          'No matches. If the knowledge you need is genuinely not in the base, treat this as a signal to record it — use wiki_create to add a concept (exploratory facts can be recorded directly; metrics and conventions should be shown to the user for confirmation first). You can also use wiki_list for an overview or wiki_lint for a gap list.',
        ) }
        const lines = res.map((r) => `${c.formatConceptRef(dataDir, r, { typePrefix: r.strong ? '★' : '' })}\n    ${r.description || ''}`)
        return { text: lines.join('\n').slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_get ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_get',
    description: [
      t(
        '读取单个概念完整正文（id 或 title）。自动附 backlinks：引用它的概念（坑点/口径等），无需额外字段。',
        'Read a full concept by id or title. Automatically includes backlinks: concepts that reference it (pitfalls, definitions, etc.), with no extra fields needed.',
      ),
      t(
        '标题行与 backlinks 行尾的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。',
        'Title and backlink lines end with `-> <path>`, the entry’s real file path; when citing it, copy `[Title](<path>)` verbatim (keep the angle brackets).',
      ),
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: t('Concept ID（如 tables/orders）或 title', 'Concept ID (e.g. tables/orders) or title') } },
      required: ['id'],
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const got = await c.getConcept(dataDir, args.id)
        if (!got) return { text: t(
          `未找到: ${args.id}。若这是你工作中真实存在的概念，可用 wiki_create 主动补录（探查类事实可直接记）。或 wiki_list 看全貌。`,
          `Not found: ${args.id}. If this concept genuinely exists in your work, use wiki_create to add it (exploratory facts can be recorded directly). Or use wiki_list for an overview.`,
        ) }
        if (got.ambiguous) return { text: t(
          `标题「${args.id}」有多个候选: ${got.candidates.join(', ')}。请用完整 id。`,
          `Title "${args.id}" has multiple candidates: ${got.candidates.join(', ')}. Please use the full id.`,
        ) }
        const lines = [
          `${c.formatConceptRef(dataDir, got, { typePrefix: '# ' })}`,
          `type: ${got.type}${got.meta.status ? ` | status: ${got.meta.status}` : ''}${got.meta.runtime ? ` | runtime: ${got.meta.runtime}` : ''}${(got.meta.generated || got.meta.verified) ? ` | trust: ${got.trust}` : ''}${got.supersededBy ? ` | superseded_by: ${got.supersededBy}` : ''}`,
          '',
          got.desc || '',
          '',
          `--- backlinks (${got.backlinks.length}) ---`,
          ...(got.backlinks.length ? got.backlinks.map((b) => `  ${c.formatConceptRef(dataDir, b)}`) : [t('  （无入链）', '  (no incoming links)')]),
          '',
          '--- body ---',
          got.body.trim(),
        ]
        return { text: lines.join('\n').slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_create ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_create',
    description: [
      t(
        '新增概念到 llm-wiki 知识库（纯 OKF frontmatter：type 必填 + title/description/tags/…）。',
        'Add a concept to the llm-wiki knowledge base (pure OKF frontmatter: type required + title/description/tags/…).',
      ),
      t(
        '完整字段说明查 wiki help frontmatter：sources 可通过 sources 参数传入（每项 {id,resource,title?…}，正文用[^id]引用）；其余 OKF 字段按需手写；generated 与 verified 由 confirmed 自动维护，一般不用手写。',
        'For full field docs, run wiki help frontmatter: pass sources via the sources parameter (each {id, resource, title?, …}; cite with [^id] in the body); other OKF fields can be written by hand when needed; generated and verified are maintained automatically via confirmed.',
      ),
      t(
        '写入门控：是否需要用户确认，完全由目标目录 AGENTS.md 的「## 门控」声明决定（该声明列出需 human 确认的 type；未声明则全部自动记录）。各分类可自行定义；confirmed: true 调用带 human verified。',
        'Write gate: whether user confirmation is required is determined entirely by the `## 门控` declaration in the target directory’s AGENTS.md (it lists the types requiring human confirmation; if absent, everything is auto-recorded). Each category can define its own rules; confirmed: true writes human verified.',
      ),
      t('写入后自动维护 log.md 与 index.md。', 'Automatically maintains log.md and index.md after writing.'),
    ].join('\n'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: t('Concept ID（bundle 相对路径，不含 .md，如 tables/orders 或 术语表/发布流程）', 'Concept ID (bundle-relative path, omit .md, e.g. tables/orders or glossary/release-process)') },
        type: { type: 'string', description: t('OKF type，必填（Table / Attested Computation / Pitfall / Reference / Metric / Playbook…）', 'OKF type, required (Table / Attested Computation / Pitfall / Reference / Metric / Playbook…)') },
        title: { type: 'string', description: t('显示名，缺省用文件名', 'Display name; defaults to the file name') },
        description: { type: 'string', description: t('一句话摘要', 'One-sentence summary') },
        body: { type: 'string', description: t('markdown 正文（# Schema / # Computation / # Gotchas…）', 'Markdown body (# Schema / # Computation / # Gotchas…)') },
        tags: { type: 'string', description: t('逗号分隔标签', 'Comma-separated tags') },
        status: { type: 'string', description: 'draft/stable/deprecated' },
        sources: {
          type: 'array',
          description: t('来源列表（OKF sources）：每项必须含 resource，可含 id/title 等；正文用 [^id] 脚注引用。', 'Sources list (OKF sources): each item requires resource and may include id/title, etc.; cite with [^id] in the body.'),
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
        superseded_by: { type: 'string', description: t('仅 deprecated 时使用：替代概念的路径（如 /metrics/gross-margin.md）', 'Only with deprecated: path to the replacement concept (e.g. /metrics/gross-margin.md)') },
        confirmed: { type: 'boolean', description: t('true=用户已确认（写入带 human verified）', 'true = user confirmed (writes human verified)') },
        user: { type: 'string', description: t('确认人标识，形如 alice', 'Confirmer identifier, e.g. alice') },
      },
      required: ['path', 'type'],
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const dir = dirname(args.path).replace(/\\/g, '/') === '.' ? '' : dirname(args.path).replace(/\\/g, '/')
        // 门控：完全由目标目录链 AGENTS.md 的「## 门控」声明决定（子目录覆盖父目录；
        // 链上无声明则默认全部自动记录——通用库不做任何 type 硬编码假设）
        const gate = await c.gateForType(dataDir, dir, args.type)
        if (gate.needConfirm && !args.confirmed) {
          return needConfirmed(gate.via
            ? t(`目录规则 ${gate.via} 要求 ${args.type} 类写入需 human 确认`, `Directory rule ${gate.via} requires human confirmation for writes of type ${args.type}`)
            : t(`${args.type} 类写入需 human 确认`, `Writes of type ${args.type} require human confirmation`))
        }
        const created = await c.createConcept(dataDir, {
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
            producer: 'dsh-wiki',
            version: PLUGIN_VERSION,
          },
        })
        const ref = await withAbsRef(dataDir, created.id)
        return { text: t(`已创建 ${ref}${c.formatLinkReport(created.linkReport)}`, `Created ${ref}${c.formatLinkReport(created.linkReport)}`) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_update ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_update',
    description: t(
      '更新已有概念：只更新传入字段；trust 自动刷新；confirmed 追加 human verified。',
      'Update an existing concept: only supplied fields change; trust is refreshed automatically; confirmed appends human verified.',
    ),
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Concept ID' },
        title: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' },
        type: { type: 'string' }, status: { type: 'string' }, tags: { type: 'string' },
        sources: {
          type: 'array',
          description: t('来源列表（OKF sources）：每项必须含 resource，可含 id/title 等；正文用 [^id] 脚注引用。', 'Sources list (OKF sources): each item requires resource and may include id/title, etc.; cite with [^id] in the body.'),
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
        superseded_by: { type: 'string', description: t('仅 deprecated 时使用：替代概念的路径', 'Only with deprecated: path to the replacement concept') },
        confirmed: { type: 'boolean', description: t('true=用户已确认', 'true = user confirmed') },
        user: { type: 'string' },
      },
      required: ['id'],
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const patch = {
          title: args.title, description: args.description, body: args.body,
          type: args.type, status: args.status,
          sources: args.sources,
          supersededBy: args.superseded_by,
          tags: args.tags ? args.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          opts: { confirmed: args.confirmed === true, user: args.user || 'human:unknown', producer: 'dsh-wiki', version: PLUGIN_VERSION },
        }
        const updated = await c.updateConcept(dataDir, args.id, patch)
        const ref = await withAbsRef(dataDir, args.id)
        return { text: t(`已更新 ${ref}${c.formatLinkReport(updated.linkReport)}`, `Updated ${ref}${c.formatLinkReport(updated.linkReport)}`) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_validate ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_validate',
    description: t(
      '校验知识库是否 OKF v0.3 合规（frontmatter 可解析为 YAML mapping；index/log 结构正确；无 type 的 .md 不算概念）。缺可选字段/断链不判失败。',
      'Validate that the knowledge base complies with OKF v0.3 (frontmatter parses as a YAML mapping; index/log structure is valid; .md files without type are not concepts). Missing optional fields or broken links do not fail validation.',
    ),
    parameters: { type: 'object', properties: {} },
    output: out,
    async execute(_args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const v = await c.validateBundle(dataDir)
        const lines = [v.ok ? t('OKF v0.3 合规 ✓', 'OKF v0.3 compliant ✓') : t('不合规：', 'Not compliant:')]
        for (const e of v.errors) lines.push('ERROR ' + e)
        for (const w of v.warnings) lines.push('warn ' + w)
        return { text: lines.join('\n') }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_migrate ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_migrate',
    description: t(
      '把当前知识库迁移到 OKF v0.3：升级根 index.md 的 okf_version（保留 title/description/license 等既有元数据）、把按文件目录解析不到但按 bundle 根可解析的裸路径改成 / 开头、移除 log.md frontmatter，并报告信任层级降级。默认干跑；apply: true 才落盘，落盘后自动校验。',
      'Migrate the current knowledge base to OKF v0.3: upgrade okf_version in root index.md (keeping title/description/license and other metadata), rewrite bare paths that resolve only from the bundle root to /-prefixed paths, remove log.md frontmatter, and report trust tier downgrades. Dry run by default; apply: true writes changes and validates.',
    ),
    parameters: {
      type: 'object',
      properties: {
        apply: { type: 'boolean', description: t('true=落盘（默认干跑，只返回将改写的清单）', 'true = write changes (default is a dry run that lists pending rewrites)') },
      },
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const r = await c.migrateBundle(dataDir, { apply: args && args.apply === true })
        if (args && args.apply === true && r.ok) invalidateCaches()
        return { text: c.formatMigrateReport(r) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_lint ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_lint',
    description: t(
      '知识库体检：断链（提及但无目标，=未写入知识）、模糊链接（路径已失效/靠短名命中，fix 可改写）、孤儿页、过期（stale_after）、缺 index、缺 description、重复标题。',
      'Knowledge base health check: broken links (mentioned but no target = knowledge not yet written), fuzzy links (stale path / matched by short name; fix can rewrite them), orphan pages, stale pages (stale_after), missing index, missing description, duplicate titles.',
    ),
    parameters: {
      type: 'object',
      properties: {
        fix: { type: 'boolean', description: t('true=顺带改写模糊链接（默认只返回将改写的清单）', 'true = also rewrite fuzzy links (by default only returns the pending list)') },
        apply: { type: 'boolean', description: t('配合 fix：true 才真正落盘，缺省干跑', 'With fix: true writes changes to disk; default is a dry run') },
      },
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        // fix 先跑，再体检——摘要与清单反映的是改后状态，不会出现「已改写 11 条」旁边还写着 fuzzy:11
        const fixed = args && args.fix ? await c.relinkBundle(dataDir, { apply: args.apply === true }) : null
        const l = await c.lintBundle(dataDir)
        const lines = l.issues.length ? l.issues.map((i) => `${i.sev === 'warn' ? 'WARN' : 'info'} [${i.kind}] ${i.msg}`) : ['lint clean ✓']
        if (fixed) lines.push(c.formatRelinkReport(fixed))
        lines.push(`\nsummary: ${JSON.stringify(l.summary)}`)
        return { text: lines.join('\n').slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_ingest ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_ingest',
    description: t(
      '登记外部源文件、目录或 http(s) URL：保存不可变原件、抽取文本缓存（按内容哈希 + 抽取器版本跳过未变内容），生成带编译指引的 type: Reference 来源页。下一步由宿主 agent 用 wiki_create 生成 status: draft、带 sources 与脚注的候选概念；人工确认后带 confirmed: true。',
      'Register an external source file, directory, or http(s) URL: store an immutable raw copy, extract text into a cache (content hash + extractor version skip unchanged input), and create a type: Reference source page with compilation guidance. Next, the host agent uses wiki_create for status: draft candidates with sources and footnotes; after human confirmation use confirmed: true.',
    ),
    parameters: {
      type: 'object',
      properties: {
        source: { type: 'string', description: t('本地文件路径、目录路径或 http(s) URL', 'Local file path, directory path, or http(s) URL') },
        ref_dir: { type: 'string', description: t('登记目录（缺省 references）', 'Reference directory (default references)') },
        allow_private: { type: 'boolean', description: t('true=允许本机/内网 URL（默认拒绝私网/环回/保留地址；仅在可信场景使用）', 'true = allow local/intranet URLs (private/loopback/reserved addresses are blocked by default; use only in trusted settings)') },
      },
      required: ['source'],
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const r = await c.ingestSource(dataDir, { source: args.source, refDir: args.ref_dir, allowPrivate: args.allow_private === true }, { producer: 'dsh-wiki', version: PLUGIN_VERSION })
        return { text: c.formatIngestReport(r) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_deprecate ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_deprecate',
    description: t(
      '目录级批量停用：把某目录（含子目录）下全部概念标 status: deprecated（数据零删除，可恢复）。',
      'Directory-level deprecation: mark all concepts in a directory (including subdirectories) status: deprecated (no data deleted; reversible).',
    ),
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: t('目录（bundle 相对，如 tables；空=全库）', 'Directory (bundle-relative, e.g. tables; empty = entire bundle)') } },
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '').replace(/^\/+|\/+$/g, '')
        const r = await c.deprecateDir(dataDir, dir)
        return { text: t(`已停用 ${r.deprecated}/${r.total} 个概念`, `Deprecated ${r.deprecated}/${r.total} ${r.total === 1 ? 'concept' : 'concepts'}`) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_rules ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_rules',
    description: t(
      '查看某目录生效的规则：APPEND_SYSTEM_PROMPT.md（行为规则，= 已注入 system prompt 的内容）+ AGENTS.md（门控/写入规则，向上遍历取最近、子覆盖父）。不带 path 时返回本 bundle 全部 APPEND + 根 AGENTS.md。写入前先看它确认门控。',
      'View the effective rules for a directory: APPEND_SYSTEM_PROMPT.md (behavioral rules = what is injected into the system prompt) + AGENTS.md (gate/write rules, resolved upward to the nearest and overridden by children). With no path, returns all APPENDs in this bundle + the root AGENTS.md. Check it before writing to confirm the gate.',
    ),
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: t('目录（bundle 相对，空=根；不传则返回全部 APPEND）', 'Directory (bundle-relative; empty = root; omit to return all APPENDs)') } },
    },
    output: out,
    async execute(args, exec) {
      try {
        const c = await loadCore()
        const dataDir = (await resolveActive()).path
        const dir = String(args.path || '')
        const text = dir
          ? c.formatRuleContext(await c.ruleContextFor(dataDir, dir))
          : c.formatRuleContext(
              { dir: '', appends: await c.collectInjectPrompts(dataDir), rules: await c.resolveRules(dataDir, '') },
              { title: t(
                '【本 bundle 全部规则】（APPEND 为行为规则，= 已注入 system prompt 的全文）',
                '[All rules in this bundle] (APPEND files are behavioral rules = full text injected into the system prompt)',
              ) },
            )
        return { text: (text || (dir
          ? t(`（${dir} 无生效规则）`, `(no effective rules for ${dir})`)
          : t('（无规则：既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md）', '(no rules: neither APPEND_SYSTEM_PROMPT.md nor AGENTS.md exists)'))).slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_dirs ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_dirs',
    description: [
      t('查看全部 wiki 目录分支（命名 bundle）与当前激活项。', 'List all wiki directory branches (named bundles) and the currently active one.'),
      t(
        'bundle 来源：注册表 ~/.agents/wiki-registry.json ∪ 插件配置 dataDirs（同名配置优先）；隐式 default = dataDir 兜底。',
        'Bundle sources: registry ~/.agents/wiki-registry.json ∪ plugin config dataDirs (same-name config wins); implicit default = dataDir fallback.',
      ),
      t(
        '注册新目录：设置 → llm-wiki 知识库（或直接编辑注册表 / 插件配置 dataDirs）；切换用 wiki_use。详见 wiki_help bundle。',
        'Register a new directory: Settings → llm-wiki knowledge base (or edit the registry / plugin config dataDirs); switch with wiki_use. See wiki_help bundle.',
      ),
    ].join('\n'),
    parameters: { type: 'object', properties: {} },
    output: out,
    async execute() {
      try {
        const c = await loadCore()
        const rows = await c.listBundles(effectiveConfig())
        const active = await globalActive()
        const lines = rows.map((r) => {
          const m = r.active ? t('  ← 全局默认', '  ← global default') : ''
          return `[${r.name}] ${r.path}${m}`
        })
        lines.push('', t(`当前生效目录：${active.path}`, `Active directory: ${active.path}`))
        lines.push('', t(
          '切换：wiki_use <name>；注册新目录：~/.agents/wiki-registry.json 或插件配置 dataDirs（详见 wiki_help bundle）。',
          'Switch: wiki_use <name>; register a new directory: ~/.agents/wiki-registry.json or plugin config dataDirs (see wiki_help bundle).',
        ))
        return { text: lines.join('\n').slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_use ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_use',
    description: [
      t(
        '切换当前 wiki 目录分支（全局默认）。name = bundle 名（wiki_dirs 查看）或 default。',
        'Switch the current wiki directory branch (global default). name = bundle name (see wiki_dirs) or default.',
      ),
      t('写注册表 active，影响所有形态与新会话。', 'Writes active to the registry; affects all forms and new sessions.'),
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: t('bundle 名（wiki_dirs 查看）或 default', 'Bundle name (see wiki_dirs) or default') },
      },
      required: ['name'],
    },
    output: out,
    async execute(args) {
      try {
        const c = await loadCore()
        const resolved = await c.resolveBundleRoot(effectiveConfig(), { name: String(args.name) })
        await c.writeRegistryActive(resolved.name)
        invalidateCaches()
        return { text: t(
          `已切换到 ${resolved.name} → ${resolved.path}\n（已设为全局默认，所有形态与新会话生效）`,
          `Switched to ${resolved.name} → ${resolved.path}\n(set as the global default; affects all forms and new sessions)`,
        ) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_help ——
  registerTool(ctx.tools, () => ({
    name: 'wiki_help',
    description: t(
      '查 llm-wiki 机制文档：保留文件一览 / 怎么写目录 AGENTS.md / 怎么写 APPEND_SYSTEM_PROMPT.md（分类行为注入）/ OKF frontmatter 速查 / 门控判定逻辑 / 在线同步（Git 远端）。想给某分类加行为规则或门控时先查它。',
      'Look up llm-wiki mechanics documentation: reserved files / how to write directory AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md (category behavior injection) / OKF frontmatter cheat sheet / gate logic / online sync (Git remote). Check it before adding behavior rules or gates to a category.',
    ),
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string', description: t('主题：quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt（缺省 quickstart）', 'Topic: quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt (default quickstart)') } },
    },
    output: out,
    async execute(args) {
      try {
        const c = await loadCore()
        return { text: c.getHelp(args.topic).slice(0, effectiveConfig().maxGetChars) }
      } catch (e) { return strErr(e) }
    },
  }))

  // —— wiki_sync ——（本地目录 → Git 远端）
  registerTool(ctx.tools, () => ({
    name: 'wiki_sync',
    description: [
      t(
        '在线知识库同步（多台机器/多人/多个 agent 读写同一份 bundle）：本地目录 bundle 走 Git 远端。',
        'Online knowledge base sync (multiple machines / people / agents read and write the same bundle): local directory bundles use a Git remote.',
      ),
      t(
        'status 看远端/分支/ahead-behind/脏文件/冲突；sync 提交+拉取合并+推送；pull 只拉；push 只推；init 挂远端并首推；clone 克隆远端。',
        'status shows remote/branch/ahead-behind/dirty files/conflicts; sync commits + fetches/merges + pushes; pull only pulls; push only pushes; init attaches a remote and pushes the first time; clone clones a remote.',
      ),
      t(
        '冲突策略：index.md 本地重生成、log.md 取并集 → 永不阻塞；概念/AGENTS.md 两侧都改会停止同步并报清单，绝不 force/覆盖。',
        'Conflict strategy: index.md is regenerated locally and log.md is merged as a union → never blocks; if concepts/AGENTS.md changed on both sides, sync stops and reports the list, never forcing or overwriting.',
      ),
      t('凭证与认证交给 git。详见 wiki_help sync。', 'Credentials and authentication are left to git. See wiki_help sync.'),
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: t('status=只读 | sync=双向同步 | pull=只拉 | push=只推 | init=初始化（git 远端） | clone=克隆 git 远端', 'status=read-only | sync=two-way sync | pull=pull only | push=push only | init=initialize (Git remote) | clone=clone Git remote'), enum: ['status', 'sync', 'pull', 'push', 'init', 'clone'] },
        message: { type: 'string', description: t('git sync 时的提交信息（缺省自动生成）', 'Commit message for git sync (auto-generated if omitted)') },
        bundle: { type: 'string', description: t('目标命名 bundle（缺省=当前生效目录）', 'Target named bundle (default = currently active directory)') },
        remote: { type: 'string', description: t('init：远端 URL', 'init: remote URL') },
        url: { type: 'string', description: t('clone：远端 URL', 'clone: remote URL') },
        dir: { type: 'string', description: t('clone：本地目标目录（须不存在或为空）', 'clone: local target directory (must not exist or must be empty)') },
        name: { type: 'string', description: t('init/clone：同时注册为命名 bundle（各形态共享注册表）', 'init/clone: also register as a named bundle (shared registry across forms)') },
        use: { type: 'boolean', description: t('init/clone：注册后设为全局默认分支', 'init/clone: set as global default after registering') },
        branch: { type: 'string', description: t('init：初始分支名（缺省 main）', 'init: initial branch name (default main)') },
      },
      required: ['action'],
    },
    output: out,
    async execute(args) {
      try {
        const c = await loadCore()
        const action = String(args.action || '')

        if (action === 'clone') {
          if (!args.url || !args.dir) return { text: t('clone 需要 url 与 dir 参数。', 'clone requires url and dir.') }
          const r = await c.gitClone(String(args.url), String(args.dir), { name: args.name, use: args.use === true })
          if (r.ok) invalidateCaches()
          return { text: formatGitResult(action, r) }
        }

        const active = args.bundle
          ? await c.resolveBundleRoot(effectiveConfig(), { name: String(args.bundle) })
          : await resolveActive()

        if (action === 'status') {
          return { text: formatGitResult('status', await c.gitStatus(active.path)) }
        }
        if (action === 'sync' || action === 'push' || action === 'pull') {
          const r = await c.gitSync(active.path, { message: args.message, push: action !== 'pull' })
          invalidateCaches()
          return { text: formatGitResult(action, { ...r, bundle: active }) }
        }
        if (action === 'init') {
          const r = await c.gitInit(active.path, { remote: args.remote, branch: args.branch, name: args.name, use: args.use === true })
          invalidateCaches()
          return { text: formatGitResult('init', { ...r, bundle: active }) }
        }
        return { text: t(
          `未知 action「${args.action}」：可用 status | sync | pull | push | init | clone。`,
          `Unknown action "${args.action}": use status | sync | pull | push | init | clone.`,
        ) }
      } catch (e) { return strErr(e) }
    },
  }))
}
