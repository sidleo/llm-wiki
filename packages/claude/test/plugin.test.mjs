import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { access, readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCore } from '../lib/core.mjs'
import { createClaudeWiki } from '../lib/claude-wiki.mjs'
import { SECTION_TEXT, RULES_TITLE } from '../lib/instructions.mjs'
import { MCP_TOOL_PREFIX, PLUGIN_NAME } from '../lib/config.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const DEMO = join(REPO, 'examples', 'demo-bundle')

const WIKI_TOOLS = [
  'wiki_list', 'wiki_search', 'wiki_get', 'wiki_create', 'wiki_update',
  'wiki_validate', 'wiki_lint', 'wiki_ingest', 'wiki_deprecate', 'wiki_migrate', 'wiki_rules',
  'wiki_dirs', 'wiki_use', 'wiki_help', 'wiki_sync',
]
const ALL_TOOLS = [...WIKI_TOOLS, 'wiki_local']

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('Claude Code 插件结构与工具表', () => {
  test('manifest / marketplace / .mcp.json / hooks / skill 使用 Claude Code 官方布局', async () => {
    const pkg = await readJson(join(ROOT, 'package.json'))
    const plugin = await readJson(join(ROOT, '.claude-plugin', 'plugin.json'))
    assert.equal(pkg.name, '@sidleo3/claude-wiki')
    assert.equal(pkg.type, 'module')
    assert.equal(plugin.name, PLUGIN_NAME)
    assert.equal(plugin.name, 'llm-wiki')
    assert.notEqual(plugin.name, 'claude', 'Claude Code 把 claude 这个插件名列为保留名')
    assert.equal(plugin.displayName, 'LLM Wiki for Claude Code')
    assert.equal(plugin.version, pkg.version)
    assert.match(plugin.description, /llm-wiki/i)
    assert.equal(plugin.author.name, 'sidleo')
    assert.equal(plugin.license, 'MIT')
    // 组件走标准目录发现：不声明 skills/hooks/mcpServers 覆盖默认扫描。
    assert.equal('skills' in plugin, false)
    assert.equal('hooks' in plugin, false)
    assert.equal('mcpServers' in plugin, false)
    assert.equal('bin' in plugin, false)

    const marketplace = await readJson(join(ROOT, '.claude-plugin', 'marketplace.json'))
    assert.equal(marketplace.name, 'llm-wiki')
    assert.equal(marketplace.owner.name, 'sidleo')
    assert.equal(marketplace.plugins.length, 1)
    assert.equal(marketplace.plugins[0].name, 'llm-wiki')
    assert.equal(marketplace.plugins[0].source, './')
    assert.equal('version' in marketplace.plugins[0], false, 'plugin.json 有 version 时 marketplace 条目不再重复声明')

    const mcp = await readJson(join(ROOT, '.mcp.json'))
    assert.deepEqual(Object.keys(mcp.mcpServers), ['wiki'])
    const server = mcp.mcpServers.wiki
    assert.equal(server.command, 'node')
    assert.ok(server.args.includes('${CLAUDE_PLUGIN_ROOT}/server/wiki-mcp.mjs'))
    assert.equal(server.alwaysLoad, true, '16 个 wiki 工具应始终加载，不依赖 tool search 才发现')
    assert.equal('cwd' in server, false, 'Claude Code 的插件 MCP 配置不使用 Codex 的 cwd 字段')
    assert.equal(await exists(join(ROOT, 'server', 'wiki-mcp.mjs')), true)
    assert.equal(await exists(join(ROOT, 'bin')), false, '不要把服务端放进会被 Claude Code 加到 Bash PATH 的 bin/')

    const hooks = await readJson(join(ROOT, 'hooks', 'hooks.json'))
    assert.equal(typeof hooks.description, 'string')
    for (const event of ['SessionStart', 'UserPromptSubmit']) {
      assert.ok(Array.isArray(hooks.hooks[event]), `${event} 应注册`)
    }
    const start = hooks.hooks.SessionStart[0]
    assert.equal(start.matcher, 'startup|resume|clear|compact|fork')
    const startHook = start.hooks[0]
    const promptHook = hooks.hooks.UserPromptSubmit[0].hooks[0]
    for (const hook of [startHook, promptHook]) {
      assert.equal(hook.type, 'command')
      assert.equal(hook.command, 'node', 'exec form：避免插件路径含空格被 shell 拆开')
      assert.deepEqual(hook.args, ['${CLAUDE_PLUGIN_ROOT}/hooks/inject-context.mjs'])
      assert.equal(typeof hook.timeout, 'number')
      assert.ok(hook.timeout <= 10, 'hook 应短超时，不阻塞会话')
      assert.equal('additionalContextLimit' in hook, false, '那是 Codex 的字段，Claude Code 不认')
    }
    const rawHooks = await readFile(join(ROOT, 'hooks', 'hooks.json'), 'utf8')
    assert.equal(rawHooks.includes('${PLUGIN_ROOT}'), false, 'Claude Code 的占位符是 CLAUDE_PLUGIN_ROOT')
    assert.equal(rawHooks.includes('${PLUGIN_DATA}'), false)

    const skill = await readFile(join(ROOT, 'skills', 'wiki', 'SKILL.md'), 'utf8')
    assert.match(skill, /^---\nname: wiki\ndescription: /)
    assert.match(skill, new RegExp(`${MCP_TOOL_PREFIX}wiki_list`))
    assert.match(skill, new RegExp(`${MCP_TOOL_PREFIX}wiki_local`))
    assert.match(skill, /wiki_local/)
    assert.equal(skill.includes('mcp__wiki__'), false, '不要把独立 MCP 形态的工具名当成插件工具名')
    assert.equal(skill.includes('mcp__<server>__'), false)
    const frontmatter = skill.split('---')[1]
    assert.equal(/\nversion:/.test(frontmatter), false, 'Claude Code 的 SKILL.md frontmatter 不认 version 字段')
    const description = frontmatter.split('description:')[1].trim()
    assert.ok(description.length < 1536, 'skill listing 会在 1,536 字符处截断 description')
  })

  test('工具表是 15 个 wiki_* + 第 16 个 wiki_local，参数 schema 逐字沿用 core', async () => {
    const core = await loadCore()
    const wiki = createClaudeWiki({ core, config: { dataDir: DEMO } })
    assert.deepEqual([...wiki.tools.keys()].sort(), [...ALL_TOOLS].sort())
    assert.equal(wiki.tools.size, 16)

    const local = wiki.tools.get('wiki_local')
    assert.deepEqual(local.parameters, core.LOCAL_WIKI_TOOL.parameters)
    assert.equal(local.parameters.required[0], 'action')
    assert.equal('additionalProperties' in local.parameters, true)
    assert.equal(local.parameters.additionalProperties, false)
    assert.match(local.description, /CLAUDE_PROJECT_DIR/)
    assert.match(local.description, /\.llm-wiki\/workspace\//)

    for (const [name, tool] of wiki.tools) {
      assert.equal(typeof tool.run, 'function', name)
      assert.ok(tool.description.length > 0)
      assert.ok(tool.description.length < 4096, `${name} 描述超过 Claude Code upfront 工具描述的 4,096 字符上限`)
      assert.equal(tool.parameters.type, 'object', name)
    }
  })

  test('SECTION_TEXT 是恒定引导，写明 Claude Code 工具前缀与 wiki_local', () => {
    assert.match(SECTION_TEXT, /^## 通用知识库（llm-wiki · OKF v0\.3）/)
    assert.match(SECTION_TEXT, /wiki_list/)
    assert.match(SECTION_TEXT, /wiki_search/)
    assert.match(SECTION_TEXT, /wiki_get/)
    assert.match(SECTION_TEXT, new RegExp(`${MCP_TOOL_PREFIX}wiki_search`))
    assert.match(SECTION_TEXT, new RegExp(`${MCP_TOOL_PREFIX}wiki_local`))
    assert.match(SECTION_TEXT, /工作区 Wiki/)
    assert.equal(SECTION_TEXT.includes('部分宿主会给 MCP 工具加前缀'), false)
    assert.equal(SECTION_TEXT.includes('图形化配置：设置'), false)
    assert.equal(RULES_TITLE.includes('APPEND_SYSTEM_PROMPT.md'), true)
  })

  test('package.json 提供 test / check / sync-vendor 脚本与自包含 files 清单', async () => {
    const pkg = await readJson(join(ROOT, 'package.json'))
    assert.ok(pkg.scripts.test)
    assert.ok(pkg.scripts.check)
    assert.ok(pkg.scripts['sync-vendor'])
    assert.ok(pkg.files.includes('vendor-core/'))
    assert.ok(pkg.files.includes('.claude-plugin/'))
    assert.ok(pkg.files.includes('server/'))
    assert.ok(pkg.files.includes('README.md'))
    assert.equal('dependencies' in pkg, false, '零运行时依赖：stdio transport 与 MCP 工具层都在包内')
  })

  test('vendor-core 与 MCP 工具层与上游同步（无漂移）', async () => {
    const coreRoot = join(REPO, 'packages', 'core')
    const coreFiles = (await readdir(join(coreRoot, 'lib'))).filter((f) => f.endsWith('.mjs')).sort()
    const vendorFiles = (await readdir(join(ROOT, 'vendor-core', 'lib'))).filter((f) => f.endsWith('.mjs')).sort()
    assert.deepEqual(vendorFiles, coreFiles)
    assert.equal(
      await readFile(join(ROOT, 'vendor-core', 'index.mjs'), 'utf8'),
      await readFile(join(coreRoot, 'index.mjs'), 'utf8'),
    )
    for (const f of coreFiles) {
      assert.equal(
        await readFile(join(ROOT, 'vendor-core', 'lib', f), 'utf8'),
        await readFile(join(coreRoot, 'lib', f), 'utf8'),
        `vendor-core/lib/${f} 落后于 packages/core，请运行 node packages/claude/scripts/sync-vendor.mjs`,
      )
    }
    for (const f of ['tools.mjs', 'format.mjs']) {
      assert.equal(
        await readFile(join(ROOT, 'lib', f), 'utf8'),
        await readFile(join(REPO, 'packages', 'mcp', 'lib', f), 'utf8'),
        `lib/${f} 落后于 packages/mcp/lib，请运行 node packages/claude/scripts/sync-vendor.mjs`,
      )
    }
    const vendorPkg = await readJson(join(ROOT, 'vendor-core', 'package.json'))
    const corePkg = await readJson(join(coreRoot, 'package.json'))
    assert.equal(vendorPkg.version, corePkg.version)
  })
})
