import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const CODEX = join(HERE, '..', '..', 'codex')
const BIN = process.env.TRAECLI_BIN || 'traecli'
const which = spawnSync('which', [BIN], { encoding: 'utf8' })
const available = which.status === 0 && Boolean(which.stdout.trim())

const suite = available ? describe : describe.skip

suite('Trae CLI 2.0 本机安装实测（无 traecli 时跳过）', () => {
  test('只读校验：plugin validate --path 接受未修改的 packages/codex', async () => {
    const base = existsSync('/tmp') ? '/tmp' : tmpdir()
    const dir = await mkdtemp(join(base, 'trae-wiki-validate-'))
    try {
      const env = { ...process.env, TRAE_HOME: dir, TRAECLI_HOME: join(dir, 'cli') }
      const out = spawnSync(BIN, ['plugin', 'validate', '--path', CODEX], { encoding: 'utf8', env, timeout: 60000 })
      assert.equal(out.status, 0, out.stderr)
      assert.match(out.stdout, /✓ codex/)
      assert.match(out.stdout, /provides: 1 skill, MCP server config/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('隔离 TRAE_HOME 安装：validate 显示 1 skill / 1 MCP server / 2 hooks，plugin list 启用，mcp list 有 wiki', async () => {
    // macOS 的 os.tmpdir() 在 /var/folders/.../T 下；traecli 拒绝在该临时目录里创建辅助二进制，
    // 因此优先用 /tmp（实测无警告），找不到时退回系统临时目录。
    const base = existsSync('/tmp') ? '/tmp' : tmpdir()
    const dir = await mkdtemp(join(base, 'trae-wiki-cli-'))
    try {
      const src = join(dir, 'plugin-src')
      await cp(CODEX, src, { recursive: true })
      const traeHome = join(dir, 'trae-home')
      await mkdir(traeHome, { recursive: true })
      const env = {
        ...process.env,
        TRAE_HOME: traeHome,
        TRAECLI_HOME: join(traeHome, 'cli'),
      }
      const run = (args) => spawnSync(BIN, args, { encoding: 'utf8', env, timeout: 120000 })

      const install = run(['plugin', 'install', src, '--name', 'llm-wiki-smoke', '--yes'])
      assert.equal(install.status, 0, `${install.stdout}\n${install.stderr}`)
      assert.match(install.stdout, /Installed native plugin `llm-wiki-smoke` as `llm-wiki-smoke@local`/)
      assert.match(install.stdout, /Installed plugin root: .*plugins\/cache\/local\/llm-wiki-smoke\//)

      const validate = run(['plugin', 'validate', 'llm-wiki-smoke'])
      assert.equal(validate.status, 0, validate.stderr)
      assert.match(validate.stdout, /provides: 1 skill, 1 MCP server, 2 hooks/)
      assert.match(validate.stdout, /SessionStart/)
      assert.match(validate.stdout, /UserPromptSubmit/)

      const list = run(['plugin', 'list'])
      assert.equal(list.status, 0, list.stderr)
      assert.match(list.stdout, /llm-wiki-smoke/)
      assert.match(list.stdout, /id: llm-wiki-smoke@local/)

      const mcp = run(['mcp', 'list'])
      assert.equal(mcp.status, 0, mcp.stderr)
      assert.match(mcp.stdout, /^wiki\s+node\s+\.\/bin\/wiki-mcp\.mjs/m)
      assert.match(mcp.stdout, /enabled/)

      const toml = await readFile(join(traeHome, 'traecli.toml'), 'utf8')
      assert.match(toml, /\[plugins\."llm-wiki-smoke@local"\]\s*\nenabled = true/)
      assert.match(toml, /\[hooks\.state\."llm-wiki-smoke@local:hooks\/hooks\.json:session_start:0:0"\]/)
      assert.match(toml, /trusted_hash = "sha256:/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
