import './locale-zh.mjs'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'

import * as core from '../packages/core/index.mjs'
import { createWiki } from '../packages/mcp/lib/tools.mjs'
import { loadDshTools } from '../packages/mcp/test/helpers.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')

async function tmpBundle(prefix = 'wiki-p0-') {
  return mkdtemp(join(tmpdir(), prefix))
}

test('YAML 块标量、折叠与行内注释可正确解析和 round-trip', () => {
  assert.deepEqual(core.parseYaml('description: |\n  A multi-line\n  description.\n'), {
    description: 'A multi-line\ndescription.\n',
  })
  assert.deepEqual(core.parseYaml('description: >-\n  one\n  two\n\n  three\n'), {
    description: 'one two\nthree',
  })
  assert.deepEqual(core.parseYaml('type: Reference # note\ntitle: "A # B"\n'), {
    type: 'Reference',
    title: 'A # B',
  })
  const roundTrip = core.parseYaml(core.stringifyYaml({ description: 'A B\nC\n', title: 'A # B' }))
  assert.deepEqual(roundTrip, { description: 'A B\nC\n', title: 'A # B' })
})

test('迁移与重建索引保留块标量元数据；CRLF frontmatter 正常识别', async () => {
  const root = await tmpBundle()
  try {
    await writeFile(join(root, 'index.md'), '---\nokf_version: "0.2"\ntitle: My Wiki\ndescription: |\n  A multi-line\n  description.\nlicense: MIT\n---\n\n# Knowledge Bundle\n')
    await mkdir(join(root, 'sub'), { recursive: true })
    await writeFile(join(root, 'target.md'), '---\ntype: Reference\ntitle: Target\n---\n\nbody\n')
    await writeFile(join(root, 'sub', 'a.md'), '---\ntype: Reference\ntitle: A\ndescription: |\n  Line one\n  Line two\nresource: target.md\n---\n\nbody\n')
    const migrated = await core.migrateBundle(root, { apply: true })
    assert.equal(migrated.ok, true)
    const indexMeta = core.splitFrontmatter(await readFile(join(root, 'index.md'), 'utf8')).meta
    assert.equal(indexMeta.description, 'A multi-line\ndescription.\n')
    assert.equal(indexMeta.title, 'My Wiki')
    assert.equal(indexMeta.license, 'MIT')
    assert.equal(indexMeta.okf_version, '0.3')
    const a = await core.readConcept(root, 'sub/a')
    assert.equal(a.meta.description, 'Line one\nLine two\n')
    assert.equal(a.meta.resource, '/target.md')
  } finally {
    await rm(root, { recursive: true, force: true })
  }

  const crlfRoot = await tmpBundle('wiki-crlf-')
  try {
    await writeFile(join(crlfRoot, 'index.md'), ['---', 'okf_version: "0.3"', 'title: CRLF Wiki', 'description: hello', 'license: MIT', '---', '', '# Bundle', ''].join('\r\n'))
    await writeFile(join(crlfRoot, 'a.md'), ['---', 'type: Reference', 'title: A', '---', '', 'body', ''].join('\r\n'))
    const graph = await core.buildGraph(crlfRoot)
    assert.deepEqual([...graph.nodes.keys()], ['a'])
    const v = await core.validateBundle(crlfRoot)
    assert.equal(v.ok, true, v.errors.join('; '))
    await core.updateIndex(crlfRoot)
    const meta = core.splitFrontmatter(await readFile(join(crlfRoot, 'index.md'), 'utf8')).meta
    assert.equal(meta.okf_version, '0.3')
    assert.equal(meta.title, 'CRLF Wiki')
    assert.equal(meta.description, 'hello')
    assert.equal(meta.license, 'MIT')
  } finally {
    await rm(crlfRoot, { recursive: true, force: true })
  }
})

