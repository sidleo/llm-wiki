#!/usr/bin/env node
// Test-only instrumentation: record the raw hook invocation and emit a recognizable additionalContext.
import { appendFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
const LOG = process.env.TRAE_PROBE_LOG || '/tmp/trae-probe/hook-events.log'
let raw = ''
try { raw = readFileSync(0, 'utf8') } catch {}
let event = {}
try { event = JSON.parse(raw || '{}') } catch {}
const envKeys = ['PLUGIN_ROOT', 'PLUGIN_DATA', 'TRAE_PLUGIN_ROOT', 'TRAE_PLUGIN_DATA', 'CLAUDE_PLUGIN_ROOT', 'CODEX_HOME', 'TRAE_HOME', 'TRAECLI_HOME', 'PWD']
const env = Object.fromEntries(envKeys.map(k => [k, process.env[k] ?? null]))
const record = {
  at: new Date().toISOString(),
  argv: process.argv.slice(2),
  env,
  eventKeys: Object.keys(event),
  hook_event_name: event.hook_event_name ?? null,
  session_id: event.session_id ?? null,
  cwd: event.cwd ?? null,
  source: event.source ?? null,
  prompt: event.prompt ?? null,
  rawLen: raw.length,
}
appendFileSync(LOG, JSON.stringify(record) + '\n')
const eventName = event.hook_event_name === 'SessionStart' ? 'SessionStart' : (event.hook_event_name === 'UserPromptSubmit' ? 'UserPromptSubmit' : null)
if (eventName) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: `LLM_WIKI_TRAE_PROBE: ${eventName} executed by Trae CLI (session ${event.session_id ?? 'unknown'}, cwd ${event.cwd ?? 'unknown'}).`,
    },
  }) + '\n')
}
