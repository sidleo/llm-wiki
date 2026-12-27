/**
 * i18n.test.mjs —— wiki CLI 自有文案随环境自动中英切换（WIKI_LANG 显式指定）。
 *
 * 用户内容（规则文件、知识条目、路径）原样保留，不参与翻译。
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG = join(__dirname, '..')
const ROOT = join(PKG, '..', '..')
const CLI = join(PKG, 'bin', 'wiki.mjs')
const DEMO = join(ROOT, 'examples', 'demo-bundle')

const CJK = /[\u4e00-\u9fff]/

function run(args, lang, opts = {}) {
  const env = { ...process.env, WIKI_LANG: lang, ...(opts.env || {}) }
  delete env.WIKI_DATA_DIR
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: opts.cwd,
    env,
  })
}

async function withTemp(fn) {
  const tmp = await mkdtemp(join(tmpdir(), 'wiki-cli-i18n-'))
  try {
    return await fn(tmp)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

describe('wiki CLI 文案双语', () => {
  test('默认用法与主题帮助：中英切换', () => withTemp(async (tmp) => {
    const env = { WIKI_REGISTRY_FILE: join(tmp, 'registry.json') }
    const zh = run([], 'zh', { cwd: tmp, env })
    assert.equal(zh.status, 0, zh.stderr)
    assert.match(zh.stdout, /^wiki CLI — llm-wiki core 工具\n用法: wiki /)
    assert.match(zh.stdout, /主题: wiki help \[quickstart\|files\|agents\|append\|frontmatter\|gate\|bundle\|sync\|ingest\|migrate\|prompt\]/)
    assert.doesNotMatch(zh.stdout, /llm-wiki core tools/)

    const en = run([], 'en', { cwd: tmp, env })
    assert.equal(en.status, 0, en.stderr)
    assert.match(en.stdout, /^wiki CLI — llm-wiki core tools\nUsage: wiki /)
    assert.match(en.stdout, /# Project\/workspace Wiki: stored under <root>\/\.llm-wiki\/workspace\//)
    assert.match(en.stdout, /^Topics: wiki help \[quickstart\|files\|agents\|append\|frontmatter\|gate\|bundle\|sync\|ingest\|migrate\|prompt\]$/m)
    assert.doesNotMatch(en.stdout, CJK)

    const zhHelp = run(['help', 'quickstart'], 'zh')
    assert.equal(zhHelp.status, 0, zhHelp.stderr)
    assert.match(zhHelp.stdout, /# llm-wiki 快速上手/)
    const enHelp = run(['help', 'quickstart'], 'en')
    assert.equal(enHelp.status, 0, enHelp.stderr)
    assert.match(enHelp.stdout, /# llm-wiki Quickstart/)
  }))

  test('status 摘要：中英切换', () => {
    const zh = run(['status', '--dataDir', DEMO], 'zh')
    assert.equal(zh.status, 0, zh.stderr)
    assert.match(zh.stdout, /^库：default（.*）｜本地目录$/m)
    assert.match(zh.stdout, /^概念 \d+ 个 ｜ 目录 \d+ 个$/m)
    assert.match(zh.stdout, /^OKF：合规 ✓$/m)
    assert.match(zh.stdout, /^体检：断链 \d+ ｜ 模糊链接 \d+ ｜ 孤儿 \d+ ｜ 过期 \d+ ｜ 问题合计 \d+$/m)
    assert.match(zh.stdout, /^在线同步：/m)

    const en = run(['status', '--dataDir', DEMO], 'en')
    assert.equal(en.status, 0, en.stderr)
    assert.match(en.stdout, /^Bundle: default \(.*\) \| local directory$/m)
    assert.match(en.stdout, /^Concepts: \d+ \| Directories: \d+$/m)
    assert.match(en.stdout, /^OKF: compliant ✓$/m)
    assert.match(en.stdout, /^Lint: broken links \d+ \| fuzzy links \d+ \| orphans \d+ \| stale \d+ \| total issues \d+$/m)
    assert.match(en.stdout, /^Online sync: /m)
    assert.doesNotMatch(en.stdout, CJK)
  })

  test('检索/读取/同步错误：中英切换', () => {
    const zhMiss = run(['search', 'zzznomatch', '--dataDir', DEMO], 'zh')
    assert.equal(zhMiss.status, 0, zhMiss.stderr)
    assert.match(zhMiss.stdout, /^无匹配。/)
    const enMiss = run(['search', 'zzznomatch', '--dataDir', DEMO], 'en')
    assert.equal(enMiss.status, 0, enMiss.stderr)
    assert.match(enMiss.stdout, /^No matches\./)
    assert.doesNotMatch(enMiss.stdout, CJK)

    const zhNotFound = run(['get', 'zzznope', '--dataDir', DEMO], 'zh')
    assert.equal(zhNotFound.status, 1)
    assert.match(zhNotFound.stderr, /未找到: zzznope。/)
    const enNotFound = run(['get', 'zzznope', '--dataDir', DEMO], 'en')
    assert.equal(enNotFound.status, 1)
    assert.match(enNotFound.stderr, /Not found: zzznope\./)
    assert.doesNotMatch(enNotFound.stderr, CJK)

    const zhSync = run(['sync', 'bogus', '--dataDir', DEMO], 'zh')
    assert.equal(zhSync.status, 1)
    assert.match(zhSync.stderr, /未知 sync 子命令「bogus」/)
    const enSync = run(['sync', 'bogus', '--dataDir', DEMO], 'en')
    assert.equal(enSync.status, 1)
    assert.match(enSync.stderr, /Unknown sync subcommand "bogus"/)
    assert.doesNotMatch(enSync.stderr, CJK)
  })

  test('空库与规则：标题翻译、用户规则原文保留', () => withTemp(async (tmp) => {
    const empty = join(tmp, 'empty')
    await mkdir(empty)
    const zhList = run(['list', '--dataDir', empty], 'zh')
    assert.equal(zhList.status, 0, zhList.stderr)
    assert.match(zhList.stdout, /知识库为空或过滤后无概念/)
    const enList = run(['list', '--dataDir', empty], 'en')
    assert.equal(enList.status, 0, enList.stderr)
    assert.match(enList.stdout, /The knowledge base is empty or no concepts match the filter/)
    assert.doesNotMatch(enList.stdout, CJK)

    const zhNoRules = run(['rules', '--dataDir', empty], 'zh')
    assert.equal(zhNoRules.status, 0, zhNoRules.stderr)
    assert.equal(zhNoRules.stdout.trim(), '(no rules: 既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md)')
    const enNoRules = run(['rules', '--dataDir', empty], 'en')
    assert.equal(enNoRules.status, 0, enNoRules.stderr)
    assert.equal(enNoRules.stdout.trim(), '(no rules: neither APPEND_SYSTEM_PROMPT.md nor AGENTS.md found)')

    const bundle = join(tmp, 'bundle')
    await mkdir(bundle)
    await writeFile(join(bundle, 'APPEND_SYSTEM_PROMPT.md'), '# CUSTOM-USER-RULE\nKeep me verbatim.\n')
    const zhRules = run(['rules', '--dataDir', bundle], 'zh')
    assert.equal(zhRules.status, 0, zhRules.stderr)
    assert.match(zhRules.stdout, /【本 bundle 全部规则】/)
    assert.match(zhRules.stdout, /CUSTOM-USER-RULE\nKeep me verbatim\./)
    const enRules = run(['rules', '--dataDir', bundle], 'en')
    assert.equal(enRules.status, 0, enRules.stderr)
    assert.match(enRules.stdout, /\[All rules in this bundle\]/)
    assert.match(enRules.stdout, /CUSTOM-USER-RULE\nKeep me verbatim\./)
    assert.doesNotMatch(enRules.stdout, CJK)
  }))
})
