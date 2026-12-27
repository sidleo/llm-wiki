import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { startMcp, callTool } from './helpers.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const SERVER = join(ROOT, 'server', 'wiki-mcp.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')

const WIKI_TOOLS = [
  'wiki_list', 'wiki_search', 'wiki_get', 'wiki_create', 'wiki_update',
  'wiki_validate', 'wiki_lint', 'wiki_ingest', 'wiki_deprecate', 'wiki_migrate', 'wiki_rules',
  'wiki_dirs', 'wiki_use', 'wiki_help', 'wiki_sync',
]
const ALL_TOOLS = [...WIKI_TOOLS, 'wiki_local']
const APPEND_MARKER = 'SERVER_TEST_APPEND_RULE'
const LOCAL_MARKER = 'LOCAL_WIKI_MARKER_7f3a'

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('Claude Code MCP 服务端（stdio）', () => {
  let tmpRoot
  let bundle
  let baseEnv
  let core

  before(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'claude-wiki-server-'))
    bundle = join(tmpRoot, 'bundle')
    await cp(DEMO, bundle, { recursive: true })
    await writeFile(join(bundle, 'tables', 'APPEND_SYSTEM_PROMPT.md'), `# 表规则\n\n${APPEND_MARKER}\n`, 'utf8')
    baseEnv = {
      ...process.env,
      WIKI_DATA_DIR: bundle,
      WIKI_REGISTRY_FILE: join(tmpRoot, 'registry.json'),
    }
    delete baseEnv.WIKI_BUNDLES
    delete baseEnv.CLAUDE_PROJECT_DIR
    core = await import('../vendor-core/index.mjs')
  })

  after(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  async function newWorkspace(prefix = 'ws-') {
    return mkdtemp(join(tmpRoot, prefix))
  }

  async function initialize(mcp, protocolVersion = '2025-06-18') {
    const result = await mcp.request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'claude-wiki-test', version: '1' },
    })
    mcp.notify('notifications/initialized')
    return result
  }

  test('--check 打印 16 个工具、当前 bundle 与工作区 Wiki 路径', async () => {
    const ws = await newWorkspace()
    const r = spawnSync(process.execPath, [SERVER, '--check'], {
      env: { ...baseEnv, CLAUDE_PROJECT_DIR: ws },
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /llm-wiki Claude Code MCP 服务端 0\.11\.0/)
    assert.match(r.stdout, /--- tools（16）---/)
    assert.match(r.stdout, /wiki_local\s+\(action, root, path, query, type, title, description, body, apply\)/)
    assert.match(r.stdout, new RegExp(`工作区 Wiki：${escapeRe(join(ws, '.llm-wiki', 'workspace'))}`))
    assert.match(r.stdout, new RegExp(APPEND_MARKER))
    assert.match(r.stdout, /来源：CLAUDE_PROJECT_DIR/)
    assert.ok(r.stdout.includes('wiki_local'), '应按启用状态列出工具')
  })

  test('initialize / tools-list / tools-call：16 个工具可用，wiki_local 可读写当前工作区', async () => {
    const ws = await newWorkspace()
    const mcp = startMcp(SERVER, { env: { ...baseEnv, CLAUDE_PROJECT_DIR: ws }, cwd: tmpRoot })
    try {
      const init = await initialize(mcp)
      assert.equal(init.protocolVersion, '2025-06-18')
      assert.equal(init.serverInfo.name, 'claude-wiki')
      assert.equal(init.serverInfo.title, 'LLM Wiki for Claude Code')
      assert.equal(init.serverInfo.version, '0.11.0')
      assert.deepEqual(init.capabilities.tools, {})
      assert.match(init.instructions, /^## 通用知识库（llm-wiki · OKF v0\.3）/)
      assert.ok(init.instructions.length <= 4000, `server instructions 必须自截到 4000，实际 ${init.instructions.length}`)
      assert.match(init.instructions, new RegExp(APPEND_MARKER))

      const list = await mcp.request('tools/list')
      assert.deepEqual(list.tools.map((t) => t.name).sort(), [...ALL_TOOLS].sort())
      const localDef = list.tools.find((t) => t.name === 'wiki_local')
      assert.deepEqual(localDef.inputSchema, core.LOCAL_WIKI_TOOL.parameters)
      for (const tool of list.tools) {
        assert.ok(tool.description.length < 4096, `${tool.name} 工具描述超过 4096 字符`)
        assert.equal(tool.inputSchema.type, 'object')
      }

      // 15 个全局 wiki_*（从同步的 MCP 工具层来）
      const globalList = await callTool(mcp, 'wiki_list', {})
      assert.ok(!globalList.result.isError)
      assert.match(globalList.text, /orders/)
      assert.match(globalList.text, /个概念|知识库清单/)

      // wiki_local：空工作区 → create → get → search → rules → validate
      const empty = await callTool(mcp, 'wiki_local', { action: 'list' })
      assert.match(empty.text, /暂无条目/)

      const created = await callTool(mcp, 'wiki_local', {
        action: 'create',
        path: 'notes/local-fact',
        type: 'Reference',
        title: 'Local fact',
        description: 'A workspace-scoped fact created by the server test.',
        body: `# Fact\n\n${LOCAL_MARKER}\n`,
      })
      assert.match(created.text, /已创建 notes\/local-fact/)
      const file = join(ws, '.llm-wiki', 'workspace', 'notes', 'local-fact.md')
      const written = await readFile(file, 'utf8')
      assert.match(written, new RegExp(LOCAL_MARKER))
      assert.match(written, /^---\ntype: Reference/m)
      assert.equal(await exists(join(ws, '.llm-wiki', 'workspace', 'AGENTS.md')), false, 'wiki_local 不替用户创建 AGENTS.md')
      assert.equal(await exists(join(tmpRoot, '.llm-wiki')), false, '写到了 cwd 而不是 CLAUDE_PROJECT_DIR')

      const got = await callTool(mcp, 'wiki_local', { action: 'get', path: 'notes/local-fact' })
      assert.match(got.text, new RegExp(LOCAL_MARKER))
      const searched = await callTool(mcp, 'wiki_local', { action: 'search', query: LOCAL_MARKER })
      assert.match(searched.text, /notes\/local-fact/)
      const rules = await callTool(mcp, 'wiki_local', { action: 'rules' })
      assert.match(rules.text, /没有 AGENTS\.md 规则/)
      const validated = await callTool(mcp, 'wiki_local', { action: 'validate' })
      assert.match(validated.text, /合规|不合规/)

      // 参数沿用 LOCAL_WIKI_TOOL：action/path/query/type/title/description/body 之外不接受字段
      const bad = await callTool(mcp, 'wiki_local', { action: 'nope' })
      assert.match(bad.text, /^错误：可用操作/)
      const wrongPath = await callTool(mcp, 'wiki_local', {
        action: 'create', path: '../escape', type: 'Reference', body: 'x',
      })
      assert.match(wrongPath.text, /^错误：/)
      assert.equal(await exists(join(ws, '.llm-wiki', 'escape.md')), false)

      const unknown = await callTool(mcp, 'wiki_nope', {})
      assert.equal(unknown.result.isError, true)
      assert.match(unknown.text, /未知工具：wiki_nope/)

      // 全局 wiki 工具仍读的是 bundle，不受工作区写入影响
      const stillGlobal = await callTool(mcp, 'wiki_list', {})
      assert.match(stillGlobal.text, /orders/)
      assert.equal(await exists(join(bundle, 'notes')), false)
      assert.equal(mcp.stderr.includes('Error'), false)
    } finally {
      await mcp.close()
    }
  })

  test('CLAUDE_PROJECT_DIR 已设置但无效：wiki_local 明确报错，不回退 cwd，不写任何文件', async () => {
    const ws = await newWorkspace()
    const missing = join(tmpRoot, 'definitely-missing-workspace')
    const mcp = startMcp(SERVER, {
      env: { ...baseEnv, CLAUDE_PROJECT_DIR: missing },
      cwd: ws,
    })
    try {
      await initialize(mcp)
      const r = await callTool(mcp, 'wiki_local', {
        action: 'create', path: 'fact', type: 'Reference', body: 'should not land in cwd',
      })
      assert.match(r.text, /^错误：CLAUDE_PROJECT_DIR 不是可用的目录/)
      assert.match(r.text, /不会回退到 cwd/)
      assert.equal(await exists(join(ws, '.llm-wiki')), false)
      assert.equal(await exists(join(missing, '.llm-wiki')), false)
    } finally {
      await mcp.close()
    }
  })

  test('未设置 CLAUDE_PROJECT_DIR：wiki_local 用 MCP 服务进程的 cwd 作为根', async () => {
    const ws = await newWorkspace('cwd-ws-')
    const mcp = startMcp(SERVER, { env: baseEnv, cwd: ws })
    try {
      await initialize(mcp)
      const created = await callTool(mcp, 'wiki_local', {
        action: 'create',
        path: 'cwd-fact',
        type: 'Reference',
        body: 'written relative to the server process cwd',
      })
      assert.match(created.text, /已创建 cwd-fact/)
      assert.match(await readFile(join(ws, '.llm-wiki', 'workspace', 'cwd-fact.md'), 'utf8'), /server process cwd/)
    } finally {
      await mcp.close()
    }
  })

  test('server instructions 在超大 APPEND 规则下仍 ≤ 4000 字符且保留截断提示', async () => {
    const huge = join(tmpRoot, 'huge-bundle')
    await cp(DEMO, huge, { recursive: true })
    await writeFile(join(huge, 'tables', 'APPEND_SYSTEM_PROMPT.md'), '# 超大规则\n\n' + '规'.repeat(8000) + '\n', 'utf8')
    const ws = await newWorkspace()
    const mcp = startMcp(SERVER, {
      env: { ...baseEnv, WIKI_DATA_DIR: huge, CLAUDE_PROJECT_DIR: ws },
      cwd: tmpRoot,
    })
    try {
      const init = await initialize(mcp)
      assert.ok(init.instructions.length <= 4000, `instructions 长度 ${init.instructions.length}`)
      assert.match(init.instructions, /## 通用知识库（llm-wiki · OKF v0\.3）/)
      assert.match(init.instructions, new RegExp(escapeRe(huge)))
      assert.match(init.instructions, /超限截断|超出.*上限/)
    } finally {
      await mcp.close()
    }
  })

  test('协议层：未知方法返回 JSON-RPC 错误、无效 JSON 返回 -32700、stdout 只有 JSON 行', async () => {
    const ws = await newWorkspace()
    const mcp = startMcp(SERVER, { env: { ...baseEnv, CLAUDE_PROJECT_DIR: ws }, cwd: tmpRoot })
    try {
      await initialize(mcp)
      await assert.rejects(() => mcp.request('does/not/exist', {}), /-32601|Method not found/)
      mcp.child.stdin.write('{not json}\n')
      // 等解析错误帧出现（-32700）再继续发请求，证明进程仍存活
      await new Promise((resolve) => setTimeout(resolve, 100))
      const ok = await callTool(mcp, 'wiki_help', { topic: 'quickstart' })
      assert.match(ok.text, /llm-wiki|llm wiki|通用知识库|wiki/i)
      const lines = mcp.stdout.split('\n').filter(Boolean)
      for (const line of lines) JSON.parse(line)
      assert.ok(lines.some((line) => line.includes('-32700')), '无效 JSON 应得到 -32700 解析错误')
    } finally {
      await mcp.close()
    }
  })

  test('回归：stdin.end() 立即关闭时，多个大响应也完整刷出且每行是合法 JSON', async () => {
    const huge = join(tmpRoot, 'big-bundle')
    await cp(DEMO, huge, { recursive: true })
    const bodyA = '甲'.repeat(39000)
    const bodyB = '乙'.repeat(39000)
    await writeFile(
      join(huge, 'big-a.md'),
      `---\ntype: Reference\ntitle: big-a\ndescription: large response A\n---\n\n${bodyA}\n`,
      'utf8',
    )
    await writeFile(
      join(huge, 'big-b.md'),
      `---\ntype: Reference\ntitle: big-b\ndescription: large response B\n---\n\n${bodyB}\n`,
      'utf8',
    )
    const ws = await newWorkspace()
    const child = spawn(process.execPath, [SERVER], {
      env: { ...baseEnv, WIKI_DATA_DIR: huge, CLAUDE_PROJECT_DIR: ws },
      cwd: tmpRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const outChunks = []
    const errChunks = []
    child.stdout.on('data', (chunk) => {
      outChunks.push(chunk)
    })
    child.stderr.on('data', (chunk) => {
      errChunks.push(chunk)
    })
    const closed = new Promise((resolve) => child.once('close', (code) => resolve(code)))

    // 一次写入 initialize + 两个大 wiki_get，然后立刻关闭 stdin（不等待任何响应）。
    const lines = [
      JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'close-test', version: '1' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'wiki_get', arguments: { id: 'big-a' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'wiki_get', arguments: { id: 'big-b' } } }),
    ]
    child.stdin.end(lines.join('\n') + '\n')

    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('stdin.end() 后服务端未退出（stdout 可能未排空）')), 15000)
    })
    const code = await Promise.race([closed, timeout])
    clearTimeout(timer)
    // 按 Buffer 拼接后再解码，避免把 stdout 分块的 UTF-8 多字节序列在测试侧拆坏。
    const out = Buffer.concat(outChunks).toString('utf8')
    const err = Buffer.concat(errChunks).toString('utf8')
    assert.equal(code, 0, err)
    assert.equal(err, '')

    // 每一行都必须能 JSON.parse；旧实现 process.exit(0) 会把大响应截在 UTF-8 序列中间。
    const frames = out
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    const byId = new Map(frames.filter((frame) => 'id' in frame).map((frame) => [frame.id, frame]))
    assert.deepEqual([...byId.keys()].sort(), [1, 2, 3], '三个响应都必须在 stdin 关闭后完整输出')

    const textA = byId.get(2).result.content[0].text
    const textB = byId.get(3).result.content[0].text
    assert.ok(textA.length > 39000, `id=2 文本只有 ${textA.length} 字符，被截断`)
    assert.ok(textB.length > 39000, `id=3 文本只有 ${textB.length} 字符，被截断`)
    assert.ok(textA.includes(bodyA), 'id=2 应包含完整 big-a 正文')
    assert.ok(textB.includes(bodyB), 'id=3 应包含完整 big-b 正文')
    assert.equal(textA.includes('乙'.repeat(64)), false, '两个大响应不能串行/混合')
    assert.equal(textB.includes('甲'.repeat(64)), false, '两个大响应不能串行/混合')
    assert.equal(out.includes('\ufffd'), false, 'stdout 不应出现 UTF-8 替换字符')
  })
})
