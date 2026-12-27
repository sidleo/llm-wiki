import './locale-zh.mjs'

/**
 * OKF v0.3 兼容与 v0.2 迁移回归测试。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, readFile, rm, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import * as core from '../packages/core/index.mjs'

const execFileP = promisify(execFile)
const REPO = new URL('..', import.meta.url).pathname

async function tmp() {
  return mkdtemp(join(tmpdir(), 'wiki-okf03-'))
}

async function write(root, rel, text) {
  const file = join(root, rel)
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, text)
}

const concept = ({ type = 'Reference', title = 'T', extra = '', body = 'body', at = '2026-01-02T00:00:00Z' } = {}) =>
  `---\ntype: ${type}\ntitle: ${title}\ngenerated: { by: "agent:test/1", at: "${at}" }\n${extra}---\n\n${body}\n`

describe('OKF v0.3 概念识别与校验', () => {
  test('只有带非空 type 的 .md 是 concept；无 type 的 .md 跳过并 warn', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'a.md', concept({ title: 'A' }))
      await write(root, 'README.md', '# Readme\n\n不是概念\n')
      await write(root, 'no-type.md', '---\ntitle: X\n---\n\nbody\n')
      await write(root, 'AGENTS.md', '# rules\n')
      await write(root, 'empty.md', '---\ntype: ""\n---\n\nbody\n')
      await write(root, 'data.csv', 'a,b\n')
      const g = await core.buildGraph(root)
      assert.deepEqual([...g.nodes.keys()], ['a'])
      const v = await core.validateBundle(root)
      assert.equal(v.ok, true)
      assert.ok(v.warnings.some((w) => w.includes('README.md') && w.includes('不作为 concept')))
      assert.ok(v.warnings.some((w) => w.includes('no-type.md')))
      assert.ok(v.warnings.some((w) => w.includes('empty.md')))
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('log.md 不得有 frontmatter；非根 index.md 不得有 frontmatter；未闭合 frontmatter 报错', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'log.md', '---\ntitle: bad\n---\n\n## 2026-01-01\n* **Creation**: x\n')
      await write(root, 'sub/index.md', '---\ntitle: bad\n---\n\n# sub\n')
      await write(root, 'broken.md', '---\ntype: Reference\n')
      await write(root, 'ok.md', concept({ title: 'OK' }))
      const v = await core.validateBundle(root)
      assert.equal(v.ok, false)
      assert.ok(v.errors.some((e) => e.includes('log.md') && e.includes('frontmatter')))
      assert.ok(v.errors.some((e) => e.includes('sub/index.md') && e.includes('frontmatter')))
      assert.ok(v.errors.some((e) => e.includes('broken.md') && e.includes('frontmatter')))
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('软校验：时间戳非法 / 未知 status / superseded_by 未 deprecated / sources 缺 resource 只 warn', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'bad.md', `---\ntype: Reference\ntitle: Bad\nstatus: weird\ngenerated: { by: "agent:x/1", at: "2026-01-02 10:00:00" }\nverified: [{ by: "human:a" }, { by: "human:b", at: "2026-01-02" }]\nsuperseded_by: /other.md\nsources:\n  - title: no resource\nstale_after: "not-a-time"\n---\n\nbody\n`)
      await write(root, 'other.md', concept({ title: 'Other' }))
      const v = await core.validateBundle(root)
      assert.equal(v.ok, true)
      assert.ok(v.warnings.some((w) => w.includes('generated.at')))
      assert.ok(v.warnings.some((w) => w.includes('verified')) && v.warnings.some((w) => w.includes('缺少 by/at')))
      assert.ok(v.warnings.some((w) => w.includes('stale_after')))
      assert.ok(v.warnings.some((w) => w.includes('未知 status')))
      assert.ok(v.warnings.some((w) => w.includes('superseded_by')))
      assert.ok(v.warnings.some((w) => w.includes('sources[0]')))
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('OKF v0.3 信任层级', () => {
  test('只计当前验证事件：旧 human 确认在内容更新后失效；机器确认 / human 确认分级', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      const meta = (extra) => `---\ntype: Reference\ntitle: T\n${extra}---\n\nbody\n`
      await write(root, 'old-human.md', meta('generated: { by: "agent:x/1", at: "2026-02-01T00:00:00Z" }\nverified: { by: "human:me", at: "2026-01-01T00:00:00Z" }\n'))
      await write(root, 'current-human.md', meta('generated: { by: "agent:x/1", at: "2026-02-01T00:00:00Z" }\nverified: { by: "human:me", at: "2026-02-01T00:00:00Z" }\n'))
      await write(root, 'machine.md', meta('generated: { by: "agent:x/1", at: "2026-02-01T00:00:00Z" }\nverified: [{ by: "process:ci", at: "2026-02-02T00:00:00Z" }]\n'))
      await write(root, 'no-gen.md', meta('verified: { by: "human:me", at: "2026-01-01T00:00:00Z" }\n'))
      const g = await core.buildGraph(root)
      assert.equal(g.nodes.get('old-human').trust, 'unverified')
      assert.equal(g.nodes.get('current-human').trust, 'human-reviewed')
      assert.equal(g.nodes.get('machine').trust, 'machine-confirmed')
      assert.equal(g.nodes.get('no-gen').trust, 'human-reviewed')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('updateConcept 刷新 generated 后旧 human 确认降级；confirmed 追加新验证事件、保留历史', async () => {
    const root = await tmp()
    try {
      await core.createConcept(root, { id: 'a', type: 'Reference', title: 'A', body: 'v1', opts: { confirmed: true, user: 'alice', producer: 'test', version: '1' } })
      let text = await readFile(join(root, 'a.md'), 'utf8')
      assert.match(text, /verified/)
      assert.equal((await core.getConcept(root, 'a')).trust, 'human-reviewed')
      // 不带 confirmed 的更新 → generated 变新，旧确认不再是当前事件
      await core.updateConcept(root, 'a', { body: 'v2', opts: { producer: 'test', version: '1' } })
      assert.equal((await core.getConcept(root, 'a')).trust, 'unverified')
      text = await readFile(join(root, 'a.md'), 'utf8')
      const v1 = (text.match(/by: "?human:alice"?/g) || []).length
      assert.equal(v1, 1, '旧确认事件应保留为历史')
      // 再次 confirmed → 追加一条新事件
      await core.updateConcept(root, 'a', { body: 'v3', opts: { confirmed: true, user: 'alice', producer: 'test', version: '1' } })
      assert.equal((await core.getConcept(root, 'a')).trust, 'human-reviewed')
      text = await readFile(join(root, 'a.md'), 'utf8')
      const v2 = (text.match(/human:alice/g) || []).length
      assert.equal(v2, 2, '确认应追加新事件而不是改写旧事件')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('OKF v0.3 生命周期、元数据与路径', () => {
  test('superseded_by：可写、可读、成为图边；缺失目标 lint 警告', async () => {
    const root = await tmp()
    try {
      await core.createConcept(root, { id: 'metrics/new', type: 'Metric', title: 'New', body: 'new', opts: { producer: 'test', version: '1' } })
      await core.createConcept(root, { id: 'metrics/old', type: 'Metric', title: 'Old', body: 'old', status: 'deprecated', supersededBy: '/metrics/new.md', opts: { producer: 'test', version: '1' } })
      const got = await core.getConcept(root, 'metrics/old')
      assert.equal(got.meta.superseded_by, '/metrics/new.md')
      assert.equal(got.supersededBy, '/metrics/new.md')
      assert.deepEqual(got.replacedBy, { id: 'metrics/new', title: 'New', type: 'Metric' })
      const g = await core.buildGraph(root)
      assert.ok(g.forward.get('metrics/old').has('metrics/new'))
      assert.ok(g.back.get('metrics/new').has('metrics/old'))
      let l = await core.lintBundle(root)
      assert.ok(!l.issues.some((i) => i.kind === 'superseded-missing'))
      // 缺失目标
      await core.updateConcept(root, 'metrics/old', { supersededBy: '/metrics/missing.md', opts: { producer: 'test', version: '1' } })
      l = await core.lintBundle(root)
      assert.ok(l.issues.some((i) => i.kind === 'superseded-missing'))
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('重建根 index 保留 title/description/license/x-* 元数据；新 bundle 默认 0.3', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\ntitle: Demo\ndescription: "A demo wiki"\nlicense: MIT\nx-acme-owner: team-a\n---\n\n# stale\n')
      await write(root, 'a.md', concept({ title: 'A' }))
      await core.updateIndex(root)
      let idx = await readFile(join(root, 'index.md'), 'utf8')
      assert.match(idx, /okf_version: "0\.2"/, '普通重建保留既有版本声明')
      assert.match(idx, /title: Demo/)
      assert.match(idx, /description: "A demo wiki"/)
      assert.match(idx, /license: MIT/)
      assert.match(idx, /x-acme-owner: team-a/)
      // 显式迁移才升级版本
      const r = await core.migrateBundle(root, { apply: true })
      assert.equal(r.from, '0.2')
      idx = await readFile(join(root, 'index.md'), 'utf8')
      assert.match(idx, /okf_version: "0\.3"/)
      assert.match(idx, /title: Demo/)
      assert.match(idx, /license: MIT/)
      assert.match(idx, /x-acme-owner: team-a/)
      // 全新 bundle 默认 0.3
      const fresh = await tmp()
      try {
        await core.createConcept(fresh, { id: 'x', type: 'Reference', title: 'X', body: 'x', opts: { producer: 'test', version: '1' } })
        assert.match(await readFile(join(fresh, 'index.md'), 'utf8'), /okf_version: "0\.3"/)
      } finally { await rm(fresh, { recursive: true, force: true }) }
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('x- 扩展键在 update 时保留；单值 tags/verified/sources 按列表处理', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'a.md', `---\ntype: Reference\ntitle: A\ntags: alpha\ngenerated: { by: "agent:x/1", at: "2026-01-02T00:00:00Z" }\nverified: { by: "human:me", at: "2026-01-02T00:00:00Z" }\nx-team-owner: data\n---\n\nbody\n`)
      await write(root, 'b.md', concept({ title: 'B', extra: 'tags: beta\n' }))
      const res = core.searchGraph(await core.buildGraph(root), 'alpha', { tag: 'alpha' })
      assert.equal(res.length, 1)
      assert.equal(res[0].id, 'a')
      await core.updateConcept(root, 'a', { title: 'A2', opts: { producer: 'test', version: '1' } })
      const text = await readFile(join(root, 'a.md'), 'utf8')
      assert.match(text, /x-team-owner: data/)
      assert.match(text, /verified/)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('时间戳：date-only 合法；无偏移 datetime 非法；stale_after 解析失败不能当新鲜', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'a.md', concept({ title: 'A', extra: 'stale_after: "2026-01-01"\n' }))
      await write(root, 'bad.md', concept({ title: 'Bad', extra: 'stale_after: "not-a-time"\n' }))
      const v = await core.validateBundle(root)
      assert.ok(!v.warnings.some((w) => w.includes('a.md') && w.includes('stale_after')))
      assert.ok(v.warnings.some((w) => w.includes('bad.md') && w.includes('stale_after')))
      const l = await core.lintBundle(root, { now: new Date('2026-06-01T00:00:00Z') })
      assert.ok(l.issues.some((i) => i.kind === 'stale' && i.id === 'a'))
      assert.ok(l.issues.some((i) => i.kind === 'stale-malformed' && i.id === 'bad'))
      assert.equal(core.parseOkfTime('2026-01-01'), Date.parse('2026-01-01T00:00:00Z'))
      assert.equal(core.parseOkfTime('2026-01-01T10:00:00'), null)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('v0.2 根相对回退：0.2 声明时可解析，0.3 声明时不回退；迁移后改写为 / 路径', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, 'target.md', concept({ title: 'Target' }))
      await write(root, 'sub/a.md', concept({ title: 'A', body: 'See [t](target.md).', extra: 'resource: target.md\n' }))
      let g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/a').has('target'))
      assert.ok((g.via.get('sub/a') || []).length > 0, '未迁移前链接靠模糊回退命中')
      // 迁移干跑：不改文件
      const dry = await core.migrateBundle(root, { apply: false })
      assert.equal(dry.applied, false)
      assert.equal(dry.rewrites.length, 2)
      assert.match(await readFile(join(root, 'sub/a.md'), 'utf8'), /\(target\.md\)/)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.2"/)
      // 落盘迁移
      const done = await core.migrateBundle(root, { apply: true })
      assert.equal(done.applied, true)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.3"/)
      const aText = await readFile(join(root, 'sub/a.md'), 'utf8')
      assert.match(aText, /\[t\]\(\/target\.md\)/)
      assert.match(aText, /resource: \/target\.md/)
      g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/a').has('target'))
      assert.ok(!(g.via.get('sub/a') || []).some((e) => e.via === 'root'))
      const v = await core.validateBundle(root)
      assert.equal(v.ok, true)
      assert.equal(v.okfVersion, '0.3')
      // 已是 0.3 且无待改内容 → 无需迁移
      const again = await core.migrateBundle(root, { apply: false })
      assert.equal(again.needsWrite, false)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('迁移报告信任层级降级并移除 log.md frontmatter', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: 0.2\ntitle: T\n---\n\n# I\n')
      await write(root, 'log.md', '---\ntitle: old\n---\n\n## 2026-01-01\n* **Creation**: x\n')
      await write(root, 'a.md', concept({ title: 'A', extra: 'verified: { by: "human:me", at: "2026-01-01T00:00:00Z" }\n' }))
      const dry = await core.migrateBundle(root, { apply: false })
      assert.deepEqual(dry.trustDowngrades, [{ id: 'a', from: 'human-reviewed', to: 'unverified' }])
      assert.equal(dry.logFrontmatterRemoved, true)
      assert.match(await readFile(join(root, 'log.md'), 'utf8'), /^---/)
      await core.migrateBundle(root, { apply: true })
      const logText = await readFile(join(root, 'log.md'), 'utf8')
      assert.ok(!logText.startsWith('---'))
      assert.match(logText, /\*\*Migration\*\*/)
      assert.match(await readFile(join(root, 'a.md'), 'utf8'), /verified:/)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('OKF v0.3 CLI 与工具', () => {
  test('CLI `wiki migrate` 干跑/落盘与输出', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, 'a.md', concept({ title: 'A' }))
      const bin = join(REPO, 'packages/skill/bin/wiki.mjs')
      const dry = await execFileP(process.execPath, [bin, 'migrate', '--dataDir', root], { env: { ...process.env, WIKI_LANG: 'zh' } })
      assert.match(dry.stdout, /OKF 迁移（干跑）/)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.2"/)
      const applied = await execFileP(process.execPath, [bin, 'migrate', '--apply', '--dataDir', root], { env: { ...process.env, WIKI_LANG: 'zh' } })
      assert.match(applied.stdout, /已落盘/)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.3"/)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('MCP/DSH 工具表含 wiki_migrate（工具数 15）', async () => {
    const { createWiki } = await import('../packages/mcp/lib/tools.mjs')
    const coreMod = await import('../packages/mcp/vendor-core/index.mjs')
    const w = createWiki({ core: coreMod, version: 'test', producer: 'test' })
    assert.equal(w.tools.size, 15)
    assert.ok(w.tools.has('wiki_migrate'))
    const def = w.tools.get('wiki_migrate')
    assert.equal(def.parameters.type, 'object')
    assert.ok(def.parameters.properties.apply)
  })

  test('wiki_local migrate 动作：干跑/落盘迁移工作区 Wiki', async () => {
    const ws = await tmp()
    try {
      const root = join(ws, '.llm-wiki', 'workspace')
      await mkdir(root, { recursive: true })
      await write(ws, '.llm-wiki/workspace/index.md', '---\nokf_version: "0.2"\n---\n\n# x\n')
      await write(ws, '.llm-wiki/workspace/a.md', concept({ title: 'A' }))
      const dry = await core.runLocalWiki(ws, { action: 'migrate' }, { producer: 'test', version: '1' })
      assert.match(dry, /干跑/)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.2"/)
      const done = await core.runLocalWiki(ws, { action: 'migrate', apply: true }, { producer: 'test', version: '1' })
      assert.match(done, /已落盘/)
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.3"/)
    } finally { await rm(ws, { recursive: true, force: true }) }
  })
})
