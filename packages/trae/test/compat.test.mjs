import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, '..')
const REPO = join(PKG, '..', '..')
const CODEX = join(REPO, 'packages', 'codex')
const DEMO = join(REPO, 'examples', 'demo-bundle')
const HOOK = join(CODEX, 'hooks', 'inject-context.mjs')

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

describe('Trae CLI 2.0 直接复用 Codex 插件（.codex-plugin）', () => {
  test('packages/codex 的 manifest / skill / hooks / MCP 满足 Trae 安装契约，不维护第二份插件', async () => {
    const manifest = await readJson(join(CODEX, '.codex-plugin', 'plugin.json'))
    assert.equal(manifest.name, 'codex')
    assert.equal(manifest.skills, './skills/')
    assert.equal(manifest.mcpServers, './.mcp.json')
    // Trae CLI 0.223.0 不需要 manifest 里的 hooks 字段：安装时默认发现 hooks/hooks.json 为 2 个 hook。
    assert.equal('hooks' in manifest, false)

    const hooks = await readJson(join(CODEX, 'hooks', 'hooks.json'))
    assert.deepEqual(Object.keys(hooks.hooks).sort(), ['SessionStart', 'UserPromptSubmit'])
    for (const event of ['SessionStart', 'UserPromptSubmit']) {
      const command = hooks.hooks[event][0].hooks[0]
      assert.equal(command.type, 'command')
      assert.match(command.command, /\$\{PLUGIN_ROOT\}\/hooks\/inject-context\.mjs/)
    }

    const mcp = await readJson(join(CODEX, '.mcp.json'))
    assert.deepEqual(mcp.mcpServers.wiki, {
      command: 'node',
      args: ['./bin/wiki-mcp.mjs'],
      cwd: '.',
    })
    await access(join(CODEX, 'skills', 'wiki', 'SKILL.md'))
    await access(join(CODEX, 'bin', 'wiki-mcp.mjs'))
  })

  test('Trae CLI 2.0 的 hook 事件形状驱动原 Codex hook：SessionStart 注入，规则变化后 UserPromptSubmit 刷新', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trae-wiki-hook-'))
    try {
      const data = join(dir, 'bundle')
      await cp(DEMO, data, { recursive: true })
      const state = join(dir, 'plugin-data')
      const codexHome = join(dir, 'codex-home')
      const env = {
        ...process.env,
        WIKI_DATA_DIR: data,
        WIKI_REGISTRY_FILE: join(dir, 'registry.json'),
        PLUGIN_DATA: state,
        PLUGIN_ROOT: CODEX,
        CLAUDE_PLUGIN_ROOT: CODEX,
        CODEX_HOME: codexHome,
        CODEX_SQLITE_HOME: codexHome,
      }
      const run = (event) => spawnSync(process.execPath, [HOOK], {
        env,
        input: JSON.stringify(event),
        encoding: 'utf8',
      })
      // 字段取自 2026-12-17 在 traecli 0.223.0 上的实测（见 tests/probes/trae-cli-2.0-probe/）。
      const base = {
        session_id: '019b0000-0000-7000-8000-000000000001',
        transcript_path: join(dir, 'rollout.jsonl'),
        cwd: join(dir, 'workspace'),
        model: 'mock-model',
        permission_mode: 'never',
      }

      const start = run({ ...base, hook_event_name: 'SessionStart', source: 'startup' })
      assert.equal(start.status, 0, start.stderr)
      const frame = JSON.parse(start.stdout)
      assert.equal(frame.hookSpecificOutput.hookEventName, 'SessionStart')
      assert.match(frame.hookSpecificOutput.additionalContext, /通用知识库/)
      assert.match(frame.hookSpecificOutput.additionalContext, /wiki_list/)

      // 同一会话、规则未变：UserPromptSubmit 不重复注入。
      const same = run({
        ...base,
        hook_event_name: 'UserPromptSubmit',
        prompt: '继续',
        turn_id: 'turn-1',
        event_type: 'user_prompt_submit',
      })
      assert.equal(same.status, 0, same.stderr)
      assert.equal(same.stdout, '')

      // 规则变了：下一轮 UserPromptSubmit 读到新规则并注入。
      await writeFile(
        join(data, 'tables', 'APPEND_SYSTEM_PROMPT.md'),
        '# Trae 规则\n\nTRAE_WIKI_REFRESH_TOKEN_20261217\n',
        'utf8',
      )
      const refreshed = run({
        ...base,
        hook_event_name: 'UserPromptSubmit',
        prompt: '继续',
        turn_id: 'turn-2',
        event_type: 'user_prompt_submit',
      })
      assert.equal(refreshed.status, 0, refreshed.stderr)
      const refreshedFrame = JSON.parse(refreshed.stdout)
      assert.equal(refreshedFrame.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
      assert.match(refreshedFrame.hookSpecificOutput.additionalContext, /TRAE_WIKI_REFRESH_TOKEN_20261217/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
