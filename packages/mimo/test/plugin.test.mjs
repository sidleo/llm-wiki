/**
 * MiMo Code 插件 mock 测试：
 * 用 zod 模拟宿主 tool()（MiMo 的 tool() 只是透传 + tool.schema = zod），
 * 捕获插件返回的 Hooks 并验证工具注册/参数校验/执行、system.transform 注入、
 * 规则改动下一次调用生效、全局 wiki_use（无会话级临时切换）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createMimoPlugin } from '../lib/plugin.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DEMO = join(ROOT, '..', '..', 'examples', 'demo-bundle')

const TOOL_NAMES = [
  'wiki_list',
  'wiki_search',
  'wiki_get',
  'wiki_create',
  'wiki_update',
  'wiki_validate',
  'wiki_lint',
  'wiki_ingest',
  'wiki_deprecate',
  'wiki_migrate',
  'wiki_rules',
  'wiki_help',
  'wiki_dirs',
  'wiki_use',
  'wiki_sync',
  'wiki_local',
]

function makeTool() {
  const tool = (def) => def
  tool.schema = z
  return tool
}

function ctx(sessionID) {
  return {
    sessionID,
    messageID: 'message-1',
    agent: 'build',
    directory: '/tmp',
    worktree: '/tmp',
    abort: new AbortController().signal,
    metadata() {},
    ask() {},
  }
}

/**
 * 准备临时 bundle / 注册表；钩子创建函数每次调用都读当前 env，
 * 便于测试里改规则文件或新建插件实例。
 */
async function withPlugin(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'mimo-wiki-'))
  const bundle = join(dir, 'bundle')
  await cp(DEMO, bundle, { recursive: true })
  const previous = process.env.WIKI_REGISTRY_FILE
  process.env.WIKI_REGISTRY_FILE = join(dir, 'registry.json')
  try {
    const make = (options = {}, env = { WIKI_DATA_DIR: bundle }) =>
      createMimoPlugin({ tool: makeTool(), input: { directory: dir }, options, env })
    await fn({ dir, bundle, make })
  } finally {
    if (previous === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = previous
    await rm(dir, { recursive: true, force: true })
  }
}

test('暴露 15 个 wiki_* 工具 + wiki_local 与 system.transform 钩子', async () => {
  await withPlugin(async ({ make }) => {
    const hooks = await make()
    assert.deepEqual(Object.keys(hooks.tool).sort(), [...TOOL_NAMES].sort())
    assert.equal(typeof hooks['experimental.chat.system.transform'], 'function')
  })
})

test('工具参数由 JSON Schema 转成可校验的 zod shape', async () => {
  await withPlugin(async ({ make }) => {
    const hooks = await make()
    const search = z.object(hooks.tool.wiki_search.args)
    assert.equal(search.safeParse({}).success, false, '缺少必填 query 应校验失败')
    assert.equal(search.safeParse({ query: 'orders' }).success, true)
    assert.equal(search.safeParse({ query: 'orders', limit: 5 }).success, true)

    const create = z.object(hooks.tool.wiki_create.args)
    assert.equal(create.safeParse({ path: 'x', type: 'Reference' }).success, true)
    assert.equal(create.safeParse({ path: 'x' }).success, false, '缺少 type 应失败')

    const sync = z.object(hooks.tool.wiki_sync.args)
    assert.equal(sync.safeParse({ action: 'status' }).success, true)
    assert.equal(sync.safeParse({ action: 'nope' }).success, false, 'enum 外应失败')
  })
})

test('工具真实执行：list / search / get 命中临时 demo bundle', async () => {
  await withPlugin(async ({ make }) => {
    const hooks = await make()
    const listed = await hooks.tool.wiki_list.execute({}, ctx('s1'))
    assert.match(listed, /知识库清单（\d+ 个目录 \/ \d+ 个概念）/)
    assert.match(listed, /tables/)

    const found = await hooks.tool.wiki_search.execute({ query: 'customers' }, ctx('s1'))
    assert.match(found, /tables\/customers/)

    const got = await hooks.tool.wiki_get.execute({ id: 'tables/customers' }, ctx('s1'))
    assert.match(got, /customers/)
  })
})

