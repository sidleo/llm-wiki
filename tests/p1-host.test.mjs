import './locale-zh.mjs'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as core from '../packages/core/index.mjs'
import { createWiki } from '../packages/mcp/lib/tools.mjs'
import { loadDshTools } from '../packages/mcp/test/helpers.mjs'

test('wiki_help 主题 schema 列出 ingest / migrate / prompt（DSH 与 MCP）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-p1-help-'))
  const prev = process.env.WIKI_REGISTRY_FILE
  process.env.WIKI_REGISTRY_FILE = join(root, 'reg.json')
  try {
    const wiki = createWiki({ core, config: { dataDir: root } })
    const dsh = await loadDshTools({ dataDir: root })
    for (const desc of [
      wiki.tools.get('wiki_help').parameters.properties.topic.description,
      dsh.get('wiki_help').parameters.properties.topic.description,
    ]) {
      assert.match(desc, /ingest/)
      assert.match(desc, /migrate/)
      assert.match(desc, /prompt/)
    }
    assert.match(core.getHelp('ingest'), /资料摄取|Source Ingestion/)
    assert.match(core.getHelp('migrate'), /迁移|migrat/i)
    assert.match(core.getHelp('prompt'), /常驻要求|Persistent Instructions/i)
  } finally {
    if (prev === undefined) delete process.env.WIKI_REGISTRY_FILE
    else process.env.WIKI_REGISTRY_FILE = prev
    await rm(root, { recursive: true, force: true })
  }
})
