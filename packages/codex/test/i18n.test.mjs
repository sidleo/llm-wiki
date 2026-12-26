import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'

process.env.WIKI_LANG = 'en'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const HOOK = join(ROOT, 'hooks', 'inject-context.mjs')
const SERVER = join(ROOT, 'bin', 'wiki-mcp.mjs')
const PROJECT_WIKI = join(ROOT, 'bin', 'project-wiki.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')
const RULE_MARKER = 'USER_RULE_MARKER_中文'

const { SECTION_TEXT, buildSectionText } = await import('../lib/instructions.mjs')
const { setLocale } = await import('../vendor-core/lib/i18n.mjs')

describe('Codex 自有文案随 WIKI_LANG=en 自动切换', () => {
  let tmpRoot
  let bundle
  let appendFile
  let envBase

  before(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'codex-wiki-i18n-'))
    bundle = join(tmpRoot, 'bundle')
    await cp(DEMO, bundle, { recursive: true })
    appendFile = join(bundle, 'tables', 'APPEND_SYSTEM_PROMPT.md')
    await writeFile(appendFile, `# 表规则\n\n${RULE_MARKER}\n`, 'utf8')
    envBase = {
      ...process.env,
      WIKI_LANG: 'en',
      WIKI_DATA_DIR: bundle,
      WIKI_REGISTRY_FILE: join(tmpRoot, 'registry.json'),
      PLUGIN_DATA: join(tmpRoot, 'state'),
      CODEX_HOME: join(tmpRoot, 'codex-home'),
      CODEX_SQLITE_HOME: join(tmpRoot, 'codex-home'),
    }
    delete envBase.WIKI_BUNDLES
    delete envBase.CODEX_THREAD_ID
    delete envBase.CODEX_SESSION_ID
    await mkdir(envBase.CODEX_HOME, { recursive: true })
  })

  after(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  function runHook(event, overrides = {}) {
    return spawnSync(process.execPath, [HOOK], {
      env: { ...envBase, ...overrides },
      input: JSON.stringify(event),
      encoding: 'utf8',
    })
  }

  test('instructions 英文快照与按语言重建，工具名与协议字段保持不变', () => {
    assert.match(SECTION_TEXT, /^## .*knowledge base \(llm-wiki · OKF v0\.2\)/i)
    assert.equal(SECTION_TEXT.includes('通用知识库'), false)
    assert.match(SECTION_TEXT, /wiki_list/)
    assert.match(SECTION_TEXT, /Tool names start with `wiki_`/)

    setLocale('zh')
    assert.match(buildSectionText(), /^## 通用知识库（llm-wiki · OKF v0\.2）/)
    setLocale(null)
    assert.equal(buildSectionText(), SECTION_TEXT)
  })

  test('hook 输出英文引导与上下文，用户 APPEND 规则原文保留', () => {
    const r = runHook({ hook_event_name: 'SessionStart', session_id: 'en-hook-1' })
    assert.equal(r.status, 0, r.stderr)
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext
    assert.ok(text.startsWith(SECTION_TEXT))
    assert.ok(text.includes(`Current knowledge base: default (${bundle})`))
    assert.match(text, /Available directories: .*tables/)
    assert.ok(text.includes('Knowledge base custom rules'))
    assert.ok(text.includes(RULE_MARKER), '用户 APPEND 规则不翻译')
    assert.equal(text.includes('当前知识库：'), false)
    assert.equal(text.includes('可用目录：'), false)
    assert.equal(text.includes('知识库自定义规则'), false)
  })

  test('项目 Wiki 的命令说明、label 与停用提示随语言切换', async () => {
    const codexHome = join(tmpRoot, 'project-home')
    await mkdir(codexHome, { recursive: true })
    const member = '12345678-1234-1234-1234-456789abcdef'
    const primary = join(codexHome, 'primary')
    await mkdir(primary)
    const stateFile = join(codexHome, '.codex-global-state.json')
    const state = {
      'thread-project-assignments': { [member]: { projectKind: 'local', projectId: 'p1' } },
      'local-projects': { p1: { name: 'Test project', rootPaths: [primary] } },
    }
    await writeFile(stateFile, JSON.stringify(state))
    const overrides = { CODEX_HOME: codexHome, CODEX_SQLITE_HOME: codexHome }

    const started = runHook(
      { hook_event_name: 'SessionStart', session_id: member, cwd: primary },
      overrides,
    )
    assert.equal(started.status, 0, started.stderr)
    const text = JSON.parse(started.stdout).hookSpecificOutput.additionalContext
    assert.match(text, /Command: `/)
    assert.ok(text.includes('The argument is a JSON object.'))
    assert.match(text, /Current Project Wiki/)
    assert.ok(text.includes(`Current knowledge base: default (${bundle})`))
    assert.equal(text.includes('当前项目'), false)
    assert.equal(text.includes('参数是一个 JSON 对象'), false)

    delete state['thread-project-assignments'][member]
    await writeFile(stateFile, JSON.stringify(state))
    const stopped = runHook(
      { hook_event_name: 'UserPromptSubmit', session_id: member, cwd: primary },
      overrides,
    )
    assert.equal(stopped.status, 0, stopped.stderr)
    const stoppedContext = JSON.parse(stopped.stdout).hookSpecificOutput.additionalContext
    assert.match(stoppedContext, /^The project Wiki for this session has been deactivated\./)
    assert.equal(stoppedContext.includes('项目 Wiki 已停用'), false)
    const deduped = runHook(
      { hook_event_name: 'UserPromptSubmit', session_id: member, cwd: primary },
      overrides,
    )
    assert.equal(deduped.stdout, '', '停用后未变化应去重')
  })

  test('project-wiki 无项目会话时的英文报错', () => {
    const r = spawnSync(process.execPath, [PROJECT_WIKI], {
      env: envBase,
      input: JSON.stringify({ action: 'list' }),
      encoding: 'utf8',
    })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /^Error: The current ChatGPT Work \/ Codex session has no available project root directory/)
    assert.equal(r.stderr.includes('错误：'), false)
  })

  test('MCP 服务端 --help / --check 与协议错误输出英文', async () => {
    const help = spawnSync(process.execPath, [SERVER, '--help'], { env: envBase, encoding: 'utf8' })
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /wiki-mcp 0\.10\.0 — llm-wiki Codex plugin MCP server \(stdio\)/)
    assert.match(help.stdout, /Usage:/)
    assert.match(help.stdout, /Options:/)
    assert.equal(help.stdout.includes('用法：'), false)

    const check = spawnSync(process.execPath, [SERVER, '--check'], { env: envBase, encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr)
    assert.match(check.stdout, /Data directory: /)
    assert.match(check.stdout, /--- tools \(14\) ---/)
    assert.match(check.stdout, /--- instructions \(\d+ chars\) ---/)
    assert.ok(check.stdout.includes('OK: .mcp.json points to this file.'))
    assert.match(check.stdout, /knowledge base \(llm-wiki · OKF v0\.2\)/i)
    assert.ok(check.stdout.includes(RULE_MARKER), '用户 APPEND 规则不翻译')
    assert.equal(check.stdout.includes('数据目录：'), false)
    assert.equal(check.stdout.includes('--- tools（14）---'), false)

    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [SERVER], {
        env: envBase,
        cwd: tmpRoot,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (d) => { out += d.toString('utf8') })
      child.stderr.on('data', (d) => { err += d.toString('utf8') })
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error(`timeout waiting for MCP responses; stderr=${err}`))
      }, 10000)
      const poll = setInterval(() => {
        const frames = out.split('\n').filter(Boolean).map((line) => {
          try {
            return JSON.parse(line)
          } catch {
            return null
          }
        }).filter(Boolean)
        const has = (id) => frames.some((frame) => frame.id === id)
        if (has(1) && has(2)) {
          clearInterval(poll)
          clearTimeout(timer)
          child.stdin.end()
          resolve({ frames, stderr: err })
        }
      }, 30)
      child.on('error', reject)
      for (const message of [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-wiki-i18n-test', version: '1' } } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'wiki_nope', arguments: {} } },
      ]) {
        child.stdin.write(JSON.stringify(message) + '\n')
      }
    })
    const init = result.frames.find((frame) => frame.id === 1)
    assert.match(init.result.instructions, /knowledge base \(llm-wiki · OKF v0\.2\)/i)
    assert.ok(init.result.instructions.includes(`Current knowledge base: default (${bundle})`))
    assert.ok(init.result.instructions.includes(RULE_MARKER))
    const unknown = result.frames.find((frame) => frame.id === 2)
    assert.equal(unknown.result.isError, true)
    assert.match(unknown.result.content[0].text, /^Unknown tool: wiki_nope\. Available: /)
  })
})