test('system.transform 注入恒定引导 + 当前 bundle / 目录 / APPEND 规则', async () => {
  await withPlugin(async ({ bundle, make }) => {
    await writeFile(join(bundle, 'APPEND_SYSTEM_PROMPT.md'), '# 根规则\n\n- 先查库 MARKER-1\n', 'utf8')
    const hooks = await make()
    const output = { system: ['BASE'] }
    await hooks['experimental.chat.system.transform']({ sessionID: 's1', model: {} }, output)
    assert.equal(output.system.length, 2)
    assert.equal(output.system[0], 'BASE', '原有 system 文本必须保留')
    const injected = output.system[1]
    assert.match(injected, /## 通用知识库（llm-wiki · OKF v0\.3）/)
    assert.match(injected, /当前知识库：default（/)
    assert.match(injected, /可用目录：/)
    assert.match(injected, /MARKER-1/)
    assert.match(injected, /【当前工作区 Wiki】/)
    assert.match(injected, /wiki_local/)
  })
})

test('APPEND 规则改动后，下一次 system.transform 立刻读到新内容', async () => {
  await withPlugin(async ({ bundle, make }) => {
    const hooks = await make()
    const rule = join(bundle, 'APPEND_SYSTEM_PROMPT.md')
    await writeFile(rule, '- RULE-A\n', 'utf8')
    let output = { system: ['BASE'] }
    await hooks['experimental.chat.system.transform']({ sessionID: 's1', model: {} }, output)
    assert.match(output.system[1], /RULE-A/)

    await writeFile(rule, '- RULE-B\n', 'utf8')
    output = { system: ['BASE'] }
    await hooks['experimental.chat.system.transform']({ sessionID: 's1', model: {} }, output)
    assert.match(output.system[1], /RULE-B/)
    assert.doesNotMatch(output.system[1], /RULE-A/)
  })
})

test('没有 sessionID 的调用（标题生成等）不注入', async () => {
  await withPlugin(async ({ make }) => {
    const hooks = await make()
    const output = { system: ['BASE'] }
    await hooks['experimental.chat.system.transform']({ model: {} }, output)
    assert.deepEqual(output.system, ['BASE'])
  })
})

test('wiki_use 直接切换全局默认，所有会话随之下次注入使用新库', async () => {
  await withPlugin(async ({ dir, bundle, make }) => {
    const other = join(dir, 'other-bundle')
    await cp(bundle, other, { recursive: true })
    const hooks = await make({ dataDirs: { other } })

    const used = await hooks.tool.wiki_use.execute({ name: 'other' }, ctx('s1'))
    assert.match(used, /已切换到 other/)
    assert.match(used, /已设为全局默认/)
    assert.doesNotMatch(used, /进程级|MCP/)

    for (const sessionID of ['s1', 's2']) {
      const out = { system: [] }
      await hooks['experimental.chat.system.transform']({ sessionID, model: {} }, out)
      assert.match(out.system[0], /当前知识库：other（/)
    }

    const dirs = await hooks.tool.wiki_dirs.execute({}, ctx('s2'))
    assert.match(dirs, /\[other\].*全局默认/)
  })
})

test('wiki_local 读写当前工作区 Wiki', async () => {
  await withPlugin(async ({ dir, make }) => {
    const hooks = await make()
    const c = await hooks.tool.wiki_local.execute({ action: 'create', path: 'notes/probe', type: 'Reference', title: 'Probe', body: '局部知识' }, ctx('s1'))
    assert.match(c, /已创建|created/)
    await stat(join(dir, '.llm-wiki', 'workspace', 'notes', 'probe.md'))
    const l = await hooks.tool.wiki_local.execute({ action: 'list' }, ctx('s1'))
    assert.match(l, /Probe/)
  })
})

test('工具描述去掉 MCP 专用说法与重复的「何时用」前缀', async () => {
  await withPlugin(async ({ make }) => {
    const hooks = await make()
    for (const [name, def] of Object.entries(hooks.tool)) {
      assert.equal(typeof def.description, 'string', name)
      assert.ok(def.description.length > 0, name)
      assert.doesNotMatch(def.description, /MCP|进程级|启动参数/, name)
      assert.ok(!def.description.startsWith('【何时用】'), name)
    }
    assert.match(hooks.tool.wiki_use.description, /全局默认/)
    assert.match(hooks.tool.wiki_rules.description, /每轮注入 system prompt/)
  })
})

test('WIKI_LANG=en：注入、工具描述、wiki_local 错误切英文；用户内容与名字原样保留', async () => {
  const previous = process.env.WIKI_LANG
  process.env.WIKI_LANG = 'en'
  try {
    await withPlugin(async ({ bundle, make }) => {
      await writeFile(join(bundle, 'APPEND_SYSTEM_PROMPT.md'), '# 用户规则\n\nMARKER-USER-ZH\n', 'utf8')
      const hooks = await make()

      const output = { system: ['BASE'] }
      await hooks['experimental.chat.system.transform']({ sessionID: 's1', model: {} }, output)
      assert.equal(output.system.length, 2)
      assert.equal(output.system[0], 'BASE')
      const injected = output.system[1]
      assert.match(injected, /## Common knowledge base \(llm-wiki · OKF v0\.3\)/)
      assert.match(injected, /Current knowledge base: default \(/)
      assert.match(injected, /Available directories: /)
      assert.match(injected, /【Knowledge base custom rules】/)
      assert.match(injected, /### \(bundle root rules\)/)
      assert.ok(injected.includes('MARKER-USER-ZH'), '用户 APPEND 正文不翻译')
      assert.match(injected, /\[Current workspace Wiki\]/)
      assert.equal(injected.includes('当前知识库：'), false)
      assert.equal(injected.includes('【知识库自定义规则】'), false)

      for (const [name, def] of Object.entries(hooks.tool)) {
        assert.equal(typeof def.description, 'string', name)
        assert.equal(def.description.startsWith('【何时用】'), false, name)
        assert.equal(def.description.startsWith('【When to use】'), false, name)
      }
      assert.match(hooks.tool.wiki_rules.description, /^View the effective rules for a directory:/)
      assert.ok(
        hooks.tool.wiki_rules.description.includes(
          '(behavioral rules = injected into the system prompt every turn)',
        ),
      )
      assert.equal(hooks.tool.wiki_rules.description.includes('at connect time'), false)
      assert.match(hooks.tool.wiki_local.description, /Read and write the Wiki for the current workspace/)
      assert.equal(hooks.tool.wiki_local.description.includes('读写当前工作区'), false)
      const localSchema = z.object(hooks.tool.wiki_local.args)
      assert.equal(localSchema.safeParse({ action: 'list' }).success, true)
      assert.equal(localSchema.safeParse({ action: 'nope' }).success, false)

      const noWorkspace = await createMimoPlugin({
        tool: makeTool(),
        input: {},
        options: {},
        env: { WIKI_DATA_DIR: bundle },
      })
      const failed = await noWorkspace.tool.wiki_local.execute({ action: 'list' }, ctx('s1'))
      assert.equal(failed, 'Error: the current session has no workspace directory')
    })
  } finally {
    if (previous === undefined) delete process.env.WIKI_LANG
    else process.env.WIKI_LANG = previous
  }
})
