#!/usr/bin/env node
/**
 * inject-context.mjs —— 把恒定引导、当前 bundle / 目录 / APPEND_SYSTEM_PROMPT.md 规则、
 * 当前工作区上下文注入 Claude Code 会话。
 *
 * Claude Code 与 Codex hooks 的差异（官方 hooks 参考，2026-12-17 复查）：
 * - 插件根占位符是 ${CLAUDE_PLUGIN_ROOT}（不是 ${PLUGIN_ROOT}）；命令、参数用 exec form
 *   由 Claude Code 替换成绝对路径，避免路径含空格被 shell 拆开；
 * - 返回 `hookSpecificOutput: { hookEventName, additionalContext }`，Claude Code 把
 *   additionalContext 包成 system-reminder 插进对话（不是 system prompt）；
 * - 单条 additionalContext 上限 10,000 字符（没有 Codex 的 additionalContextLimit 配置），
 *   超限会被落盘成预览，所以本脚本自己把正文截到 DEFAULTS.hookMaxChars（9,500）。
 *
 * 行为：
 * - SessionStart（startup / resume / clear / compact / fork）：每次强制注入当前快照，
 *   并在 resume / clear / compact 后重建上下文；
 * - UserPromptSubmit：正文与上次已注相同则静默跳过；APPEND 规则、当前 bundle、cwd
 *   任一变化都会改变正文摘要，下一轮自动重注；
 * - 去重状态按 session_id 存于 ${CLAUDE_PLUGIN_DATA}/context/（未设置时退到系统临时目录）；
 * - 任何错误都静默退出（exit 0），不阻塞会话；stdout 只会输出协议 JSON。
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildConfig, DEFAULTS } from '../lib/config.mjs'
import { loadCore } from '../lib/core.mjs'
import { SECTION_TEXT, buildHookContext, clipText } from '../lib/instructions.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

const EVENTS = new Set(['SessionStart', 'UserPromptSubmit'])

async function readStdin() {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/** 把一行 JSON 完全刷进 stdout 后再做后面的状态写入。 */
function writeStdout(text) {
  return new Promise((resolve) => {
    process.stdout.write(text, () => resolve())
  })
}

async function main() {
  const event = await readStdin()
  const eventName = String(event.hook_event_name || '')
  if (!EVENTS.has(eventName)) return

  const config = buildConfig({ argv: [], env: process.env })
  const core = await loadCore()

  const sessionId = String(event.session_id || 'default')
  const force = eventName === 'SessionStart'
  const stateDir = join(process.env.CLAUDE_PLUGIN_DATA || join(tmpdir(), 'claude-wiki-hook'), 'context')
  const stateFile = join(stateDir, sha256(sessionId) + '.json')
  const previous = await readFile(stateFile, 'utf8')
    .then((raw) => JSON.parse(raw))
    .catch(() => ({}))

  const projectRoot = typeof process.env.CLAUDE_PROJECT_DIR === 'string' ? process.env.CLAUDE_PROJECT_DIR : ''
  const eventCwd = typeof event.cwd === 'string' ? event.cwd.trim() : ''
  let fallbackCwd = ''
  try {
    fallbackCwd = process.cwd()
  } catch {
    fallbackCwd = ''
  }
  // 与需求一致：当前工作区上下文用 hook 输入的 stdin.cwd；缺失时才退到会话项目根 / 进程 cwd。
  const workspaceRoot = eventCwd || projectRoot || fallbackCwd

  let active = null
  try {
    active = await core.resolveBundleRoot(config, {})
  } catch {
    // 全局 bundle 不可用时仍注入恒定引导与工作区上下文
  }

  let text
  try {
    text = await buildHookContext({
      core,
      active,
      workspaceRoot,
      projectRoot,
      maxChars: DEFAULTS.hookMaxChars,
    })
  } catch {
    text = SECTION_TEXT
  }
  if (typeof text !== 'string' || !text.trim()) return
  if (text.length > DEFAULTS.hookMaxChars) {
    text = clipText(
      text,
      DEFAULTS.hookMaxChars,
      t(
        '…（注入上下文超限截断；用 wiki_rules / wiki_local rules 查看完整内容）',
        '…(injected context truncated due to length limit; use wiki_rules / wiki_local rules to see the full content)',
      ),
    )
  }

  const digest = sha256(text)
  if (!force && previous && previous.digest === digest) return

  const output = {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: text,
    },
  }

  // 先输出，再落去重状态：状态写失败最多下一轮重复注入，绝不会少注入。
  await writeStdout(JSON.stringify(output) + '\n')
  try {
    await mkdir(stateDir, { recursive: true })
    await writeFile(stateFile, JSON.stringify({ digest, cwd: workspaceRoot }) + '\n', 'utf8')
  } catch {
    // 状态目录不可写时仍注入；代价只是下一轮可能重复一次。
  }
}

main().catch(() => {
  // 注入是增强能力，任何错误都不阻塞当前会话。
  process.exit(0)
})
