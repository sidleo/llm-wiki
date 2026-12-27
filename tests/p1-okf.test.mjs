import './locale-zh.mjs'

/**
 * 审查 P1「OKF v0.3 迁移与链接语义」回归测试。
 *
 * 覆盖：单值 sources 迁移、百分号编码路径迁移/解析、path fields 确定性解析、
 * superseded_by v0.2 根回退、reference-style Markdown 链接、空值/非法日历日期/保留 id 边界。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as core from '../packages/core/index.mjs'

async function tmp(prefix = 'wiki-p1-') {
  return mkdtemp(join(tmpdir(), prefix))
}

async function write(root, rel, text) {
  const file = join(root, rel)
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, text)
}

async function cleanup(root) {
  await rm(root, { recursive: true, force: true })
}

const concept = ({ type = 'Reference', title = 'T', extra = '', body = 'body' } = {}) =>
  `---\ntype: ${type}\ntitle: ${title}\n${extra}---\n\n${body}\n`

describe('P1-1 单值 sources 迁移', () => {
  test('单值 sources.resource 根相对裸路径被迁移，映射形态与未知字段保留；数组形态保持数组', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\ntitle: Demo\n---\n\n# Index\n')
      await write(root, 'target.md', concept({ title: '目标' }))
      await write(root, 'sub/single.md', concept({
        title: '单值来源',
        extra: [
          'sources:',
          '  id: s1',
          '  resource: target.md',
          '  title: 来源一',
          '  x-source-note: keep-source',
          'x-custom-top: keep-top',
          '',
        ].join('\n'),
      }))
      await write(root, 'sub/list.md', concept({
        title: '数组来源',
        extra: [
          'sources:',
          '  - id: s2',
          '    resource: target.md',
          '    x-item-note: keep-item',
          '',
        ].join('\n'),
      }))

      const dry = await core.migrateBundle(root, { apply: false })
      assert.ok(dry.rewrites.some((r) => r.file === 'sub/single.md' && r.field === 'sources.resource' && r.to === '/target.md'))
      assert.ok(dry.rewrites.some((r) => r.file === 'sub/list.md' && r.field === 'sources[0].resource' && r.to === '/target.md'))
      assert.equal(dry.applied, false)

      const done = await core.migrateBundle(root, { apply: true })
      assert.equal(done.applied, true)

      const singleMeta = core.splitFrontmatter(await readFile(join(root, 'sub/single.md'), 'utf8')).meta
      assert.equal(Array.isArray(singleMeta.sources), false, '单值 sources 迁移后仍为映射')
      assert.equal(singleMeta.sources.resource, '/target.md')
      assert.equal(singleMeta.sources.id, 's1')
      assert.equal(singleMeta.sources.title, '来源一')
      assert.equal(singleMeta.sources['x-source-note'], 'keep-source')
      assert.equal(singleMeta['x-custom-top'], 'keep-top')

      const listMeta = core.splitFrontmatter(await readFile(join(root, 'sub/list.md'), 'utf8')).meta
      assert.equal(Array.isArray(listMeta.sources), true, '数组 sources 迁移后仍为数组')
      assert.equal(listMeta.sources[0].resource, '/target.md')
      assert.equal(listMeta.sources[0].id, 's2')
      assert.equal(listMeta.sources[0]['x-item-note'], 'keep-item')

      const g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/single').has('target'))
      assert.ok(g.forward.get('sub/list').has('target'))
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await cleanup(root)
    }
  })
})

describe('P1-2 百分号编码路径', () => {
  test('迁移识别编码的正文链接/引用定义/path fields 并改写为规范路径', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, '中文.md', concept({ title: '中文' }))
      await write(root, 'sub/a.md', concept({
        title: 'A',
        extra: [
          'resource: "%E4%B8%AD%E6%96%87.md"',
          'computation: "%E4%B8%AD%E6%96%87.md"',
          'executor: { resource: "%E4%B8%AD%E6%96%87.md" }',
          'attester: { resource: "%E4%B8%AD%E6%96%87.md" }',
          'sources:',
          '  id: s1',
          '  resource: "%E4%B8%AD%E6%96%87.md"',
          'status: deprecated',
          'superseded_by: "%E4%B8%AD%E6%96%87.md"',
          'x-keep: yes-note',
          '',
        ].join('\n'),
        body: '[编码](%E4%B8%AD%E6%96%87.md) [引用][r]\n\n[r]: %E4%B8%AD%E6%96%87.md\n',
      }))

      const dry = await core.migrateBundle(root, { apply: false })
      assert.equal(dry.applied, false)
      assert.ok(dry.rewrites.length >= 8)
      for (const r of dry.rewrites) assert.equal(r.to, '/中文.md')
      assert.ok(dry.rewrites.some((r) => r.field === 'sources.resource'))

      const done = await core.migrateBundle(root, { apply: true })
      assert.equal(done.applied, true)
      const text = await readFile(join(root, 'sub/a.md'), 'utf8')
      assert.ok(!text.includes('%E4%B8%AD'))
      assert.match(text, /\[编码\]\(\/中文\.md\)/)
      assert.match(text, /\[r\]: \/中文\.md/)
      const meta = core.splitFrontmatter(text).meta
      assert.equal(meta.resource, '/中文.md')
      assert.equal(meta.computation, '/中文.md')
      assert.equal(meta.executor.resource, '/中文.md')
      assert.equal(meta.attester.resource, '/中文.md')
      assert.equal(meta.sources.resource, '/中文.md')
      assert.equal(meta.superseded_by, '/中文.md')
      assert.equal(meta['x-keep'], 'yes-note')

      const got = await core.getConcept(root, 'sub/a')
      assert.deepEqual(got.replacedBy, { id: '中文', title: '中文', type: 'Reference' })
      const g = await core.buildGraph(root)
      assert.ok(!(g.via.get('sub/a') || []).some((e) => e.via === 'root'))
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await cleanup(root)
    }
  })

  test('迁移把可解析的编码相对路径（含括号文件名）改写为解码后的规范路径', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, 'paren/目标(旧).md', concept({ title: '目标旧' }))
      await write(root, 'paren/引.md', concept({
        title: '引',
        body: [
          '[百分号](../paren/%E7%9B%AE%E6%A0%87(%E6%97%A7).md)',
          '[标题](../paren/%E7%9B%AE%E6%A0%87(%E6%97%A7).md "标题")',
          '[尖括号](<../paren/%E7%9B%AE%E6%A0%87(%E6%97%A7).md>)',
          '',
        ].join('\n'),
      }))

      const dry = await core.migrateBundle(root, { apply: false })
      assert.equal(dry.rewrites.length, 3)
      for (const r of dry.rewrites) assert.equal(r.to, '../paren/目标(旧).md')
      await core.migrateBundle(root, { apply: true })
      const text = await readFile(join(root, 'paren/引.md'), 'utf8')
      assert.match(text, /\[百分号\]\(\.\.\/paren\/目标\(旧\)\.md\)/)
      assert.match(text, /\[标题\]\(\.\.\/paren\/目标\(旧\)\.md "标题"\)/)
      assert.match(text, /\[尖括号\]\(<\.\.\/paren\/目标\(旧\)\.md>\)/)
      const g = await core.buildGraph(root)
      assert.deepEqual([...g.forward.get('paren/引')], ['paren/目标(旧)'])
      assert.ok(!g.unresolved.has('paren/引'))
    } finally {
      await cleanup(root)
    }
  })

  test('链接解析对百分号编码稳定：完整 ID、短名、标题与 path fields 均生效', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, '中文.md', concept({ title: '中文标题' }))
      await write(root, 'dir/某表.md', concept({ title: '某表标题' }))
      await write(root, 'a.md', concept({
        title: 'A',
        extra: 'resource: "%E4%B8%AD%E6%96%87.md"\n',
        body: [
          '[完整编码](%E4%B8%AD%E6%96%87.md)',
          '[短名编码](%E6%9F%90%E8%A1%A8.md)',
          '[标题编码](%E6%9F%90%E8%A1%A8%E6%A0%87%E9%A2%98.md)',
          '[引用编码][r]',
          '',
          '[r]: %E4%B8%AD%E6%96%87.md',
          '',
        ].join('\n'),
      }))
      await write(root, 'old.md', concept({
        title: 'Old',
        extra: 'status: deprecated\nsuperseded_by: "%E4%B8%AD%E6%96%87.md"\n',
      }))

      const g = await core.buildGraph(root)
      assert.ok(g.forward.get('a').has('中文'))
      assert.ok(g.forward.get('a').has('dir/某表'))
      assert.ok(g.forward.get('a').has('中文'), 'path field 编码路径也解析为边')
      assert.ok(!g.unresolved.has('a'))
      const via = g.via.get('a') || []
      assert.ok(via.some((e) => e.via === 'base' && e.target === 'dir/某表'))
      assert.ok(via.some((e) => e.via === 'title' && e.target === 'dir/某表'))
      assert.equal(g.forward.get('a').size, 2)

      const old = await core.getConcept(root, 'old')
      assert.deepEqual(old.replacedBy, { id: '中文', title: '中文标题', type: 'Reference' })
      assert.ok(!(await core.lintBundle(root)).issues.some((i) => i.kind === 'superseded-missing'))
    } finally {
      await cleanup(root)
    }
  })
})

describe('P1-3 path fields 只按确定路径/ID 解析', () => {
  test('path fields 不用短名/标题模糊匹配；正文链接仍保留短名/标题回退', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'other/foo.md', concept({ title: '目标标题' }))
      await write(root, 'p-resource.md', concept({ title: 'PR', extra: 'resource: foo.md\n' }))
      await write(root, 'p-source-array.md', concept({ title: 'PSA', extra: 'sources: [{ resource: foo.md }]\n' }))
      await write(root, 'p-source-map.md', concept({ title: 'PSM', extra: 'sources: { id: s1, resource: foo.md }\n' }))
      await write(root, 'p-comp.md', concept({ title: 'PC', extra: 'computation: foo.md\n' }))
      await write(root, 'p-exec.md', concept({ title: 'PE', extra: 'executor: { resource: foo.md }\n' }))
      await write(root, 'p-att.md', concept({ title: 'PA', extra: 'attester: { resource: foo.md }\n' }))
      await write(root, 'p-super.md', concept({ title: 'PSUP', extra: 'status: deprecated\nsuperseded_by: foo.md\n' }))
      await write(root, 'p-title.md', concept({ title: 'PT', extra: 'resource: 目标标题\n' }))
      await write(root, 'body-link.md', concept({ title: 'Body', body: '[短名](foo.md) [标题](目标标题)\n' }))
      await write(root, 'sub/ok-rel.md', concept({ title: 'OKRel', extra: 'resource: ../other/foo.md\n' }))
      await write(root, 'ok-abs.md', concept({ title: 'OKAbs', extra: `resource: ${JSON.stringify(join(root, 'other/foo.md'))}\n` }))
      await write(root, 'ok-root.md', concept({ title: 'OKRoot', extra: 'resource: other/foo.md\n' }))

      const g = await core.buildGraph(root)
      for (const id of ['p-resource', 'p-source-array', 'p-source-map', 'p-comp', 'p-exec', 'p-att', 'p-super', 'p-title']) {
        assert.equal((g.forward.get(id) || new Set()).size, 0, `${id} 不应因短名/标题产生假图边`)
        assert.equal(g.via.get(id), undefined, `${id} 不应留下模糊链接记录`)
      }
      // 正文 markdown 链接保留原有回退顺序
      assert.ok(g.forward.get('body-link').has('other/foo'))
      const via = g.via.get('body-link') || []
      assert.ok(via.some((e) => e.via === 'base' && e.target === 'other/foo'))
      assert.ok(via.some((e) => e.via === 'title' && e.target === 'other/foo'))

      // 确定路径（相对当前目录、根相对、bundle 内绝对路径）正常解析为图边
      for (const id of ['sub/ok-rel', 'ok-abs', 'ok-root']) {
        assert.ok(g.forward.get(id).has('other/foo'), `${id} 应解析到 other/foo`)
        assert.equal(g.via.get(id), undefined, `${id} 应通过精确 ID 命中`)
      }
      const l = await core.lintBundle(root)
      assert.ok(l.issues.some((i) => i.kind === 'superseded-missing' && i.id === 'p-super'))
      const got = await core.getConcept(root, 'p-super')
      assert.equal(got.replacedBy, null)
    } finally {
      await cleanup(root)
    }
  })

  test('v0.2 根回退对 path fields 生效，但仍不引入短名/title 猜测', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, 'replacement.md', concept({ title: '替代' }))
      await write(root, 'other/foo.md', concept({ title: 'Foo' }))
      await write(root, 'sub/old.md', concept({
        title: 'Old',
        extra: 'status: deprecated\nsuperseded_by: replacement.md\n',
      }))
      await write(root, 'sub/p.md', concept({ title: 'P', extra: 'resource: foo.md\n' }))

      const g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/old').has('replacement'))
      assert.ok((g.via.get('sub/old') || []).some((e) => e.via === 'root'))
      assert.equal((g.forward.get('sub/p') || new Set()).size, 0, '短名 foo 不是根路径 foo，不应命中')
      const replaced = await core.getConcept(root, 'sub/old')
      assert.deepEqual(replaced.replacedBy, { id: 'replacement', title: '替代', type: 'Reference' })
      assert.ok(!(await core.lintBundle(root)).issues.some((i) => i.kind === 'superseded-missing'))
    } finally {
      await cleanup(root)
    }
  })
})

describe('P1-4 superseded_by v0.2 根回退', () => {
  test('v0.2 与未声明版本回退根相对裸路径；v0.3 只按声明规则解析', async () => {
    for (const version of ['0.2', null]) {
      const root = await tmp()
      try {
        if (version) await write(root, 'index.md', `---\nokf_version: "${version}"\n---\n\n# Index\n`)
        await write(root, 'replacement.md', concept({ title: '替代' }))
        await write(root, 'sub/old.md', concept({
          title: 'Old',
          extra: 'status: deprecated\nsuperseded_by: replacement.md\n',
        }))
        const got = await core.getConcept(root, 'sub/old')
        assert.deepEqual(got.replacedBy, { id: 'replacement', title: '替代', type: 'Reference' }, `version=${version}`)
        const l = await core.lintBundle(root)
        assert.ok(!l.issues.some((i) => i.kind === 'superseded-missing'), `version=${version} 不应报缺失`)
        const g = await core.buildGraph(root)
        assert.ok(g.forward.get('sub/old').has('replacement'))
      } finally {
        await cleanup(root)
      }
    }

    const v3 = await tmp()
    try {
      await write(v3, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(v3, 'replacement.md', concept({ title: '替代' }))
      await write(v3, 'sub/old.md', concept({
        title: 'Old',
        extra: 'status: deprecated\nsuperseded_by: replacement.md\n',
      }))
      await write(v3, 'sub/old-root.md', concept({
        title: 'OldRoot',
        extra: 'status: deprecated\nsuperseded_by: /replacement.md\n',
      }))
      const old = await core.getConcept(v3, 'sub/old')
      assert.equal(old.replacedBy, null)
      const oldRoot = await core.getConcept(v3, 'sub/old-root')
      assert.deepEqual(oldRoot.replacedBy, { id: 'replacement', title: '替代', type: 'Reference' })
      const l = await core.lintBundle(v3)
      const missing = l.issues.filter((i) => i.kind === 'superseded-missing').map((i) => i.id)
      assert.deepEqual(missing, ['sub/old'])
      const g = await core.buildGraph(v3)
      assert.equal((g.forward.get('sub/old') || new Set()).size, 0)
      assert.ok(g.forward.get('sub/old-root').has('replacement'))
    } finally {
      await cleanup(v3)
    }
  })
})

describe('P1-5 reference-style Markdown 链接', () => {
  test('extractLinkDetails 识别完整/折叠/shortcut 引用，忽略定义行本身与代码块内容', () => {
    const body = [
      '[inline](/target.md)',
      '[full][ref] [ref][] [ref]',
      '[bad][missing] [ghost]',
      '![img][ref]',
      '`[code-inline][ref]`',
      '```',
      '[fenced][ref]',
      '[fenceddef]: /target.md',
      '```',
      '',
      '[ref]: /target.md "标题"',
      '[unused]: /unused.md',
      '',
    ].join('\n')
    const details = core.extractLinkDetails(body, '')
    assert.equal(details.length, 4, 'inline + 完整引用 + 折叠引用 + shortcut 各一次')
    for (const d of details) {
      assert.equal(d.target, 'target')
      assert.equal(d.raw, '/target.md')
      assert.equal(d.absolute, true)
      assert.equal(d.wiki, false)
    }
    assert.deepEqual(core.extractLinks(body, ''), ['target'])

    // 相对引用定义按所在文件目录归一化
    const rel = core.extractLinkDetails('[r]\n\n[r]: target.md\n', 'sub')
    assert.deepEqual(rel, [{ target: 'sub/target', raw: 'target.md', absolute: false, wiki: false }])
  })

  test('引用式链接进入链接图、v0.2 根回退，迁移改写定义行', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.2"\n---\n\n# Index\n')
      await write(root, 'docs/target.md', concept({ title: 'DocsTarget' }))
      await write(root, 'other/target.md', concept({ title: 'OtherTarget' }))
      await write(root, 'sub/a.md', concept({
        title: 'A',
        body: '[x][r] [inline](docs/target.md)\n\n[r]: docs/target.md\n',
      }))
      let g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/a').has('docs/target'))
      assert.ok((g.via.get('sub/a') || []).some((e) => e.via === 'root'))

      const dry = await core.migrateBundle(root, { apply: false })
      assert.equal(dry.rewrites.length, 2)
      for (const r of dry.rewrites) {
        assert.equal(r.from, 'docs/target.md')
        assert.equal(r.to, '/docs/target.md')
      }
      await core.migrateBundle(root, { apply: true })
      const text = await readFile(join(root, 'sub/a.md'), 'utf8')
      assert.match(text, /\[x\]\[r\]/, '引用用法本身不改，定义行改写即可')
      assert.match(text, /\[r\]: \/docs\/target\.md/)
      assert.match(text, /\[inline\]\(\/docs\/target\.md\)/)
      g = await core.buildGraph(root)
      assert.ok(g.forward.get('sub/a').has('docs/target'))
      assert.equal(g.via.get('sub/a'), undefined)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await cleanup(root)
    }
  })

  test('relink 改写引用式定义行的失效路径，代码块内定义行保持不动', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'new/某表.md', concept({ title: '某表' }))
      await write(root, 'a.md', concept({
        title: 'A',
        body: [
          '[旧][r]',
          '',
          '```',
          '[c]: old/某表.md',
          '```',
          '[r]: old/某表.md',
          '',
        ].join('\n'),
      }))
      let l = await core.lintBundle(root)
      assert.equal(l.summary.fuzzy, 1)
      assert.equal(l.summary.broken, 0)

      const dry = await core.relinkBundle(root, { apply: false })
      assert.equal(dry.rewrites.length, 1)
      assert.equal(dry.rewrites[0].from, 'old/某表')
      assert.equal(dry.rewrites[0].target, 'new/某表')

      const done = await core.relinkBundle(root, { apply: true })
      assert.equal(done.applied, true)
      const text = await readFile(join(root, 'a.md'), 'utf8')
      assert.match(text, /\[旧\]\[r\]/)
      assert.match(text, /\[c\]: old\/某表\.md/, '代码块内定义行不动')
      assert.match(text, /\[r\]: \/new\/某表\.md/)
      l = await core.lintBundle(root)
      assert.equal(l.summary.fuzzy, 0)
      assert.equal(l.summary.broken, 0)
      const g = await core.buildGraph(root)
      assert.ok(g.forward.get('a').has('new/某表'))
    } finally {
      await cleanup(root)
    }
  })
})

describe('P1-6 边界：空值 / 非法日历日期 / 保留 id', () => {
  test('空值/null/空白/空列表等价缺省，不产生校验与 lint 误报', async () => {
    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'empty.md', concept({
        title: '""',
        extra: [
          'description: ""',
          'generated: null',
          'verified: []',
          'sources: []',
          'tags: []',
          'status: null',
          'stale_after: null',
          'superseded_by: null',
          'resource: null',
          'computation: ""',
          'executor: { resource: "" }',
          'attester: { resource: null }',
          '',
        ].join('\n'),
      }))
      await write(root, 'spaces.md', concept({
        title: 'Spaces',
        extra: 'status: "  "\nstale_after: "  "\nsuperseded_by: "  "\n',
      }))
      await write(root, 'gen-null-at.md', concept({
        title: 'GenNull',
        extra: 'generated: { by: "agent:x/1", at: null }\n',
      }))
      await write(root, 'verified-empty.md', concept({
        title: 'VerifiedEmpty',
        extra: 'generated: { by: "agent:x/1", at: "2026-01-02T00:00:00Z" }\nverified: [{ by: "", at: "" }]\n',
      }))
      await write(root, 'source-map-no-resource.md', concept({
        title: 'SourceNoResource',
        extra: 'sources: { id: s1 }\n',
      }))

      const v = await core.validateBundle(root)
      assert.equal(v.ok, true)
      const warnings = v.warnings.join('\n')
      assert.ok(!v.warnings.some((w) => w.startsWith('empty.md')), '空值不应产生字段误报')
      assert.ok(!v.warnings.some((w) => w.startsWith('spaces.md')), '空白串等价缺省')
      assert.ok(v.warnings.some((w) => w.startsWith('gen-null-at.md') && w.includes('generated 缺少 at')))
      assert.ok(!v.warnings.some((w) => w.startsWith('gen-null-at.md') && w.includes('不是合法 RFC 3339 时间戳')), 'at 为空值不应再报时间戳格式错')
      assert.ok(v.warnings.some((w) => w.startsWith('verified-empty.md') && w.includes('verified 条目缺少 by/at')))
      assert.ok(!v.warnings.some((w) => w.startsWith('verified-empty.md') && w.includes('verified[0].at') && w.includes('不是合法 RFC 3339')))
      assert.ok(v.warnings.some((w) => w.startsWith('source-map-no-resource.md') && w.includes('sources[0] 缺少必填 resource')))

      const empty = await core.getConcept(root, 'empty')
      assert.equal(empty.title, 'empty', '空 title 回退为文件名')
      assert.equal(empty.desc, '')
      assert.equal(empty.supersededBy, null)
      assert.equal(empty.replacedBy, null)
      assert.equal(empty.trust, 'unverified')
      const spaces = await core.getConcept(root, 'spaces')
      assert.equal(spaces.meta.status, '  ')
      assert.equal(spaces.supersededBy, null)
      assert.equal(spaces.replacedBy, null)

      const l = await core.lintBundle(root)
      for (const kind of ['stale-malformed', 'unknown-status', 'superseded-without-deprecated', 'superseded-missing']) {
        assert.ok(!l.issues.some((i) => i.kind === kind), `空值不应触发 ${kind}`)
      }
      assert.equal(await core.getConcept(root, 'gen-null-at').then((c) => c.trust), 'unverified')
      assert.equal(core.statusOf({ status: '  ' }), 'stable')
      assert.equal(core.statusOf({ status: [] }), 'stable')
      assert.deepEqual(core.asList('  '), [])
      assert.deepEqual(core.asList([]), [])
      assert.deepEqual(core.asList(null), [])
    } finally {
      await cleanup(root)
    }
  })

  test('非法日历日期被拒绝：parseOkfTime / validate / lint / log 标题 / 信任层级', async () => {
    assert.equal(core.parseOkfTime('2026-02-30'), null)
    assert.equal(core.parseOkfTime('2026-02-29'), null)
    assert.equal(core.parseOkfTime('2026-04-31'), null)
    assert.equal(core.parseOkfTime('2026-13-01'), null)
    assert.equal(core.parseOkfTime('2026-00-10'), null)
    assert.equal(core.parseOkfTime('2026-01-00'), null)
    assert.equal(core.parseOkfTime('2026-02-30T00:00:00Z'), null)
    assert.equal(core.parseOkfTime('2026-01-01T25:00:00Z'), null)
    assert.equal(core.parseOkfTime('2026-01-01T23:60:00Z'), null)
    assert.equal(core.parseOkfTime('2026-01-01T23:59:60Z'), null)
    assert.equal(core.parseOkfTime('2026-01-01T00:00:00+24:00'), null)
    assert.equal(core.parseOkfTime('2026-01-01T00:00:00+08:60'), null)
    assert.equal(core.parseOkfTime('2024-02-29'), Date.parse('2024-02-29T00:00:00Z'))
    assert.equal(core.parseOkfTime('2026-12-31T23:59:59+08:00'), Date.parse('2026-12-31T23:59:59+08:00'))
    assert.equal(core.parseOkfTime('2026-01-01T00:00:00.123Z'), Date.parse('2026-01-01T00:00:00.123Z'))

    const root = await tmp()
    try {
      await write(root, 'index.md', '---\nokf_version: "0.3"\n---\n\n# Index\n')
      await write(root, 'bad.md', concept({
        title: 'Bad',
        extra: [
          'stale_after: "2026-02-30"',
          'generated: { by: "agent:x/1", at: "2026-02-30T00:00:00Z" }',
          'verified: { by: "human:me", at: "2026-02-30T00:00:00Z" }',
          '',
        ].join('\n'),
      }))
      await write(root, 'good.md', concept({
        title: 'Good',
        extra: 'stale_after: "2024-02-29"\n',
      }))
      await write(root, 'log.md', '# Log\n\n## 2026-02-30\n* **Creation**: bad\n\n## 2024-02-29\n* **Creation**: good\n')

      const v = await core.validateBundle(root)
      const warnings = v.warnings.join('\n')
      assert.ok(/bad\.md.*generated\.at.*2026-02-30T00:00:00Z/.test(warnings))
      assert.ok(/bad\.md.*verified\[0\]\.at.*2026-02-30T00:00:00Z/.test(warnings))
      assert.ok(/bad\.md.*stale_after.*2026-02-30/.test(warnings))
      assert.ok(/log\.md.*2026-02-30/.test(warnings))
      assert.ok(!/log\.md.*2024-02-29/.test(warnings), '闰年 2024-02-29 合法')

      const l = await core.lintBundle(root, { now: new Date('2026-06-01T00:00:00Z') })
      assert.ok(l.issues.some((i) => i.kind === 'stale-malformed' && i.id === 'bad'))
      assert.ok(l.issues.some((i) => i.kind === 'stale' && i.id === 'good'))
      assert.equal((await core.getConcept(root, 'bad')).trust, 'unverified')
    } finally {
      await cleanup(root)
    }
  })

  test('保留 id 被拒绝（含大小写变体与 .md 后缀），不会覆盖索引/规则文件', async () => {
    const reserved = [
      'index', 'INDEX', 'index.md', 'log', 'LOG', 'AGENTS', 'agents',
      'CLAUDE', 'codebuddy', 'APPEND_SYSTEM_PROMPT', 'append_system_prompt',
      'sub/index', 'sub/INDEX', 'sub/AGENTS',
    ]
    for (const id of reserved) {
      assert.ok(core.checkId(id), `${id} 应被拒绝`)
    }
    assert.equal(core.checkId('notes/index-notes'), null)
    assert.equal(core.isReserved('INDEX.md'), true)
    assert.equal(core.isReserved('agents.md'), true)

    const base = await tmp()
    try {
      const root = join(base, 'bundle')
      await mkdir(root, { recursive: true })
      const marker = '---\nokf_version: "0.3"\n---\n\n# KEEP\n'
      await write(root, 'index.md', marker)
      await assert.rejects(
        () => core.createConcept(root, { id: 'INDEX', type: 'Reference', title: 'Oops', body: 'x' }),
        /保留|reserved/,
      )
      await assert.rejects(
        () => core.updateConcept(root, 'sub/index', { title: 'Oops' }),
        /保留|reserved/,
      )
      assert.match(await readFile(join(root, 'index.md'), 'utf8'), /# KEEP/)
      const files = await readdir(root)
      assert.ok(!files.includes('INDEX.md'))
      const created = await core.createConcept(root, { id: 'notes/valid', type: 'Reference', title: 'Valid', body: 'ok' })
      assert.equal(created.id, 'notes/valid')
    } finally {
      await cleanup(base)
    }
  })
})
