import './locale-zh.mjs'

/**
 * tests/skill-import-path.test.mjs —— skill CLI 加载自带 core 的路径回归。
 *
 * skill CLI 同样用 `import(绝对路径 + '?t=' + Date.now())` 加载自包含 core。
 * 目录含 `#`/空格时原始路径会被当作 URL 片段截断；Windows 盘符路径同源失败。
 * 修复要求先用 pathToFileURL 转成 file:// URL。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repo = join(__dirname, '..')

test('skill CLI 在含 # 与空格的目录仍能加载自带 wiki-core（Windows 盘符同源问题）', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'wiki-skill-import-path-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const skill = join(tmp, 'llm-wiki skill #windows path')
  await cp(join(repo, 'packages', 'skill'), skill, {
    recursive: true,
    filter: (src) => !src.includes('node_modules'),
  })
  const dataDir = join(tmp, 'data')
  await mkdir(dataDir)
  const r = spawnSync(process.execPath, [join(skill, 'bin', 'wiki.mjs'), 'validate', '--dataDir', dataDir], { encoding: 'utf8', env: { ...process.env, WIKI_LANG: 'en' } })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /OKF v0\.3 compliant/)
})
