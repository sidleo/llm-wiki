import './locale-zh.mjs'

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../packages/dsh/wiki.mjs'
import { buildLocalWikiContext, readOkfVersion, runLocalWiki } from '../packages/core/index.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'local-wiki-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('the local bundle is lazy, keeps manual rules, and writes standard OKF', async (t) => {
  const scope = await fixture(t)
  const root = join(scope, '.llm-wiki', 'workspace')
  assert.match(await buildLocalWikiContext(scope, { label: '当前项目', commands: 'wiki_local' }), /每轮结束前/)
  assert.match(await runLocalWiki(scope, { action: 'list' }), /暂无条目/)
  await assert.rejects(runLocalWiki(scope, { action: 'update', path: 'missing' }), /概念不存在/)
  await assert.rejects(access(join(scope, '.llm-wiki')), { code: 'ENOENT' })

  await runLocalWiki(scope, { action: 'create', path: 'ops/release/build', type: 'Reference', body: 'Run the build.' })
  await assert.rejects(access(join(root, 'AGENTS.md')), { code: 'ENOENT' })
  assert.equal(await readOkfVersion(root), '0.2')
  assert.match(await readFile(join(root, 'ops', 'index.md'), 'utf8'), /release\/index\.md/)
  assert.match(await readFile(join(root, 'ops', 'release', 'index.md'), 'utf8'), /build\.md/)

  const agents = '# General rules\nUse UTC.\n\n## 门控\n- 需 human 确认: Reference\n### Nested gate detail\nFor every write.\n\n## Examples\nUse Markdown.\n'
  await writeFile(join(root, 'AGENTS.md'), agents)
  await writeFile(join(root, 'ops', 'AGENTS.md'), '# Operations\nUse release terminology.\n')
  await writeFile(join(root, 'APPEND_SYSTEM_PROMPT.md'), 'SHOULD_NOT_BE_INJECTED')
  const context = await buildLocalWikiContext(scope, { label: '当前项目', commands: 'wiki_local' })
  assert.match(context, /Use UTC/)
  assert.doesNotMatch(context, /需 human 确认|Nested gate detail|SHOULD_NOT_BE_INJECTED/)
  const rules = await runLocalWiki(scope, { action: 'rules', path: 'ops/release' })
  assert.match(rules, /Use UTC[\s\S]*Use Markdown[\s\S]*Use release terminology/)
  await runLocalWiki(scope, { action: 'update', path: 'ops/release/build', body: 'Run the new build.', confirmed: true })
  const saved = await readFile(join(root, 'ops/release/build.md'), 'utf8')
  assert.match(saved, /generated:[\s\S]*agent:llm-wiki/)
  assert.doesNotMatch(saved, /verified:/)
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), agents)
  assert.match(await runLocalWiki(scope, { action: 'search', query: 'new build' }), /ops\/release\/build/)
  assert.match(await runLocalWiki(scope, { action: 'get', path: 'ops/release/build' }), /Run the new build/)
  assert.match(await runLocalWiki(scope, { action: 'validate' }), /合规/)
  await runLocalWiki(scope, { action: 'create', path: 'project-fact', type: 'Reference', body: 'Only the project.' }, { projectId: 'project-1' })
  assert.doesNotMatch(await runLocalWiki(scope, { action: 'list' }), /project-fact/)
  assert.doesNotMatch(await runLocalWiki(scope, { action: 'list' }, { projectId: 'project-1' }), /ops\/release\/build/)
})

test('local Wiki rejects outside paths, reserved names and symlinked content', async (t) => {
  const scope = await fixture(t)
  const other = await fixture(t)
  const container = join(scope, '.llm-wiki')
  const root = join(container, 'workspace')
  const create = (path) => runLocalWiki(scope, { action: 'create', path, type: 'Reference', body: 'A fact.' })
  for (const path of ['../outside', '/absolute', 'nested\\..\\outside', 'nested/AGENTS', 'nested/log', 'index', 'APPEND_SYSTEM_PROMPT', 'nested/.hidden']) {
    await assert.rejects(create(path), /相对路径/)
  }
  await assert.rejects(access(root), { code: 'ENOENT' })
  await symlink(other, container, 'dir')
  await assert.rejects(create('fact'), /路径类型不符/)
  await rm(container)
  await mkdir(root, { recursive: true })
  await symlink(other, join(root, 'outside'), 'dir')
  await assert.rejects(create('outside/fact'), /路径类型不符/)
  await assert.rejects(runLocalWiki(scope, { action: 'rules', path: 'outside' }), /路径类型不符/)
  await symlink(other, join(container, 'projects'), 'dir')
  await assert.rejects(runLocalWiki(scope, { action: 'create', path: 'fact', type: 'Reference', body: 'A fact.' }, { projectId: 'p1' }), /路径类型不符/)
  await assert.rejects(runLocalWiki(scope, { action: 'list' }, { projectId: '../other-project' }), /项目 ID 格式无效/)
  await assert.rejects(access(join(other, 'fact.md')), { code: 'ENOENT' })
})

