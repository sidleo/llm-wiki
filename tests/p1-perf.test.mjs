import './locale-zh.mjs'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as core from '../packages/core/index.mjs'
import { atomicWriteFile } from '../packages/core/lib/fsutil.mjs'

async function bundleWithConcept() {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-perf-'))
  await mkdir(join(root, 'notes'), { recursive: true })
  await writeFile(join(root, 'index.md'), '---\nokf_version: "0.3"\n---\n\n# Wiki\n')
  await writeFile(join(root, 'notes', 'a.md'), '---\ntype: Reference\ntitle: Alpha\n---\n\nbody\n')
  return root
}

test('链接图缓存：本进程原子写与外部改写/删除都能立即失效', async () => {
  const root = await bundleWithConcept()
  try {
    let graph = await core.buildGraph(root)
    assert.equal(graph.nodes.get('notes/a')?.title, 'Alpha')

    // 同进程经 atomicWriteFile 写入（走 writeGeneration 失效）
    await atomicWriteFile(join(root, 'notes', 'a.md'), '---\ntype: Reference\ntitle: Alpha 2\n---\n\nbody 2\n')
    graph = await core.buildGraph(root)
    assert.equal(graph.nodes.get('notes/a')?.title, 'Alpha 2')

    // 外部直接 writeFile（走文件大小/mtime 指纹失效）
    await writeFile(join(root, 'notes', 'a.md'), '---\ntype: Reference\ntitle: Alpha 3\n---\n\nbody three\n')
    graph = await core.buildGraph(root)
    assert.equal(graph.nodes.get('notes/a')?.title, 'Alpha 3')

    // 外部新增与删除
    await writeFile(join(root, 'notes', 'b.md'), '---\ntype: Reference\ntitle: Beta\n---\n\nb\n')
    graph = await core.buildGraph(root)
    assert.equal(graph.nodes.has('notes/b'), true)
    await rm(join(root, 'notes', 'b.md'))
    graph = await core.buildGraph(root)
    assert.equal(graph.nodes.has('notes/b'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('suggestTargets：编辑距离近似名（含短名）仍能命中', async () => {
  const root = await bundleWithConcept()
  try {
    await writeFile(join(root, 'notes', 'orders.md'), '---\ntype: Reference\ntitle: Orders\n---\n\norders body\n')
    await writeFile(join(root, 'notes', '订单.md'), '---\ntype: Reference\ntitle: 订单\n---\n\n订单 body\n')
    const graph = await core.buildGraph(root)
    const resolver = graph.resolver
    assert.deepEqual(core.suggestTargets(resolver, 'ordrs').includes('notes/orders'), true)
    assert.deepEqual(core.suggestTargets(resolver, '定单').includes('notes/订单'), true)
    // 同名的唯一候选与缓存结果稳定
    assert.deepEqual(core.suggestTargets(resolver, 'ordrs'), core.suggestTargets(resolver, 'ordrs'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
