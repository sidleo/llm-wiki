/**
 * OpenCode V2 插件测试：
 * 用 mock ctx（tool.transform / session.hook / session.get）模拟宿主，验证
 * 16 个直连工具（JSON Schema 沿用 MCP/core，codemode:false）、工具执行、
 * wiki_local 取会话 location.directory、context hook 注入/规则刷新/错误处理、
 * 全局 wiki_use，以及 vendor-core 逐字节一致性。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS, buildConfig, OPENCODE_VERSION, PRODUCER } from '../lib/config.mjs'
import { loadCore } from '../lib/core.mjs'
import { SECTION_TEXT, buildSectionText, buildInjectedContext } from '../lib/instructions.mjs'
import { PLUGIN_ID, createOpenCodePlugin, adaptDescription } from '../lib/plugin.mjs'
import { createWiki as createMcpWiki } from '../../mcp/lib/tools.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const DEMO = join(REPO, 'examples', 'demo-bundle')

const WIKI_TOOLS = [
  'wiki_list', 'wiki_search', 'wiki_get', 'wiki_create', 'wiki_update',
  'wiki_validate', 'wiki_lint', 'wiki_ingest', 'wiki_deprecate', 'wiki_migrate', 'wiki_rules',
  'wiki_dirs', 'wiki_use', 'wiki_help', 'wiki_sync',
]
const ALL_TOOLS = [...WIKI_TOOLS, 'wiki_local']

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * mock OpenCode V2 插件上下文：
 *   ctx.location.directory = 插件实例加载位置（故意与会话目录不同）
 *   ctx.tool.transform     收集 editor.add 的工具定义
 *   ctx.session.hook       捕获 context hook 回调
 *   ctx.session.get        按 sessionID 返回 { location: { directory } }
 */
function createMockContext({ location, sessions = {}, failSessionGet = false } = {}) {
  const state = { tools: [], hooks: {}, sessionGets: [], toolTransforms: 0 }
  const ctx = {
    app: { version: '2.6.0' },
    location: { directory: location },
    options: {},
    session: {
      async get({ sessionID }) {
        state.sessionGets.push(sessionID)
        if (failSessionGet) throw new Error('session service unavailable')
        const session = sessions[sessionID]
        if (!session) throw new Error(`session not found: ${sessionID}`)
        return session
      },
      async hook(name, callback) {
        state.hooks[name] = callback
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback) {
        state.toolTransforms += 1
        callback({
          add(definition) {
            state.tools.push(definition)
          },
        })
        return { dispose: async () => {} }
      },
    },
  }
  return { ctx, state }
}

/** 临时目录 + 临时注册表（不碰用户 ~/.agents/wiki-registry.json 与真实 bundle）。 */
async function withTemp(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-wiki-'))
  const bundle = join(dir, 'bundle')
  await cp(DEMO, bundle, { recursive: true })
  const previous = process.env.WIKI_REGISTRY_FILE
  process.env.WIKI_REGISTRY_FILE = join(dir, 'registry.json')
  try {
    await fn({ dir, bundle, registry: process.env.WIKI_REGISTRY_FILE })
  } finally {
    if (previous === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = previous
    await rm(dir, { recursive: true, force: true })
  }
}

async function setupPlugin({ dir, bundle, config, sessions, failSessionGet = false, location }) {
  const core = await loadCore()
  const workdir = join(dir, 'work')
  const pluginLocation = location || join(dir, 'plugin-instance')
  await mkdir(workdir, { recursive: true })
  await mkdir(pluginLocation, { recursive: true })
  const sessionMap = sessions || { s1: { id: 's1', location: { directory: workdir } } }
  const { ctx, state } = createMockContext({
    location: pluginLocation,
    sessions: sessionMap,
    failSessionGet,
  })
  const plugin = createOpenCodePlugin({
    ctx,
    core,
    config: config || { dataDir: bundle, dataDirs: {} },
    version: OPENCODE_VERSION,
    producer: PRODUCER,
  })
  await plugin.setup()
  return { core, ctx, state, plugin, workdir, pluginLocation, sessions: sessionMap }
}

test('入口默认导出 Plugin.define 的 V2 插件；包元数据符合 npm / OpenCode 插件契约', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@sidleo3/opencode-wiki')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.version, '0.11.0')
  assert.equal(pkg.main, 'index.mjs')
  assert.equal(pkg.exports['.'], './index.mjs')
  assert.equal(pkg.exports['./server'], './index.mjs')
  assert.match(pkg.dependencies['@opencode/plugin'], /2\.6\.0/)

  const mod = await import('../index.mjs')
  assert.equal(mod.default.id, PLUGIN_ID)
  assert.equal(mod.default.id, 'opencode-wiki')
  assert.equal(typeof mod.default.setup, 'function')
  assert.equal(typeof mod.default.onContext, 'undefined', '入口只应暴露 Plugin.define 返回的 { id, setup }')
})