test('independent processes can record in the same bundle without losing index or log entries', async (t) => {
  const scope = await fixture(t)
  const moduleUrl = new URL('../packages/core/index.mjs', import.meta.url).href
  const code = `import { runLocalWiki } from ${JSON.stringify(moduleUrl)};
    await runLocalWiki(process.argv[1], { action: 'create', path: process.argv[2], type: 'Reference', body: 'A fact.' });`
  const paths = Array.from({ length: 6 }, (_, i) => `notes/fact-${i}`)
  await Promise.all(paths.map((path) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, scope, path])
    let error = ''
    child.stderr.on('data', (chunk) => { error += chunk })
    child.on('error', reject)
    child.on('close', (status) => status ? reject(new Error(error)) : resolve())
  })))
  const root = join(scope, '.llm-wiki', 'workspace')
  const log = await readFile(join(root, 'log.md'), 'utf8')
  const index = await readFile(join(root, 'notes', 'index.md'), 'utf8')
  for (const path of paths) {
    assert.ok(log.includes(`(${path}.md)`))
    assert.ok(index.includes(`(${path.split('/').pop()}.md)`))
  }
})

test('independent processes writing a secondary initialize the primary skeleton once', async (t) => {
  const main = await fixture(t)
  const secondary = await fixture(t)
  await runLocalWiki(secondary, { action: 'create', path: 'seed', type: 'Reference', body: 'Seed.' })
  const moduleUrl = new URL('../packages/core/index.mjs', import.meta.url).href
  const code = `import { runLocalWiki } from ${JSON.stringify(moduleUrl)};
    await runLocalWiki(JSON.parse(process.argv[1]), { action: 'create', path: process.argv[2], type: 'Reference', body: 'A secondary fact.', root: process.argv[3] });`
  const paths = Array.from({ length: 6 }, (_, i) => `notes/fact-${i}`)
  await Promise.all(paths.map((path) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--input-type=module', '-e', code, JSON.stringify([main, secondary]), path, secondary,
    ])
    let error = ''
    child.stderr.on('data', (chunk) => { error += chunk })
    child.on('error', reject)
    child.on('close', (status) => status ? reject(new Error(error)) : resolve())
  })))
  const mainWiki = join(main, '.llm-wiki', 'workspace')
  await access(join(mainWiki, 'index.md'))
  const log = await readFile(join(mainWiki, 'log.md'), 'utf8')
  assert.equal((log.match(/初始化默认知识库/g) || []).length, 1)
  for (const path of paths) await access(join(secondary, '.llm-wiki', 'workspace', `${path}.md`))
})

