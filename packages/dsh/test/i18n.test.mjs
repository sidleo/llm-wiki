/**
 * packages/dsh/test/i18n.test.mjs —— DSH 中英自动切换回归。
 *
 * 覆盖：
 * 1) 宿主：WIKI_LANG=en 初始提示词/上下文/工具说明/结果与错误为英文，用户 APPEND 原样保留；
 * 2) 客户端上报 /api/dsh-wiki/locale 后：zh* → zh、其他 → en；提示词/上下文缓存失效；
 *    15 个 wiki_* 工具与 wiki_local 重注册（旧注册 dispose，在途调用持有的旧定义仍可执行）；
 * 3) 工作区上下文 label 随语言切换（当前工作区 / Current working directory）；
 * 4) 客户端产物：manifest 注入 locale 包、字典 zh/en 同键、slot 带 locale + label 函数、
 *    页面文案与应用后 locale 上报随切换更新。
 */
import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { apply } from '../wiki.mjs'
import { setLocale } from '../vendor-core/lib/i18n.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG = join(__dirname, '..')
const DEMO = join(PKG, '..', '..', 'examples', 'demo-bundle')

const prevLang = process.env.WIKI_LANG
const prevReg = process.env.WIKI_REGISTRY_FILE
after(() => {
  setLocale(null)
  if (prevLang === undefined) delete process.env.WIKI_LANG
  else process.env.WIKI_LANG = prevLang
  if (prevReg === undefined) delete process.env.WIKI_REGISTRY_FILE
  else process.env.WIKI_REGISTRY_FILE = prevReg
})

function makeReq(method, url, body, rawBody) {
  const req = { method, url, _h: {}, _q: [] }
  req.on = (evt, cb) => {
    ;(req._h[evt] = req._h[evt] || []).push(cb)
    req._flush()
    return req
  }
  req._emit = (evt, arg) => {
    req._q.push([evt, arg])
    req._flush()
  }
  req._flush = () => {
    const rest = []
    for (const [evt, arg] of req._q) {
      const listeners = req._h[evt]
      if (!listeners || !listeners.length) { rest.push([evt, arg]); continue }
      for (const cb of listeners) cb(arg)
    }
    req._q = rest
  }
  return req
}

async function callRoute(route, { method = 'GET', url = route.path, body, rawBody } = {}) {
  const req = makeReq(method, url, body, rawBody)
  const captured = { code: 200, body: null }
  const res = {
    writeHead(code) { captured.code = code },
    end(text) { captured.body = text ? JSON.parse(text) : null },
  }
  const pending = route.handler(req, res)
  const payload = rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined
  if (payload !== undefined) req._emit('data', Buffer.from(payload))
  req._emit('end')
  await pending
  return captured
}

function makeHost({ workspacePath } = {}) {
  const tools = new Map()
  const revisions = []
  const handlers = new Map()
  const routes = new Map()
  const disposers = []
  let registerCalls = 0
  const registry = {
    register(definition, options) {
      registerCalls++
      revisions.push(definition)
      const token = { definition, options, disposed: false }
      tools.set(definition.name, token)
      return () => {
        if (token.disposed) return
        token.disposed = true
        if (tools.get(definition.name) === token) tools.delete(definition.name)
      }
    },
  }
  const webServer = {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  }
  const services = {
    webServer,
    workspaceRegistry: workspacePath ? {
      async resolveByPath(cwd) {
        return cwd === workspacePath ? { path: workspacePath, sessionIds: ['member'] } : undefined
      },
    } : undefined,
  }
  const scoped = { get: (name) => services[name], tools: registry }
  const ctx = {
    on(evt, fn) { handlers.set(evt, fn) },
    tools: registry,
    inject(deps, cb) {
      if (deps.includes('webServer')) return cb(scoped)
      if (deps.includes('workspaceRegistry')) return cb({ get: (name) => services[name], tools: registry })
    },
    get: (name) => services[name],
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    logger: { warn() {}, error() {} },
  }
  return { ctx, tools, revisions, handlers, routes, registry, get registerCalls() { return registerCalls } }
}

async function assemble(handlers, agent) {
  const assembly = { sections: [], contexts: [] }
  await handlers.get('system-prompt/assemble')(assembly, { agent }, async () => assembly)
  return assembly
}

