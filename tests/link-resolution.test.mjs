import './locale-zh.mjs'

/**
 * tests/link-resolution.test.mjs —— 链接解析与写时自查。
 *
 * 覆盖断链的几个成因（每一种都曾是真实断链）：
 *   1. 工具输出的 `-> <绝对路径>` 被原样贴进正文       → 尖括号剥离 + bundle 内绝对路径换算
 *   2. 代码块/行内代码里的示例 `[x](y.md)`              → 不计为链接
 *   3. 文件名带括号 `目标(旧).md`                        → 括号配平取目标
 *   4. Web 剪藏留下的百分号编码路径                      → 解码后再匹配
 *   5. 指向目录 index.md 的导航链接                      → 文件存在，不算断链
 *   6. `[[短名]]` / `[[标题]]`（Obsidian 写法）          → 短名唯一 / 标题唯一时解析
 *   7. 短名撞车（两个同名文件）                          → 仍然断链，但给出候选
 * 以及写时自查：create/update 返回 linkReport，且有文本形态。
 */

import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test, describe, before, after } from 'node:test'
import { buildGraph, lintBundle, createConcept, updateConcept, formatLinkReport, relinkBundle } from '../packages/core/index.mjs'

const fm = (title, body) => `---\ntype: Reference\ntitle: ${title}\ndescription: ${title}\n---\n${body}\n`

describe('链接解析：断链成因修复', () => {
  let root
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'wiki-links-'))
    await mkdir(join(root, 'sub'), { recursive: true })
    await mkdir(join(root, 'dup1'), { recursive: true })
    await mkdir(join(root, 'dup2'), { recursive: true })
    await mkdir(join(root, 'paren'), { recursive: true })

    await writeFile(join(root, 'a.md'), fm('甲表', [
      '# 甲表',
      '[b-root](/sub/b.md)',
      '[b-short](b.md)',
      `[abs](${join(root, 'sub', 'b.md')})`,
      `[abs-angle](<${join(root, 'sub', 'b.md')}>)`,
      '[outside](/tmp/definitely-not-in-bundle.md)',
      '```',
      '[fence](fake-in-fence.md)',
      '```',
      '行内 `[inline](fake-inline.md)` 不算',
    ].join('\n')))

    await writeFile(join(root, 'sub', 'b.md'), fm('乙表', [
      '# 乙表',
      '[[甲表]]',
      '[[甲]]',
      '[up](../a.md)',
      '[dir-index](index.md)',
    ].join('\n')))
    await writeFile(join(root, 'sub', 'index.md'), '# sub\n')

    await writeFile(join(root, 'paren', '目标(旧).md'), fm('目标旧', '# 目标旧\n'))
    await writeFile(join(root, 'paren', '引.md'), fm('引', [
      '[带括号](./目标(旧).md)',
      '[百分号](../paren/%E7%9B%AE%E6%A0%87(%E6%97%A7).md)',
    ].join('\n')))

    await writeFile(join(root, 'dup1', '同名.md'), fm('重复一', '# 一\n'))
    await writeFile(join(root, 'dup2', '同名.md'), fm('重复二', '# 二\n'))
    await writeFile(join(root, 'dup1', '引.md'), fm('歧义引', '[[同名]]\n'))
  })
  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('斜杠/相对/尖括号/绝对路径都解析到同一概念，且代码块不计', async () => {
    const g = await buildGraph(root)
    const outs = [...g.forward.get('a')]
    assert.deepEqual(outs.sort(), ['sub/b'])
    // 代码围栏与行内代码里的假链接没有进图
    assert.ok(!outs.some((t) => t.includes('fake')))
    // 短名解析记为 via=base（写时自查据此提示「改成完整路径」）
    assert.deepEqual(g.via.get('a'), [{ target: 'sub/b', via: 'base', raw: 'b' }])
  })

  test('wiki-link 按标题回退；目录 index.md 不算断链', async () => {
    const g = await buildGraph(root)
    assert.deepEqual([...g.forward.get('sub/b')].sort(), ['a'])
    assert.deepEqual(g.via.get('sub/b'), [{ target: 'a', via: 'title', raw: '甲表' }])
    // 只有真断链进 unresolved：[[甲]] 没有对应概念
    assert.deepEqual([...g.unresolved.get('sub/b')], ['甲'])
  })

  test('括号文件名与百分号编码', async () => {
    const g = await buildGraph(root)
    assert.deepEqual([...g.forward.get('paren/引')], ['paren/目标(旧)'])
    assert.ok(!g.unresolved.has('paren/引'))
  })

  test('短名撞车仍报断链，但给出候选', async () => {
    const g = await buildGraph(root)
    assert.deepEqual([...g.unresolved.get('dup1/引')], ['同名'])
    const l = await lintBundle(root)
    const hit = l.issues.find((i) => i.kind === 'broken-link' && i.src === 'dup1/引')
    assert.ok(hit, '应有 broken-link 记录')
    assert.deepEqual(hit.candidates.sort(), ['dup1/同名', 'dup2/同名'])
  })

  test('bundle 外的绝对路径仍是断链', async () => {
    const l = await lintBundle(root)
    const targets = l.issues.filter((i) => i.kind === 'broken-link').map((i) => i.target)
    assert.ok(targets.includes('/tmp/definitely-not-in-bundle'.slice(1)))
  })
})