test('DSH injects and writes only for an actual workspace member using the session header', async (t) => {
  const parent = await fixture(t)
  const path = join(parent, 'workspace')
  const currentDir = join(parent, 'different')
  await Promise.all([mkdir(path), mkdir(currentDir), mkdir(join(parent, '.git'))])
  const workspace = { path, sessionIds: ['member'] }
  const registry = { async resolveByPath(cwd) { return cwd === path ? workspace : undefined } }
  const tools = new Map()
  const handlers = new Map()
  const ctx = {
    get: (name) => name === 'workspaceRegistry' ? registry : undefined,
    tools: { register(definition, options) { tools.set(definition.name, { definition, options }) } },
    on(event, handler) { handlers.set(event, handler) },
    inject(deps, callback) { if (deps.includes('workspaceRegistry')) callback(ctx) },
  }
  apply(ctx, { dataDir: join(parent, 'global') })
  const agent = (id) => ({ ctx, cwd: currentDir, session: { header: { id, cwd: path } } })
  const member = agent('member')
  const outsider = agent('outsider')
  const local = tools.get('wiki_local')
  assert.equal(await local.options.when({ agent: member }), true)
  assert.equal(await local.options.when({ agent: outsider }), false)
  async function assemble(agent) {
    const assembly = { sections: [], contexts: [] }
    await handlers.get('system-prompt/assemble')(assembly, { agent }, async () => assembly)
    return assembly
  }
  const active = await assemble(member)
  const inactive = await assemble(outsider)
  assert.deepEqual(active.sections, inactive.sections)
  const context = active.contexts.find((item) => item.name === 'wiki-registry:workspace')
  assert.equal(context.interpolate, false)
  assert.ok(context.text.includes(join(path, '.llm-wiki', 'workspace')))
  assert.match(context.text, /每轮结束前/)
  assert.ok(!inactive.contexts.some((item) => item.name === 'wiki-registry:workspace'))
  const input = { action: 'create', path: 'workspace-fact', type: 'Reference', body: 'Only this workspace.' }
  assert.match((await local.definition.execute(input, { agent: outsider })).text, /未加入/)
  await assert.rejects(access(join(path, '.llm-wiki')), { code: 'ENOENT' })
  assert.match((await local.definition.execute(input, { agent: member })).text, /已创建/)
  await access(join(path, '.llm-wiki', 'workspace', 'workspace-fact.md'))
  for (const other of [parent, currentDir, join(parent, 'global')]) {
    await assert.rejects(access(join(other, '.llm-wiki')), { code: 'ENOENT' })
  }
})

test('DSH 0.4.0 locates the project Wiki by session membership and the default environment main directory', async (t) => {
  const parent = await fixture(t)
  const main = join(parent, 'main')
  const secondary = join(parent, 'secondary')
  await Promise.all([mkdir(main), mkdir(secondary)])
  await runLocalWiki(secondary, { action: 'create', path: 'sec-fact', type: 'Reference', title: 'Secondary fact', body: 'Secondary only.' })
  const workspace = { defaultEnvironmentId: 'env-1', sessionIds: ['member'], title: 'multi-folder' }
  const resources = [{ kind: 'dir', path: main }, { kind: 'dir', path: secondary }]
  const environments = {
    mainDirectory(id) {
      assert.equal(id, 'env-1')
      return main
    },
    require(id) {
      assert.equal(id, 'env-1')
      return { resources }
    },
  }
  const registry = {
    resolveBySession(id) { return id === 'member' ? workspace : undefined },
    async resolveByPath() { throw new Error('0.4.0 不应按 cwd 反查工作区') },
    environments,
  }
  const tools = new Map()
  const handlers = new Map()
  const ctx = {
    get: (name) => name === 'workspaceRegistry' ? registry : undefined,
    tools: { register(definition, options) { tools.set(definition.name, { definition, options }) } },
    on(event, handler) { handlers.set(event, handler) },
    inject(deps, callback) { if (deps.includes('workspaceRegistry')) callback(ctx) },
  }
  apply(ctx, { dataDir: join(parent, 'global') })
  const agent = (id, cwd) => ({ ctx, session: { header: { id, cwd } } })
  const member = agent('member', secondary)
  const outsider = agent('outsider', main)
  const local = tools.get('wiki_local')
  assert.equal(await local.options.when({ agent: member }), true)
  assert.equal(await local.options.when({ agent: outsider }), false)
  async function assemble(agent) {
    const assembly = { sections: [], contexts: [] }
    await handlers.get('system-prompt/assemble')(assembly, { agent }, async () => assembly)
    return assembly
  }
  const active = await assemble(member)
  const inactive = await assemble(outsider)
  assert.deepEqual(active.sections, inactive.sections)
  const context = active.contexts.find((item) => item.name === 'wiki-registry:workspace')
  assert.equal(context.interpolate, false)
  assert.ok(context.text.includes(`主库（默认写入）：${main} → ${join(main, '.llm-wiki', 'workspace')}`))
  assert.ok(context.text.includes(`副库（可写）：${secondary} → ${join(secondary, '.llm-wiki', 'workspace')}`))
  assert.match(context.text, /拿不准就写主库/)
  assert.ok(!inactive.contexts.some((item) => item.name === 'wiki-registry:workspace'))
  const input = { action: 'create', path: 'workspace-fact', type: 'Reference', body: 'Only this workspace.' }
  assert.match((await local.definition.execute(input, { agent: outsider })).text, /未加入/)
  await assert.rejects(access(join(main, '.llm-wiki')), { code: 'ENOENT' })
  const created = await local.definition.execute(input, { agent: member })
  assert.match(created.text, /已创建/)
  assert.ok(created.text.includes('写入：主库'))
  assert.ok(created.text.includes(main))
  await access(join(main, '.llm-wiki', 'workspace', 'workspace-fact.md'))
  await assert.rejects(access(join(secondary, '.llm-wiki', 'workspace', 'workspace-fact.md')), { code: 'ENOENT' })
  const toSecondary = await local.definition.execute(
    { action: 'create', path: 'sec-new', type: 'Reference', body: 'Only secondary.', root: secondary },
    { agent: member },
  )
  assert.match(toSecondary.text, /已创建/)
  assert.ok(toSecondary.text.includes('写入：副库'))
  await access(join(secondary, '.llm-wiki', 'workspace', 'sec-new.md'))
  const listed = await local.definition.execute({ action: 'list' }, { agent: member })
  assert.ok(listed.text.includes(`【主库（默认写入）】${main}`))
  assert.ok(listed.text.includes(`【副库（可写）】${secondary}`))
  assert.match(listed.text, /sec-fact/)
  assert.match(listed.text, /workspace-fact/)
  const onlySecondary = await local.definition.execute({ action: 'list', root: secondary }, { agent: member })
  assert.match(onlySecondary.text, /sec-fact/)
  assert.doesNotMatch(onlySecondary.text, /workspace-fact/)
})

