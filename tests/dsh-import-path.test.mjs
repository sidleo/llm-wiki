import './locale-zh.mjs'

/**
 * tests/dsh-import-path.test.mjs —— DSH 插件加载 core 的 Windows 路径回归。
 *
 * 插件用 `import(绝对路径 + '?t=' + Date.now())` 按 mtime 绕开 ESM 缓存。
 * Windows 的 `C:\...` 不是合法 ESM 导入说明符（会被当成 URL 协议 `c:`），
 * 必须先用 pathToFileURL 转成 file:// URL；POSIX 上路径含 `#`/空格时同样会出错。
 * 这里把 packages/dsh 复制到带 `#` 和空格的目录，分别覆盖 vendor-core 与开发态回退两条路径。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repo = join(__dirname, '..')

async function loadFromSpecialDir(t, { withVendorCore }) {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-wiki-import-path-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  // 带 `#` 与空格的父目录：vendor-core 路径与 `../core` 回退路径都落在它下面
  const outer = join(tmp, 'dsh-wiki #windows path')
  const pkg = join(outer, 'dsh')
  const skipNodeModules = (src) => !src.includes('node_modules')
  await cp(join(repo, 'packages', 'dsh'), pkg, { recursive: true, filter: skipNodeModules })
  if (!withVendorCore) {
    // 模拟 vendor-core 不可用时回退到仓库 packages/core（开发态）
    await rm(join(pkg, 'vendor-core', 'index.mjs'))
    await cp(join(repo, 'packages', 'core'), join(outer, 'core'), { recursive: true, filter: skipNodeModules })
  }
  const mod = await import(pathToFileURL(join(pkg, 'wiki.mjs')).href)
  const tools = new Map()
  const ctx = {
    on() {},
    tools: { register(tool) { tools.set(tool.name, tool) } },
    systemPrompt: {},
    inject(_deps, cb) { return cb({ get() { return undefined } }) },
  }
  mod.apply(ctx, { dataDir: join(tmp, 'data'), cacheTtlMs: 0 })
  return { tools, tmp }
}

for (const withVendorCore of [true, false]) {
  const label = withVendorCore ? 'vendor-core' : '开发态回退 core'
  test(`插件包目录含 # 与空格时仍能加载 ${label}（Windows 盘符路径同源问题）`, async (t) => {
    const { tools } = await loadFromSpecialDir(t, { withVendorCore })
    const res = await tools.get('wiki_validate').execute({})
    assert.doesNotMatch(res.text, /llm-wiki-core 未找到/, res.text)
    assert.match(res.text, /合规/, res.text)
  })
}
