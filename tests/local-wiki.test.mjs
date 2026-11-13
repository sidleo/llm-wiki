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