test('DSH 0.4 workspace fallbacks tolerate a missing mainDirectory or require(), reuse get(), and skip unusable resources', async (t) => {
  const parent = await fixture(t)
  const main = join(parent, 'main')
  const fallback = join(parent, 'fallback')
  const secondary = join(parent, 'secondary')
  const notDirectory = join(parent, 'not-a-directory')
  await Promise.all([mkdir(main), mkdir(fallback), mkdir(secondary)])
  await writeFile(notDirectory, 'not a directory')
  await runLocalWiki(secondary, { action: 'create', path: 'sec-fact', type: 'Reference', body: 'Secondary only.' })

  const workspace = { defaultEnvironmentId: 'env-1', sessionIds: ['member'], path: fallback }
  const resources = [
    { kind: 'dir', path: secondary },
    { kind: 'file', path: main },
    { kind: 'dir', path: secondary },
    { kind: 'dir', path: notDirectory },
    { kind: 'dir', path: join(parent, 'missing') },
  ]
  const registry = {
    resolveBySession(id) { return id === 'member' ? workspace : undefined },
    async resolveByPath() { throw new Error('0.4.0 不应按 cwd 反查工作区') },
    environments: {
      mainDirectory() { return null },
      require() { throw new Error('require unavailable') },
      get(id) {
        assert.equal(id, 'env-1')
        return { resources }
      },
    },
  }
  const tools = new Map()
  const handlers = new Map()
  const ctx = {
    get: (name) => name === 'workspaceRegistry' ? registry : undefined,
    tools: { register(definition, options) { tools.set(definition.name, { definition, options }) } },
    on(event, handler) { handlers.set(event, handler) },
    inject(deps, callback) { if (deps.includes('workspaceRegistry')) callback(ctx) },
  }
  apply(ctx, { dataDir: join(parent, 'global') })
  const agent = (id) => ({ ctx, session: { header: { id, cwd: secondary } } })
  const member = agent('member')
  const local = tools.get('wiki_local')
  assert.equal(await local.options.when({ agent: member }), true)
  assert.equal(await local.options.when({ agent: agent('outsider') }), false)
  async function assemble(target) {
    const assembly = { sections: [], contexts: [] }
    await handlers.get('system-prompt/assemble')(assembly, { agent: target }, async () => assembly)
    return assembly
  }
  const context = (await assemble(member)).contexts.find((item) => item.name === 'wiki-registry:workspace')
  assert.ok(context.text.includes(`主库（默认写入）：${fallback} → ${join(fallback, '.llm-wiki', 'workspace')}`))
  assert.ok(context.text.includes(`副库（可写）：${secondary} → ${join(secondary, '.llm-wiki', 'workspace')}`))
  assert.equal(context.text.split(`副库（可写）：${secondary} →`).length - 1, 1)
  assert.ok(!context.text.includes(`主库（默认写入）：${main}`))
  assert.match(context.text, /读取部分目录失败/)
  assert.ok(context.text.includes(notDirectory))
  assert.ok(!context.text.includes(join(parent, 'missing')))
  const got = await local.definition.execute({ action: 'get', path: 'sec-fact' }, { agent: member })
  assert.match(got.text, /sec-fact/)

  registry.resolveBySession = () => { throw new Error('lookup failed') }
  assert.equal(await local.options.when({ agent: member }), false)
  registry.resolveBySession = (id) => id === 'member' ? workspace : undefined
  workspace.path = undefined
  registry.environments.mainDirectory = () => join(parent, 'missing-main')
  assert.equal(await local.options.when({ agent: member }), false)
})

