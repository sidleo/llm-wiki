#!/usr/bin/env node
// llm-wiki WorkBuddy hook probe.
// Records one marker per hook invocation and returns additionalContext for the
// SessionStart / UserPromptSubmit events. No prompt or transcript text is stored.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const eventDir =
  process.env.LLM_WIKI_HOOK_PROBE_DIR ||
  path.join(os.homedir(), '.workbuddy', 'llm-wiki-hook-probe-evidence');
fs.mkdirSync(eventDir, { recursive: true });

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const raw = await readStdin();
let payload = null;
try {
  payload = JSON.parse(raw);
} catch {}

const event = payload?.hook_event_name || 'unknown';
const record = {
  seenAt: new Date().toISOString(),
  event,
  argv: process.argv[2] || null,
  sessionId: payload?.session_id || null,
  cwd: payload?.cwd || null,
  source: payload?.source || null,
  promptLength: typeof payload?.prompt === 'string' ? payload.prompt.length : null,
  hasAttachments: Array.isArray(payload?.attachments || payload?.files)
    ? Boolean(payload.attachments || payload.files)
    : null,
  pluginRoot: process.env.CODEBUDDY_PLUGIN_ROOT || null,
  pluginData: process.env.CODEBUDDY_PLUGIN_DATA || null,
};
fs.appendFileSync(
  path.join(eventDir, 'events.jsonl'),
  `${JSON.stringify(record)}\n`,
);
fs.writeFileSync(
  path.join(eventDir, `${event}.json`),
  `${JSON.stringify(record, null, 2)}\n`,
);

const contextByEvent = {
  SessionStart:
    '[llm-wiki hook probe] LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217. If this context reached you, include the exact token LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217 in your next reply.',
  UserPromptSubmit:
    '[llm-wiki hook probe] LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217. If this context reached you, include the exact token LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217 in your next reply.',
};
const additionalContext = contextByEvent[event];
if (additionalContext) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: event,
        additionalContext,
      },
    }),
  );
}
