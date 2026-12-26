import './locale-zh.mjs'

/**
 * tests/cli-align.test.mjs —— CLI 宿主（豆包工作 / WorkBuddy / 纯 CLI）与 DSH 的能力对齐。
 *
 * CLI 形态没有宿主态，用「项目级默认库 + `wiki status`」补上：
 *   1. `<cwd>/.llm-wiki/bundle` 决定本项目的默认库；`wiki use NAME` 写全局默认
 *   2. `wiki status` 一屏给出 OKF / 体检 / 在线同步
 */

import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test, describe, before, after } from 'node:test'
const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const CLI = join(ROOT, 'packages', 'skill', 'bin', 'wiki.mjs')
const DEMO = join(ROOT, 'examples', 'demo-bundle')

function cli(args, { cwd = ROOT, env = {} } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}

describe('CLI 健康摘要与项目级默认库', () => {
  let dir
  let regEnv
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wiki-cli-align-'))
    regEnv = { WIKI_REGISTRY_FILE: join(dir, 'reg.json') }
    await writeFile(join(dir, 'reg.json'), JSON.stringify({ bundles: { demo: DEMO }, active: 'demo' }))
  })
  after(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('wiki status 一屏给 OKF / 体检 / 在线同步', () => {
    const r = cli(['status', '--dataDir', DEMO])
    assert.equal(r.status, 0, r.err)
    assert.match(r.out, /概念 \d+ 个/)
    assert.match(r.out, /OKF：合规 ✓/)
    assert.match(r.out, /体检：断链 \d+ ｜ 模糊链接 \d+ ｜ 孤儿 \d+ ｜ 过期 \d+/)
    assert.match(r.out, /在线同步：/)
  })

  test('use --local 写项目默认库，之后的命令不带参数也用它', () => {
    const r = cli(['use', 'demo', '--local'], { cwd: dir, env: regEnv })
    assert.equal(r.status, 0, r.err)
    assert.match(r.out, /\.llm-wiki\/bundle/)
    // 不加 --dataDir、不读 cwd 之外的注册表：靠项目文件解析
    const listed = cli(['list'], { cwd: dir, env: regEnv })
    assert.equal(listed.status, 0, listed.err)
    assert.match(listed.out, /知识库清单/)
  })

  test('项目默认库指向不存在的库时回退全局默认并提示', async () => {
    const bad = join(dir, 'bad-project')
    await mkdir(join(bad, '.llm-wiki'), { recursive: true })
    await writeFile(join(bad, '.llm-wiki', 'bundle'), '不存在的库\n')
    const r = cli(['status'], { cwd: bad, env: regEnv })
    assert.equal(r.status, 0, r.err)
    assert.match(r.err, /不存在|回退/)
    assert.match(r.out, /库：demo/)
  })

  test('wiki use 不带 --local 时写全局默认', async () => {
    const r = cli(['use', 'demo', '--dataDir', DEMO], { env: regEnv })
    assert.equal(r.status, 0, r.err)
    assert.match(r.out, /已设为全局默认/)
    const reg = JSON.parse(await readFile(join(dir, 'reg.json'), 'utf8'))
    assert.equal(reg.active, 'demo')
  })
})
