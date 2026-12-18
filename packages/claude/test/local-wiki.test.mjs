import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveWorkspaceRoot } from '../lib/local-wiki.mjs'
import { createClaudeWiki } from '../lib/claude-wiki.mjs'
import { loadCore } from '../lib/core.mjs'

describe('wiki_local 工作区根解析', () => {
  let root
  let notAbsoluteFile

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'claude-wiki-root-'))
    notAbsoluteFile = join(root, 'a-file.txt')
    await writeFile(notAbsoluteFile, 'not a directory\n', 'utf8')
  })

  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('优先使用 CLAUDE_PROJECT_DIR', () => {
    const other = join(root, 'other')
    const got = resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: root }, cwd: other })
    assert.deepEqual(got, { root, source: 'CLAUDE_PROJECT_DIR' })
  })

  test('未设置 CLAUDE_PROJECT_DIR 时，可用 cwd 兜底', () => {
    assert.deepEqual(resolveWorkspaceRoot({ env: {}, cwd: root }), { root, source: 'cwd' })
    assert.deepEqual(resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: '' }, cwd: root }), { root, source: 'cwd' })
  })

  test('CLAUDE_PROJECT_DIR 已设置但不可用时明确报错，不回退 cwd', () => {
    assert.throws(
      () => resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: join(root, 'missing') }, cwd: root }),
      /CLAUDE_PROJECT_DIR 不是可用的目录.*不会回退到 cwd/,
    )
    assert.throws(
      () => resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: notAbsoluteFile }, cwd: root }),
      /不是可用的目录/,
    )
    assert.throws(
      () => resolveWorkspaceRoot({ env: { CLAUDE_PROJECT_DIR: 'relative/path' }, cwd: root }),
      /不是可用的目录/,
    )
  })

  test('CLAUDE_PROJECT_DIR 未设置且 cwd 不可用时明确报错', () => {
    assert.throws(
      () => resolveWorkspaceRoot({ env: {}, cwd: notAbsoluteFile }),
      /无法定位当前工作区/,
    )
    assert.throws(
      () => resolveWorkspaceRoot({ env: {}, cwd: join(root, 'nope') }),
      /无法定位当前工作区/,
    )
  })

  test('createLocalWikiTool 参数等于 core.LOCAL_WIKI_TOOL，无法定位根时返回可读错误', async () => {
    const core = await loadCore()
    const wiki = createClaudeWiki({ core, config: { dataDir: root } })
    const tool = wiki.tools.get('wiki_local')
    assert.deepEqual(tool.parameters, core.LOCAL_WIKI_TOOL.parameters)

    const broken = createClaudeWiki({
      core,
      config: { dataDir: root },
      resolveWorkspace: () => {
        throw new Error('测试：没有工作区')
      },
    })
    const result = await broken.tools.get('wiki_local').run({ action: 'list' })
    assert.match(result.text, /^错误：测试：没有工作区/)
  })

  test('只认传入的根（不向上查找），不存在的 .llm-wiki/workspace 显示空库', async () => {
    const core = await loadCore()
    const workspace = await mkdtemp(join(root, 'ws-'))
    const nested = join(workspace, 'a', 'b')
    await mkdir(nested, { recursive: true })
    const wiki = createClaudeWiki({
      core,
      config: { dataDir: root },
      resolveWorkspace: () => ({ root: workspace, source: 'cwd' }),
    })
    const tool = wiki.tools.get('wiki_local')

    // 写入落在 <root>/.llm-wiki/workspace/（core 的默认作用域）；传 nested 作为根时
    // 不会向上查找父目录里已有的 .llm-wiki。
    assert.match((await tool.run({ action: 'create', path: 'fact', type: 'Reference', body: 'root fact' })).text, /已创建/)
    assert.match(
      await readFile(join(workspace, '.llm-wiki', 'workspace', 'fact.md'), 'utf8'),
      /root fact/,
    )
    const viaRoot = await tool.run({ action: 'get', path: 'fact' })
    assert.match(viaRoot.text, /root fact/)

    const viaNested = createClaudeWiki({
      core,
      config: { dataDir: root },
      resolveWorkspace: () => ({ root: nested, source: 'cwd' }),
    })
    const missing = await viaNested.tools.get('wiki_local').run({ action: 'list' })
    assert.match(missing.text, /暂无条目/)
  })
})
