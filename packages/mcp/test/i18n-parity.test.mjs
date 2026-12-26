import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEMO, TOOL_NAMES, DIVERGENT, WHEN_PREFIXED, loadDshTools } from './helpers.mjs'
import { createWiki } from '../lib/tools.mjs'
import { loadCore } from '../lib/core.mjs'
import { setLocale } from '../../core/lib/i18n.mjs'

describe('MCP 与 DSH 英文工具契约对拍', () => {
  let tmp
  let prevRegistry
  let mcp
  let dsh

  before(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'mcp-i18n-parity-'))
    await cp(DEMO, tmp, { recursive: true })
    prevRegistry = process.env.WIKI_REGISTRY_FILE
    process.env.WIKI_REGISTRY_FILE = join(tmp, 'reg.json')
    setLocale('en')
    const core = await loadCore()
    mcp = createWiki({ core, config: { dataDir: tmp } })
    dsh = await loadDshTools({ dataDir: tmp })
  })

  after(async () => {
    setLocale(null)
    if (prevRegistry === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = prevRegistry
    if (tmp) await rm(tmp, { recursive: true, force: true })
  })

  test('英文触发段与共享描述一致', () => {
    for (const name of TOOL_NAMES) {
      const mine = mcp.tools.get(name)
      const theirs = dsh.get(name)
      assert.ok(mine.description.length > 0, `${name} empty description`)
      if (WHEN_PREFIXED.has(name)) {
        assert.ok(mine.description.startsWith('【When to use】'), `${name} lacks English trigger prefix`)
      }
      if (DIVERGENT.has(name)) continue
      if (WHEN_PREFIXED.has(name)) {
        assert.ok(mine.description.includes(theirs.description), `${name} DSH English text not contained in MCP`)
      } else {
        assert.equal(mine.description, theirs.description, `${name} English description drift`)
      }
      assert.doesNotMatch(theirs.description, /何时用|知识库|无法|错误：/, `${name} leaks Chinese plugin text`)
    }
  })

  test('英文共享工具输出一致', async () => {
    const cases = [
      ['wiki_list', {}],
      ['wiki_list', { type: 'Table' }],
      ['wiki_search', { query: 'revenue' }],
      ['wiki_search', { query: '不存在的内容xyz' }],
      ['wiki_get', { id: 'tables/orders' }],
      ['wiki_validate', {}],
    ]
    for (const [name, args] of cases) {
      const a = await mcp.tools.get(name).run(args)
      const b = await dsh.get(name).execute(args, {})
      assert.equal(a.text, b.text, `${name} English output drift`)
    }
  })
})