test('multi-root local Wiki reads existing libraries, writes primary by default, and only writes existing secondaries by root', async (t) => {
  const main = await fixture(t)
  const secondary = await fixture(t)
  const missing = await fixture(t)
  const mainWiki = join(main, '.llm-wiki', 'workspace')
  const secWiki = join(secondary, '.llm-wiki', 'workspace')
  await runLocalWiki(secondary, { action: 'create', path: 'sec-fact', type: 'Reference', title: 'Secondary fact', body: 'Only in secondary.' })
  await writeFile(join(secWiki, 'AGENTS.md'), '# Secondary rules\nSecondary rule.\n')

  assert.match(await runLocalWiki([main, secondary, missing], { action: 'list' }), new RegExp(`【主库（默认写入）】${main}`))
  const context = await buildLocalWikiContext([main, secondary, missing], { label: '当前项目', commands: 'wiki_local' })
  assert.ok(context.includes(`主库（默认写入）：${main} → ${mainWiki}`))
  assert.ok(context.includes(`副库（可写）：${secondary} → ${secWiki}`))
  assert.ok(!context.includes(missing))
  assert.match(context, /拿不准就写主库/)
  await assert.rejects(access(mainWiki), { code: 'ENOENT' })

  const searched = await runLocalWiki([main, secondary], { action: 'search', query: 'Secondary' })
  assert.ok(searched.includes(`【副库（可写）】${secondary}`))
  assert.match(searched, /sec-fact/)
  const got = await runLocalWiki([main, secondary], { action: 'get', path: 'sec-fact' })
  assert.ok(got.includes(`【副库（可写）】${secondary}`))
  assert.match(got, /Only in secondary/)

  assert.match(await runLocalWiki([main, secondary], { action: 'rules' }), /Secondary rule/)
  const secRules = await runLocalWiki([main, secondary], { action: 'rules', root: secondary })
  assert.match(secRules, /Secondary rule/)
  assert.doesNotMatch(secRules, /Main rule/)

  await assert.rejects(
    runLocalWiki([main, secondary], { action: 'update', path: 'sec-fact', body: 'wrong root' }),
    (error) => /概念不存在/.test(error.message) && /root/.test(error.message) && error.message.includes(secondary),
  )
  await assert.rejects(
    runLocalWiki([main, secondary, missing], { action: 'create', path: 'nope', type: 'Reference', body: 'x', root: missing }),
    /次要目录尚未建立知识库/,
  )
  await assert.rejects(access(join(missing, '.llm-wiki')), { code: 'ENOENT' })

  const updated = await runLocalWiki([main, secondary], { action: 'update', path: 'sec-fact', body: 'Updated in secondary.', root: secondary })
  assert.match(updated, /已更新/)
  assert.match(updated, /写入：副库/)
  assert.match(await readFile(join(secWiki, 'sec-fact.md'), 'utf8'), /Updated in secondary/)
  await access(join(mainWiki, 'index.md'))
  await access(join(mainWiki, 'log.md'))
  assert.match(await runLocalWiki(main, { action: 'validate' }), /OKF v0\.2 合规/)
  await writeFile(join(mainWiki, 'AGENTS.md'), '# Main rules\nMain rule.\n')
  const allRules = await runLocalWiki([main, secondary], { action: 'rules' })
  assert.ok(allRules.includes(`【主库（默认写入）】${main}`))
  assert.ok(allRules.includes(`【副库（可写）】${secondary}`))
  assert.match(allRules, /Main rule/)
  assert.match(allRules, /Secondary rule/)

  const created = await runLocalWiki([main, secondary], { action: 'create', path: 'main-fact', type: 'Reference', body: 'Main only.' })
  assert.match(created, /已创建/)
  assert.match(created, /写入：主库/)
  await access(join(mainWiki, 'main-fact.md'))
  await assert.rejects(access(join(secWiki, 'main-fact.md')), { code: 'ENOENT' })
  const createdSec = await runLocalWiki([main, secondary], { action: 'create', path: 'sec-new', type: 'Reference', body: 'Second.', root: secondary })
  assert.match(createdSec, /写入：副库/)
  await access(join(secWiki, 'sec-new.md'))
  await assert.rejects(access(join(mainWiki, 'sec-new.md')), { code: 'ENOENT' })

  await runLocalWiki([main, secondary], { action: 'create', path: 'shared', type: 'Reference', body: 'Primary copy.' })
  await runLocalWiki([main, secondary], { action: 'create', path: 'shared', type: 'Reference', body: 'Secondary copy.', root: secondary })
  const both = await runLocalWiki([main, secondary], { action: 'get', path: 'shared' })
  assert.ok(both.includes(`【主库（默认写入）】${main}`))
  assert.ok(both.includes(`【副库（可写）】${secondary}`))
  assert.match(both, /Primary copy/)
  assert.match(both, /Secondary copy/)
})