async function fixture() {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-i18n-'))
  const bundle = join(tmp, 'wiki')
  await cp(DEMO, bundle, { recursive: true })
  await writeFile(join(bundle, 'tables', 'APPEND_SYSTEM_PROMPT.md'), '# 表规则\n\n用前先 DESCRIBE 核对线上结构。\n', 'utf8')
  process.env.WIKI_REGISTRY_FILE = join(tmp, 'registry.json')
  return { tmp, bundle }
}

describe('DSH 宿主双语与语言切换', () => {
  test('WIKI_LANG=en：提示词/上下文/工具/结果与错误为英文，用户 APPEND 原样保留', async () => {
    setLocale(null)
    process.env.WIKI_LANG = 'en'
    const { tmp, bundle } = await fixture()
    try {
      const host = makeHost()
      apply(host.ctx, { dataDir: bundle, cacheTtlMs: 1_000_000 })
      await new Promise((r) => setTimeout(r, 20))
      const asm = await assemble(host.handlers, {})
      const section = asm.sections.find((s) => s.name === 'wiki-registry').text
      const context = asm.contexts.find((c) => c.name === 'wiki-registry:bundle').text
      assert.match(section, /^## Common knowledge base \(llm-wiki · OKF v0\.3\)/)
      assert.match(section, /【When you must consult the knowledge base】/)
      assert.doesNotMatch(section, /通用知识库/)
      assert.match(context, new RegExp(`Current knowledge base: .*\\(${bundle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`))
      assert.match(context, /Available directories: /)
      assert.doesNotMatch(context, /当前知识库|可用目录/)
      // 用户 APPEND 正文原样保留（不翻译）
      assert.match(context, /# 表规则/)
      assert.match(context, /用前先 DESCRIBE 核对线上结构。/)
      assert.match(context, /【Knowledge base custom rules】/)

      const list = host.tools.get('wiki_list').definition
      assert.match(list.description, /^Show a directory overview/)
      assert.equal(list.parameters.properties.type.description, 'Filter by type (e.g. Table / Attested Computation / Pitfall)')
      assert.match(host.tools.get('wiki_get').definition.description, /^Read a full concept/)
      assert.match(host.tools.get('wiki_create').definition.description, /^Add a concept/)
      assert.match(host.tools.get('wiki_sync').definition.description, /^Online knowledge base sync/)

      const got = await host.tools.get('wiki_get').definition.execute({ id: 'no/such' }, {})
      assert.match(got.text, /^Not found: no\/such/)
      const val = await host.tools.get('wiki_validate').definition.execute({}, {})
      assert.match(val.text, /OKF v0\.3 compliant ✓/)
      const rules = await host.tools.get('wiki_rules').definition.execute({}, {})
      assert.match(rules.text, /All rules in this bundle/)
      const dirs = await host.tools.get('wiki_dirs').definition.execute({}, {})
      assert.match(dirs.text, /Active directory: /)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })

  test('locale 路由：zh* → zh、其他 → en；缓存失效；工具重注册且旧定义仍可执行；校验失败返回 400', async () => {
    setLocale(null)
    process.env.WIKI_LANG = 'en'
    const { tmp, bundle } = await fixture()
    try {
      const host = makeHost()
      apply(host.ctx, { dataDir: bundle, cacheTtlMs: 1_000_000 })
      await new Promise((r) => setTimeout(r, 20))
      const route = host.routes.get('/api/dsh-wiki/locale')
      assert.ok(route, 'locale 路由应注册')
      const enAsm = await assemble(host.handlers, {})
      const enContext = enAsm.contexts.find((c) => c.name === 'wiki-registry:bundle').text
      const enList = host.tools.get('wiki_list')
      const enGet = host.tools.get('wiki_get')

      const resZh = await callRoute(route, { method: 'POST', body: { locale: 'zh-CN' } })
      assert.equal(resZh.code, 200, JSON.stringify(resZh.body))
      assert.deepEqual(resZh.body, { ok: true, locale: 'zh' })
      const zhList = host.tools.get('wiki_list')
      assert.notEqual(zhList, enList, '应重注册新定义')
      assert.match(enList.definition.description, /^Show a directory overview/, '旧定义对象不应被就地改写')
      assert.match(zhList.definition.description, /^列出 llm-wiki 知识库/)
      assert.equal(host.tools.get('wiki_get').definition.parameters.properties.id.description, 'Concept ID（如 tables/orders）或 title')
      assert.ok(host.tools.size === 15, `切换后工具数应为 15，实际 ${host.tools.size}`)
      assert.ok(host.revisions.some((d) => d.name === 'wiki_list' && /^Show/.test(d.description)))
      assert.ok(host.revisions.some((d) => d.name === 'wiki_list' && /^列出/.test(d.description)))

      // 缓存 TTL 很大，仍须立刻返回中文上下文/提示词
      const zhAsm = await assemble(host.handlers, {})
      const zhSection = zhAsm.sections.find((s) => s.name === 'wiki-registry').text
      const zhContext = zhAsm.contexts.find((c) => c.name === 'wiki-registry:bundle').text
      assert.match(zhSection, /^## 通用知识库（llm-wiki · OKF v0\.3）/)
      assert.match(zhContext, /当前知识库：/)
      assert.notEqual(zhContext, enContext)
      assert.match(zhContext, /用前先 DESCRIBE 核对线上结构/, '用户 APPEND 仍原样保留')

      const got = await host.tools.get('wiki_get').definition.execute({ id: 'no/such' }, {})
      assert.match(got.text, /^未找到: no\/such/)
      // 在途调用持有的旧定义仍可执行
      const oldCall = await enGet.definition.execute({ id: 'tables/orders' }, {})
      assert.match(oldCall.text, /tables\/orders/)

      // 不支持的宿主语言（ja）→ en
      const resJa = await callRoute(route, { method: 'POST', body: { locale: 'ja-JP' } })
      assert.deepEqual(resJa.body, { ok: true, locale: 'en' })
      assert.match(host.tools.get('wiki_list').definition.description, /^Show a directory overview/)
      const enAgain = await assemble(host.handlers, {})
      assert.match(enAgain.contexts.find((c) => c.name === 'wiki-registry:bundle').text, /Current knowledge base:/)

      // 非法输入 / 方法 / JSON
      const badType = await callRoute(route, { method: 'POST', body: { locale: 123 } })
      assert.equal(badType.code, 400)
      assert.equal(badType.body.ok, false)
      const badTag = await callRoute(route, { method: 'POST', body: { locale: 'zh en' } })
      assert.equal(badTag.code, 400)
      const badJson = await callRoute(route, { method: 'POST', rawBody: '{oops' })
      assert.equal(badJson.code, 400)
      assert.equal(badJson.body.ok, false)
      const wrongMethod = await callRoute(route, { method: 'GET' })
      assert.equal(wrongMethod.code, 405)
      const arr = await callRoute(route, { method: 'POST', rawBody: '[]' })
      assert.equal(arr.code, 400)
      // 失败请求不应改语言
      assert.match(host.tools.get('wiki_list').definition.description, /^Show a directory overview/)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })

  test('工作区上下文 label 与 wiki_local 定义随语言切换', async () => {
    setLocale(null)
    process.env.WIKI_LANG = 'en'
    const { tmp, bundle } = await fixture()
    const workspace = join(tmp, 'workspace')
    try {
      await writeFile(join(tmp, 'marker'), 'x')
      const { mkdir } = await import('node:fs/promises')
      await mkdir(workspace, { recursive: true })
      const host = makeHost({ workspacePath: workspace })
      apply(host.ctx, { dataDir: bundle, cacheTtlMs: 1_000_000 })
      await new Promise((r) => setTimeout(r, 20))
      const agent = { ctx: { get: (name) => name === 'workspaceRegistry' ? host.ctx.get('workspaceRegistry') : undefined }, session: { header: { id: 'member', cwd: workspace } } }
      const localEn = host.tools.get('wiki_local')
      assert.ok(localEn, 'workspaceRegistry 存在时应注册 wiki_local')
      assert.match(localEn.definition.description, /^Read and write the Wiki for the current workspace or project/)
      assert.match(localEn.definition.parameters.properties.root.description, /^Workspace\/project directory/)

      const asmEn = await assemble(host.handlers, agent)
      const wsEn = asmEn.contexts.find((c) => c.name === 'wiki-registry:workspace').text
      assert.match(wsEn, /\[Current working directory Wiki\]/)
      assert.doesNotMatch(wsEn, /当前工作区/)
      assert.match(wsEn, /Use `wiki_local` to read and write this Wiki/)

      const route = host.routes.get('/api/dsh-wiki/locale')
      const res = await callRoute(route, { method: 'POST', body: { locale: 'zh' } })
      assert.deepEqual(res.body, { ok: true, locale: 'zh' })
      const localZh = host.tools.get('wiki_local')
      assert.notEqual(localZh, localEn, 'wiki_local 也应重注册')
      assert.match(localEn.definition.description, /^Read and write the Wiki/, '旧定义保持不变')
      assert.match(localZh.definition.description, /^读写当前工作区或项目的 Wiki/)
      const asmZh = await assemble(host.handlers, agent)
      const wsZh = asmZh.contexts.find((c) => c.name === 'wiki-registry:workspace').text
      assert.match(wsZh, /【当前工作区 Wiki】/)
      assert.doesNotMatch(wsZh, /Current working directory/)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })
})

describe('DSH 客户端配置页双语', () => {
  test('manifest、字典、slot 注册与页面切换', async () => {
    setLocale(null)
    const pkg = JSON.parse(await readFile(join(PKG, 'package.json'), 'utf8'))
    assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
    assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
    assert.ok(pkg.files.includes('locale/*.json'))
    const zhMeta = JSON.parse(await readFile(join(PKG, 'locale', 'zh.json'), 'utf8'))
    const enMeta = JSON.parse(await readFile(join(PKG, 'locale', 'en.json'), 'utf8'))
    assert.ok(zhMeta.meta.title && enMeta.meta.title)
    assert.notEqual(zhMeta.meta.title, enMeta.meta.title)

    const { JSDOM } = await import('jsdom')
    const ReactMod = await import('react')
    const React = ReactMod.default || ReactMod
    const { createRoot } = await import('react-dom/client')
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1:3080/' })
    global.window = dom.window
    global.document = dom.window.document
    global.IS_REACT_ACT_ENVIRONMENT = true

    const calls = []
    const state = {
      ok: true,
      active: { name: '工作', path: '/tmp/wiki' },
      registryPath: '/tmp/wiki-registry.json',
      entries: [{ name: '工作', path: '/tmp/wiki', source: 'registry', shadowed: false, active: true, exists: true, isDir: true, isBundle: true }],
      git: { ok: true, version: 'git version 2' },
    }
    const git = { ok: true, remote: 'origin', branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0, dirty: [], conflicts: [], lastCommit: 'abc1234' }
    global.fetch = async (url, init) => {
      calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null })
      const u = String(url)
      const body = u.includes('/locale') ? { ok: true }
        : u.includes('/sync') ? { ok: true, bundle: state.active, backend: 'git', git }
          : state
      return { ok: true, status: 200, json: async () => body }
    }

    // 模拟 DSH LocaleRuntime：zh/en 字典 + 未知语言回落 en + subscribe/getSnapshot + bind
    const locale = {
      active: 'en',
      revision: 0,
      dicts: new Map(),
      listeners: new Set(),
      register(ns, dicts) {
        this.dicts.set(ns, dicts)
        return () => this.dicts.delete(ns)
      },
      bind(ns) {
        return (key, params) => {
          const dicts = this.dicts.get(ns) || {}
          const template = (dicts[this.active] && dicts[this.active][key]) || (dicts.en && dicts.en[key]) || key
          if (!params) return template
          return template.replace(/\{(\w+)\}/g, (m, name) => name in params ? String(params[name]) : m)
        }
      },
      getSnapshot() { return { active: this.active, revision: this.revision, locales: [] } },
      subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) },
      setActive(next) {
        this.active = next
        this.revision++
        for (const fn of [...this.listeners]) fn()
      },
    }

    let registration = null
    dom.window.__ModuleLoader__ = { load(reg) { registration = reg } }
    await import(pathToFileURL(join(PKG, 'lib', 'client.js')).href + '?i18n=' + Date.now())
    assert.ok(registration)
    const reactShim = { __esModule: true, default: React, ...React }
    const exports_ = registration.factory((spec) => {
      if (spec === 'react') return reactShim
      if (spec === 'react/jsx-runtime') return { jsx: React.createElement, jsxs: React.createElement, Fragment: React.Fragment }
      throw new Error('unexpected require: ' + spec)
    })
    assert.deepEqual([...exports_.inject].sort(), ['locale', 'slots'])

    const registrations = []
    const effects = []
    const slots = {
      inject(_name, cb) { cb() },
      register(opts, Comp) { registrations.push({ opts, Comp }); return () => {} },
    }
    exports_.apply({
      get: (name) => name === 'slots' ? slots : name === 'locale' ? locale : undefined,
      locale,
      effect(fn) { effects.push(fn()) },
    })

    // 字典 zh/en 同键；表单/按钮/健康摘要等英文串齐全
    const dicts = locale.dicts.get('dsh-wiki')
    assert.ok(dicts && dicts.zh && dicts.en)
    assert.deepEqual(Object.keys(dicts.zh).sort(), Object.keys(dicts.en).sort())
    assert.equal(dicts.en.nav, 'llm-wiki knowledge base')
    assert.equal(dicts.en.sectionBundles, 'Knowledge base directories')
    assert.equal(dicts.zh.sectionBundles, '知识库目录')
    assert.equal(dicts.en.bundlesTip.includes('Shared with the CLI version'), true)

    // apply 时上报当前语言（en）
    await new Promise((r) => setTimeout(r, 0))
    assert.ok(calls.some((c) => c.url === '/api/dsh-wiki/locale' && c.body && c.body.locale === 'en'))

    // 两个 slot 带 locale + label 函数（设置导航名跟随语言）
    assert.deepEqual(registrations.map((r) => r.opts.name), ['settings.section', 'plugins.bundle.config'])
    const section = registrations[0].opts
    assert.equal(section.locale, 'dsh-wiki')
    assert.equal(typeof section.label, 'function')
    assert.equal(section.label(), 'llm-wiki knowledge base')
    assert.equal(registrations[1].opts.locale, 'dsh-wiki')
    assert.equal(registrations[1].opts.key, '@sidleo3/dsh-wiki')

    // 模拟不支持语言 ja：字典回落 en
    locale.setActive('ja')
    assert.equal(section.label(), 'llm-wiki knowledge base')
    // 切换 zh：上报跟随；label 函数即时切中文
    locale.setActive('zh')
    assert.equal(section.label(), 'llm-wiki 知识库')
    await new Promise((r) => setTimeout(r, 0))
    assert.ok(calls.some((c) => c.url === '/api/dsh-wiki/locale' && c.body && c.body.locale === 'zh'))

    // 页面渲染：英文态 → 切回中文（重新渲染由 slot 的 locale revision 驱动，这里手动触发）
    const container = document.getElementById('root')
    const root = createRoot(container)
    const act = React.act || React.unstable_act
    locale.setActive('en')
    await act(async () => {
      root.render(React.createElement(registrations[0].Comp, { t: locale.bind('dsh-wiki') }))
      await new Promise((r) => setTimeout(r, 40))
    })
    let text = container.textContent
    assert.match(text, /llm-wiki knowledge base/)
    assert.match(text, /工作/)
    assert.match(text, /Knowledge base directories/)
    assert.match(text, /Online sync/)
    assert.match(text, /Checks & maintenance/)
    assert.match(text, /Add directory/)
    assert.equal(container.querySelector('input[name="dw-active"]').title, 'Set as default')
    assert.match(text, /Remote: origin/)
    assert.ok(!text.includes('知识库目录'))

    locale.setActive('zh')
    await act(async () => {
      root.render(React.createElement(registrations[0].Comp, { t: locale.bind('dsh-wiki') }))
      await new Promise((r) => setTimeout(r, 10))
    })
    text = container.textContent
    assert.match(text, /llm-wiki 知识库/)
    assert.match(text, /默认/)
    assert.match(text, /工作/)
    assert.match(text, /知识库目录/)
    assert.match(text, /在线同步/)
    assert.match(text, /检查与维护/)
    assert.match(text, /＋ 添加目录/)
    assert.equal(container.querySelector('input[name="dw-active"]').title, '设为默认')
    assert.match(container.querySelector('.dwTip').getAttribute('data-tip'), /命令行/)
    assert.ok(!text.includes('Knowledge base directories'))
    await act(() => root.unmount())
  })
})
