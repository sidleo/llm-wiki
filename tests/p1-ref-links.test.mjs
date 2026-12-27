import './locale-zh.mjs'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as core from '../packages/core/index.mjs'

const v03 = '---\nokf_version: "0.3"\n---\n\n# Wiki\n'

test('引用式多行定义：目标与 title 换行都能解析，代码块内不算', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-ref-'))
  try {
    await writeFile(join(root, 'index.md'), v03)
    await mkdir(join(root, 'notes'), { recursive: true })
    await writeFile(join(root, 'notes', 'target.md'), '---\ntype: Reference\ntitle: Target\n---\n\nbody\n')
    await writeFile(join(root, 'notes', 'two.md'), '---\ntype: Reference\ntitle: Two\n---\n\nbody\n')
    const body = [
      '[a][one] [b][two] [c][] [d]',
      '',
      '[one]:',
      '  /notes/target.md',
      '  "Title One"',
      '[two]: /notes/two.md',
      '  "Title Two"',
      '[c]: /notes/two.md',
      '[d]: /notes/target.md "D"',
      '',
      '```md',
      '[fake]: /notes/nope.md',
      '```',
      '',
    ].join('\n')
    await writeFile(join(root, 'start.md'), `---\ntype: Reference\ntitle: Start\n---\n\n${body}`)
    const links = core.extractLinks(body, '')
    assert.deepEqual(links.sort(), ['notes/target', 'notes/two'])
    const graph = await core.buildGraph(root)
    const outs = [...(graph.forward.get('start') || [])].sort()
    assert.deepEqual(outs, ['notes/target', 'notes/two'])
    assert.equal(graph.unresolved.has('start'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('relink 改写多行引用式定义的目标并保留换行/title', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-ref-relink-'))
  try {
    await writeFile(join(root, 'index.md'), v03)
    await writeFile(join(root, 'a.md'), [
      '---',
      'type: Reference',
      'title: A',
      '---',
      '',
      'See [ref].',
      '',
      '[ref]:',
      '  target.md',
      '  "Title"',
      '',
    ].join('\n'))
    await mkdir(join(root, 'notes'), { recursive: true })
    await writeFile(join(root, 'notes', 'target.md'), '---\ntype: Reference\ntitle: Target\n---\n\nbody\n')
    const before = await core.buildGraph(root)
    assert.ok(before.via.get('a')?.some((e) => e.target === 'notes/target' && e.via === 'base'))
    const r = await core.relinkBundle(root, { apply: true })
    assert.equal(r.rewrites.length, 1)
    const text = await readFile(join(root, 'a.md'), 'utf8')
    assert.match(text, /\[ref\]:\n  \/notes\/target\.md\n  "Title"/)
    assert.equal(await readFile(join(root, 'notes', 'target.md'), 'utf8').then((t) => t.includes('Target')), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('migrate 改写多行引用式定义的 v0.2 根相对裸路径并保留布局', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-ref-migrate-'))
  try {
    await writeFile(join(root, 'index.md'), '---\nokf_version: "0.2"\n---\n\n# Wiki\n')
    await writeFile(join(root, 'target.md'), '---\ntype: Reference\ntitle: Target\n---\n\nbody\n')
    await mkdir(join(root, 'notes'), { recursive: true })
    await writeFile(join(root, 'notes', 'a.md'), [
      '---',
      'type: Reference',
      'title: A',
      '---',
      '',
      '[ref]:',
      '  target.md',
      '  "Title"',
      '',
    ].join('\n'))
    const r = await core.migrateBundle(root, { apply: true })
    assert.equal(r.ok, true)
    const text = await readFile(join(root, 'notes', 'a.md'), 'utf8')
    assert.match(text, /\[ref\]:\n  \/target\.md\n  "Title"/)
    assert.match(await readFile(join(root, 'index.md'), 'utf8'), /okf_version: "0\.3"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
