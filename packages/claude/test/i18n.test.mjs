import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { startMcp, callTool } from './helpers.mjs'

process.env.WIKI_LANG = 'en'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const HOOK = join(ROOT, 'hooks', 'inject-context.mjs')
const SERVER = join(ROOT, 'server', 'wiki-mcp.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')
const RULE_MARKER = 'USER_RULE_MARKER_中文'

const { SECTION_TEXT, RULES_TITLE } = await import('../lib/instructions.mjs')
const { createClaudeWiki } = await import('../lib/claude-wiki.mjs')
const { loadCore } = await import('../lib/core.mjs')
const { resolveWorkspaceRoot } = await import('../lib/local-wiki.mjs')

describe('Claude Code 自有文案随 WIKI_LANG=en 自动切换', () => {
  let tmpRoot
  let bundle
  let appendFile
  let workspace
  let workspace2
  let envBase

  before(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'claude-wiki-i18n-'))
    bundle = join(tmpRoot, 'bundle')
    await cp(DEMO, bundle, { recursive: true })
    appendFile = join(bundle, 'tables', 'APPEND_SYSTEM_PROMPT.md')
    await writeFile(appendFile, `# 表规则\n\n${RULE_MARKER}\n`, 'utf8')
    workspace = join(tmpRoot, 'workspace')
    workspace2 = join(tmpRoot, 'workspace2')
    await mkdir(workspace)
    await mkdir(workspace2)
    envBase = {
      ...process.env,
      WIKI_LANG: 'en',
      WIKI_DATA_DIR: bundle,
      WIKI_REGISTRY_FILE: join(tmpRoot, 'registry.json'),
      CLAUDE_PLUGIN_DATA: join(tmpRoot, 'state'),
      CLAUDE_PROJECT_DIR: workspace,
    }
    delete envBase.WIKI_BUNDLES
  })

  after(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  function runHook(event) {
    return spawnSync(process.execPath, [HOOK], {
      env: envBase,
      input: JSON.stringify(event),
      encoding: 'utf8',
    })
  }

  test('instructions 常量使用英文，工具名与协议字段保持不变', () => {
    assert.match(SECTION_TEXT, /^## General Knowledge Base \(llm-wiki · OKF v0\.2\)/)
    assert.match(SECTION_TEXT, /Step 1 wiki_list/)
    assert.match(SECTION_TEXT, /wiki_local/)
    assert.equal(SECTION_TEXT.includes('通用知识库'), false)
    assert.match(RULES_TITLE, /^\[Custom wiki rules\]/)
    assert.ok(RULES_TITLE.includes('APPEND_SYSTEM_PROMPT.md'))
  })

  test('hook 输出英文引导与上下文，用户 APPEND 规则原文保留', () => {
    const r = runHook({ hook_event_name: 'SessionStart', session_id: 'en-hook-1', cwd: workspace })
    assert.equal(r.status, 0, r.stderr)
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext
    assert.ok(text.startsWith(SECTION_TEXT))
    assert.ok(text.includes(`Current wiki: default (${bundle})`))
    assert.match(text, /Available directories: .*tables/)
    assert.ok(text.includes(RULES_TITLE))
    assert.ok(text.includes(RULE_MARKER), '用户 APPEND 规则不翻译')
    assert.match(text, /Current Workspace Wiki/)
    assert.equal(text.includes('当前知识库：'), false)
    assert.equal(text.includes('可用目录：'), false)
    assert.equal(text.includes('【知识库自定义规则】'), false)
  })

  test('cwd 与 CLAUDE_PROJECT_DIR 不同时输出英文差异提示', () => {
    const r = runHook({ hook_event_name: 'SessionStart', session_id: 'en-hook-2', cwd: workspace2 })
    assert.equal(r.status, 0, r.stderr)
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext
    assert.ok(text.includes(`Note: current cwd (${workspace2}) ≠ session project root CLAUDE_PROJECT_DIR (${workspace})`))
    assert.ok(text.includes('run wiki_local list to confirm the actual path before writing'))
    assert.equal(text.includes('注意：当前 cwd'), false)
  })

  test('超大 APPEND 规则被截断时给出英文提示', async () => {
    await writeFile(appendFile, `# Big\n\n${'规则内容'.repeat(8000)}\nTAIL_MARKER\n`, 'utf8')
    try {
      const r = runHook({ hook_event_name: 'SessionStart', session_id: 'en-hook-3', cwd: workspace })
      assert.equal(r.status, 0, r.stderr)
      const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext
      assert.ok(text.length <= 9500)
      assert.ok(text.includes('APPEND rules exceeded the injection limit and were truncated; use wiki_rules to see the full rules'))
      assert.equal(text.includes('TAIL_MARKER'), false)
    } finally {
      await writeFile(appendFile, `# 表规则\n\n${RULE_MARKER}\n`, 'utf8')
    }
  })

  test('wiki_local 英文描述、根解析报错与工具错误前缀', async () => {
    const core = await loadCore()
    const wiki = createClaudeWiki({ core, config: { dataDir: bundle } })
    const tool = wiki.tools.get('wiki_local')
    assert.match(tool.description, /Read and write the Wiki for the current workspace or project/)
    assert.match(tool.description, /The workspace root comes from CLAUDE_PROJECT_DIR/)
    assert.match(tool.description, /Reads and writes \.llm-wiki\/workspace\/ under the workspace root/)
    assert.equal(tool.description.includes('工作区根取自'), false)

    assert.throws(
      () => resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: join(tmpRoot, 'missing') }, cwd: workspace }),
      /CLAUDE_PROJECT_DIR is not a usable directory.*will not fall back to cwd/,
    )
    assert.throws(
      () => resolveWorkspaceRoot({ env: {}, cwd: join(tmpRoot, 'missing') }),
      /Cannot locate the current workspace/,
    )

    const broken = createClaudeWiki({
      core,
      config: { dataDir: bundle },
      resolveWorkspace: () => {
        throw new Error('boom')
      },
    })
    const failed = await broken.tools.get('wiki_local').run({ action: 'list' })
    assert.equal(failed.text, 'Error: boom')

    const resolved = createClaudeWiki({
      core,
      config: { dataDir: bundle },
      resolveWorkspace: () => ({ root: workspace, source: 'cwd' }),
    })
    const bad = await resolved.tools.get('wiki_local').run({ action: 'nope' })
    assert.match(bad.text, /^Error: /)
    assert.equal(bad.text.includes('错误：'), false)
  })

  test('MCP 服务端 --help / --check / initialize / 协议错误输出英文', async () => {
    const help = spawnSync(process.execPath, [SERVER, '--help'], { env: envBase, encoding: 'utf8' })
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /llm-wiki Claude Code MCP server 0\.10\.0 \(stdio\)/)
    assert.match(help.stdout, /Usage:/)
    assert.equal(help.stdout.includes('用法：'), false)

    const check = spawnSync(process.execPath, [SERVER, '--check'], { env: envBase, encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr)
    assert.match(check.stdout, /Data directory: /)
    assert.match(check.stdout, /Workspace root: /)
    assert.ok(check.stdout.includes('(source: CLAUDE_PROJECT_DIR)'))
    assert.match(check.stdout, /--- tools \(15\) ---/)
    assert.ok(check.stdout.includes('OK: .mcp.json points to this file.'))
    assert.equal(check.stdout.includes('数据目录：'), false)
    assert.equal(check.stdout.includes('--- tools（15）---'), false)

    const mcp = startMcp(SERVER, { env: envBase, cwd: tmpRoot })
    try {
      const init = await mcp.request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'claude-wiki-i18n-test', version: '1' },
      })
      mcp.notify('notifications/initialized')
      assert.ok(init.instructions.startsWith(SECTION_TEXT))
      assert.ok(init.instructions.includes(`Current wiki: default (${bundle})`))
      assert.ok(init.instructions.includes(RULE_MARKER))

      const unknown = await callTool(mcp, 'wiki_nope', {})
      assert.equal(unknown.result.isError, true)
      assert.match(unknown.text, /^Unknown tool: wiki_nope\. Available: /)

      const bad = await callTool(mcp, 'wiki_local', { action: 'nope' })
      assert.match(bad.text, /^Error: /)
      assert.equal(bad.text.includes('错误：'), false)
    } finally {
      await mcp.close()
    }
  })
})