test('注册 16 个直连工具：15 个 wiki_* 参数与 MCP/DSH 同源，wiki_local 逐字沿用 core，全部 codemode:false', async () => {
  await withTemp(async ({ dir, bundle }) => {
    const { core, state, plugin } = await setupPlugin({ dir, bundle })
    assert.equal(plugin.id, 'opencode-wiki')
    assert.equal(plugin.tools.length, 16)
    assert.equal(state.tools.length, 16)
    assert.deepEqual(state.tools.map((t) => t.name).sort(), [...ALL_TOOLS].sort())

    const mcp = createMcpWiki({ core, config: { dataDir: bundle, dataDirs: {} } })
    for (const name of WIKI_TOOLS) {
      const tool = state.tools.find((t) => t.name === name)
      assert.ok(tool, `${name} 应注册`)
      assert.equal(typeof tool.execute, 'function', name)
      assert.equal(tool.input.type, 'object', name)
      assert.equal(tool.options.codemode, false, `${name} 必须显式关闭 Code Mode 才是直连工具`)
      assert.equal(tool.description.startsWith('【何时用】'), false, `${name} 去掉 MCP 专用触发段`)
      assert.ok(tool.description.length > 0)
      assert.deepEqual(tool.input, mcp.tools.get(name).parameters, `${name} 参数 schema 应与 MCP 形态一致`)
    }

    const local = state.tools.find((t) => t.name === 'wiki_local')
    assert.deepEqual(local.input, core.LOCAL_WIKI_TOOL.parameters)
    assert.equal(local.options.codemode, false)
    assert.match(local.description, /location\.directory/)
    assert.match(local.description, /\.llm-wiki\/workspace\//)
    assert.match(local.description, /无法定位时报错/)

    assert.equal(typeof state.hooks.context, 'function', '应注册 context hook')
    assert.equal(state.toolTransforms, 1)
  })
})

test('工具描述改写：只去掉 MCP 前缀说明，其余保持同源', () => {
  const raw = '【何时用】触发段\n读取单个概念完整正文'
  assert.equal(adaptDescription(raw), '读取单个概念完整正文')
  assert.equal(adaptDescription(raw).startsWith('【何时用】'), false)
  const rules = adaptDescription('查看规则（行为规则，= 连接时经 instructions 下发的内容）')
  assert.equal(rules.includes('连接时经 instructions'), false)
  assert.equal(rules.includes('每轮注入 system prompt'), true)
})

test('工具真实执行：list / search / get / validate / create 返回 V2 {content} 形态', async () => {
  await withTemp(async ({ dir, bundle }) => {
    const { state } = await setupPlugin({ dir, bundle })
    const exec = (name, input, sessionID = 's1') =>
      state.tools.find((t) => t.name === name).execute(input, { sessionID })

    const listed = await exec('wiki_list', {})
    assert.equal(typeof listed.content, 'string')
    assert.match(listed.content, /知识库清单（\d+ 个目录 \/ \d+ 个概念）/)
    assert.match(listed.content, /tables/)

    const found = await exec('wiki_search', { query: 'customers' })
    assert.match(found.content, /tables\/customers/)

    const got = await exec('wiki_get', { id: 'tables/customers' })
    assert.match(got.content, /customers/)
    assert.match(got.content, /backlinks/)

    const validated = await exec('wiki_validate', {})
    assert.match(validated.content, /OKF v0\.3 合规/)

    const help = await exec('wiki_help', { topic: 'files' })
    assert.match(help.content, /AGENTS\.md/)

    // 写入走 core，producer/version 记 OpenCode 形态
    const created = await exec('wiki_create', {
      path: 'notes/oc-note',
      type: 'Reference',
      body: '# Note\n\nwritten via opencode-wiki',
    })
    assert.match(created.content, /已创建 notes\/oc-note/)
    const saved = await readFile(join(bundle, 'notes', 'oc-note.md'), 'utf8')
    assert.match(saved, new RegExp(`agent:${PRODUCER}/${OPENCODE_VERSION}`))
    assert.equal(DEFAULTS.maxGetChars, 40000)
  })
})

test('wiki_local 使用会话 location.directory（而非插件实例 ctx.location.directory），写 <workspace>/.llm-wiki/workspace/', async () => {
  await withTemp(async ({ dir, bundle }) => {
    const { state, workdir, pluginLocation, sessions } = await setupPlugin({ dir, bundle })
    const local = state.tools.find((t) => t.name === 'wiki_local')

    const created = await local.execute(
      { action: 'create', path: 'notes/decision', type: 'Reference', body: '# Decision\n\nUse A.' },
      { sessionID: 's1' },
    )
    assert.equal(created.content, '已创建 notes/decision')
    assert.deepEqual(state.sessionGets, ['s1'])

    const file = join(workdir, '.llm-wiki', 'workspace', 'notes', 'decision.md')
    assert.equal(await exists(file), true, '应写到会话工作区的 .llm-wiki/workspace/')
    const saved = await readFile(file, 'utf8')
    assert.match(saved, new RegExp(`agent:${PRODUCER}/${OPENCODE_VERSION}`))
    assert.equal(await exists(join(pluginLocation, '.llm-wiki')), false, '不能写到插件实例目录')

    const listed = await local.execute({ action: 'list' }, { sessionID: 's1' })
    assert.match(listed.content, /notes\/decision/)
    const searched = await local.execute({ action: 'search', query: 'Decision' }, { sessionID: 's1' })
    assert.match(searched.content, /notes\/decision/)
    const got = await local.execute({ action: 'get', path: 'notes/decision' }, { sessionID: 's1' })
    assert.match(got.content, /Use A\./)

    // 另一个会话 → 另一个工作区
    const other = join(dir, 'other-work')
    await mkdir(other, { recursive: true })
    sessions.s2 = { id: 's2', location: { directory: other } }
    const created2 = await local.execute(
      { action: 'create', path: 'b', type: 'Reference', body: '# B' },
      { sessionID: 's2' },
    )
    assert.equal(created2.content, '已创建 b')
    assert.equal(await exists(join(other, '.llm-wiki', 'workspace', 'b.md')), true)
    assert.equal(await exists(join(workdir, '.llm-wiki', 'workspace', 'b.md')), false)

    // 缺少 sessionID / 会话不存在 → 可读错误，不抛到协议层
    const noSession = await local.execute({ action: 'list' }, {})
    assert.match(noSession.content, /^错误：.*sessionID/)
    const missing = await local.execute({ action: 'list' }, { sessionID: 'nope' })
    assert.match(missing.content, /^错误：无法读取会话 nope 的工作区/)
  })
})

test('context hook 每步注入恒定引导 + 当前 bundle/路径/目录 + APPEND 规则 + 当前会话工作区上下文；规则改动下一次生效', async () => {
  await withTemp(async ({ dir, bundle }) => {
    const { state, workdir, sessions } = await setupPlugin({ dir, bundle })
    const hook = state.hooks.context
    const append = join(bundle, 'APPEND_SYSTEM_PROMPT.md')

    await writeFile(append, '# 测试规则\n\n规则版本：V1-ALPHA\n')
    const event1 = { sessionID: 's1', system: [] }
    await hook(event1)
    assert.equal(event1.system.length, 1)
    assert.equal(event1.system[0].type, 'text')
    const text1 = event1.system[0].text
    assert.ok(text1.includes(SECTION_TEXT), '应包含完整恒定引导 SECTION_TEXT')
    assert.ok(text1.includes(`当前知识库：default（${bundle}）`))
    assert.ok(text1.includes('可用目录：'))
    assert.ok(text1.includes('### (bundle 根规则)'))
    assert.ok(text1.includes('规则版本：V1-ALPHA'))
    assert.ok(text1.includes(`【当前工作区 Wiki】${join(workdir, '.llm-wiki', 'workspace')}`))
    assert.ok(text1.includes('wiki_local'))

    // 规则改动，下一次调用（每个模型步骤）即生效：不缓存规则正文
    await writeFile(append, '# 测试规则\n\n规则版本：V2-BETA\n')
    const event2 = { sessionID: 's1', system: [] }
    await hook(event2)
    const text2 = event2.system[0].text
    assert.ok(text2.includes('V2-BETA'))
    assert.equal(text2.includes('V1-ALPHA'), false)

    // 保留宿主原有 system 项，只追加一个 text 块（不重复 push）
    const event3 = { sessionID: 's1', system: [{ type: 'text', text: 'HOST-SYSTEM' }] }
    await hook(event3)
    assert.equal(event3.system.length, 2)
    assert.equal(event3.system[0].text, 'HOST-SYSTEM')
    assert.equal(event3.system[1].type, 'text')
    assert.ok(event3.system[1].text.includes('V2-BETA'))

    // 每个会话按各自的 location.directory 生成工作区上下文
    const other = join(dir, 'other-work')
    await mkdir(other, { recursive: true })
    sessions.s2 = { id: 's2', location: { directory: other } }
    const event4 = { sessionID: 's2', system: [] }
    await hook(event4)
    const text4 = event4.system[0].text
    assert.ok(text4.includes(`【当前工作区 Wiki】${join(other, '.llm-wiki', 'workspace')}`))
    assert.equal(text4.includes(`【当前工作区 Wiki】${join(workdir, '.llm-wiki', 'workspace')}`), false)
  })
})

test('注入有预算上限：超长 APPEND 规则被截断并自述，不静默丢弃', async () => {
  await withTemp(async ({ dir, bundle }) => {
    const { state } = await setupPlugin({ dir, bundle })
    await writeFile(join(bundle, 'APPEND_SYSTEM_PROMPT.md'), '规则内容-'.repeat(5000))
    const event = { sessionID: 's1', system: [] }
    await state.hooks.context(event)
    const text = event.system[0].text
    assert.ok(text.length <= DEFAULTS.maxInjectedChars, `注入长度 ${text.length} 应不超过总预算`)
    assert.ok(text.includes(SECTION_TEXT), '恒定层必须完整保留在最前')
    assert.match(text, /上下文超限截断/)
  })
})

test('wiki_use 写共享注册表全局默认；下一次 context hook 注入新 bundle 与规则', async () => {
  await withTemp(async ({ dir, bundle, registry }) => {
    const second = join(dir, 'second')
    await cp(DEMO, second, { recursive: true })
    await writeFile(join(second, 'APPEND_SYSTEM_PROMPT.md'), '# 第二个库\n\n规则版本：SECOND-GAMMA\n')
    const { state } = await setupPlugin({
      dir,
      bundle,
      config: { dataDir: bundle, dataDirs: { second } },
    })

    const use = state.tools.find((t) => t.name === 'wiki_use')
    const used = await use.execute({ name: 'second' }, { sessionID: 's1' })
    assert.match(used.content, /已切换到 second/)
    assert.match(used.content, /SECOND-GAMMA/)

    const saved = JSON.parse(await readFile(registry, 'utf8'))
    assert.equal(saved.active, 'second', 'wiki_use 应写共享注册表 active')

    const event = { sessionID: 's1', system: [] }
    await state.hooks.context(event)
    const text = event.system[0].text
    assert.ok(text.includes(`当前知识库：second（${second}）`))
    assert.ok(text.includes('SECOND-GAMMA'))
    assert.equal(text.includes(`当前知识库：default（${bundle}）`), false)
  })
})

test('context hook 错误处理：会话查询失败 / bundle 无法解析 / 非法事件都不抛出，仍尽量注入', async () => {
  await withTemp(async ({ dir, bundle }) => {
    // 1) session.get 抛错：仍注入恒定层 + 全局 bundle，只是没有工作区上下文
    const failing = await setupPlugin({ dir, bundle, failSessionGet: true })
    const event1 = { sessionID: 's1', system: [] }
    await assert.doesNotReject(() => failing.state.hooks.context(event1))
    assert.equal(event1.system.length, 1)
    assert.ok(event1.system[0].text.includes(SECTION_TEXT))
    assert.ok(event1.system[0].text.includes(`当前知识库：default（${bundle}）`))
    assert.equal(event1.system[0].text.includes('【当前工作区 Wiki】'), false)

    // 2) 非法事件 / 无 system：不抛错
    await assert.doesNotReject(() => failing.state.hooks.context(null))
    await assert.doesNotReject(() => failing.state.hooks.context({ sessionID: 's1' }))

    // 3) bundle 解析失败：仍注入恒定层 + 工作区上下文，并提示未能解析
    const core = await loadCore()
    const brokenCore = {
      ...core,
      resolveBundleRoot: async () => {
        throw new Error('registry broken')
      },
    }
    const workdir = join(dir, 'broken-work')
    await mkdir(workdir, { recursive: true })
    const { ctx, state } = createMockContext({
      location: join(dir, 'broken-plugin'),
      sessions: { s1: { location: { directory: workdir } } },
    })
    const plugin = createOpenCodePlugin({
      ctx,
      core: brokenCore,
      config: { dataDir: bundle, dataDirs: {} },
    })
    await plugin.setup()
    const event2 = { sessionID: 's1', system: [] }
    await assert.doesNotReject(() => state.hooks.context(event2))
    assert.equal(event2.system.length, 1)
    const text = event2.system[0].text
    assert.ok(text.includes(SECTION_TEXT))
    assert.ok(text.includes('当前知识库：未能解析'))
    assert.ok(text.includes(`【当前工作区 Wiki】${join(workdir, '.llm-wiki', 'workspace')}`))
  })
})

test('配置优先级：options.dataDir > WIKI_DATA_DIR > 默认；dataDirs 合并且 options 同名优先', () => {
  assert.equal(buildConfig({ env: {}, options: {} }).dataDir, DEFAULTS.dataDir)
  assert.equal(
    buildConfig({ env: { WIKI_DATA_DIR: '/env-wiki' }, options: { dataDir: '/opt-wiki' } }).dataDir,
    '/opt-wiki',
  )
  assert.equal(buildConfig({ env: { WIKI_DATA_DIR: '/env-wiki' }, options: {} }).dataDir, '/env-wiki')
  const merged = buildConfig({
    env: { WIKI_BUNDLES: 'a=/env-a,b=/env-b' },
    options: { dataDirs: { b: '/opt-b', c: '/opt-c' } },
  })
  assert.deepEqual(merged.dataDirs, { a: '/env-a', b: '/opt-b', c: '/opt-c' })
  assert.deepEqual(buildConfig({ env: {}, options: null }).dataDirs, {})
})

test('SECTION_TEXT 是恒定引导，写明 OpenCode 原生工具与 wiki_local', () => {
  assert.match(SECTION_TEXT, /^## 通用知识库（llm-wiki · OKF v0\.3）/)
  assert.match(SECTION_TEXT, /wiki_list/)
  assert.match(SECTION_TEXT, /wiki_search/)
  assert.match(SECTION_TEXT, /wiki_get/)
  assert.match(SECTION_TEXT, /wiki_local/)
  assert.match(SECTION_TEXT, /当前会话工作区/)
  assert.equal(SECTION_TEXT.includes('mcp__<server>__'), false)
  assert.equal(SECTION_TEXT.includes('部分宿主会给 MCP 工具加前缀'), false)
})

test('adaptDescription 中文与英文的 MCP 专用前缀/说法都改写', () => {
  assert.equal(adaptDescription('【When to use】trigger\nRead a concept'), 'Read a concept')
  assert.equal(
    adaptDescription('View rules (behavioral rules = what is delivered via instructions at connect time)'),
    'View rules (behavioral rules = injected into the system prompt every turn)',
  )
})

test('WIKI_LANG=en：注入、工具描述、wiki_local 错误切英文；用户 APPEND 内容与路径原样保留', async () => {
  const previous = process.env.WIKI_LANG
  process.env.WIKI_LANG = 'en'
  try {
    await withTemp(async ({ dir, bundle }) => {
      await writeFile(join(bundle, 'APPEND_SYSTEM_PROMPT.md'), '# 用户规则\n\nMARKER-USER-ZH\n')
      const { core, state, workdir } = await setupPlugin({ dir, bundle })

      const event = { sessionID: 's1', system: [] }
      await state.hooks.context(event)
      const text = event.system[0].text
      assert.ok(text.startsWith(buildSectionText()), '英文恒定层应完整在最前')
      assert.match(text, /^## Common knowledge base \(llm-wiki · OKF v0\.3\)/)
      assert.ok(text.includes(`Current knowledge base: default (${bundle})`))
      assert.match(text, /Available directories: /)
      assert.match(text, /【Knowledge base custom rules】/)
      assert.match(text, /### \(bundle root rules\)/)
      assert.ok(text.includes('MARKER-USER-ZH'), '用户 APPEND 正文不翻译')
      assert.ok(text.includes(`[Current workspace Wiki] ${join(workdir, '.llm-wiki', 'workspace')}`))
      assert.equal(text.includes('【知识库自定义规则】'), false)
      assert.equal(text.includes('当前知识库：'), false)

      const local = state.tools.find((t) => t.name === 'wiki_local')
      assert.match(local.description, /Read and write the Wiki for the current workspace/)
      assert.match(local.description, /The workspace root comes from the current session/)
      assert.match(local.description, /location\.directory/)
      assert.match(local.description, /\.llm-wiki\/workspace\//)
      assert.equal(local.description.includes('工作区根取自'), false)
      assert.equal(local.options.codemode, false)
      assert.deepEqual(local.input, core.buildLocalWikiTool().parameters)

      const rules = state.tools.find((t) => t.name === 'wiki_rules')
      assert.match(rules.description, /^View the effective rules for a directory:/)
      assert.ok(
        rules.description.includes('(behavioral rules = injected into the system prompt every turn)'),
      )
      assert.equal(rules.description.includes('at connect time'), false)
      for (const def of state.tools) {
        assert.equal(def.description.startsWith('【何时用】'), false, def.name)
        assert.equal(def.description.startsWith('【When to use】'), false, def.name)
      }

      const noSession = await local.execute({ action: 'list' }, {})
      assert.match(noSession.content, /^Error: .*sessionID/)
      assert.match(noSession.content, /cannot locate the session workspace/)

      const injected = await buildInjectedContext({ core, active: null, workspaceRoot: '' })
      assert.match(injected, /^## Common knowledge base/)
      assert.match(injected, /Current knowledge base: could not be resolved/)
      assert.equal(injected.includes('当前知识库'), false)
    })
  } finally {
    if (previous === undefined) delete process.env.WIKI_LANG
    else process.env.WIKI_LANG = previous
  }
  if (previous === 'zh') {
    assert.match(buildSectionText(), /^## 通用知识库/, '恢复 zh 环境后应切回中文')
  } else if (previous === 'en') {
    assert.match(buildSectionText(), /^## Common knowledge base/, '恢复 en 环境后应切回英文')
  }
})

test('vendor-core 与 packages/core 逐字节一致；工具层与 packages/mcp/lib 逐字节一致', async () => {
  const coreRoot = join(REPO, 'packages', 'core')
  const coreLib = (await readdir(join(coreRoot, 'lib'))).filter((f) => f.endsWith('.mjs')).sort()
  const vendorLib = (await readdir(join(ROOT, 'vendor-core', 'lib'))).filter((f) => f.endsWith('.mjs')).sort()
  assert.deepEqual(vendorLib, coreLib, 'vendor-core/lib 文件集合应与 core/lib 一致')
  for (const rel of ['index.mjs', ...coreLib.map((f) => join('lib', f))]) {
    const a = await readFile(join(coreRoot, rel))
    const b = await readFile(join(ROOT, 'vendor-core', rel))
    assert.ok(a.equals(b), `vendor-core/${rel} 与 packages/core 不一致，运行 node packages/opencode/scripts/sync-vendor.mjs`)
  }
  for (const f of ['tools.mjs', 'format.mjs']) {
    const a = await readFile(join(REPO, 'packages', 'mcp', 'lib', f))
    const b = await readFile(join(ROOT, 'lib', f))
    assert.ok(a.equals(b), `lib/${f} 与 packages/mcp/lib/${f} 不一致，运行 node packages/opencode/scripts/sync-vendor.mjs`)
  }
})
