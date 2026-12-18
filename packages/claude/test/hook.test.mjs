import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { SECTION_TEXT } from '../lib/instructions.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(ROOT, '..', '..')
const HOOK = join(ROOT, 'hooks', 'inject-context.mjs')
const DEMO = join(REPO, 'examples', 'demo-bundle')
const MAX_CONTEXT_CHARS = 9500

const RULE_V1 = 'RULE_MARKER_V1'
const RULE_V2 = 'RULE_MARKER_V2'

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('Claude Code hook 注入（SessionStart / UserPromptSubmit）', () => {
  let tmpRoot
  let bundle
  let appendFile
  let stateDir
  let workspace
  let workspace2
  let envBase

  before(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'claude-wiki-hook-'))
    bundle = join(tmpRoot, 'bundle')
    await cp(DEMO, bundle, { recursive: true })
    appendFile = join(bundle, 'tables', 'APPEND_SYSTEM_PROMPT.md')
    await writeFile(appendFile, `# 表规则\n\n${RULE_V1}\n`, 'utf8')
    stateDir = join(tmpRoot, 'state')
    workspace = join(tmpRoot, 'workspace')
    workspace2 = join(tmpRoot, 'workspace2')
    await mkdir(workspace)
    await mkdir(workspace2)
    envBase = {
      ...process.env,
      WIKI_DATA_DIR: bundle,
      WIKI_REGISTRY_FILE: join(tmpRoot, 'registry.json'),
      CLAUDE_PLUGIN_DATA: stateDir,
      CLAUDE_PROJECT_DIR: workspace,
    }
    delete envBase.WIKI_BUNDLES
  })

  after(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  async function restoreRule(text = RULE_V1) {
    await writeFile(appendFile, `# 表规则\n\n${text}\n`, 'utf8')
  }

  function runHook(event, env = envBase) {
    return spawnSync(process.execPath, [HOOK], {
      env,
      input: JSON.stringify(event),
      encoding: 'utf8',
    })
  }

  function parseFrame(result) {
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '', 'hook 失败/错误信息不应写到 stderr（错误静默）')
    const line = result.stdout.trim()
    assert.notEqual(line, '', '应有注入输出')
    assert.equal(line.includes('\n'), false, 'stdout 只能有一条 JSON')
    return JSON.parse(line)
  }

  test('SessionStart：SECTION_TEXT + 当前 bundle/目录 + APPEND + 当前工作区上下文', () => {
    const r = runHook({
      hook_event_name: 'SessionStart',
      session_id: 'session-start-1',
      source: 'startup',
      cwd: workspace,
    })
    const frame = parseFrame(r)
    assert.equal(frame.hookSpecificOutput.hookEventName, 'SessionStart')
    const text = frame.hookSpecificOutput.additionalContext
    assert.equal(typeof text, 'string')
    assert.ok(text.length <= MAX_CONTEXT_CHARS, `additionalContext 长度 ${text.length} 应 ≤ ${MAX_CONTEXT_CHARS}`)
    assert.ok(text.startsWith(SECTION_TEXT), '恒定引导必须始终在最前面')
    assert.ok(text.includes(`当前知识库：default（${bundle}）`))
    assert.match(text, /可用目录：.*tables/)
    assert.match(text, new RegExp(RULE_V1))
    assert.ok(text.includes(`【当前工作区 Wiki】${join(workspace, '.llm-wiki', 'workspace')}`))
    assert.match(text, /用 `wiki_local` 读写本 Wiki/)
    assert.equal(text.includes('≠'), false, 'cwd 与 CLAUDE_PROJECT_DIR 相同时不应出现差异提示')
  })

  test('UserPromptSubmit：未变化不重复注入；APPEND 规则变化后下一轮刷新', async (t) => {
    t.after(() => restoreRule())
    const session = 'session-rules-1'
    const first = runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace })
    const frame = parseFrame(first)
    assert.equal(frame.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
    assert.match(frame.hookSpecificOutput.additionalContext, new RegExp(RULE_V1))

    const same = runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace })
    assert.equal(same.status, 0, same.stderr)
    assert.equal(same.stdout, '', '正文未变时应静默去重')

    await writeFile(appendFile, `# 表规则\n\n${RULE_V2}\n`, 'utf8')
    const changed = runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace })
    const changedFrame = parseFrame(changed)
    assert.equal(changedFrame.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
    assert.match(changedFrame.hookSpecificOutput.additionalContext, new RegExp(RULE_V2))
    assert.equal(changedFrame.hookSpecificOutput.additionalContext.includes(RULE_V1), false)

    const again = runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace })
    assert.equal(again.stdout, '', '更新后再无变化应继续去重')
  })

  test('SessionStart 在 startup / resume / clear / compact / fork 每次都重建注入', () => {
    const session = 'session-rebuild-1'
    const startup = parseFrame(
      runHook({ hook_event_name: 'SessionStart', session_id: session, source: 'startup', cwd: workspace }),
    )
    assert.equal(startup.hookSpecificOutput.hookEventName, 'SessionStart')
    assert.equal(
      runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace }).stdout,
      '',
      'SessionStart 后同一正文的 UserPromptSubmit 应去重',
    )

    for (const source of ['resume', 'clear', 'compact', 'fork', 'startup']) {
      const frame = parseFrame(
        runHook({ hook_event_name: 'SessionStart', session_id: session, source, cwd: workspace }),
      )
      assert.equal(frame.hookSpecificOutput.hookEventName, 'SessionStart', source)
      assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_TEXT), source)
      assert.match(frame.hookSpecificOutput.additionalContext, /当前知识库：default/, source)
    }
  })

  test('cwd 变化会刷新工作区上下文；cwd 与 CLAUDE_PROJECT_DIR 不同时明确提示', () => {
    const session = 'session-cwd-1'
    parseFrame(
      runHook({ hook_event_name: 'SessionStart', session_id: session, cwd: workspace }),
    )
    const moved = parseFrame(
      runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace2 }),
    )
    const text = moved.hookSpecificOutput.additionalContext
    assert.ok(text.includes(`【当前工作区 Wiki】${join(workspace2, '.llm-wiki', 'workspace')}`), '按 stdin.cwd 生成当前工作区上下文')
    assert.ok(text.includes('≠'), 'cwd 与 CLAUDE_PROJECT_DIR 不同时必须提示')
    assert.ok(text.includes(`当前 cwd（${workspace2}）`))
    assert.ok(text.includes(`CLAUDE_PROJECT_DIR（${workspace}）`))
    assert.match(text, /wiki_local 按 CLAUDE_PROJECT_DIR 定位/)

    const dedupe = runHook({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: workspace2 })
    assert.equal(dedupe.stdout, '', 'cwd 未再变化时应去重')
  })

  test('超大 APPEND 规则：自截 ≤ 9500 字符，恒定引导/工作区上下文保留，提示 wiki_rules', async (t) => {
    t.after(() => restoreRule())
    await writeFile(
      appendFile,
      `# 超大规则\n\n${'长'.repeat(20000)}\nTAIL_MARKER_SHOULD_BE_CUT\n`,
      'utf8',
    )
    const frame = parseFrame(
      runHook({
        hook_event_name: 'SessionStart',
        session_id: 'session-truncate-1',
        source: 'startup',
        cwd: workspace,
      }),
    )
    const text = frame.hookSpecificOutput.additionalContext
    assert.ok(text.length <= MAX_CONTEXT_CHARS, `additionalContext 长度 ${text.length} 应 ≤ ${MAX_CONTEXT_CHARS}`)
    assert.ok(text.startsWith(SECTION_TEXT), '截断时恒定引导仍保留在最前')
    assert.ok(text.includes(`当前知识库：default（${bundle}）`), '当前 bundle/路径不应被截掉')
    assert.ok(text.includes(`【当前工作区 Wiki】${join(workspace, '.llm-wiki', 'workspace')}`), '工作区上下文必须预留额度')
    assert.match(text, /APPEND 规则超出注入上限，已截断；用 wiki_rules 查看完整规则/)
    assert.equal(text.includes('TAIL_MARKER_SHOULD_BE_CUT'), false)
  })

  test('超大工作区 AGENTS.md：仍 ≤ 9500，恒定引导与工作区路径保留', async (t) => {
    const wsRules = join(workspace2, '.llm-wiki', 'workspace', 'AGENTS.md')
    t.after(() => rm(join(workspace2, '.llm-wiki'), { recursive: true, force: true }))
    await mkdir(join(workspace2, '.llm-wiki', 'workspace'), { recursive: true })
    await writeFile(wsRules, `# 工作区规则\n\n${'本地规则 '.repeat(2000)}\n`, 'utf8')
    const frame = parseFrame(
      runHook({
        hook_event_name: 'SessionStart',
        session_id: 'session-local-rules-1',
        source: 'startup',
        cwd: workspace2,
      }),
    )
    const text = frame.hookSpecificOutput.additionalContext
    assert.ok(text.length <= MAX_CONTEXT_CHARS)
    assert.ok(text.startsWith(SECTION_TEXT))
    assert.ok(text.includes(`【当前工作区 Wiki】${join(workspace2, '.llm-wiki', 'workspace')}`))
    assert.match(text, /工作区规则/)
    assert.match(text, /用 rules 查看完整规则|wiki_local rules/)
  })

  test('错误静默：非法 stdin / 无关事件 / bundle 不存在 / 状态目录不可写 都不阻塞会话', async () => {
    const invalid = spawnSync(process.execPath, [HOOK], {
      env: envBase,
      input: '{not json',
      encoding: 'utf8',
    })
    assert.equal(invalid.status, 0, invalid.stderr)
    assert.equal(invalid.stdout, '')
    assert.equal(invalid.stderr, '')

    const unrelated = runHook({
      hook_event_name: 'PreToolUse',
      session_id: 'session-unrelated-1',
      cwd: workspace,
    })
    assert.equal(unrelated.status, 0, unrelated.stderr)
    assert.equal(unrelated.stdout, '')

    // 不存在的 bundle：不能崩溃；有输出则必须是合法协议 JSON 且含恒定引导。
    const missingBundle = runHook(
      { hook_event_name: 'SessionStart', session_id: 'session-missing-bundle-1', cwd: workspace },
      { ...envBase, WIKI_DATA_DIR: join(tmpRoot, 'no-such-bundle') },
    )
    assert.equal(missingBundle.status, 0, missingBundle.stderr)
    assert.equal(missingBundle.stderr, '')
    if (missingBundle.stdout.trim()) {
      const frame = JSON.parse(missingBundle.stdout)
      assert.equal(frame.hookSpecificOutput.hookEventName, 'SessionStart')
      assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_TEXT))
      assert.ok(frame.hookSpecificOutput.additionalContext.includes(`【当前工作区 Wiki】${join(workspace, '.llm-wiki', 'workspace')}`))
    }

    // CLAUDE_PLUGIN_DATA 是文件（状态目录不可写）：仍应正常注入。
    const bogusState = join(tmpRoot, 'state-is-a-file')
    await writeFile(bogusState, 'x', 'utf8')
    const unwritable = runHook(
      { hook_event_name: 'SessionStart', session_id: 'session-unwritable-state-1', cwd: workspace },
      { ...envBase, CLAUDE_PLUGIN_DATA: bogusState },
    )
    const frame = parseFrame(unwritable)
    assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_TEXT))
    assert.equal(await exists(join(bogusState, 'context')), false)
  })
})
