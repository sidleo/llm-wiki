#!/usr/bin/env node
/**
 * wiki CLI —— 镜像 llm-wiki core 的工具与 OKF 迁移能力，供任意 agent 以命令行使用。
 *
 * 用法：
 *   wiki list [--dataDir DIR] [--type T] [--status S]
 *   wiki search QUERY [--dataDir DIR] [--type T] [--tag TAG] [--limit N]
 *   wiki get ID [--dataDir DIR]        # 附该概念所在目录的生效规则
 *   wiki create PATH --type TYPE [--title T] [--description D] [--body FILE|TEXT] [--tags a,b] [--sources JSON] [--confirmed]
 *   wiki update ID [--title T] [--description D] [--body FILE] [--status S] [--sources JSON] [--confirmed] [--clear-status]
 *   wiki validate [--dataDir DIR]
 *   wiki migrate [--apply] [--to VER] [--dataDir DIR]   # OKF v0.2 → v0.3（缺省干跑）
 *   wiki lint [--dataDir DIR]
 *   wiki ingest SOURCE [--dataDir DIR] [--ref-dir DIR] [--allow-private]
 *   wiki deprecate DIR [--dataDir DIR]
 *   wiki status [--dataDir DIR]        # 一屏健康摘要（概念/目录、OKF、体检计数、在线同步）
 *   wiki rules [DIR] [--dataDir DIR]   # 不带 DIR = 载入全部 APPEND 规则（本应被注入的全文）
 *   wiki local <list|search|get|rules|create|update|validate|migrate> [--root DIR] [--path P] [--query Q]
 *   # 项目/工作区 Wiki：落点 <root>/.llm-wiki/workspace/（与 DSH 工作区同一布局，首次写入时创建）
 *   wiki prompt [--raw] [--full]      # 生成「宿主常驻要求」文本（贴进宿主的自定义指令/系统提示词）
 *   wiki dirs [--dataDir DIR]
 *   wiki use NAME [--local] [--dataDir DIR]   # 缺省写全局默认；--local 写当前项目指针
 *   wiki sync [status|pull|push] [--message M] [--dataDir DIR] [--wiki NAME]
 *   wiki sync init --remote URL [--branch B] [--name N] [--use]          # 本地目录 → Git 远端
 *   wiki sync clone URL DIR [--name N] [--use]
 *
 * 环境变量 WIKI_DATA_DIR 可覆盖默认数据目录 ~/.agents/wiki。
 * 多目录（命名 bundle）：注册表 ~/.agents/wiki-registry.json（env WIKI_REGISTRY_FILE 覆盖）；
 * --wiki NAME 指定分支（缺省用注册表 active 或 default）；wiki dirs 查看、wiki use 切换。
 */

import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { t } from './wiki-core/lib/i18n.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

// 加载 core：优先同目录 wiki-core（自包含安装），回退本仓库 packages/core（开发态），再回退 npm
async function loadCore() {
  const bundledCore = join(__dirname, 'wiki-core', 'index.mjs')
  try {
    readFileSync(bundledCore)
    return await import(pathToFileURL(bundledCore).href + '?t=' + Date.now())
  } catch {
    const devCore = join(__dirname, '..', '..', 'core', 'index.mjs')
    try {
      readFileSync(devCore)
      return await import(pathToFileURL(devCore).href + '?t=' + Date.now())
    } catch {
      return await import('@sidleo3/llm-wiki-core')
    }
  }
}

/** CLI 版本（写入门控的 producer 版本；随 package.json 同步）。 */
const CLI_VERSION = '0.11.1'

/**
 * 输出字符上限（与 dsh 插件 maxGetChars 同值）。CLI 无宿主上限，这里只为防
 * 「超长输出被终端/管道截断却无提示」——截断一律走 core.truncateByLine（按整行 + 明示省略）。
 */
const MAX_OUT_CHARS = 40000

function dataDirFromArgs(argv) {
  const i = argv.indexOf('--dataDir')
  if (i >= 0 && argv[i + 1]) return argv[i + 1]
  if (process.env.WIKI_DATA_DIR) return process.env.WIKI_DATA_DIR
  return join(homedir(), '.agents', 'wiki')
}

