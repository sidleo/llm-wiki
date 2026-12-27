import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, cp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const BIN = join(ROOT, 'bin', 'wiki-mcp.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')
const TOOL_NAMES = [
  'wiki_list', 'wiki_search', 'wiki_get', 'wiki_create', 'wiki_update',
  'wiki_validate', 'wiki_lint', 'wiki_ingest', 'wiki_deprecate', 'wiki_migrate', 'wiki_rules',
  'wiki_dirs', 'wiki_use', 'wiki_help', 'wiki_sync',
]

describe('Codex MCP 服务端', () => {
  let tmp
  let regDir

  before(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'codex-wiki-'))
    regDir = await mkdtemp(join(tmpdir(), 'codex-wiki-reg-'))
    await cp(DEMO, tmp, { recursive: true })
    await writeFile(join(tmp, 'tables', 'APPEND_SYSTEM_PROMPT.md'), '# 表规则\n\n先核对结构。\n', 'utf8')
  })

  after(async () => {
    await rm(tmp, { recursive: true, force: true })
    await rm(regDir, { recursive: true, force: true })
  })

  test('--check 输出数据目录、instructions 与 15 个工具', () => {
    const r = spawnSync(process.execPath, [BIN, '--check', '--data-dir', tmp], {
      env: { ...process.env, WIKI_REGISTRY_FILE: join(regDir, 'reg.json') },
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /wiki-mcp 0\.11\.0/)
    assert.match(r.stdout, /先核对结构/)
    assert.match(r.stdout, /wiki_list/)
    assert.match(r.stdout, new RegExp(`--- tools（${TOOL_NAMES.length}）---`))
  })

  test('stdio JSON-RPC：initialize / tools-list / tools-call / unknown', async () => {
    const child = spawn(process.execPath, [BIN, '--data-dir', tmp], {
      env: { ...process.env, WIKI_REGISTRY_FILE: join(regDir, 'reg.json') },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => { out += d.toString('utf8') })
    child.stderr.on('data', (d) => { err += d.toString('utf8') })
    const send = (message) => child.stdin.write(JSON.stringify(message) + '\n')

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'wiki_list', arguments: {} } })
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'wiki_nope', arguments: {} } })

    const deadline = Date.now() + 10000
    while (!out.includes('"id":4') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50))
    }
    child.kill()
    await new Promise((resolve) => child.once('close', resolve))

    const lines = out.split('\n').filter(Boolean)
    const frames = lines.map((line) => JSON.parse(line))
    assert.ok(err.length < 2000)
    const init = frames.find((f) => f.id === 1)
    assert.equal(init.result.protocolVersion, '2025-06-18')
    assert.equal(init.result.serverInfo.name, 'codex-wiki')
    assert.match(init.result.instructions, /先核对结构/)
    assert.deepStrictEqual(init.result.capabilities.tools, {})

    const list = frames.find((f) => f.id === 2)
    assert.deepStrictEqual(list.result.tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort())

    const call = frames.find((f) => f.id === 3)
    // wiki_list 渲染「全量清单」：逐条列出标题 + [type]（不含绝对路径），
    // 概念总数以首行计数行表达，并断言 11 个条目全部逐条列出。
    assert.match(call.result.content[0].text, /知识库清单（\d+ 个目录 \/ 11 个概念）/)
    assert.equal(
      call.result.content[0].text.split('\n').filter((l) => /^\s+·\s+/.test(l)).length, 11,
      '全量清单应逐条列出 11 个条目')
    assert.ok(!call.result.content[0].text.includes('->'), '清单不含绝对路径')

    const unknown = frames.find((f) => f.id === 4)
    assert.equal(unknown.result.isError, true)
    assert.match(unknown.result.content[0].text, /未知工具：wiki_nope/)
  })

  test('stdin 立即关闭回归：大中文正文完整刷出、正常退出且每行 JSON 合法', async () => {
    const body = `# 正文\n\n${'中'.repeat(38800)}\n\nQA_EOF_TAIL_MARKER_7d2a`
    await mkdir(join(tmp, 'qa'), { recursive: true })
    await writeFile(
      join(tmp, 'qa', 'big-cn.md'),
      `---\ntype: Reference\ntitle: 大中文正文回归\ndescription: QA EOF regression\n---\n\n${body}\n`,
      'utf8',
    )
    const child = spawn(process.execPath, [BIN, '--data-dir', tmp], {
      env: { ...process.env, WIKI_REGISTRY_FILE: join(regDir, 'reg.json') },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const outChunks = []
    const errChunks = []
    child.stdout.on('data', (chunk) => outChunks.push(chunk))
    child.stderr.on('data', (chunk) => errChunks.push(chunk))
    const exitPromise = new Promise((resolveExit) => {
      child.on('exit', (code, signal) => resolveExit({ code, signal }))
    })
    const payload = [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'qa-eof-client', version: '1.0.0' },
        },
      },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'wiki_get', arguments: { id: 'qa/big-cn' } },
      },
    ].map((msg) => JSON.stringify(msg)).join('\n') + '\n'
    child.stdin.write(payload)
    child.stdin.end()

    let timeoutId
    const timeout = new Promise((resolveTimeout) => {
      timeoutId = setTimeout(() => resolveTimeout({ timeout: true }), 15000)
    })
    const exit = await Promise.race([exitPromise, timeout])
    clearTimeout(timeoutId)
    if (exit.timeout) {
      child.kill('SIGKILL')
      assert.fail('MCP 服务端在 stdin 关闭后 15s 内未退出')
    }
    assert.equal(exit.signal, null)
    assert.equal(exit.code, 0, `stderr=${Buffer.concat(errChunks).toString('utf8')}`)
    const rawOut = Buffer.concat(outChunks).toString('utf8')
    assert.equal(rawOut.includes('\uFFFD'), false)
    assert.ok(rawOut.endsWith('\n'))
    const lines = rawOut.split('\n').filter(Boolean)
    assert.equal(lines.length, 2, `应收到 2 行 JSON-RPC 响应，实际 ${lines.length} 行`)
    const frames = lines.map((line) => JSON.parse(line))
    const toolResult = frames.find((frame) => frame.id === 2).result
    const text = toolResult.content[0].text
    const bodySeparator = '\n--- body ---\n'
    const bodyIndex = text.indexOf(bodySeparator)
    assert.ok(bodyIndex >= 0)
    assert.equal(text.slice(bodyIndex + bodySeparator.length), body)
    assert.equal(toolResult.content[0].text.includes('QA_EOF_TAIL_MARKER_7d2a'), true)
    assert.ok(Buffer.byteLength(rawOut, 'utf8') > 100000)
  })
})