test('writing a secondary initializes the primary skeleton first and leaves the secondary untouched if the primary cannot be initialized', async (t) => {
  const main = await fixture(t)
  const secondary = await fixture(t)
  const mainWiki = join(main, '.llm-wiki', 'workspace')
  const secWiki = join(secondary, '.llm-wiki', 'workspace')
  await runLocalWiki(secondary, { action: 'create', path: 'seed', type: 'Reference', body: 'Seed.' })

  const created = await runLocalWiki(
    [main, secondary],
    { action: 'create', path: 'secondary-only', type: 'Reference', body: 'Only secondary.', root: secondary },
  )
  assert.match(created, /写入：副库/)
  await access(join(mainWiki, 'index.md'))
  await access(join(mainWiki, 'log.md'))
  await access(join(secWiki, 'secondary-only.md'))

  await rm(join(mainWiki, 'log.md'))
  await mkdir(join(mainWiki, 'log.md'))
  await assert.rejects(
    runLocalWiki(
      [main, secondary],
      { action: 'create', path: 'blocked-by-primary', type: 'Reference', body: 'Must not land.', root: secondary },
    ),
    /路径类型不符/,
  )
  await assert.rejects(access(join(secWiki, 'blocked-by-primary.md')), { code: 'ENOENT' })
})

test('validate does not claim an uninitialized library is OKF compliant', async (t) => {
  const main = await fixture(t)
  const secondary = await fixture(t)
  await runLocalWiki(secondary, { action: 'create', path: 'seed', type: 'Reference', body: 'Seed.' })
  const validated = await runLocalWiki([main, secondary], { action: 'validate' })
  const mainBlock = validated.split('\n\n').find((block) => block.includes('主库（默认写入）'))
  const secondaryBlock = validated.split('\n\n').find((block) => block.includes('副库（可写）'))
  assert.ok(mainBlock)
  assert.match(mainBlock, /该知识库尚未建立/)
  assert.doesNotMatch(mainBlock, /合规/)
  assert.match(secondaryBlock, /OKF v0\.2 合规/)

  const single = await fixture(t)
  assert.match(await runLocalWiki(single, { action: 'validate' }), /该知识库尚未建立/)
})