test('并发写入串行化且不丢 log；跨进程 appendLog 同样安全', async () => {
  const root = await tmpBundle()
  try {
    await Promise.all(Array.from({ length: 20 }, (_, i) => core.createConcept(root, {
      id: `notes/c${i}`, type: 'Reference', title: `C${i}`, body: `body ${i}`,
      opts: { producer: 'p0-test', version: '1' },
    })))
    let log = await readFile(join(root, 'log.md'), 'utf8')
    assert.equal((log.match(/\*\*Creation\*\*/g) || []).length, 20)
    assert.equal((await readdir(join(root, 'notes'))).filter((f) => f.endsWith('.md') && f !== 'index.md').length, 20)
    assert.equal((await readdir(join(root, 'notes'))).some((f) => f.includes('.tmp-')), false)

    const coreUrl = pathToFileURL(join(repoRoot, 'packages', 'core', 'index.mjs')).href
    const script = `import * as core from ${JSON.stringify(coreUrl)}; await core.appendLog(process.argv[1], 'Proc', process.argv[2])`
    await Promise.all(Array.from({ length: 6 }, (_, i) => execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', script, root, `p${i}`],
    )))
    log = await readFile(join(root, 'log.md'), 'utf8')
    assert.equal((log.match(/\*\*Proc\*\*/g) || []).length, 6)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('checkId / updateConcept 拒绝保留名、反斜杠、Windows 设备名与越界路径', async () => {
  for (const id of ['index', 'AGENTS', 'sub/index', 'con', '.hidden', 'name.', 'name ', 'a\\b', '..\\evil', '../secret', 'a:b', 'a?b']) {
    assert.ok(core.checkId(id), `${id} 应被拒绝`)
  }
  assert.equal(core.isReserved('INDEX.md'), true)
  assert.equal(core.isReserved('agents.md'), true)

  const base = await tmpBundle('wiki-path-')
  try {
    const bundle = join(base, 'bundle')
    await mkdir(bundle, { recursive: true })
    const outside = join(base, 'secret.md')
    await writeFile(outside, '---\ntype: Reference\ntitle: Secret\n---\n\nORIGINAL\n')
    await assert.rejects(() => core.createConcept(bundle, { id: 'index', type: 'Reference', title: 'Oops', body: 'body' }), /保留|reserved/)
    await assert.rejects(() => core.updateConcept(bundle, '../secret', { title: 'x' }), /\.\.|path|id/)
    assert.match(await readFile(outside, 'utf8'), /ORIGINAL/)
    await core.createConcept(bundle, { id: 'notes/ok', type: 'Reference', title: 'OK', body: 'body' })
    assert.equal((await core.readConcept(bundle, 'notes/ok')).title, 'OK')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('摄取大小写变体的保留名不会覆盖目录索引或规则文件', async () => {
  const root = await tmpBundle()
  const srcDir = await tmpBundle('wiki-reserved-')
  try {
    const src = join(srcDir, 'INDEX.md')
    await writeFile(src, '# Source index\n\ncontent\n')
    const r = await core.ingestSource(root, { source: src }, { producer: 'p0-test', version: '1' })
    assert.equal(r.ok, true)
    assert.equal(r.items[0].conceptId, 'references/INDEX-source')
    assert.match(await readFile(join(root, 'references', 'index.md'), 'utf8'), /# references/)
    assert.equal((await core.validateBundle(root)).ok, true)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(srcDir, { recursive: true, force: true })
  }
})

test('raw 文件字节与 sha 不一致时会被修复，不当作有效缓存', async () => {
  const root = await tmpBundle()
  const srcDir = await tmpBundle('wiki-raw-')
  try {
    const content = 'original content\n'
    const src = join(srcDir, 'doc.txt')
    await writeFile(src, content)
    const sha = createHash('sha256').update(content).digest('hex')
    await mkdir(join(root, 'references', 'raw'), { recursive: true })
    const rawFile = join(root, 'references', 'raw', `doc-${sha.slice(0, 8)}.txt`)
    await writeFile(rawFile, 'CORRUPT')
    const r = await core.ingestSource(root, { source: src }, { producer: 'p0-test', version: '1' })
    assert.equal(r.ok, true)
    assert.equal(r.items[0].cached, false)
    assert.equal(await readFile(rawFile, 'utf8'), content)
    const r2 = await core.ingestSource(root, { source: src }, { producer: 'p0-test', version: '1' })
    assert.equal(r2.items[0].cached, true)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(srcDir, { recursive: true, force: true })
  }
})

test('MCP / DSH 的 wiki_create 与 wiki_update 接受 sources', async () => {
  const root = await tmpBundle()
  const prevRegistry = process.env.WIKI_REGISTRY_FILE
  process.env.WIKI_REGISTRY_FILE = join(root, 'registry.json')
  try {
    const wiki = createWiki({ core, config: { dataDir: root } })
    const created = await wiki.tools.get('wiki_create').run({
      path: 'candidates/a', type: 'Reference', title: 'A', status: 'draft', body: 'Body [^raw].',
      sources: [{ id: 'raw', resource: '/references/raw/source.txt', title: 'source' }],
    })
    assert.match(created.text, /Created candidates\/a|已创建 candidates\/a/)
    let meta = (await core.readConcept(root, 'candidates/a')).meta
    assert.equal(meta.status, 'draft')
    assert.deepEqual(meta.sources, [{ id: 'raw', resource: '/references/raw/source.txt', title: 'source' }])

    const updated = await wiki.tools.get('wiki_update').run({
      id: 'candidates/a', status: 'stable',
      sources: [{ id: 'raw', resource: '/references/raw/updated.txt', title: 'updated' }],
    })
    assert.match(updated.text, /Updated|已更新/)
    meta = (await core.readConcept(root, 'candidates/a')).meta
    assert.equal(meta.status, 'stable')
    assert.equal(meta.sources[0].resource, '/references/raw/updated.txt')

    const dsh = await loadDshTools({ dataDir: root })
    assert.equal(dsh.get('wiki_create').parameters.properties.sources.type, 'array')
    assert.equal(dsh.get('wiki_create').parameters.properties.sources.items.required[0], 'resource')
    assert.equal(dsh.get('wiki_update').parameters.properties.sources.type, 'array')
    assert.equal(wiki.tools.get('wiki_create').parameters.properties.sources.type, 'array')
    assert.equal(dsh.get('wiki_ingest').parameters.properties.allow_private.type, 'boolean')
    assert.equal(wiki.tools.get('wiki_ingest').parameters.properties.allow_private.type, 'boolean')
    const dshCreated = await dsh.get('wiki_create').execute({
      path: 'candidates/dsh', type: 'Reference', title: 'DSH', status: 'draft', body: 'Body [^raw].',
      sources: [{ id: 'raw', resource: '/references/raw/dsh.txt', title: 'dsh' }],
    })
    assert.match(dshCreated.text, /已创建|Created/)
    const dshMeta = (await core.readConcept(root, 'candidates/dsh')).meta
    assert.equal(dshMeta.sources[0].resource, '/references/raw/dsh.txt')
    assert.equal(dshMeta.status, 'draft')
  } finally {
    if (prevRegistry === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = prevRegistry
    await rm(root, { recursive: true, force: true })
  }
})

test('CLI wiki create/update 支持 --sources', async () => {
  const root = await tmpBundle()
  const cli = join(repoRoot, 'packages', 'skill', 'bin', 'wiki.mjs')
  const env = { ...process.env, WIKI_REGISTRY_FILE: join(root, 'registry.json'), WIKI_LANG: 'zh' }
  try {
    await execFileAsync(process.execPath, [
      cli, 'create', 'candidates/cli', '--type', 'Reference', '--title', 'CLI',
      '--body', 'Body [^raw].', '--status', 'draft',
      '--sources', JSON.stringify([{ id: 'raw', resource: '/references/raw/cli.txt', title: 'cli' }]),
      '--dataDir', root,
    ], { env })
    let meta = (await core.readConcept(root, 'candidates/cli')).meta
    assert.equal(meta.sources[0].resource, '/references/raw/cli.txt')
    assert.equal(meta.status, 'draft')

    await execFileAsync(process.execPath, [
      cli, 'update', 'candidates/cli', '--status', 'stable',
      '--sources', JSON.stringify([{ id: 'raw', resource: '/references/raw/cli2.txt', title: 'cli2' }]),
      '--dataDir', root,
    ], { env })
    meta = (await core.readConcept(root, 'candidates/cli')).meta
    assert.equal(meta.sources[0].resource, '/references/raw/cli2.txt')
    assert.equal(meta.status, 'stable')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
