#!/usr/bin/env node
/**
 * inject-context.mjs —— 把当前 bundle、目录清单与 APPEND_SYSTEM_PROMPT.md 规则
 * 作为 developer context 注入 Codex。
 *
 * 行为对齐 DSH 的会话层 runtime context：
 * - SessionStart：注入一次当前快照（包括 compact 后重建上下文）；
 * - UserPromptSubmit：内容未变不重复注入，规则改动后下一轮自动刷新；
 * - 状态按 session_id 存入 PLUGIN_DATA，避免每轮重复塞同一段文本；
 * - 任何错误都静默退出，工具仍可经 wiki_rules 获取规则，不阻塞用户发送。
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildConfig, DEFAULTS } from '../lib/config.mjs'
import { loadCore } from '../lib/core.mjs'
import { buildInstructions } from '../lib/instructions.mjs'
import { projectWikiCommand, resolveProjectWiki } from '../lib/project-wiki.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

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

async function main() {
  const event = await readStdin()
  const config = buildConfig({ argv: [], env: process.env })
  const core = await loadCore()
  const eventName = String(event.hook_event_name || '')
  const sessionId = String(event.session_id || 'default')
  const force = eventName === 'SessionStart'
  const stateDir = join(process.env.PLUGIN_DATA || join(tmpdir(), 'codex-wiki-hook'), 'context')
  const stateFile = join(stateDir, sha256(sessionId) + '.json')
  const previous = await readFile(stateFile, 'utf8').then(JSON.parse).catch(() => ({}))

  const project = await resolveProjectWiki(event.session_id)
  const sections = []
  if (project) {
    const commands = t(
      `命令 \`${projectWikiCommand()}\`。参数是一个 JSON 对象。search 用 query；get、rules、create、update 用相对 path；create 另需 type 与 Markdown body；多目录时可用 root 指定目标库（取上下文列出的目录，写入默认主库）。长正文可经标准输入传 JSON`,
      `Command: \`${projectWikiCommand()}\`. The argument is a JSON object. search takes query; get, rules, create, update take a relative path; create also requires type and Markdown body; with multiple directories, pass root to choose the target wiki (use a directory listed in the context; writes go to the primary wiki by default). Long bodies can be passed as JSON via stdin`,
    )
    sections.push(await core.buildLocalWikiContext(
      project.paths,
      { projectId: project.id, label: t('当前项目', 'Current Project'), commands },
    ))
  }

  try {
    const active = await core.resolveBundleRoot(config, {})
    sections.push(await buildInstructions({ core, active, maxChars: DEFAULTS.maxContextChars }))
  } catch {
    // 全局 bundle 不可用时仍保留项目 Wiki 的上下文。
  }
  const text = sections.join('\n\n')
  const deactivated = previous.project && !project
  if (!text.trim() && !deactivated) return
  const digest = sha256(text)
  if (!force && !deactivated && previous.digest === digest) return

  try {
    await mkdir(stateDir, { recursive: true })
    await writeFile(stateFile, JSON.stringify({ digest, project: Boolean(project) }) + '\n', 'utf8')
  } catch {
    // 状态目录不可写时仍注入；代价是可能少一次去重，而不是丢失规则。
  }

  const output = {
    hookSpecificOutput: {
      hookEventName: eventName === 'SessionStart' ? 'SessionStart' : 'UserPromptSubmit',
      additionalContext: deactivated
        ? [t('当前会话的项目 Wiki 已停用。', 'The project Wiki for this session has been deactivated.'), text].filter(Boolean).join('\n\n')
        : text,
    },
  }
  process.stdout.write(JSON.stringify(output) + '\n')
}

main().catch(() => {
  // 注入是增强能力，失败不阻塞当前 prompt。
  process.exit(0)
})