test('root accepts wiki roots and symlink aliases, deduplicates libraries, and prefers a scope over a wiki root', async (t) => {
  const parent = await fixture(t)
  const main = join(parent, 'main')
  const secondary = join(parent, 'secondary')
  const alias = join(parent, 'alias')
  await Promise.all([mkdir(main), mkdir(secondary)])
  await runLocalWiki(secondary, { action: 'create', path: 'sec-fact', type: 'Reference', body: 'Secondary.' })
  await symlink(main, alias, 'dir')

  const byWikiRoot = await runLocalWiki(
    [main, secondary],
    { action: 'list', root: join(secondary, '.llm-wiki', 'workspace') },
  )
  assert.match(byWikiRoot, /【副库（可写）】/)
  assert.match(byWikiRoot, /sec-fact/)

  const viaAlias = await runLocalWiki(
    [main, alias, secondary],
    { action: 'create', path: 'alias-fact', type: 'Reference', body: 'Via alias.', root: alias },
  )
  assert.match(viaAlias, /写入：主库/)
  await access(join(main, '.llm-wiki', 'workspace', 'alias-fact.md'))
  assert.match(await runLocalWiki([main, secondary], { action: 'list', root: 'primary' }), /主库（默认写入）/)
  const listed = await runLocalWiki([main, alias, secondary], { action: 'list' })
  assert.equal((listed.match(/主库（默认写入）/g) || []).length, 1)
  assert.ok(!listed.includes(`】${alias}`))
  assert.match(await runLocalWiki([main, secondary], { action: 'list', root: '' }), /主库（默认写入）[\s\S]*副库（可写）/)
  await assert.rejects(runLocalWiki([main, secondary], { action: 'list', root: 42 }), /root 必须是/)
  await assert.rejects(
    runLocalWiki([main, secondary], { action: 'list', root: join(parent, 'missing') }),
    /未找到指定的知识库/,
  )

  const outer = await fixture(t)
  const nestedScope = join(outer, '.llm-wiki', 'workspace')
  await mkdir(nestedScope, { recursive: true })
  await runLocalWiki(nestedScope, { action: 'create', path: 'only-nested', type: 'Reference', body: 'Nested.' })
  const nested = await runLocalWiki([outer, nestedScope], { action: 'list', root: nestedScope })
  assert.match(nested, /【副库（可写）】/)
  assert.match(nested, /only-nested/)
  await assert.rejects(runLocalWiki([], { action: 'list' }), /没有可用的工作区或项目主目录/)
  await assert.rejects(
    buildLocalWikiContext([], { label: '当前项目', commands: 'wiki_local' }),
    /没有可用的工作区或项目主目录/,
  )
})

test('multi-root reports unusable directories and only suggests exact concept IDs from other libraries', async (t) => {
  const main = await fixture(t)
  const secondary = await fixture(t)
  const broken = await fixture(t)
  await writeFile(join(broken, '.llm-wiki'), 'not a directory')
  await runLocalWiki(
    secondary,
    { action: 'create', path: 'notes/exact', type: 'Reference', title: 'Alias title', body: 'Secondary.' },
  )

  const listed = await runLocalWiki([main, secondary, broken], { action: 'list' })
  assert.match(listed, /读取部分目录失败/)
  assert.ok(listed.includes(broken))
  assert.match(listed, /notes\/exact/)
  const context = await buildLocalWikiContext([main, secondary, broken], { label: '当前项目', commands: 'wiki_local' })
  assert.match(context, /读取部分目录失败/)
  assert.ok(context.includes(broken))
  assert.match(context, /拿不准就写主库/)

  await assert.rejects(
    runLocalWiki([main, secondary, broken], { action: 'update', path: 'Alias title', body: 'Wrong.' }),
    (error) => /概念不存在/.test(error.message) && !/该概念在/.test(error.message),
  )
  await assert.rejects(
    runLocalWiki([main, secondary, broken], { action: 'update', path: 'notes/exact', body: 'Wrong library.' }),
    (error) => /该概念在/.test(error.message) && error.message.includes(secondary),
  )
})

test('multi-root context keeps the write policy and never cuts a library path when truncated', async (t) => {
  const parent = await fixture(t)
  const main = join(parent, 'main')
  await mkdir(main)
  const secondaries = Array.from({ length: 12 }, (_, i) => join(parent, `secondary-${i}-${'x'.repeat(40)}`))
  for (const scope of secondaries) await mkdir(join(scope, '.llm-wiki', 'workspace'), { recursive: true })
  const scopes = [main, ...secondaries]

  const policy = await buildLocalWikiContext(scopes, {
    label: '当前项目', commands: 'wiki_local', maxChars: 1,
  })
  assert.match(policy, /拿不准就写主库/)
  const limit = policy.length + 400
  const context = await buildLocalWikiContext(scopes, {
    label: '当前项目', commands: 'wiki_local', maxChars: limit,
  })
  assert.ok(context.length <= limit)
  assert.match(context, /拿不准就写主库/)
  assert.match(context, /另有 \d+ 个目录未列出/)
  for (const scope of scopes) {
    const marker = `：${scope} → `
    if (context.includes(marker)) assert.ok(context.includes(`${marker}${join(scope, '.llm-wiki', 'workspace')}`))
  }
})
