import './locale-zh.mjs'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'packages', 'skill', 'bin', 'wiki.mjs')

function cli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}

test('wiki dirs 正常列出注册表与默认库', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-p1-dirs-'))
  try {
    const reg = join(dir, 'reg.json')
    await writeFile(reg, JSON.stringify({
      bundles: { demo: join(ROOT, 'examples', 'demo-bundle') },
      active: 'demo',
    }))
    const r = cli(['dirs'], { WIKI_REGISTRY_FILE: reg })
    assert.equal(r.status, 0, r.err)
    assert.doesNotMatch(r.err, /kind is not defined/)
    assert.match(r.out, /local\[default\]/)
    assert.match(r.out, /local\[demo\]/)
    assert.match(r.out, /全局默认/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('wiki ingest 失败时退出码为 1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-p1-ingest-'))
  try {
    const r = cli(['ingest', join(dir, 'missing.txt'), '--dataDir', join(dir, 'bundle')])
    assert.equal(r.status, 1, r.out + r.err)
    assert.match(r.out + r.err, /源不存在|Source not found/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('wiki get 输出 trust 与 superseded_by', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-get-'))
  try {
    await mkdir(join(root, 'notes'), { recursive: true })
    await writeFile(join(root, 'index.md'), '---\nokf_version: "0.3"\n---\n\n# Wiki\n')
    await writeFile(join(root, 'notes', 'old.md'), [
      '---',
      'type: Reference',
      'title: Old',
      'status: deprecated',
      'superseded_by: /notes/new.md',
      'generated: { by: "agent:test/1", at: "2026-12-27T00:00:00.000Z" }',
      'verified:',
      '  - by: human:alice',
      '    at: 2026-12-27T00:00:00.000Z',
      '---',
      '',
      'Old body.',
      '',
    ].join('\n'))
    await writeFile(join(root, 'notes', 'new.md'), [
      '---',
      'type: Reference',
      'title: New',
      '---',
      '',
      'New body.',
      '',
    ].join('\n'))
    const r = cli(['get', 'notes/old', '--dataDir', root])
    assert.equal(r.status, 0, r.err)
    assert.match(r.out, /trust: human-reviewed/)
    assert.match(r.out, /superseded_by: \/notes\/new\.md/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CLI 帮助不再列出未实现的 sync init 参数', () => {
  const r = cli([])
  assert.equal(r.status, 0, r.err)
  assert.doesNotMatch(r.out, /folder-token|new-folder/)
  assert.match(r.out, /wiki sync init --remote URL/)
  const prompt = cli(['prompt', '--full'])
  assert.equal(prompt.status, 0, prompt.err)
  assert.doesNotMatch(prompt.out, /wiki lint fix/)
  assert.match(prompt.out, /wiki lint --fix/)
})