/**
 * skill 形态的规则落地方式：宿主不会注入 system prompt，
 * 于是让规则**随数据到达**——get/create/update 响应末尾附该目录生效规则
 * （APPEND 行为规则 + AGENTS.md 门控），agent 不必记得先载入。
 */
async function rulesAppendix(core, dataDir, dir) {
  try {
    const text = await core.formatRuleAppendix(dataDir, String(dir || ''))
    return text ? `\n\n${text}` : ''
  } catch {
    return ''
  }
}

/** concept id → 所在目录（bundle 相对）。 */
function dirOfId(id) {
  const s = String(id || '')
  return s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : ''
}

/** 解析数据目录：--wiki NAME 指定命名 bundle；显式 --dataDir/WIKI_DATA_DIR 为路径覆盖；
 *  两者都缺省时跟随注册表 active（或 default ~/.agents/wiki）。 */
/** 项目级默认库文件：<cwd>/.llm-wiki/bundle（一行库名）。CLI 宿主没有会话态，用项目目录当作用域。 */
function projectBundleFile(cwd = process.cwd()) {
  return join(cwd, '.llm-wiki', 'bundle')
}

function projectBundleName(cwd = process.cwd()) {
  try {
    const first = readFileSync(projectBundleFile(cwd), 'utf8').trim().split('\n')[0].trim()
    return first || ''
  } catch {
    return ''
  }
}

async function resolveDataDir(argv, core) {
  const name = arg(argv, '--wiki')
  const explicit = argv.includes('--dataDir') || !!process.env.WIKI_DATA_DIR
  if (name) return core.resolveBundleRoot({ dataDir: dataDirFromArgs(argv) }, { name })
  if (explicit) return { name: 'default', path: dataDirFromArgs(argv) }
  // 项目级默认（豆包一个任务=一个项目文件夹）
  const local = projectBundleName()
  if (local) {
    try {
      // 注意：resolveBundleRoot 是 async，必须 await，否则 rejected promise 不会进 catch
      return await core.resolveBundleRoot({ dataDir: dataDirFromArgs(argv) }, { name: local })
    } catch {
      console.error(t(
        `提示：${projectBundleFile()} 指向的库「${local}」不存在，已回退全局默认。用 wiki use <名字> --local 重新指定。`,
        `Note: the bundle "${local}" referenced by ${projectBundleFile()} does not exist; falling back to the global default. Re-select it with "wiki use <name> --local".`,
      ))
    }
  }
  return core.resolveBundleRoot({}, {})
}

function arg(argv, name, def) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] != null ? argv[i + 1] : def
}

function has(argv, name) {
  return argv.includes(name)
}

/** 提取非选项的位置参数：剥掉所有 --opt [value]（含 --opt=value）后取剩余。 */
function positional(argv) {
  const out = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      if (a.includes('=')) continue
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) i++
      continue
    }
    out.push(a)
  }
  return out
}

function bodyFrom(p) {
  if (!p) return ''
  // 若以 @ 开头视作文件路径，否则当字面正文
  if (p.startsWith('@')) {
    try {
      return readFileSync(p.slice(1), 'utf8')
    } catch {
      return p
    }
  }
  return p
}

function sourcesFrom(p) {
  if (p === undefined) return undefined
  const raw = p.startsWith('@') ? bodyFrom(p) : p
  try {
    return JSON.parse(raw)
  } catch (e) {
    console.error(t(`--sources 需为合法 JSON：${e.message}`, `--sources must be valid JSON: ${e.message}`))
    process.exit(1)
  }
}