describe('写时自查：linkReport', () => {
  let root
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'wiki-report-'))
    await mkdir(join(root, 'tables'), { recursive: true })
    await writeFile(join(root, 'tables', '订单.md'), fm('订单', '# 订单\n'))
  })
  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('create 返回断链明细与候选，且不阻断写入', async () => {
    const out = await createConcept(root, {
      id: 'tables/新条目',
      type: 'Reference',
      title: '新条目',
      body: '[ok](/tables/订单.md)\n[bad](订单表.md)\n[[订单]]\n',
    })
    assert.equal(out.linkReport.broken.length, 1)
    assert.equal(out.linkReport.broken[0].target, 'tables/订单表')
    assert.deepEqual(out.linkReport.broken[0].candidates, ['tables/订单'])
    // [[订单]] 靠短名解析成功，但写法不严谨 → via 提示
    assert.deepEqual(out.linkReport.via.map((v) => v.target), ['tables/订单'])
    const text = formatLinkReport(out.linkReport)
    assert.match(text, /断链/)
    assert.match(text, /tables\/订单/)
  })

  test('update 同样自查；干净时给一行通过', async () => {
    const out = await updateConcept(root, 'tables/订单', { body: '[x](/tables/新条目.md)\n' })
    assert.equal(out.linkReport.broken.length, 0)
    assert.equal(out.linkReport.via.length, 0)
    assert.match(formatLinkReport(out.linkReport), /链接自查 ✓/)
  })
})

describe('移动后的修复：relink', () => {
  let root
  const fm = (title, body) => `---\ntype: Reference\ntitle: ${title}\ndescription: ${title}\n---\n${body}\n`
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'wiki-relink-'))
    await mkdir(join(root, 'new'), { recursive: true })
    await mkdir(join(root, 'old'), { recursive: true })
    // 文件已从 old/ 移到 new/，正文里的入链还指着旧路径
    await writeFile(join(root, 'new', '某表.md'), fm('某表', '# 某表\n'))
    await writeFile(join(root, '引.md'), fm('引', [
      '[旧路径](old/某表.md)',
      '[[某表]]',
      '```',
      '[代码里的不动](old/某表.md)',
      '```',
    ].join('\n')))
  })
  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('lint 把失效路径报成 fuzzy-link（不是断链）', async () => {
    const l = await lintBundle(root)
    assert.equal(l.summary.broken, 0)
    assert.equal(l.summary.fuzzy, 2)
    assert.ok(l.issues.every((i) => i.kind !== 'broken-link'))
  })

  test('干跑列出清单且不改文件，apply 才落盘', async () => {
    const dry = await relinkBundle(root, { apply: false })
    assert.equal(dry.rewrites.length, 2)
    assert.equal(dry.applied, false)
    let text = await readFile(join(root, '引.md'), 'utf8')
    assert.match(text, /old\/某表\.md/)

    const done = await relinkBundle(root, { apply: true })
    assert.equal(done.applied, true)
    text = await readFile(join(root, '引.md'), 'utf8')
    assert.match(text, /\[旧路径\]\(\/new\/某表\.md\)/)
    assert.match(text, /\[\[new\/某表\]\]/)
    // 代码围栏里的原样保留
    assert.match(text, /\[代码里的不动\]\(old\/某表\.md\)/)

    const after = await lintBundle(root)
    assert.equal(after.summary.fuzzy, 0)
    assert.equal(after.summary.broken, 0)
  })
})
