#!/usr/bin/env node
import { loadCore } from '../lib/core.mjs'
import { DEFAULTS, MCP_VERSION, PRODUCER } from '../lib/config.mjs'
import { resolveProjectWiki } from '../lib/project-wiki.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

async function main() {
  // The Codex shell provides the current session ID. The caller supplies only
  // wiki actions, so an unassigned chat cannot select a different project.
  const project = await resolveProjectWiki(process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID)
  if (!project) {
    throw new Error(t(
      '当前 ChatGPT Work / Codex 会话没有可用的项目主目录',
      'The current ChatGPT Work / Codex session has no available project root directory',
    ))
  }
  const input = process.argv[2]
  let text = input || ''
  if (!input) {
    for await (const chunk of process.stdin) text += chunk
  }
  const args = JSON.parse(text)
  const core = await loadCore()
  const result = await core.runLocalWiki(project.paths, args, { projectId: project.id, producer: PRODUCER, version: MCP_VERSION })
  process.stdout.write(core.truncateByLine(result, DEFAULTS.maxGetChars) + '\n')
}

main().catch((error) => {
  process.stderr.write(t('错误：', 'Error: ') + `${error.message}\n`)
  process.exitCode = 1
})
