import './locale-zh.mjs'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, readFile, rm, stat, symlink, truncate } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as core from '../packages/core/index.mjs'

async function tmpBundle(prefix = 'wiki-ingest-') {
  return mkdtemp(join(tmpdir(), prefix))
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

const PRODUCER = { producer: 'ingest-test', version: '1.0.0' }

describe('资料摄取流水线：文件、目录与编译指引', () => {
  test('Markdown 文件：不可变 raw、hash 抽取缓存、来源页编译指引与幂等', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-src-')
    try {
      const src = join(srcDir, 'guide.md')
      const content = '# 指南\n\nAlpha & beta.\n'
      await writeFile(src, content)

      const r = await core.ingestSource(root, { source: src, refDir: 'references' }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.created, 1)
      assert.equal(r.cached, 0)
      assert.equal(r.unsupported, 0)
      assert.equal(r.failed, 0)
      assert.equal(r.sourceConceptId, 'references/guide')
      const item = r.items[0]
      assert.equal(item.conceptId, 'references/guide')
      assert.equal(item.status, 'extracted')
      assert.equal(item.existed, false)
      assert.equal(item.created, true)
      assert.match(item.rawPath, /^references\/raw\/guide-[0-9a-f]{8}\.md\.raw$/)
      assert.match(item.extractedPath, /^references\/extracted\/[0-9a-f]{16}-markdown\.txt$/)
      assert.equal(await readFile(join(root, item.rawPath), 'utf8'), content)
      assert.equal(await readFile(join(root, item.extractedPath), 'utf8'), content)

      const manifestText = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')
      const manifest = JSON.parse(manifestText)
      assert.equal(manifest.version, 1)
      assert.equal(manifest.sources['references/guide'].sha256, item.sha256)
      assert.equal(manifest.sources['references/guide'].extractor, 'markdown')
      assert.equal(manifest.sources['references/guide'].extractorVersion, core.INGEST_EXTRACTOR_VERSION)
      assert.equal(manifest.sources['references/guide'].recordVersion, core.INGEST_RECORD_VERSION)

      const page = await readFile(join(root, 'references', 'guide.md'), 'utf8')
      const concept = await core.readConcept(root, 'references/guide')
      assert.equal(concept.type, 'Reference')
      assert.equal(concept.meta.resource, `/${item.rawPath}`)
      assert.equal(concept.meta.sources[0].id, 'raw')
      assert.match(page, /<!-- llm-wiki-ingest sha256="[0-9a-f]{64}" -->/)
      assert.match(concept.body, /## 编译指引/)
      assert.match(concept.body, /status: draft/)
      assert.match(concept.body, /\[\^raw\]/)
      assert.match(concept.body, /wiki_search/)
      assert.match(concept.body, /wiki_create/)
      assert.match(concept.body, /confirmed: true/)
      assert.match(concept.body, /Alpha & beta\./)
      assert.doesNotMatch(page, /\/Users\/|\/var\/folders\/|wiki-ingest-src-/)

      // 本机绝对路径不进入 bundle 的任何文件
      for (const rel of ['references/guide.md', 'references/ingest-manifest.json', 'log.md', 'index.md', 'references/index.md']) {
        const text = await readFile(join(root, rel), 'utf8')
        assert.ok(!text.includes(srcDir), `${rel} 不应含源绝对路径`)
        assert.ok(!text.includes(root), `${rel} 不应含 bundle 绝对路径`)
      }
      assert.match(await readFile(join(root, 'log.md'), 'utf8'), /\*\*Ingest\*\*/)
      const v = await core.validateBundle(root)
      assert.equal(v.ok, true, v.errors.join('; '))
      assert.deepEqual(v.warnings, [], v.warnings.join('; '))

      // 同内容重复摄取：缓存命中，不重复写 raw/extracted/来源页/log/manifest
      const pageBefore = await readFile(join(root, 'references', 'guide.md'), 'utf8')
      const manifestBefore = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')
      const logBefore = await readFile(join(root, 'log.md'), 'utf8')
      const r2 = await core.ingestSource(root, { source: src, refDir: 'references' }, PRODUCER)
      assert.equal(r2.ok, true)
      assert.equal(r2.cached, 1)
      assert.equal(r2.created, 0)
      assert.equal(r2.updated, 0)
      assert.equal(r2.items[0].cached, true)
      assert.equal(await readFile(join(root, 'references', 'guide.md'), 'utf8'), pageBefore)
      assert.equal(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'), manifestBefore)
      assert.equal(await readFile(join(root, 'log.md'), 'utf8'), logBefore)

      // 内容变化：新 hash → 新 raw + 新来源页，旧原件与旧来源页保留
      await writeFile(src, '# 指南 v2\n\nChanged content.\n')
      const r3 = await core.ingestSource(root, { source: src, refDir: 'references' }, PRODUCER)
      assert.equal(r3.ok, true)
      assert.equal(r3.created, 1)
      assert.notEqual(r3.items[0].conceptId, 'references/guide')
      assert.match(r3.items[0].conceptId, /^references\/guide-[0-9a-f]{8}$/)
      assert.notEqual(r3.items[0].rawPath, item.rawPath)
      assert.equal(await readFile(join(root, r3.items[0].rawPath), 'utf8'), '# 指南 v2\n\nChanged content.\n')
      assert.equal(await readFile(join(root, 'references', 'guide.md'), 'utf8'), pageBefore)
      assert.equal(await exists(join(root, item.rawPath)), true)
      const manifest3 = JSON.parse(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'))
      assert.equal(Object.keys(manifest3.sources).length, 2)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('HTML 抽取：去脚本/样式/head，解实体，保留正文', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-html-')
    try {
      const src = join(srcDir, 'page.html')
      await writeFile(src, `<!doctype html>
<html><head><title>Hidden title</title><meta charset="utf-8"></head>
<body>
  <h1>页面标题</h1>
  <script>alert('x')</script>
  <style>.x { color: red; }</style>
  <p>Hello &amp; world &lt;ok&gt; &nbsp; done</p>
  <noscript>no js</noscript>
</body></html>`)
      const r = await core.ingestSource(root, { source: src }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items[0].extractor, 'html')
      const text = await readFile(join(root, r.items[0].extractedPath), 'utf8')
      assert.match(text, /页面标题/)
      assert.match(text, /Hello & world <ok>/)
      assert.doesNotMatch(text, /Hidden title/)
      assert.doesNotMatch(text, /alert\(/)
      assert.doesNotMatch(text, /color: red/)
      assert.doesNotMatch(text, /no js/)
      assert.equal(await readFile(join(root, r.items[0].rawPath), 'utf8'), await readFile(src, 'utf8'))
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('二进制显式摄取：原件登记、unsupported、自定义 ref_dir 与非法 ref_dir', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-bin-')
    try {
      const src = join(srcDir, 'report.pdf')
      const bytes = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\nfake\n', 'latin1')
      await writeFile(src, bytes)
      const r = await core.ingestSource(root, { source: src, refDir: 'sources' }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.unsupported, 1)
      assert.equal(r.sourceConceptId, 'sources/report')
      const item = r.items[0]
      assert.equal(item.status, 'unsupported')
      assert.equal(item.extractor, 'unsupported')
      assert.equal(item.extractedPath, null)
      assert.match(item.rawPath, /^sources\/raw\/report-[0-9a-f]{8}\.pdf$/)
      assert.deepEqual(await readFile(join(root, item.rawPath)), bytes)
      assert.equal(await exists(join(root, 'sources', 'ingest-manifest.json')), true)
      const page = await core.readConcept(root, 'sources/report')
      assert.match(page.body, /抽取状态/)
      assert.match(page.body, /PDF/)
      assert.doesNotMatch(page.body, /Compilation guide|编译指引/)
      const report = core.formatIngestReport(r)
      assert.match(report, /PDF/)
      assert.match(report, /不支持/)
      assert.equal((await core.validateBundle(root)).ok, true)

      await assert.rejects(
        () => core.ingestSource(root, { source: src, refDir: '../escape' }, PRODUCER),
        /ref_dir/,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('保留文件名冲突：AGENTS.md 来源概念自动改名，不覆盖规则文件语义', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-reserved-')
    try {
      const src = join(srcDir, 'AGENTS.md')
      await writeFile(src, '# Source AGENTS\n\ncontent\n')
      const r = await core.ingestSource(root, { source: src }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items[0].conceptId, 'references/AGENTS-source')
      assert.equal(await exists(join(root, 'references', 'AGENTS-source.md')), true)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('旧版 Ingested from 来源页原地升级，不产生重复来源页', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-legacy-')
    try {
      await mkdir(join(root, 'references'), { recursive: true })
      await writeFile(join(root, 'references', 'legacy.md'), `---
type: Reference
title: legacy
resource: /references/legacy.txt
---

> Ingested from \`/some/old/path/legacy.txt\` at 2026-01-01T00:00:00.000Z

old body
`)
      const src = join(srcDir, 'legacy.txt')
      await writeFile(src, 'legacy content\n')
      const r = await core.ingestSource(root, { source: src }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items[0].conceptId, 'references/legacy')
      const page = await core.readConcept(root, 'references/legacy')
      assert.match(page.body, /<!-- llm-wiki-ingest sha256=/)
      assert.doesNotMatch(page.body, /old\/path/)
      assert.equal(page.meta.resource, `/${r.items[0].rawPath}`)
      const manifest = JSON.parse(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'))
      assert.deepEqual(Object.keys(manifest.sources), ['references/legacy'])
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('目录摄取：保留相对路径、跳过隐藏/非文本、汇总报告', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-dir-')
    try {
      await mkdir(join(srcDir, 'docs', 'sub'), { recursive: true })
      await mkdir(join(srcDir, 'docs', 'node_modules'), { recursive: true })
      await writeFile(join(srcDir, 'docs', 'a.txt'), 'alpha\n')
      await writeFile(join(srcDir, 'docs', 'sub', 'b.md'), '# Beta\n\nbody\n')
      await writeFile(join(srcDir, 'docs', 'skip.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
      await writeFile(join(srcDir, 'docs', '.hidden.md'), '# Hidden\n')
      await writeFile(join(srcDir, 'docs', 'node_modules', 'x.md'), '# Dependency\n')

      const r = await core.ingestSource(root, { source: join(srcDir, 'docs') }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.inputKind, 'directory')
      assert.equal(r.items.length, 2)
      assert.equal(r.skipped, 3)
      assert.equal(r.skippedHidden, 1)
      assert.equal(r.skippedNodeModules, 1)
      assert.equal(r.skippedNonText, 1)
      assert.deepEqual(r.items.map((i) => i.sourceName), ['a.txt', 'sub/b.md'])
      assert.deepEqual(r.items.map((i) => i.conceptId), ['references/a', 'references/sub-b'])
      assert.equal(r.created, 2)
      assert.equal((await core.readConcept(root, 'references/sub-b')).title, 'sub/b')
      assert.equal(await exists(join(root, 'references', 'a.md')), true)
      assert.equal(await exists(join(root, 'references', 'sub-b.md')), true)
      const manifestText = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')
      assert.ok(!manifestText.includes(srcDir))
      assert.ok(!manifestText.includes('skip.png'))
      assert.ok(!manifestText.includes('.hidden.md'))
      assert.ok(!manifestText.includes('node_modules'))
      const report = core.formatIngestReport(r)
      assert.match(report, /^ingested → 2\/2 个来源/)
      assert.match(report, /references\/a/)
      assert.match(report, /references\/sub-b/)
      assert.match(report, /ingest-manifest\.json/)
      assert.match(report, /已跳过 3 项/)
      assert.match(report, /隐藏 1/)
      assert.match(report, /node_modules 1/)
      assert.match(report, /不可抽取 1/)
      assert.match(report, /wiki_search/)
      const v = await core.validateBundle(root)
      assert.equal(v.ok, true, v.errors.join('; '))
      assert.deepEqual(v.warnings, [], v.warnings.join('; '))
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })
})

describe('URL 摄取（本地 HTTP 服务）', () => {
  let server
  let base

  before(async () => {
    server = createServer((req, res) => {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname
      if (pathname === '/article.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><head><title>Hidden</title></head><body><h1>Web title</h1><script>bad()</script><p>Body &amp; more</p></body></html>')
      } else if (pathname === '/article2.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<html><body><p>Second web article</p></body></html>')
      } else if (pathname === '/file.pdf') {
        res.writeHead(200, { 'content-type': 'application/pdf' })
        res.end(Buffer.from('%PDF-1.4 fake', 'latin1'))
      } else if (pathname === '/redirect') {
        res.writeHead(302, { location: '/article2.html?utm_source=test' })
        res.end()
      } else if (pathname === '/gbk.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=gbk' })
        res.end(Buffer.concat([
          Buffer.from('<html><head><title>隐藏</title></head><body><p>'),
          Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
          Buffer.from('</p></body></html>'),
        ]))
      } else if (pathname === '/missing') {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
      } else if (pathname === '/slow') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        const timer = setTimeout(() => {
          try { res.end('late') } catch { /* closed */ }
        }, 250)
        res.on('close', () => clearTimeout(timer))
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
      }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    if (server.closeAllConnections) server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  test('HTML URL：原始网页与抽取文本入缓存，manifest 记录 URL 与时间', async () => {
    const root = await tmpBundle()
    try {
      const url = `${base}/article.html`
      const r = await core.ingestSource(root, { source: url, allowPrivate: true }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.inputKind, 'url')
      const item = r.items[0]
      assert.equal(item.conceptId, 'references/127.0.0.1-article')
      assert.equal(item.status, 'extracted')
      assert.match(item.rawPath, /^references\/raw\/127\.0\.0\.1-article-[0-9a-f]{8}\.html$/)
      assert.match(await readFile(join(root, item.rawPath), 'utf8'), /<h1>Web title<\/h1>/)
      const text = await readFile(join(root, item.extractedPath), 'utf8')
      assert.match(text, /Web title/)
      assert.match(text, /Body & more/)
      assert.doesNotMatch(text, /bad\(\)|Hidden/)
      const manifest = JSON.parse(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'))
      const entry = manifest.sources[item.conceptId]
      assert.equal(entry.url, url)
      assert.equal(entry.sourceKind, 'url')
      assert.ok(entry.ingestedAt)
      const page = await core.readConcept(root, item.conceptId)
      assert.match(page.body, /来源链接/)
      assert.ok(page.body.includes(url))
      assert.equal((await core.validateBundle(root)).ok, true)

      // 同一 URL 未变：缓存命中
      const r2 = await core.ingestSource(root, { source: url, allowPrivate: true }, PRODUCER)
      assert.equal(r2.ok, true)
      assert.equal(r2.cached, 1)
      assert.equal(r2.items[0].cached, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('404 / 超时：返回失败项，不写入新来源、不污染 manifest', async () => {
    const root = await tmpBundle()
    try {
      const ok = await core.ingestSource(root, { source: `${base}/article2.html`, allowPrivate: true }, PRODUCER)
      assert.equal(ok.ok, true)
      const before = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')

      const missing = await core.ingestSource(root, { source: `${base}/missing`, allowPrivate: true }, PRODUCER)
      assert.equal(missing.ok, false)
      assert.equal(missing.failed, 1)
      assert.equal(missing.items[0].ok, false)
      assert.match(missing.items[0].error, /HTTP 404/)
      assert.equal(missing.sourceConceptId, null)
      const report = core.formatIngestReport(missing)
      assert.match(report, /摄取失败/)
      assert.match(report, /原因/)
      assert.match(report, /HTTP 404/)
      assert.equal(await exists(join(root, 'references', '127.0.0.1-missing.md')), false)
      assert.equal(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'), before)

      const slow = await core.ingestSource(root, { source: `${base}/slow`, timeoutMs: 30, allowPrivate: true }, PRODUCER)
      assert.equal(slow.ok, false)
      assert.equal(slow.items[0].ok, false)
      assert.match(slow.items[0].error, /超时/)
      assert.equal(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'), before)
      const n = await core.listBundle(root)
      assert.equal(n.flatMap((d) => d.concepts).length, 1)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('默认拒绝本机/私网 URL 与带凭据 URL，错误不回显凭据', async () => {
    const root = await tmpBundle()
    try {
      const blocked = await core.ingestSource(root, { source: `${base}/article.html` }, PRODUCER)
      assert.equal(blocked.ok, false)
      assert.match(blocked.items[0].error, /allow_private|私网|保留地址/)
      assert.equal(await exists(join(root, 'references', 'ingest-manifest.json')), false)

      const credentialUrl = `http://review-user:review-pass@127.0.0.1:${server.address().port}/article.html`
      const credential = await core.ingestSource(root, { source: credentialUrl, allowPrivate: true }, PRODUCER)
      assert.equal(credential.ok, false)
      assert.match(credential.items[0].error, /credentials|凭据/)
      const report = core.formatIngestReport(credential)
      assert.doesNotMatch(report, /review-user|review-pass/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('签名参数脱敏入库；不同 query 身份仍各自保留来源页', async () => {
    const root = await tmpBundle()
    try {
      const first = await core.ingestSource(root, {
        source: `${base}/article.html?X-Amz-Signature=SECRET-A&ref=9`,
        allowPrivate: true,
      }, PRODUCER)
      const second = await core.ingestSource(root, {
        source: `${base}/article.html?X-Amz-Signature=SECRET-B&ref=9`,
        allowPrivate: true,
      }, PRODUCER)
      assert.equal(first.ok, true)
      assert.equal(second.ok, true)
      assert.notEqual(first.items[0].conceptId, second.items[0].conceptId)
      assert.equal(second.cached, 0)
      const manifestText = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')
      assert.doesNotMatch(manifestText, /SECRET-A|SECRET-B/)
      const manifest = JSON.parse(manifestText)
      const entries = Object.values(manifest.sources)
      assert.equal(entries.length, 2)
      for (const entry of entries) {
        assert.match(entry.url, /X-Amz-Signature=REDACTED/)
        assert.match(entry.url, /ref=9/)
        assert.equal(entry.urlId?.length, 64)
        assert.equal(entry.recordVersion, core.INGEST_RECORD_VERSION)
      }
      for (const entry of entries) {
        const page = await readFile(join(root, `${entry.conceptId}.md`), 'utf8')
        assert.doesNotMatch(page, /SECRET-A|SECRET-B/)
      }
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('重定向逐跳校验并同时记录原始 URL 与最终 URL', async () => {
    const root = await tmpBundle()
    try {
      const r = await core.ingestSource(root, { source: `${base}/redirect`, allowPrivate: true }, PRODUCER)
      assert.equal(r.ok, true)
      const item = r.items[0]
      const manifest = JSON.parse(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'))
      const entry = manifest.sources[item.conceptId]
      assert.equal(entry.requestedUrl, `${base}/redirect`)
      assert.equal(entry.url, `${base}/article2.html?utm_source=test`)
      const page = await core.readConcept(root, item.conceptId)
      assert.match(page.body, /来源链接/)
      assert.match(page.body, /最终地址/)
      assert.ok(page.body.includes(`${base}/redirect`))
      assert.ok(page.body.includes(`${base}/article2.html?utm_source=test`))
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('同一 URL 不同 query 即使内容相同也各留来源记录', async () => {
    const root = await tmpBundle()
    try {
      const first = await core.ingestSource(root, { source: `${base}/article2.html?ref=1`, allowPrivate: true }, PRODUCER)
      const second = await core.ingestSource(root, { source: `${base}/article2.html?ref=2`, allowPrivate: true }, PRODUCER)
      assert.equal(first.ok, true)
      assert.equal(second.ok, true)
      assert.notEqual(first.items[0].conceptId, second.items[0].conceptId)
      assert.equal(second.cached, 0)
      assert.equal(second.created, 1)
      const manifest = JSON.parse(await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8'))
      const urls = Object.values(manifest.sources).map((e) => e.url).sort()
      assert.deepEqual(urls, [`${base}/article2.html?ref=1`, `${base}/article2.html?ref=2`])
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('URL 二进制（PDF）：登记原件，标记 unsupported，不假装已抽取', async () => {
    const root = await tmpBundle()
    try {
      const r = await core.ingestSource(root, { source: `${base}/file.pdf`, allowPrivate: true }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.unsupported, 1)
      const item = r.items[0]
      assert.equal(item.status, 'unsupported')
      assert.equal(item.extractedPath, null)
      assert.match(item.rawPath, /\.pdf$/)
      assert.equal(await readFile(join(root, item.rawPath), 'latin1'), '%PDF-1.4 fake')
      const page = await core.readConcept(root, item.conceptId)
      assert.match(page.body, /unsupported/)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('摄取质量：编码、HTML、旧来源页、目录计数与凭据扫描', () => {
  test('HTML 属性中的 > 不破坏抽取；行内标签不插空格', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-html2-')
    try {
      const src = join(srcDir, 'attrs.html')
      await writeFile(src, '<html><body><p title="a > b">Hello <b>world</b> and <i>more</i><br>next</p></body></html>')
      const r = await core.ingestSource(root, { source: src }, PRODUCER)
      assert.equal(r.ok, true)
      const text = await readFile(join(root, r.items[0].extractedPath), 'utf8')
      assert.match(text, /Hello world and more/)
      assert.match(text, /more\nnext/)
      assert.doesNotMatch(text, /a > b/)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('UTF-16 BOM、HTML meta charset 与 HTTP charset 正确解码', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-enc-')
    try {
      const utf16 = join(srcDir, 'utf16.txt')
      await writeFile(utf16, Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from('标题\n\n正文', 'utf16le'),
      ]))
      const r16 = await core.ingestSource(root, { source: utf16 }, PRODUCER)
      assert.equal(r16.ok, true)
      assert.equal(r16.items[0].status, 'extracted')
      const text16 = await readFile(join(root, r16.items[0].extractedPath), 'utf8')
      assert.match(text16, /标题/)
      assert.match(text16, /正文/)

      const gbk = join(srcDir, 'gbk.html')
      await writeFile(gbk, Buffer.concat([
        Buffer.from('<html><head><meta charset="gbk"></head><body><p>'),
        Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
        Buffer.from('</p></body></html>'),
      ]))
      const rg = await core.ingestSource(root, { source: gbk }, PRODUCER)
      assert.equal(rg.ok, true)
      assert.match(await readFile(join(root, rg.items[0].extractedPath), 'utf8'), /中文/)

      const gbText = join(srcDir, 'gbk.txt')
      await writeFile(gbText, Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
      const rt = await core.ingestSource(root, { source: gbText }, PRODUCER)
      assert.equal(rt.ok, true)
      assert.match(await readFile(join(root, rt.items[0].extractedPath), 'utf8'), /中文/)

      const server = createServer((req, res) => {
        if (req.url === '/gbk.html') {
          res.writeHead(200, { 'content-type': 'text/html; charset=gbk' })
          res.end(Buffer.concat([
            Buffer.from('<html><body><p>'),
            Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
            Buffer.from('</p></body></html>'),
          ]))
        } else {
          res.writeHead(404)
          res.end()
        }
      })
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      try {
        const url = `http://127.0.0.1:${server.address().port}/gbk.html`
        const ru = await core.ingestSource(root, { source: url, allowPrivate: true }, PRODUCER)
        assert.equal(ru.ok, true)
        assert.match(await readFile(join(root, ru.items[0].extractedPath), 'utf8'), /中文/)
      } finally {
        if (server.closeAllConnections) server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('人工 Reference 页正文引用 Ingested from 不会被当作旧来源页覆盖', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-legacy2-')
    try {
      await mkdir(join(root, 'references'), { recursive: true })
      const manual = [
        '---',
        'type: Reference',
        'title: Manual note',
        '---',
        '',
        '人工笔记。',
        '',
        '> Ingested from `somewhere` at 2026-01-01T00:00:00.000Z',
        '',
      ].join('\n')
      await writeFile(join(root, 'references', 'legacy.md'), manual)
      const src = join(srcDir, 'legacy.txt')
      await writeFile(src, 'legacy content\n')
      const r = await core.ingestSource(root, { source: src }, PRODUCER)
      assert.equal(r.ok, true)
      assert.notEqual(r.items[0].conceptId, 'references/legacy')
      assert.match(r.items[0].conceptId, /^references\/legacy-[0-9a-f]{8}$/)
      assert.equal(await readFile(join(root, 'references', 'legacy.md'), 'utf8'), manual)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('目录跳过隐藏项、node_modules、符号链接与非文本并分类计数', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-skip-')
    try {
      const docs = join(srcDir, 'docs')
      await mkdir(join(docs, 'node_modules'), { recursive: true })
      await writeFile(join(docs, 'visible.md'), '# Visible\n')
      await writeFile(join(docs, '.hidden.md'), '# Hidden\n')
      await writeFile(join(docs, 'skip.bin'), Buffer.from([0, 1, 2]))
      await writeFile(join(docs, 'node_modules', 'x.md'), '# Dep\n')
      let linked = true
      try {
        await symlink('visible.md', join(docs, 'link.md'))
      } catch {
        linked = false
      }
      const r = await core.ingestSource(root, { source: docs }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items.length, 1)
      assert.equal(r.skippedHidden, 1)
      assert.equal(r.skippedNodeModules, 1)
      assert.equal(r.skippedNonText, 1)
      assert.equal(r.skippedSymlink, linked ? 1 : 0)
      assert.equal(r.skipped, linked ? 4 : 3)
      const report = core.formatIngestReport(r)
      assert.match(report, /已跳过 \d+ 项/)
      assert.match(report, /隐藏 1/)
      if (linked) assert.match(report, /符号链接 1/)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('本地凭据文件被拒绝/跳过，示例 key 不误伤', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-secret-')
    try {
      const secretFile = join(srcDir, 'id_rsa')
      await writeFile(secretFile, '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n')
      await assert.rejects(
        () => core.ingestSource(root, { source: secretFile }, PRODUCER),
        /拒绝摄取|Refusing/,
      )

      const docs = join(srcDir, 'docs')
      await mkdir(docs, { recursive: true })
      const token = `ghp_${'A'.repeat(36)}`
      await writeFile(join(docs, 'notes.md'), `token: ${token}\n`)
      await writeFile(join(docs, 'credentials.json'), '{"token":"x"}\n')
      await writeFile(join(docs, 'aws-example.md'), 'Example: AKIAIOSFODNN7EXAMPLE\n')
      await writeFile(join(docs, 'ok.md'), '# OK\n\nsafe content\n')
      const r = await core.ingestSource(root, { source: docs }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items.length, 2)
      assert.equal(r.skippedSensitive, 2)
      assert.deepEqual(r.items.map((i) => i.sourceName).sort(), ['aws-example.md', 'ok.md'])
      const manifest = await readFile(join(root, 'references', 'ingest-manifest.json'), 'utf8')
      assert.doesNotMatch(manifest, new RegExp(token))
      assert.doesNotMatch(manifest, /notes\.md|credentials\.json/)
      assert.equal((await core.validateBundle(root)).ok, true)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('本地文件超过 20 MB 上限：显式文件拒绝，目录内跳过并计数', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-big-')
    try {
      const big = join(srcDir, 'big.txt')
      await writeFile(big, '')
      await truncate(big, 20 * 1024 * 1024 + 1)
      await assert.rejects(
        () => core.ingestSource(root, { source: big }, PRODUCER),
        /20 MB|上限|limit/i,
      )

      const docs = join(srcDir, 'docs')
      await mkdir(docs, { recursive: true })
      await writeFile(join(docs, 'ok.txt'), 'ok\n')
      await writeFile(join(docs, 'huge.txt'), '')
      await truncate(join(docs, 'huge.txt'), 20 * 1024 * 1024 + 1)
      const r = await core.ingestSource(root, { source: docs }, PRODUCER)
      assert.equal(r.ok, true)
      assert.equal(r.items.length, 1)
      assert.equal(r.skippedOversize, 1)
      assert.match(core.formatIngestReport(r), /超过大小上限 1/)
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })

  test('目录内可抽取文件超过 1000 个时拒绝', async () => {
    const root = await tmpBundle()
    const srcDir = await tmpBundle('wiki-ingest-many-')
    try {
      const docs = join(srcDir, 'docs')
      await mkdir(docs, { recursive: true })
      for (let start = 0; start < 1001; start += 50) {
        const batch = []
        for (let i = start; i < Math.min(start + 50, 1001); i++) {
          batch.push(writeFile(join(docs, `f${i}.txt`), 'x\n'))
        }
        await Promise.all(batch)
      }
      await assert.rejects(
        () => core.ingestSource(root, { source: docs }, PRODUCER),
        /1000|上限|limit/i,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(srcDir, { recursive: true, force: true })
    }
  })
})