/** wiki sync 结果文本化（与 DSH/pi 形态语义一致）。 */
function printSync(action, r) {
  if (action === 'status') {
    if (!r.ok) {
      console.log(t(
        `同步状态：不可用\n- ${r.error}${r.next ? `\n- 下一步：${r.next}` : ''}`,
        `Sync status: unavailable\n- ${r.error}${r.next ? `\n- Next step: ${r.next}` : ''}`,
      ))
      return
    }
    console.log(t(
      `同步状态：${r.remote || '(未配置远端)'}`,
      `Sync status: ${r.remote || '(no remote configured)'}`,
    ))
    console.log(t(
      `- 分支：${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : '（未设 upstream）'}`,
      `- Branch: ${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : ' (no upstream)'}`,
    ))
    console.log(t(`- 领先 ${r.ahead} / 落后 ${r.behind}`, `- Ahead ${r.ahead} / behind ${r.behind}`))
    console.log(t(`- 工作区改动：${r.dirty.length} 个文件`, `- Working tree changes: ${r.dirty.length} files`))
    if (r.conflicts.length) console.log(t(`- 冲突：${r.conflicts.join('、')}`, `- Conflicts: ${r.conflicts.join(', ')}`))
    console.log(t(`- 最后提交：${r.lastCommit || '(无)'}`, `- Last commit: ${r.lastCommit || '(none)'}`))
    return
  }
  if (r.ok) {
    if (action === 'clone') {
      console.log(t(
        `已克隆：${r.dir}${r.registered ? `（注册为「${r.registered}」）` : ''}`,
        `Cloned: ${r.dir}${r.registered ? ` (registered as "${r.registered}")` : ''}`,
      ))
    } else {
      console.log(t(
        `${action === 'init' ? '初始化完成' : '同步完成'}${r.bundle ? `：${r.bundle.name ? `${r.bundle.name} → ` : ''}${r.bundle.path}` : ''}`,
        `${action === 'init' ? 'Initialized' : 'Sync complete'}${r.bundle ? `: ${r.bundle.name ? `${r.bundle.name} → ` : ''}${r.bundle.path}` : ''}`,
      ))
      if (r.committed) console.log(t(`- 本地提交：${r.committed} 个文件`, `- Local commit: ${r.committed} files`))
      if (r.merged) console.log(t('- 已合并远端变更', '- Merged remote changes'))
      if (r.pushed) console.log(t('- 已推送', '- Pushed'))
      if (r.status) console.log(t(
        `- 现在：领先 ${r.status.ahead} / 落后 ${r.status.behind}`,
        `- Now: ahead ${r.status.ahead} / behind ${r.status.behind}`,
      ))
    }
    for (const s of r.steps || []) console.log(`  · ${s}`)
    return
  }
  console.error(t(
    `${action === 'init' ? '初始化' : '同步'}失败（${r.step || 'unknown'}）：${r.error || '未知错误'}`,
    `${action === 'init' ? 'Initialization' : 'Sync'} failed (${r.step || 'unknown'}): ${r.error || 'unknown error'}`,
  ))
  if (r.conflicts && r.conflicts.length) console.error(t(`- 冲突文件：${r.conflicts.join('、')}`, `- Conflicted files: ${r.conflicts.join(', ')}`))
  if (r.next) console.error(t(`- 下一步：${r.next}`, `- Next step: ${r.next}`))
}

/** 项目/工作区 Wiki 的可用动作（core local-wiki 语义）。 */
const LOCAL_ACTIONS = ['list', 'search', 'get', 'rules', 'create', 'update', 'validate', 'migrate']

/**
 * wiki local —— 读写 <root>/.llm-wiki/workspace/（DSH 工作区同一布局）。
 * 宿主没有会话态时由调用方显式给 --root（缺省 = 当前目录）；范围完全由这个目录决定，
 * 不接受 bundle 相对路径逃逸（core 的 local-wiki 已校验）。
 */
async function runLocal(core, rest) {
  const pos = positional(rest)
  const action = pos[0] || arg(rest, '--action') || ''
  if (!LOCAL_ACTIONS.includes(action)) {
    console.error(`usage: wiki local <${LOCAL_ACTIONS.join('|')}> [--root DIR] [--path P] [--query Q] [--type T] [--title T] [--description D] [--body TEXT|@FILE]`)
    process.exit(1)
  }
  const target = pos.slice(1).join(' ') || arg(rest, '--path') || arg(rest, '--query') || ''
  const root = resolve(arg(rest, '--root') || process.cwd())
  const params = { action }
  if (action === 'search') params.query = target
  else if (action !== 'list' && action !== 'validate' && action !== 'migrate') params.path = target
  if (action === 'migrate' && has(rest, '--apply')) params.apply = true
  for (const key of ['type', 'title', 'description']) {
    const v = arg(rest, `--${key}`)
    if (v !== undefined) params[key] = v
  }
  const body = arg(rest, '--body')
  if (body !== undefined) params.body = bodyFrom(body)
  const text = await core.runLocalWiki(root, params, { producer: 'wiki-cli', version: CLI_VERSION })
  console.log(core.truncateByLine(text, MAX_OUT_CHARS))
}

