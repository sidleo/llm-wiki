import './locale-zh.mjs'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { setLocale, localeFromEnv, normalizeLocale, t } from '../packages/core/lib/i18n.mjs'
import { renderOverview } from '../packages/core/lib/overview.mjs'
import { buildLocalWikiTool, runLocalWiki } from '../packages/core/lib/local-wiki.mjs'
import { createWiki } from '../packages/mcp/lib/tools.mjs'
import { loadCore } from '../packages/mcp/lib/core.mjs'
import { buildInstructions, buildSectionText, buildContextText } from '../packages/mcp/lib/instructions.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DEMO = join(ROOT, 'examples/demo-bundle')

describe('中英自动切换（core + MCP）', () => {
  let tmp
  let core
  let prevRegistry

  before(async () => {
    setLocale('en')
    tmp = await mkdtemp(join(tmpdir(), 'wiki-i18n-'))
    await cp(DEMO, tmp, { recursive: true })
    prevRegistry = process.env.WIKI_REGISTRY_FILE
    process.env.WIKI_REGISTRY_FILE = join(tmp, 'registry.json')
    core = await loadCore()
  })

  after(async () => {
    setLocale(null)
    if (prevRegistry === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = prevRegistry
    if (tmp) await rm(tmp, { recursive: true, force: true })
  })

  test('语言判定：WIKI_LANG > 终端 locale；非中文统一英文兜底', () => {
    assert.equal(normalizeLocale('zh_CN.UTF-8'), 'zh')
    assert.equal(normalizeLocale('en_US.UTF-8'), 'en')
    assert.equal(normalizeLocale('fr_FR.UTF-8'), 'en')
    assert.equal(localeFromEnv({ WIKI_LANG: 'en', LC_ALL: 'zh_CN.UTF-8' }), 'en')
    assert.equal(localeFromEnv({ LANG: 'zh_CN.UTF-8' }), 'zh')
    assert.equal(localeFromEnv({ WIKI_LANG: 'auto', LANG: 'de_DE.UTF-8' }), 'en')
    assert.equal(t('中文', 'English'), 'English')
    setLocale('zh')
    assert.equal(t('中文', 'English'), '中文')
    setLocale('en')
  })

  test('core 概览与 wiki_local 工具说明输出英文', () => {
    const overview = renderOverview([
      { dir: 'tables', concepts: [{ id: 'tables/orders', type: 'Table', title: 'Orders' }] },
    ])
    assert.match(overview, /^Knowledge base index \(1 directory \/ 1 concept\)/)
    assert.match(overview, /1 concept \(Table×1\)/)
    assert.match(overview, /How to use/)
    assert.doesNotMatch(overview, /知识库清单|怎么用/)

    const local = buildLocalWikiTool()
    assert.match(local.description, /^Read and write the Wiki/)
    assert.doesNotMatch(local.description, /读写当前工作区/)
    assert.match(local.parameters.properties.root.description, /Workspace\/project directory/)
    assert.equal(local.parameters.properties.action.enum.join(','), 'list,search,get,rules,create,update,validate,migrate')
  })

  test('local-wiki 运行时英文输出，用户规则原文保留', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'wiki-local-i18n-'))
    try {
      const wikiRoot = join(workspace, '.llm-wiki', 'workspace')
      await mkdir(wikiRoot, { recursive: true })
      await writeFile(join(wikiRoot, 'AGENTS.md'), '# 用户约定\n保持中文原文。\n')
      const ctx = await core.buildLocalWikiContext(workspace, {
        label: 'Workspace',
        commands: '`wiki_local`',
      })
      assert.match(ctx, /\[Workspace Wiki\]/)
      assert.match(ctx, /保持中文原文。/)
      const created = await runLocalWiki(workspace, {
        action: 'create',
        path: 'notes/i18n-probe',
        type: 'Reference',
        description: 'i18n probe',
        body: 'Probe body.',
      }, { producer: 'i18n-test', version: '0.11.0' })
      assert.match(created, /^Created notes\/i18n-probe/)
      const got = await runLocalWiki(workspace, { action: 'get', path: 'notes/i18n-probe' })
      assert.match(got, /Probe body\./)
      const rules = await runLocalWiki(workspace, { action: 'rules' })
      assert.match(rules, /保持中文原文。/)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  test('MCP instructions 与工具定义/返回自动切英文', async () => {
    const wiki = createWiki({ core, config: { dataDir: tmp } })
    assert.match(wiki.tools.get('wiki_list').description, /^【When to use】/)
    assert.match(wiki.tools.get('wiki_create').description, /Add a concept to the llm-wiki knowledge base/)
    assert.match(wiki.tools.get('wiki_rules').description, /Check it before writing/)

    const base = buildSectionText()
    assert.match(base, /^## Common knowledge base \(llm-wiki · OKF v0\.3\)/)
    assert.match(base, /【Hard requirement】/)
    assert.doesNotMatch(base, /通用知识库/)

    const list = await wiki.tools.get('wiki_list').run({})
    assert.match(list.text, /Knowledge base index/)
    const noHit = await wiki.tools.get('wiki_search').run({ query: '不存在的内容xyz' })
    assert.match(noHit.text, /^No matches\./)
    const validate = await wiki.tools.get('wiki_validate').run({})
    assert.match(validate.text, /^OKF v0\.3 compliant ✓/)
    const help = await wiki.tools.get('wiki_help').run({ topic: 'gate' })
    assert.match(help.text, /^# Gate Logic/)
  })

  test('MCP instructions 会话层英文切换，但用户 APPEND 原文不动', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wiki-instr-i18n-'))
    try {
      await cp(DEMO, dir, { recursive: true })
      await writeFile(join(dir, 'APPEND_SYSTEM_PROMPT.md'), '# 用户规则\n始终保留中文原文。\n')
      const active = { name: 'default', path: dir }
      const instructions = await buildInstructions({ core, active })
      assert.match(instructions, /Current knowledge base: default/)
      assert.match(instructions, /Available directories:/)
      assert.match(instructions, /Knowledge base custom rules/)
      assert.match(instructions, /始终保留中文原文。/)

      const context = await buildContextText({ core, active })
      assert.match(context, /Bundle root rules|bundle root rules/i)
      assert.match(context, /始终保留中文原文。/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('运行中切回中文：core 与 MCP 工具跟随当前 locale', async () => {
    setLocale('zh')
    const wiki = createWiki({ core, config: { dataDir: tmp } })
    assert.match(wiki.tools.get('wiki_list').description, /^【何时用】/)
    const list = await wiki.tools.get('wiki_list').run({})
    assert.match(list.text, /知识库清单/)
    assert.match(buildSectionText(), /^## 通用知识库（llm-wiki · OKF v0\.3）/)
    setLocale('en')
  })
})