async function main() {
  const core = await loadCore()
  const args = process.argv.slice(2)
  const cmd = args[0]
  const rest = args.slice(1)
  // local 用显式 --root，不读全局注册表：先于 bundle 解析处理，注册表坏了也能跑
  if (cmd === 'local') {
    await runLocal(core, rest)
    return
  }
  const resolvedBundle = await resolveDataDir(args, core)
  const dataDir = resolvedBundle.path
  const resolved = resolvedBundle

  const fmtTitle = (c) => `${core.formatConceptRef(dataDir, c, { typePrefix: c.strong ? '★' : '' })}\n    ${c.description || ''}`

  switch (cmd) {
    case 'list': {
      const listType = arg(rest, '--type')
      const listStatus = arg(rest, '--status')
      const tree = await core.listBundle(dataDir, { type: listType, status: listStatus })
      if (!tree.length) { console.log(t('知识库为空或过滤后无概念', 'The knowledge base is empty or no concepts match the filter')); break }
      const scopeNote = [listType ? `type=${listType}` : '', listStatus ? `status=${listStatus}` : ''].filter(Boolean).join(' ')
      console.log(core.truncateByLine(core.renderOverview(tree, { scopeNote }), MAX_OUT_CHARS))
      break
    }
    case 'search': {
      const q = positional(rest).join(' ') || arg(rest, '--query')
      if (!q) { console.error('usage: wiki search QUERY'); process.exit(1) }
      const graph = await core.buildGraph(dataDir)
      const res = core.searchGraph(graph, q, {
        type: arg(rest, '--type'),
        tag: arg(rest, '--tag'),
        limit: Number(arg(rest, '--limit', '20')),
      })
      if (!res.length) {
        console.log(t(
          '无匹配。若这是工作中遇到的真实表/知识：可 `wiki create` 主动补录（Table 自动记录；新口径先与用户确认）。或 `wiki list` 看全貌 / `wiki lint` 看缺失。',
          'No matches. If this is a real table/concept you encountered while working, you can add it proactively with `wiki create` (Tables are recorded automatically; confirm new definitions with the user first). Or run `wiki list` for an overview / `wiki lint` to see what is missing.',
        ))
        break
      }
      for (const r of res) console.log(fmtTitle(r))
      break
    }
    case 'get': {
      const id = positional(rest).join(' ') || arg(rest, '--id')
      if (!id) { console.error('usage: wiki get ID'); process.exit(1) }
      const got = await core.getConcept(dataDir, id)
      if (!got) { console.error(t(`未找到: ${id}。若这是真实表/概念可用 wiki create 主动补录。`, `Not found: ${id}. If this is a real table/concept, you can add it proactively with wiki create.`)); process.exit(1) }
      if (got.ambiguous) { console.error(t(`标题「${id}」有多个候选: ${got.candidates.join(', ')}`, `Multiple candidates for title "${id}": ${got.candidates.join(', ')}`)); process.exit(1) }
      console.log(`${core.formatConceptRef(dataDir, got, { typePrefix: '# ' })}`)
      console.log(
        `type: ${got.type} | status: ${got.meta.status || 'stable'}`
        + `${(got.meta.generated || got.meta.verified) ? ` | trust: ${got.trust}` : ''}`
        + `${got.supersededBy ? ` | superseded_by: ${got.supersededBy}` : ''}`,
      )
      if (got.meta.runtime) console.log(`runtime: ${got.meta.runtime}`)
      if (got.desc) console.log(`\n${got.desc}`)
      console.log(`\n--- backlinks (${got.backlinks.length}) ---`)
      for (const b of got.backlinks) console.log(`  ${core.formatConceptRef(dataDir, b)}`)
      console.log(`\n--- body ---\n${got.body.trim()}`)
      console.log(await rulesAppendix(core, dataDir, dirOfId(got.id)))
      break
    }
    case 'create': {
      const id = positional(rest).join(' ') || arg(rest, '--path')
      if (!id) { console.error('usage: wiki create PATH --type TYPE [--title T] …'); process.exit(1) }
      const createType = arg(rest, '--type', '')
      if (createType) {
        const { dirname } = await import('node:path')
        const dir = dirname(id).replace(/\\/g, '/') === '.' ? '' : dirname(id).replace(/\\/g, '/')
        const gate = await core.gateForType(dataDir, dir, createType)
        if (gate.needConfirm && !has(rest, '--confirmed')) {
          console.error(t(
            `该写入需用户确认（AGENTS.md 门控规则${gate.via ? ' ' + gate.via : ''}要求 ${createType} 类写入需 human 确认）。先向用户展示并征得同意后加 --confirmed 重试。`,
            `This write requires user confirmation (AGENTS.md gate rule${gate.via ? ' ' + gate.via : ''} requires human confirmation for ${createType} writes). Show the proposed write to the user, get their approval, then retry with --confirmed.`,
          ))
          process.exit(2)
        }
      }
      const out = await core.createConcept(dataDir, {
        id,
        type: createType,
        title: arg(rest, '--title'),
        description: arg(rest, '--description'),
        tags: arg(rest, '--tags') ? arg(rest, '--tags').split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        status: arg(rest, '--status'),
        sources: sourcesFrom(arg(rest, '--sources')),
        supersededBy: arg(rest, '--superseded-by'),
        body: bodyFrom(arg(rest, '--body') || ''),
        opts: { confirmed: has(rest, '--confirmed'), user: process.env.WIKI_USER, producer: 'wiki-cli', version: CLI_VERSION },
      })
      const abs = core.conceptLinkTarget(dataDir, out.id)
      console.log(`created ${out.id}${abs ? `  ->  ${abs}` : ''}${core.formatLinkReport(out.linkReport)}`)
      console.log(await rulesAppendix(core, dataDir, dirOfId(out.id)))
      break
    }
    case 'update': {
      const id = positional(rest).join(' ') || arg(rest, '--id')
      if (!id) { console.error('usage: wiki update ID [--title T] …'); process.exit(1) }
      const patch = { opts: { confirmed: has(rest, '--confirmed'), user: process.env.WIKI_USER, producer: 'wiki-cli', version: CLI_VERSION } }
      const t = arg(rest, '--title'); if (t !== undefined) patch.title = t
      const d = arg(rest, '--description'); if (d !== undefined) patch.description = d
      const s = arg(rest, '--status'); if (s !== undefined) patch.status = s
      const sup = arg(rest, '--superseded-by'); if (sup !== undefined) patch.supersededBy = sup
      const tag = arg(rest, '--tags'); if (tag !== undefined) patch.tags = tag.split(',').map((x) => x.trim()).filter(Boolean)
      const type = arg(rest, '--type'); if (type !== undefined) patch.type = type
      const b = arg(rest, '--body'); if (b !== undefined) patch.body = bodyFrom(b)
      if (arg(rest, '--sources') !== undefined) patch.sources = sourcesFrom(arg(rest, '--sources'))
      const updatedRes = await core.updateConcept(dataDir, id, patch)
      const updatedAbs = core.conceptLinkTarget(dataDir, id)
      console.log(`updated ${id}${updatedAbs ? `  ->  ${updatedAbs}` : ''}${core.formatLinkReport(updatedRes.linkReport)}`)
      console.log(await rulesAppendix(core, dataDir, dirOfId(id)))
      break
    }
    case 'status': {
      // 一句话健康摘要：对齐 DSH 插件的体检面板（validate + lint + 同步）
      const v = await core.validateBundle(dataDir)
      const l = await core.lintBundle(dataDir)
      const tree = await core.listBundle(dataDir)
      const dirCount = tree.filter((t) => t.dir !== '').length
      const lines = []
      lines.push(t(
        `库：${resolvedBundle.name || 'default'}（${dataDir}）｜本地目录`,
        `Bundle: ${resolvedBundle.name || 'default'} (${dataDir}) | local directory`,
      ))
      lines.push(t(
        `概念 ${l.summary.concepts} 个 ｜ 目录 ${dirCount} 个`,
        `Concepts: ${l.summary.concepts} | Directories: ${dirCount}`,
      ))
      lines.push(t(
        `OKF：${v.ok ? '合规 ✓' : `不合规（${v.errors.length} 错 / ${v.warnings.length} 警）`}`,
        `OKF: ${v.ok ? 'compliant ✓' : `non-compliant (${v.errors.length} errors / ${v.warnings.length} warnings)`}`,
      ))
      lines.push(t(
        `体检：断链 ${l.summary.broken} ｜ 模糊链接 ${l.summary.fuzzy ?? 0} ｜ 孤儿 ${l.summary.orphans} ｜ 过期 ${l.summary.stale} ｜ 问题合计 ${l.issues.length}`,
        `Lint: broken links ${l.summary.broken} | fuzzy links ${l.summary.fuzzy ?? 0} | orphans ${l.summary.orphans} | stale ${l.summary.stale} | total issues ${l.issues.length}`,
      ))
      try {
        const st = await core.gitStatus(dataDir)
        if (!st.ok) lines.push(t('在线同步：未配置远端（wiki sync init --remote URL）', 'Online sync: no remote configured (wiki sync init --remote URL)'))
        else if (!st.remote) lines.push(t('在线同步：未配置远端（wiki sync init --remote URL）', 'Online sync: no remote configured (wiki sync init --remote URL)'))
        else lines.push(t(
          `在线同步：${st.branch || '?'} → ${st.remote} ｜ 领先 ${st.ahead ?? 0} ｜ 落后 ${st.behind ?? 0}${st.dirty && st.dirty.length ? ` ｜ 未提交 ${st.dirty.length}` : ''}`,
          `Online sync: ${st.branch || '?'} → ${st.remote} | ahead ${st.ahead ?? 0} | behind ${st.behind ?? 0}${st.dirty && st.dirty.length ? ` | uncommitted ${st.dirty.length}` : ''}`,
        ))
      } catch (e) {
        lines.push(t(
          `在线同步：读取失败（${e instanceof Error ? e.message : String(e)}）`,
          `Online sync: failed to read status (${e instanceof Error ? e.message : String(e)})`,
        ))
      }
      console.log(lines.join('\n'))
      break
    }
    case 'validate': {
      const v = await core.validateBundle(dataDir)
      if (!v.ok) { for (const e of v.errors) console.error('ERROR ' + e); process.exit(1) }
      console.log(t('OKF v0.3 合规 ✓', 'OKF v0.3 compliant ✓'))
      for (const w of v.warnings) console.log('warn: ' + w)
      break
    }
    case 'migrate': {
      const r = await core.migrateBundle(dataDir, { apply: has(rest, '--apply'), to: arg(rest, '--to') || undefined })
      console.log(core.formatMigrateReport(r))
      if (r && r.ok === false) process.exit(1)
      break
    }
    case 'lint': {
      // fix 先跑，再体检——摘要与清单反映的是改后状态
      const fixed = has(rest, '--fix') ? await core.relinkBundle(dataDir, { apply: has(rest, '--apply') }) : null
      const l = await core.lintBundle(dataDir)
      if (!l.issues.length) console.log('lint clean ✓')
      for (const i of l.issues) console.log(`${i.sev === 'warn' ? 'WARN' : i.sev === 'info' ? 'info' : 'ERROR'}  [${i.kind}] ${i.msg}`)
      if (fixed) console.log(core.formatRelinkReport(fixed))
      console.log(`summary: ${JSON.stringify(l.summary)}`)
      break
    }
    case 'ingest': {
      const src = positional(rest).join(' ')
      if (!src) { console.error('usage: wiki ingest SOURCE'); process.exit(1) }
      const out = await core.ingestSource(dataDir, { source: src, refDir: arg(rest, '--ref-dir'), allowPrivate: has(rest, '--allow-private') }, { producer: 'wiki-cli', version: CLI_VERSION })
      console.log(core.formatIngestReport(out))
      if (out && out.ok === false) process.exit(1)
      break
    }
    case 'deprecate': {
      const dir = positional(rest).join(' ') || ''
      const out = await core.deprecateDir(dataDir, dir)
      console.log(`deprecated ${out.deprecated}/${out.total} concepts`)
      break
    }
    case 'rules': {
      const dir = positional(rest).join(' ')
      if (!dir) {
        // 不带目录 = 载入「本应被注入 system prompt」的规则全文（skill 形态没有注入钩子，这是替代入口）
        const appends = await core.collectInjectPrompts(dataDir)
        const rules = await core.resolveRules(dataDir, '')
        const text = core.formatRuleContext({ dir: '', appends, rules }, {
          title: t(
            '【本 bundle 全部规则】（APPEND 为行为规则 = 本应被注入 system prompt 的全文）',
            '[All rules in this bundle] (APPEND files are behavior rules = the full text that would be injected into the system prompt)',
          ),
        })
        console.log(text || t('(no rules: 既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md)', '(no rules: neither APPEND_SYSTEM_PROMPT.md nor AGENTS.md found)'))
        break
      }
      const text = core.formatRuleContext(await core.ruleContextFor(dataDir, dir))
      console.log(text || `(no rules for ${dir})`)
      break
    }
    case 'sync': {
      const pos = positional(rest)
      const sub = pos[0] || 'sync'
      if (!['status', 'sync', 'pull', 'push', 'init', 'clone'].includes(sub)) {
        console.error(t(
          `未知 sync 子命令「${pos[0]}」：可用 status | sync | pull | push | init | clone。`,
          `Unknown sync subcommand "${pos[0]}": use one of status | sync | pull | push | init | clone.`,
        ))
        process.exit(1)
      }

      if (sub === 'clone') {
        const url = pos[1] || arg(rest, '--url')
        const dir = pos[2] || arg(rest, '--dir')
        if (!url || !dir) {
          console.error('usage: wiki sync clone <URL> <DIR> [--name N] [--use]')
          process.exit(1)
        }
        const r = await core.gitClone(url, dir, { name: arg(rest, '--name'), use: has(rest, '--use') })
        printSync('clone', r)
        if (!r.ok) process.exit(1)
        break
      }

      if (sub === 'init') {
        const r = await core.gitInit(dataDir, {
          remote: arg(rest, '--remote'),
          branch: arg(rest, '--branch'),
          name: arg(rest, '--name'),
          use: has(rest, '--use'),
        })
        printSync('init', { ...r, bundle: { name: '', path: dataDir } })
        if (!r.ok) process.exit(1)
        break
      }

      if (sub === 'status') {
        const r = await core.gitStatus(dataDir)
        printSync('status', r)
        if (!r.ok) process.exit(1)
        break
      }
      const r = await core.gitSync(dataDir, { message: arg(rest, '--message'), push: sub !== 'pull' })
      printSync(sub, { ...r, bundle: { name: '', path: dataDir } })
      if (!r.ok) process.exit(1)
      break
    }
    case 'index': {
      const dir = positional(rest).join(' ') || ''
      await core.updateIndex(dataDir, { dirs: [dir] })
      console.log(`index updated for ${dir || '(root)'}`)
      break
    }
    case 'dirs': {
      const rows = await core.listBundles({ dataDir: dataDirFromArgs(args) })
      for (const r of rows) {
        console.log(`${r.active ? '*' : ' '} ${r.kind}[${r.name}] ${r.path}${r.active ? t('  ← 全局默认', '  ← global default') : ''}`)
      }
      console.log(t(`\n当前生效目录：${dataDir}`, `\nActive directory: ${dataDir}`))
      console.log(t(
        '\n切换：wiki use <name>（全局默认）或用 --local 写当前项目指针；注册新目录：编辑 ~/.agents/wiki-registry.json（详见 wiki help bundle）',
        '\nSwitch: wiki use <name> (global default), or --local to write this project\'s pointer; register a new directory by editing ~/.agents/wiki-registry.json (see wiki help bundle)',
      ))
      break
    }
    case 'use': {
      const name = positional(rest).join(' ') || arg(rest, '--name')
      if (!name) { console.error('usage: wiki use NAME [--local]'); process.exit(1) }
      const resolved = await core.resolveBundleRoot({ dataDir: dataDirFromArgs(args) }, { name })
      if (has(rest, '--local')) {
        // 项目级默认：只影响本目录及其子目录里的命令，不写全局注册表
        await mkdir(dirname(projectBundleFile()), { recursive: true })
        await writeFile(projectBundleFile(), `${resolved.name}\n`)
        console.log(t(
          `[${resolved.name}] ${resolved.path}（已写进 ${projectBundleFile()}，本项目内的命令都用它）`,
          `[${resolved.name}] ${resolved.path} (written to ${projectBundleFile()}; commands in this project will use it)`,
        ))
      } else {
        await core.writeRegistryActive(resolved.name)
        console.log(t(
          `[${resolved.name}] ${resolved.path}（已设为全局默认，所有形态与新会话生效）`,
          `[${resolved.name}] ${resolved.path} (set as the global default; applies to all forms and new sessions)`,
        ))
      }
      break
    }
    case 'prompt': {
      // 给「不自带注入能力」的宿主（豆包 / WorkBuddy / 其他 GUI agent）配常驻要求：
      // 打印可直接粘贴的文本，由用户或 agent 写进宿主的自定义指令 / 系统提示词 / AGENTS.md
      // --mcp：宿主已配 wiki MCP 服务端时改用 MCP 工具文案（避免引导它去 bash 调 CLI）
      const full = has(rest, '--full')
      const form = has(rest, '--mcp') ? 'mcp' : 'cli'
      let name = ''
      let path = ''
      try {
        const r = await core.resolveBundleRoot({ dataDir: dataDirFromArgs(args) }, {})
        name = r.name
        path = r.path
      } catch {
        // 未注册也照常输出（正文里会提示先跑 wiki dirs）
      }
      const text = has(rest, '--raw')
        ? core.buildAgentPrompt({ name, path, full, form })
        : core.buildAgentPromptDoc({ name, path, full, form })
      console.log(text)
      break
    }
    case 'help': {
      const topic = positional(rest).join(' ') || arg(rest, '--topic')
      console.log(core.getHelp(topic))
      break
    }
    default:
      console.log(t(`wiki CLI — llm-wiki core 工具
用法: wiki <status|list|search|get|create|update|validate|migrate|lint|ingest|deprecate|rules|prompt|index|dirs|use|sync|local|help> [args] [--dataDir DIR] [--wiki NAME]
       wiki sync [status|pull|push] [--message M] | wiki sync init --remote URL
       wiki sync clone URL DIR [--name N] [--use]
       wiki prompt [--raw] [--full]   # 生成「宿主常驻要求」文本（贴进宿主的自定义指令/系统提示词）
       wiki local <list|search|get|rules|create|update|validate|migrate> [--root DIR] [--path P] [--query Q] [--apply]
       # 项目/工作区 Wiki：落点 <root>/.llm-wiki/workspace/（缺省 root = 当前目录）
主题: wiki help [quickstart|files|agents|append|frontmatter|gate|bundle|sync|ingest|migrate|prompt]`, `wiki CLI — llm-wiki core tools
Usage: wiki <status|list|search|get|create|update|validate|migrate|lint|ingest|deprecate|rules|prompt|index|dirs|use|sync|local|help> [args] [--dataDir DIR] [--wiki NAME]
   wiki sync [status|pull|push] [--message M] | wiki sync init --remote URL
   wiki sync clone URL DIR [--name N] [--use]
   wiki prompt [--raw] [--full]   # generate the "host standing instructions" text (paste into host custom instructions / system prompt)
    wiki local <list|search|get|rules|create|update|validate|migrate> [--root DIR] [--path P] [--query Q] [--apply]
   # Project/workspace Wiki: stored under <root>/.llm-wiki/workspace/ (default root = current directory)
Topics: wiki help [quickstart|files|agents|append|frontmatter|gate|bundle|sync|ingest|migrate|prompt]`))
      process.exit(cmd ? 1 : 0)
  }
}

main().catch((e) => {
  console.error(e && e.message ? e.message : e)
  process.exit(1)
})
