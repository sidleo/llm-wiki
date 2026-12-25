/**
 * tests/new-forms.test.mjs —— 新增形态的独立验收测试（qa-tests）。
 *
 * 覆盖：
 *   1. packages/claude / packages/opencode / packages/trae 的包结构与导出形状，
 *      packages/workbuddy 不存在实现包（只有探针）。
 *   2. Claude Code hooks：hookSpecificOutput.additionalContext JSON、9,500 字符截断、
 *      错误静默、SessionStart 重注、UserPromptSubmit 去重与规则刷新。
 *   3. Claude Code MCP 服务端：15 个工具（14 wiki_* + wiki_local）与 schema 对拍，
 *      工作区根 CLAUDE_PROJECT_DIR / 无效值不回退 cwd。
 *   4. OpenCode V2 插件：入口默认导出 Plugin.define 形状、15 工具 JSON Schema 与
 *      DSH/MCP 对拍、context hook 每步注入与规则刷新、wiki_local 按会话
 *      location.directory 定位（不落到插件实例目录）。
 *   5. Trae CLI 2.0：Codex 插件原样可用（manifest / hooks / MCP），Trae 适配层
 *      无独立插件载荷与额外 hooks；本机 traecli 隔离安装验证。
 *   6. 真实 CLI 加载检查：Claude Code `plugin validate`（隔离 HOME）、
 *      OpenCode 2.6.0 `--standalone plugin list` 日志确认本地插件入口被加载
 *      （隔离 HOME/XDG，不读写用户配置）。
 *   7. WorkBuddy 探针证据与报告范围一致：CLI 实测存在，桌面 UI 未实测，
 *      不能把 CLI 结果当 GUI 端到端验证。
 *
 * 原则：不复用开发者测试断言；只读实现包，不改源码/用户配置；所有状态写到
 * mkdtemp 临时目录并在结束后清理。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { access, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DEMO = join(ROOT, "examples", "demo-bundle");
const CLAUDE = join(ROOT, "packages", "claude");
const OPENCODE = join(ROOT, "packages", "opencode");
const TRAE = join(ROOT, "packages", "trae");
const CODEX = join(ROOT, "packages", "codex");

const WIKI_TOOLS = [
  "wiki_list",
  "wiki_search",
  "wiki_get",
  "wiki_create",
  "wiki_update",
  "wiki_validate",
  "wiki_lint",
  "wiki_ingest",
  "wiki_deprecate",
  "wiki_rules",
  "wiki_dirs",
  "wiki_use",
  "wiki_help",
  "wiki_sync",
];
const ALL_TOOLS = [...WIKI_TOOLS, "wiki_local"];
const SECTION_HEAD = "## 通用知识库（llm-wiki · OKF v0.2）";
const CLAUDE_HOOK_MAX = 9500;

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 临时目录 + demo bundle 副本；不触碰用户真实数据目录/注册表。 */
async function makeFixture(prefix) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bundle = join(root, "bundle");
  await cp(DEMO, bundle, { recursive: true });
  return {
    root,
    bundle,
    registry: join(root, "registry.json"),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

function claudeEnv(root, bundle, extra = {}) {
  const env = {
    ...process.env,
    HOME: root,
    WIKI_DATA_DIR: bundle,
    WIKI_REGISTRY_FILE: join(root, "registry.json"),
    CLAUDE_PLUGIN_DATA: join(root, "plugin-data"),
    ...extra,
  };
  delete env.WIKI_BUNDLES;
  return env;
}

function findExecutable(candidate) {
  if (!candidate) return null;
  if (candidate.includes("/")) return existsSync(candidate) ? candidate : null;
  const r = spawnSync("which", [candidate], { encoding: "utf8" });
  const hit = r.status === 0 ? r.stdout.trim().split("\n")[0] : "";
  return hit && existsSync(hit) ? hit : null;
}

// ────────────────────────────────────────────────────────────────────────────
// 包结构与导出形状
// ────────────────────────────────────────────────────────────────────────────

describe("新增形态包结构与导出形状", () => {
  test("packages/claude 是自包含的 Claude Code 插件布局", async () => {
    const pkg = await readJson(join(CLAUDE, "package.json"));
    const manifest = await readJson(join(CLAUDE, ".claude-plugin", "plugin.json"));
    const market = await readJson(join(CLAUDE, ".claude-plugin", "marketplace.json"));
    const mcp = await readJson(join(CLAUDE, ".mcp.json"));
    const hooks = await readJson(join(CLAUDE, "hooks", "hooks.json"));

    assert.equal(pkg.name, "@sidleo3/claude-wiki");
    assert.equal(pkg.type, "module");
    assert.equal(manifest.name, "llm-wiki");
    assert.equal(manifest.version, pkg.version);
    assert.equal(market.plugins[0].name, "llm-wiki");
    assert.equal(market.plugins[0].source, "./");
    for (const dir of [".claude-plugin/", ".mcp.json", "hooks/", "lib/", "server/", "skills/", "scripts/", "vendor-core/"]) {
      assert.ok(pkg.files.includes(dir), `package.json files 应包含 ${dir}`);
    }
    assert.ok(pkg.files.includes("vendor-core/"), "Claude 插件必须自包含 vendor-core");
    assert.equal(pkg.dependencies, undefined, "零运行时依赖");

    // MCP 配置用 ${CLAUDE_PLUGIN_ROOT} 指到插件自带的 stdio server
    assert.deepEqual(mcp.mcpServers.wiki.args, ["${CLAUDE_PLUGIN_ROOT}/server/wiki-mcp.mjs"]);
    assert.equal(mcp.mcpServers.wiki.command, "node");
    assert.equal(mcp.mcpServers.wiki.alwaysLoad, true);

    // hooks：exec form（command + args），${CLAUDE_PLUGIN_ROOT} 由宿主替换
    assert.deepEqual(Object.keys(hooks.hooks).sort(), ["SessionStart", "UserPromptSubmit"]);
    const startMatcher = hooks.hooks.SessionStart[0].matcher;
    for (const source of ["startup", "resume", "clear", "compact", "fork"]) {
      assert.ok(startMatcher.includes(source), `SessionStart matcher 应覆盖 ${source}`);
    }
    for (const eventName of ["SessionStart", "UserPromptSubmit"]) {
      const handler = hooks.hooks[eventName][0].hooks[0];
      assert.equal(handler.type, "command");
      assert.equal(handler.command, "node");
      assert.deepEqual(handler.args, ["${CLAUDE_PLUGIN_ROOT}/hooks/inject-context.mjs"]);
    }
    for (const rel of [
      "hooks/inject-context.mjs",
      "server/wiki-mcp.mjs",
      "skills/wiki/SKILL.md",
      "lib/claude-wiki.mjs",
      "vendor-core/index.mjs",
    ]) {
      assert.equal(await exists(join(CLAUDE, rel)), true, `缺少 ${rel}`);
    }
  });

  test("packages/opencode 默认导出 V2 插件形状（Plugin.define）", async () => {
    const pkg = await readJson(join(OPENCODE, "package.json"));
    assert.equal(pkg.name, "@sidleo3/opencode-wiki");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.main, "index.mjs");
    assert.equal(pkg.exports["."], "./index.mjs");
    assert.equal(pkg.exports["./server"], "./index.mjs");
    assert.equal(pkg.dependencies["@opencode/plugin"], "2.6.0", "依赖应精确钉在已验证的 2.6.0");
    assert.equal("@opencode-ai/plugin" in pkg.dependencies, false, "V1 SDK 与 V2 插件 API 不兼容");
    assert.match(pkg.scripts.test, /tests\/vendor-sync\.test\.mjs/, "npm test 应同时跑仓库级 vendor-sync 闸门");
    assert.equal(await exists(join(OPENCODE, "vendor-core", "index.mjs")), true);
    for (const rel of ["lib/plugin.mjs", "lib/tools.mjs", "lib/local-wiki.mjs", "lib/instructions.mjs"]) {
      assert.equal(await exists(join(OPENCODE, rel)), true, `缺少 ${rel}`);
    }

    const mod = await import(join(OPENCODE, "index.mjs"));
    assert.equal(mod.default.id, "opencode-wiki");
    assert.equal(typeof mod.default.setup, "function");
    assert.deepEqual(Object.keys(mod.default).sort(), ["id", "setup"], "V2 插件入口只暴露 { id, setup }");
    const sdkPkg = await readJson(join(OPENCODE, "node_modules", "@opencode", "plugin", "package.json"));
    assert.equal(sdkPkg.version, "2.6.0");
  });

  test("packages/trae 仅作适配层，不携带独立插件载荷；Codex 插件保持原样", async () => {
    const traePkg = await readJson(join(TRAE, "package.json"));
    assert.equal(traePkg.name, "@sidleo3/trae-wiki");
    assert.equal(traePkg.private, true);
    assert.equal(traePkg.dependencies, undefined);
    for (const rel of [".codex-plugin", ".claude-plugin", "hooks", "bin", ".mcp.json", "skills", "vendor-core"]) {
      assert.equal(await exists(join(TRAE, rel)), false, `packages/trae 不应携带独立插件产物 ${rel}（应原样复用 packages/codex）`);
    }
    const traeReadme = await readFile(join(TRAE, "README.md"), "utf8");
    assert.match(traeReadme, /仅 Trae CLI 2\.0/);
    assert.match(traeReadme, /Trae CN IDE/);
    assert.match(traeReadme, /wiki_local/);
    assert.match(traeReadme, /❌/);

    // 插件载荷始终是 packages/codex
    const manifest = await readJson(join(CODEX, ".codex-plugin", "plugin.json"));
    assert.equal(manifest.name, "codex");
    assert.equal(manifest.skills, "./skills/");
    assert.equal(manifest.mcpServers, "./.mcp.json");
    assert.equal("hooks" in manifest, false, "Trae 0.223.0 不需要（也没有）manifest hooks 字段");
    const hooks = await readJson(join(CODEX, "hooks", "hooks.json"));
    assert.deepEqual(Object.keys(hooks.hooks).sort(), ["SessionStart", "UserPromptSubmit"]);
    const commandText = hooks.hooks.SessionStart[0].hooks[0].command;
    assert.match(commandText, /\$\{PLUGIN_ROOT\}\/hooks\/inject-context\.mjs/);
    assert.equal(hooks.hooks.UserPromptSubmit[0].hooks[0].command, commandText);
    const mcp = await readJson(join(CODEX, ".mcp.json"));
    assert.deepEqual(mcp.mcpServers.wiki, { command: "node", args: ["./bin/wiki-mcp.mjs"], cwd: "." });
    assert.equal(await exists(join(CODEX, "skills", "wiki", "SKILL.md")), true);
    assert.equal(await exists(join(CODEX, "bin", "wiki-mcp.mjs")), true);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Claude Code hooks
// ────────────────────────────────────────────────────────────────────────────

const CLAUDE_HOOK = join(CLAUDE, "hooks", "inject-context.mjs");

function runClaudeHook(input, env) {
  return spawnSync(process.execPath, [CLAUDE_HOOK], {
    env,
    input,
    encoding: "utf8",
    timeout: 15000,
  });
}

function parseHookFrame(result) {
  assert.equal(result.status, 0, `hook 应 exit 0，stderr=${result.stderr}`);
  assert.equal(result.stderr, "", "hook 不应写 stderr（错误静默）");
  const lines = result.stdout.trim().split("\n").filter(Boolean);
  assert.equal(lines.length, 1, "stdout 只能输出一行 JSON");
  const frame = JSON.parse(lines[0]);
  assert.equal(frame.hookSpecificOutput.hookEventName === "SessionStart" || frame.hookSpecificOutput.hookEventName === "UserPromptSubmit", true);
  assert.equal(typeof frame.hookSpecificOutput.additionalContext, "string");
  return frame;
}

describe("Claude Code hooks（独立子进程验收）", () => {
  test("SessionStart 输出 hookSpecificOutput.additionalContext JSON，含恒定引导/当前库/APPEND/工作区", async () => {
    const fx = await makeFixture("qa-claude-hook-");
    try {
      const rootRule = "QA_CLAUDE_ROOT_RULE_8a1f";
      const tableRule = "QA_CLAUDE_TABLE_RULE_c42d";
      await writeFile(join(fx.bundle, "APPEND_SYSTEM_PROMPT.md"), `# QA 根规则\n\n${rootRule}\n`, "utf8");
      await writeFile(join(fx.bundle, "tables", "APPEND_SYSTEM_PROMPT.md"), `# QA 表规则\n\n${tableRule}\n`, "utf8");
      const ws = join(fx.root, "workspace");
      await mkdir(ws, { recursive: true });
      const env = claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws });

      const r = runClaudeHook(
        JSON.stringify({ hook_event_name: "SessionStart", session_id: "qa-session-1", source: "startup", cwd: ws }),
        env,
      );
      const frame = parseHookFrame(r);
      assert.equal(frame.hookSpecificOutput.hookEventName, "SessionStart");
      const text = frame.hookSpecificOutput.additionalContext;
      assert.ok(text.startsWith(SECTION_HEAD), "恒定引导必须在最前");
      assert.ok(text.length <= CLAUDE_HOOK_MAX, `additionalContext 长度 ${text.length} 应 ≤ ${CLAUDE_HOOK_MAX}`);
      assert.ok(text.includes(`当前知识库：default（${fx.bundle}）`));
      assert.match(text, /可用目录：.*tables/);
      assert.ok(text.includes(rootRule), "应包含 bundle 根 APPEND_SYSTEM_PROMPT.md");
      assert.ok(text.includes(tableRule), "应包含子目录 APPEND_SYSTEM_PROMPT.md");
      assert.ok(text.includes(`【当前工作区 Wiki】${join(ws, ".llm-wiki", "workspace")}`));
      assert.match(text, /wiki_local/);
      assert.match(text, /wiki_help/);
      assert.equal(text.includes("≠"), false, "cwd 与 CLAUDE_PROJECT_DIR 相同时不应出现差异提示");
    } finally {
      await fx.cleanup();
    }
  });

  test("SessionStart 每次重注；UserPromptSubmit 去重、按会话隔离、规则/cwd 变化后刷新", async () => {
    const fx = await makeFixture("qa-claude-hook-refresh-");
    try {
      const append = join(fx.bundle, "APPEND_SYSTEM_PROMPT.md");
      const RULE_V1 = "QA_RULE_V1_5e77";
      const RULE_V2 = "QA_RULE_V2_9c03";
      await writeFile(append, `# QA\n\n${RULE_V1}\n`, "utf8");
      const ws1 = join(fx.root, "ws-one");
      const ws2 = join(fx.root, "ws-two");
      await mkdir(ws1, { recursive: true });
      await mkdir(ws2, { recursive: true });
      const env = claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws1 });
      const base = { session_id: "qa-refresh-1", cwd: ws1 };

      const first = parseHookFrame(runClaudeHook(JSON.stringify({ ...base, hook_event_name: "SessionStart", source: "startup" }), env));
      assert.ok(first.hookSpecificOutput.additionalContext.includes(RULE_V1));

      const dedup = runClaudeHook(JSON.stringify({ ...base, hook_event_name: "UserPromptSubmit" }), env);
      assert.equal(dedup.status, 0, dedup.stderr);
      assert.equal(dedup.stderr, "");
      assert.equal(dedup.stdout, "", "同会话内容未变时 UserPromptSubmit 应静默去重");

      // 另一个会话有独立去重状态：相同正文也必须注入
      const otherSession = parseHookFrame(
        runClaudeHook(JSON.stringify({ ...base, session_id: "qa-refresh-2", hook_event_name: "UserPromptSubmit" }), env),
      );
      assert.equal(otherSession.hookSpecificOutput.hookEventName, "UserPromptSubmit");
      assert.ok(otherSession.hookSpecificOutput.additionalContext.includes(RULE_V1));

      // SessionStart 无视去重状态，每种 source 都重建注入
      for (const source of ["resume", "clear", "compact", "fork", "startup"]) {
        const frame = parseHookFrame(
          runClaudeHook(JSON.stringify({ ...base, hook_event_name: "SessionStart", source }), env),
        );
        assert.equal(frame.hookSpecificOutput.hookEventName, "SessionStart", source);
        assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_HEAD), source);
        assert.ok(frame.hookSpecificOutput.additionalContext.includes(RULE_V1), source);
      }

      // 规则变化 → 下一轮 UserPromptSubmit 自动重注
      await writeFile(append, `# QA\n\n${RULE_V2}\n`, "utf8");
      const refreshed = parseHookFrame(
        runClaudeHook(JSON.stringify({ ...base, hook_event_name: "UserPromptSubmit" }), env),
      );
      const refreshedText = refreshed.hookSpecificOutput.additionalContext;
      assert.ok(refreshedText.includes(RULE_V2));
      assert.equal(refreshedText.includes(RULE_V1), false, "旧规则不应残留");
      const again = runClaudeHook(JSON.stringify({ ...base, hook_event_name: "UserPromptSubmit" }), env);
      assert.equal(again.stdout, "", "刷新后无变化应继续去重");

      // cwd 变化 → 刷新当前工作区上下文，并明确提示 cwd ≠ CLAUDE_PROJECT_DIR
      const moved = parseHookFrame(
        runClaudeHook(JSON.stringify({ ...base, cwd: ws2, hook_event_name: "UserPromptSubmit" }), env),
      );
      const movedText = moved.hookSpecificOutput.additionalContext;
      assert.ok(movedText.includes(`【当前工作区 Wiki】${join(ws2, ".llm-wiki", "workspace")}`));
      assert.equal(movedText.includes(`【当前工作区 Wiki】${join(ws1, ".llm-wiki", "workspace")}`), false);
      assert.ok(movedText.includes("≠"));
      assert.ok(movedText.includes(`当前 cwd（${ws2}）`));
      assert.ok(movedText.includes(`CLAUDE_PROJECT_DIR（${ws1}）`));
      assert.match(movedText, /wiki_local 按 CLAUDE_PROJECT_DIR 定位/);
    } finally {
      await fx.cleanup();
    }
  });

  test("超大 APPEND + 超大工作区规则：additionalContext 严格 ≤ 9,500 并保留恒定引导/路径/截断提示", async () => {
    const fx = await makeFixture("qa-claude-hook-trunc-");
    try {
      await writeFile(
        join(fx.bundle, "APPEND_SYSTEM_PROMPT.md"),
        `# 超大规则\n\n${"规".repeat(14000)}\nROOT_TAIL_MUST_BE_CUT\n`,
        "utf8",
      );
      const ws = join(fx.root, "ws-huge");
      const localDir = join(ws, ".llm-wiki", "workspace");
      await mkdir(localDir, { recursive: true });
      await writeFile(
        join(localDir, "AGENTS.md"),
        `# 超大本地规则\n\n${"则".repeat(14000)}\nLOCAL_TAIL_MUST_BE_CUT\n`,
        "utf8",
      );
      const env = claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws });
      const frame = parseHookFrame(
        runClaudeHook(
          JSON.stringify({ hook_event_name: "SessionStart", session_id: "qa-trunc-1", source: "startup", cwd: ws }),
          env,
        ),
      );
      const text = frame.hookSpecificOutput.additionalContext;
      assert.ok(text.length <= CLAUDE_HOOK_MAX, `实际长度 ${text.length} 超过 ${CLAUDE_HOOK_MAX}`);
      assert.ok(text.startsWith(SECTION_HEAD), "截断时恒定引导仍完整在最前");
      assert.ok(text.includes(`当前知识库：default（${fx.bundle}）`), "当前 bundle/路径不能被截掉");
      assert.ok(text.includes(`【当前工作区 Wiki】${join(localDir)}`), "工作区上下文必须保留");
      assert.match(text, /截断/);
      assert.match(text, /wiki_rules|wiki_local rules/);
      assert.equal(text.includes("ROOT_TAIL_MUST_BE_CUT"), false);
      assert.equal(text.includes("LOCAL_TAIL_MUST_BE_CUT"), false);
    } finally {
      await fx.cleanup();
    }
  });

  test("错误静默：非法 stdin / 无关事件 / bundle 不存在 / 状态目录不可写都 exit 0 且不写 stderr", async () => {
    const fx = await makeFixture("qa-claude-hook-errors-");
    try {
      const ws = join(fx.root, "ws");
      await mkdir(ws, { recursive: true });
      const env = claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws });

      for (const input of ["{not json", "", JSON.stringify({ hook_event_name: "PreToolUse", session_id: "x", cwd: ws })]) {
        const r = runClaudeHook(input, env);
        assert.equal(r.status, 0, `input=${JSON.stringify(input).slice(0, 30)} stderr=${r.stderr}`);
        assert.equal(r.stdout, "");
        assert.equal(r.stderr, "");
      }

      // bundle 不存在：若输出，则必须是合法协议 JSON 且仍含恒定引导与工作区上下文
      const missingBundle = runClaudeHook(
        JSON.stringify({ hook_event_name: "SessionStart", session_id: "qa-missing-bundle", cwd: ws }),
        claudeEnv(fx.root, join(fx.root, "does-not-exist"), { CLAUDE_PROJECT_DIR: ws }),
      );
      assert.equal(missingBundle.status, 0, missingBundle.stderr);
      assert.equal(missingBundle.stderr, "");
      if (missingBundle.stdout.trim()) {
        const frame = parseHookFrame(missingBundle);
        assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_HEAD));
        assert.ok(frame.hookSpecificOutput.additionalContext.includes(`【当前工作区 Wiki】${join(ws, ".llm-wiki", "workspace")}`));
      }

      // CLAUDE_PLUGIN_DATA 是普通文件（状态目录不可写）：仍正常输出注入
      const bogusState = join(fx.root, "state-is-a-file");
      await writeFile(bogusState, "x", "utf8");
      const unwritable = runClaudeHook(
        JSON.stringify({ hook_event_name: "SessionStart", session_id: "qa-unwritable-state", cwd: ws }),
        claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws, CLAUDE_PLUGIN_DATA: bogusState }),
      );
      const frame = parseHookFrame(unwritable);
      assert.ok(frame.hookSpecificOutput.additionalContext.startsWith(SECTION_HEAD));
      assert.equal(await exists(join(bogusState, "context")), false);
    } finally {
      await fx.cleanup();
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Claude Code MCP 服务端（独立最小 stdio 客户端）
// ────────────────────────────────────────────────────────────────────────────

function startMcpClient(script, { env, cwd }) {
  const child = spawn(process.execPath, [script], { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map();
  const rawLines = [];
  let buffer = "";
  let stderr = "";
  let nonJsonLine = null;
  let nextId = 0;
  let exited = false;

  const exitPromise = new Promise((resolveExit) => {
    child.on("exit", (code, signal) => {
      exited = true;
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(`MCP closed early (code=${code}, signal=${signal}); stderr=${stderr}`));
      }
      pending.clear();
      resolveExit({ code, signal });
    });
  });

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      rawLines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        nonJsonLine = line;
        continue;
      }
      if (msg.jsonrpc !== "2.0") nonJsonLine = line;
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        clearTimeout(p.timer);
        pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(`${msg.error.code}: ${msg.error.message}`);
          err.code = msg.error.code;
          p.reject(err);
        } else {
          p.resolve(msg.result);
        }
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.on("error", (error) => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    pending.clear();
  });

  return {
    rawLines,
    get stderr() {
      return stderr;
    },
    get nonJsonLine() {
      return nonJsonLine;
    },
    request(method, params = {}, timeoutMs = 15000) {
      const id = ++nextId;
      return new Promise((resolveRequest, rejectRequest) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectRequest(new Error(`timeout waiting for ${method}`));
        }, timeoutMs);
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    notify(method, params = {}) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    },
    async close() {
      if (!exited) {
        try {
          child.stdin.end();
        } catch {
          // ignore
        }
        const killer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }, 3000);
        await exitPromise;
        clearTimeout(killer);
      } else {
        await exitPromise;
      }
    },
  };
}

async function initializeMcp(client) {
  const init = await client.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "qa-tests-independent", version: "1.0.0" },
  });
  client.notify("notifications/initialized");
  return init;
}

async function callMcpTool(client, name, args = {}) {
  const result = await client.request("tools/call", { name, arguments: args });
  assert.ok(Array.isArray(result.content) && result.content[0], `${name} 应返回 content 数组`);
  assert.equal(typeof result.content[0].text, "string");
  return { result, text: result.content[0].text };
}

describe("Claude Code MCP 服务端（独立 stdio 客户端）", () => {
  test("initialize/tools/list：15 个工具，14 wiki_* 与 MCP 同 schema，wiki_local 等于 core；wiki_local 写入工作区", async () => {
    const fx = await makeFixture("qa-claude-mcp-");
    try {
      const ws = join(fx.root, "workspace");
      const serverCwd = join(fx.root, "server-cwd");
      await mkdir(ws, { recursive: true });
      await mkdir(serverCwd, { recursive: true });
      const rootRule = "QA_CLAUDE_MCP_ROOT_RULE_f01e";
      await writeFile(join(fx.bundle, "APPEND_SYSTEM_PROMPT.md"), `# QA MCP 规则\n\n${rootRule}\n`, "utf8");

      const c = startMcpClient(join(CLAUDE, "server", "wiki-mcp.mjs"), {
        env: claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: ws }),
        cwd: serverCwd,
      });
      try {
        const init = await initializeMcp(c);
        assert.equal(init.protocolVersion, "2025-06-18");
        assert.equal(init.serverInfo.name, "claude-wiki");
        const pkg = await readJson(join(CLAUDE, "package.json"));
        assert.equal(init.serverInfo.version, pkg.version);
        assert.equal(typeof init.instructions, "string");
        assert.ok(init.instructions.length <= 4000, `instructions 长度 ${init.instructions.length} 应 ≤ 4000`);
        assert.ok(init.instructions.startsWith(SECTION_HEAD));
        assert.ok(init.instructions.includes(rootRule));

        const list = await c.request("tools/list");
        const names = list.tools.map((t) => t.name);
        assert.deepEqual([...names].sort(), [...ALL_TOOLS].sort());
        assert.equal(linesAreJson(c), true, "stdout 只能有 JSON-RPC 行");

        const core = await import(join(ROOT, "packages", "core", "index.mjs"));
        const { createWiki } = await import(join(ROOT, "packages", "mcp", "lib", "tools.mjs"));
        const mcpWiki = createWiki({ core, config: { dataDir: fx.bundle, dataDirs: {} } });

        const byName = new Map(list.tools.map((t) => [t.name, t]));
        for (const tool of list.tools) {
          assert.equal(typeof tool.description, "string");
          assert.ok(tool.description.length > 0, `${tool.name} 描述为空`);
          assert.equal(tool.inputSchema.type, "object", `${tool.name} schema 根应为 object`);
        }
        for (const name of WIKI_TOOLS) {
          assert.deepEqual(
            byName.get(name).inputSchema,
            mcpWiki.tools.get(name).parameters,
            `${name} 的 inputSchema 应与 MCP 形态逐字段一致`,
          );
        }
        assert.deepEqual(byName.get("wiki_local").inputSchema, core.LOCAL_WIKI_TOOL.parameters);

        // 全局工具读 demo bundle
        const listed = await callMcpTool(c, "wiki_list", {});
        assert.match(listed.text, /tables/);
        const got = await callMcpTool(c, "wiki_get", { id: "tables/customers" });
        assert.match(got.text, /Customer master profiles/);

        // wiki_local：默认空库，通过 CLAUDE_PROJECT_DIR 定位工作区并落盘
        const empty = await callMcpTool(c, "wiki_local", { action: "list" });
        assert.match(empty.text, /暂无条目/);
        const marker = "QA_CLAUDE_MCP_LOCAL_MARKER_e35b";
        const created = await callMcpTool(c, "wiki_local", {
          action: "create",
          path: "qa/note-a",
          type: "Reference",
          title: "QA note",
          body: `# QA\n\n${marker}\n`,
        });
        assert.match(created.text, /已创建 qa\/note-a/);
        const localFile = join(ws, ".llm-wiki", "workspace", "qa", "note-a.md");
        const saved = await readFile(localFile, "utf8");
        assert.match(saved, new RegExp(marker));
        assert.match(saved, /^---\ntype: Reference/m);
        assert.equal(await exists(join(serverCwd, ".llm-wiki")), false, "不应写到 MCP 服务进程 cwd");
        const fetched = await callMcpTool(c, "wiki_local", { action: "get", path: "qa/note-a" });
        assert.match(fetched.text, new RegExp(marker));
        assert.equal(await exists(join(fx.bundle, "qa")), false, "工作区 Wiki 不应污染全局 bundle");

        const unknown = await callMcpTool(c, "wiki_nope", {});
        assert.equal(unknown.result.isError, true);
        assert.match(unknown.text, /未知工具：wiki_nope/);

        assert.equal(c.nonJsonLine, null, `stdout 出现非 JSON-RPC 行：${c.nonJsonLine}`);
        assert.equal(c.stderr, "", "正常调用不应写 stderr");
      } finally {
        await c.close();
      }
    } finally {
      await fx.cleanup();
    }
  });

  test("CLAUDE_PROJECT_DIR 无效时不回退 cwd；未设置时用 MCP 进程 cwd", async () => {
    const fx = await makeFixture("qa-claude-mcp-root-");
    try {
      const wsCwd = join(fx.root, "cwd-a");
      const missing = join(fx.root, "missing-project-dir");
      await mkdir(wsCwd, { recursive: true });

      const bad = startMcpClient(join(CLAUDE, "server", "wiki-mcp.mjs"), {
        env: claudeEnv(fx.root, fx.bundle, { CLAUDE_PROJECT_DIR: missing }),
        cwd: wsCwd,
      });
      try {
        await initializeMcp(bad);
        const r = await callMcpTool(bad, "wiki_local", {
          action: "create",
          path: "should-not-exist",
          type: "Reference",
          body: "x",
        });
        assert.match(r.text, /^错误：/);
        assert.match(r.text, /CLAUDE_PROJECT_DIR/);
        assert.equal(await exists(join(wsCwd, ".llm-wiki")), false, "不得回退到 cwd");
        assert.equal(await exists(join(missing, ".llm-wiki")), false);
      } finally {
        await bad.close();
      }

      const wsCwd2 = join(fx.root, "cwd-b");
      await mkdir(wsCwd2, { recursive: true });
      const env = claudeEnv(fx.root, fx.bundle);
      delete env.CLAUDE_PROJECT_DIR;
      const fallback = startMcpClient(join(CLAUDE, "server", "wiki-mcp.mjs"), { env, cwd: wsCwd2 });
      try {
        await initializeMcp(fallback);
        const r = await callMcpTool(fallback, "wiki_local", {
          action: "create",
          path: "from-process-cwd",
          type: "Reference",
          body: "written relative to server cwd",
        });
        assert.match(r.text, /已创建 from-process-cwd/);
        const file = join(wsCwd2, ".llm-wiki", "workspace", "from-process-cwd.md");
        assert.match(await readFile(file, "utf8"), /written relative to server cwd/);
      } finally {
        await fallback.close();
      }
    } finally {
      await fx.cleanup();
    }
  });

  test("stdin 立即关闭回归：initialize + 约 39k 中文字 wiki_get 的响应完整刷出，正常退出且每行 JSON 合法", async () => {
    const fx = await makeFixture("qa-claude-mcp-eof-");
    try {
      // 合成约 3.9 万中文字符的正文，让响应体超过 stdout 管道缓冲区；尾部放唯一标记校验未被截断。
      const body = `# 正文\n\n${"中".repeat(38800)}\n\nQA_EOF_TAIL_MARKER_7d2a`;
      await mkdir(join(fx.bundle, "qa"), { recursive: true });
      await writeFile(
        join(fx.bundle, "qa", "big-cn.md"),
        `---\ntype: Reference\ntitle: 大中文正文回归\ndescription: QA EOF regression\n---\n\n${body}\n`,
        "utf8",
      );

      const child = spawn(process.execPath, [join(CLAUDE, "server", "wiki-mcp.mjs")], {
        env: claudeEnv(fx.root, fx.bundle),
        cwd: fx.root,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const outChunks = [];
      const errChunks = [];
      child.stdout.on("data", (chunk) => outChunks.push(chunk));
      child.stderr.on("data", (chunk) => errChunks.push(chunk));
      const exitPromise = new Promise((resolveExit) => {
        child.on("exit", (code, signal) => resolveExit({ code, signal }));
      });

      const payload =
        [
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "qa-eof-client", version: "1.0.0" },
            },
          },
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "wiki_get", arguments: { id: "qa/big-cn" } },
          },
        ]
          .map((msg) => JSON.stringify(msg))
          .join("\n") + "\n";
      child.stdin.write(payload);
      child.stdin.end(); // 关键：不等待任何响应，立即关闭 stdin

      let timeoutId;
      const timeout = new Promise((resolveTimeout) => {
        timeoutId = setTimeout(() => resolveTimeout({ timeout: true }), 15000);
      });
      const exit = await Promise.race([exitPromise, timeout]);
      clearTimeout(timeoutId);
      if (exit.timeout) {
        child.kill("SIGKILL");
        assert.fail("MCP 服务端在 stdin 关闭后 15s 内未退出");
      }
      assert.equal(exit.signal, null, "应自然正常退出而不是被信号终止");
      assert.equal(
        exit.code,
        0,
        `进程应 exit 0，stderr=${Buffer.concat(errChunks).toString("utf8")}`,
      );

      const rawOut = Buffer.concat(outChunks).toString("utf8");
      const rawErr = Buffer.concat(errChunks).toString("utf8");
      assert.equal(rawErr, "", "正常响应不应写 stderr");
      assert.equal(rawOut.includes("\uFFFD"), false, "响应中出现 U+FFFD，说明 UTF-8 多字节字符被截断");
      assert.ok(rawOut.endsWith("\n"), "stdout 最后一行应以换行结束");

      const lines = rawOut.split("\n").filter(Boolean);
      assert.equal(lines.length, 2, `应收到 2 行 JSON-RPC 响应，实际 ${lines.length} 行`);
      const frames = lines.map((line) => JSON.parse(line)); // 每行都必须是合法 JSON
      assert.deepEqual(
        frames.map((frame) => frame.id).sort((a, b) => a - b),
        [1, 2],
      );
      for (const frame of frames) {
        assert.equal(frame.jsonrpc, "2.0");
        assert.equal(frame.error, undefined, `不应返回 JSON-RPC error：${JSON.stringify(frame.error)}`);
      }

      const init = frames.find((frame) => frame.id === 1).result;
      assert.equal(init.serverInfo.name, "claude-wiki");

      const toolResult = frames.find((frame) => frame.id === 2).result;
      assert.ok(Array.isArray(toolResult.content) && toolResult.content[0]);
      const text = toolResult.content[0].text;
      const bodySeparator = "\n--- body ---\n";
      const bodyIndex = text.indexOf(bodySeparator);
      assert.ok(bodyIndex >= 0, "wiki_get 应返回 --- body --- 段");
      const returnedBody = text.slice(bodyIndex + bodySeparator.length);
      assert.equal(returnedBody, body, "大中文正文必须逐字完整，无截断/替换字符");
      assert.equal(returnedBody.includes("QA_EOF_TAIL_MARKER_7d2a"), true, "正文尾标记必须完整保留");
      assert.equal(returnedBody.includes("\uFFFD"), false);
      assert.ok(Buffer.byteLength(rawOut, "utf8") > 100000, "响应体应足够大以覆盖 stdout 缓冲/背压场景");
      assert.equal("中".repeat(38800).length, 38800);
    } finally {
      await fx.cleanup();
    }
  });
});

function linesAreJson(client) {
  for (const line of client.rawLines) {
    try {
      const msg = JSON.parse(line);
      if (msg.jsonrpc !== "2.0") return false;
    } catch {
      return false;
    }
  }
  return true;
}

// ────────────────────────────────────────────────────────────────────────────
// OpenCode V2 插件（mock 宿主 + 默认入口 setup）
// ────────────────────────────────────────────────────────────────────────────

function createOpencodeHost({ pluginDir, sessions = {}, options = {}, failSessionGet = false }) {
  const state = { tools: [], hooks: {}, sessionGets: [], transforms: 0 };
  const ctx = {
    app: { version: "2.6.0" },
    location: { directory: pluginDir },
    options,
    tool: {
      async transform(callback) {
        state.transforms += 1;
        callback({
          add(definition) {
            state.tools.push(definition);
          },
        });
        return { dispose: async () => {} };
      },
    },
    session: {
      async get({ sessionID }) {
        state.sessionGets.push(sessionID);
        if (failSessionGet) throw new Error("mock session service unavailable");
        const session = sessions[sessionID];
        if (!session) throw new Error(`no such session: ${sessionID}`);
        return session;
      },
      async hook(eventName, callback) {
        state.hooks[eventName] = callback;
        return { dispose: async () => {} };
      },
    },
  };
  return { ctx, state };
}

async function withIsolatedWikiEnv(root, fn) {
  const keys = ["WIKI_REGISTRY_FILE", "WIKI_DATA_DIR", "WIKI_BUNDLES"];
  const saved = {};
  for (const key of keys) saved[key] = process.env[key];
  process.env.WIKI_REGISTRY_FILE = join(root, "registry.json");
  delete process.env.WIKI_DATA_DIR;
  delete process.env.WIKI_BUNDLES;
  try {
    return await fn();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

function stripDescriptions(value) {
  if (Array.isArray(value)) return value.map(stripDescriptions);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === "description") continue;
      out[key] = stripDescriptions(val);
    }
    return out;
  }
  return value;
}

async function setupOpencodeEntry({ fx, workA, workB, failSessionGet = false, options }) {
  const mod = await import(join(OPENCODE, "index.mjs"));
  const sessions = {
    "sess-a": { id: "sess-a", location: { directory: workA } },
    "sess-b": { id: "sess-b", location: { directory: workB } },
  };
  const pluginDir = join(fx.root, "plugin-instance-dir");
  await mkdir(pluginDir, { recursive: true });
  const host = createOpencodeHost({
    pluginDir,
    sessions,
    options: options || { dataDir: fx.bundle },
    failSessionGet,
  });
  await mod.default.setup(host.ctx);
  return { ...host, pluginDir, sessions };
}

describe("OpenCode V2 插件（独立 mock 宿主）", () => {
  test("默认入口 setup 注册 15 个直连工具；14 wiki_* 与 MCP 同 schema、与 DSH 结构一致；wiki_local 等于 core", async () => {
    const fx = await makeFixture("qa-opencode-tools-");
    try {
      const workA = join(fx.root, "work-a");
      const workB = join(fx.root, "work-b");
      await mkdir(workA, { recursive: true });
      await mkdir(workB, { recursive: true });
      await withIsolatedWikiEnv(fx.root, async () => {
        const { state } = await setupOpencodeEntry({ fx, workA, workB });
        assert.equal(state.transforms, 1);
        assert.equal(typeof state.hooks.context, "function");
        assert.equal(state.tools.length, 15);
        const names = state.tools.map((t) => t.name);
        assert.equal(new Set(names).size, 15, "工具名不应重复");
        assert.deepEqual([...names].sort(), [...ALL_TOOLS].sort());

        const core = await import(join(ROOT, "packages", "core", "index.mjs"));
        const { createWiki } = await import(join(ROOT, "packages", "mcp", "lib", "tools.mjs"));
        const mcpWiki = createWiki({ core, config: { dataDir: fx.bundle, dataDirs: {} } });

        // DSH 基准工具表（mock ctx）
        const dshMod = await import(join(ROOT, "packages", "dsh", "wiki.mjs"));
        const dshTools = new Map();
        dshMod.apply(
          {
            on() {},
            tools: { register(t) { dshTools.set(t.name, t); } },
            systemPrompt: {},
            inject(_deps, cb) { return cb({ get() { return undefined; } }); },
          },
          { dataDir: fx.bundle, dataDirs: {} },
        );
        assert.equal(dshTools.size, 14);

        const byName = new Map(state.tools.map((t) => [t.name, t]));
        for (const tool of state.tools) {
          assert.equal(typeof tool.execute, "function", `${tool.name} 缺 execute`);
          assert.equal(tool.options && tool.options.codemode, false, `${tool.name} 必须 codemode:false`);
          assert.equal(tool.input.type, "object", `${tool.name} input 根应为 object`);
          assert.equal(tool.description.startsWith("【何时用】"), false, `${tool.name} 应去掉 MCP 专用触发段`);
          assert.ok(tool.description.length > 0);
        }
        for (const name of WIKI_TOOLS) {
          assert.deepEqual(byName.get(name).input, mcpWiki.tools.get(name).parameters, `${name} 应与 MCP 参数逐字段一致`);
          assert.deepEqual(
            stripDescriptions(byName.get(name).input),
            stripDescriptions(dshTools.get(name).parameters),
            `${name} 的参数结构与 DSH 不一致`,
          );
        }
        assert.deepEqual(byName.get("wiki_local").input, core.LOCAL_WIKI_TOOL.parameters);
      });
    } finally {
      await fx.cleanup();
    }
  });

  test("工具真实执行与 wiki_local：按会话 location.directory 落到 <工作区>/.llm-wiki/workspace，不落到插件实例目录", async () => {
    const fx = await makeFixture("qa-opencode-exec-");
    try {
      const workA = join(fx.root, "work-a");
      const workB = join(fx.root, "work-b");
      await mkdir(workA, { recursive: true });
      await mkdir(workB, { recursive: true });
      await withIsolatedWikiEnv(fx.root, async () => {
        const { state, pluginDir } = await setupOpencodeEntry({ fx, workA, workB });
        const byName = new Map(state.tools.map((t) => [t.name, t]));
        const exec = (name, args, sessionID) =>
          byName.get(name).execute(args, sessionID === undefined ? {} : { sessionID });

        const listed = await exec("wiki_list", {}, "sess-a");
        assert.equal(typeof listed.content, "string");
        assert.match(listed.content, /tables/);
        const got = await exec("wiki_get", { id: "tables/customers" }, "sess-a");
        assert.match(got.content, /customer_id/);
        const created = await exec("wiki_create", {
          path: "qa/oc-note",
          type: "Reference",
          title: "OpenCode note",
          body: "# QA\n\nwritten through opencode-wiki",
        }, "sess-a");
        assert.match(created.content, /已创建 qa\/oc-note/);
        const bundleFile = await readFile(join(fx.bundle, "qa", "oc-note.md"), "utf8");
        assert.match(bundleFile, /written through opencode-wiki/);
        assert.match(bundleFile, /agent:opencode-wiki\/0\.9\.2/);

        const localA = await exec("wiki_local", {
          action: "create",
          path: "qa/local-a",
          type: "Reference",
          body: "QA_OPENCODE_LOCAL_A",
        }, "sess-a");
        assert.match(localA.content, /已创建 qa\/local-a/);
        const fileA = join(workA, ".llm-wiki", "workspace", "qa", "local-a.md");
        assert.match(await readFile(fileA, "utf8"), /QA_OPENCODE_LOCAL_A/);
        assert.equal(await exists(join(workB, ".llm-wiki", "workspace", "qa", "local-a.md")), false);
        assert.equal(await exists(join(pluginDir, ".llm-wiki")), false, "绝不能写到插件实例目录");

        const localB = await exec("wiki_local", {
          action: "create",
          path: "qa/local-b",
          type: "Reference",
          body: "QA_OPENCODE_LOCAL_B",
        }, "sess-b");
        assert.match(localB.content, /已创建 qa\/local-b/);
        assert.match(await readFile(join(workB, ".llm-wiki", "workspace", "qa", "local-b.md"), "utf8"), /QA_OPENCODE_LOCAL_B/);
        assert.equal(await exists(join(workA, ".llm-wiki", "workspace", "qa", "local-b.md")), false);

        const listA = await exec("wiki_local", { action: "list" }, "sess-a");
        assert.match(listA.content, /qa\/local-a/);
        assert.equal(listA.content.includes("qa/local-b"), false);

        const noSession = await exec("wiki_local", { action: "list" }, undefined);
        assert.match(noSession.content, /^错误：/);
        assert.match(noSession.content, /sessionID/);
        const badSession = await exec("wiki_local", { action: "list" }, "sess-missing");
        assert.match(badSession.content, /^错误：/);
        assert.match(badSession.content, /会话|session/i);
        assert.equal(await exists(join(pluginDir, ".llm-wiki")), false);
      });
    } finally {
      await fx.cleanup();
    }
  });

  test("context hook 每步注入恒定引导/当前库/APPEND/当前会话工作区；规则与本地 AGENTS.md 改动下一步即生效", async () => {
    const fx = await makeFixture("qa-opencode-context-");
    try {
      const workA = join(fx.root, "work-a");
      const workB = join(fx.root, "work-b");
      await mkdir(join(workA, ".llm-wiki", "workspace"), { recursive: true });
      await mkdir(join(workB, ".llm-wiki", "workspace"), { recursive: true });
      await writeFile(join(fx.bundle, "APPEND_SYSTEM_PROMPT.md"), "# QA\n\nQA_OC_ROOT_V1_1111\n", "utf8");
      await writeFile(join(fx.bundle, "tables", "APPEND_SYSTEM_PROMPT.md"), "# QA 表\n\nQA_OC_TABLE_2222\n", "utf8");
      await writeFile(join(workA, ".llm-wiki", "workspace", "AGENTS.md"), "# 本地\n\nQA_OC_LOCAL_V1_3333\n", "utf8");

      await withIsolatedWikiEnv(fx.root, async () => {
        const { state } = await setupOpencodeEntry({ fx, workA, workB });
        const hook = state.hooks.context;
        assert.equal(typeof hook, "function");

        const ev1 = { sessionID: "sess-a", system: [] };
        await hook(ev1);
        assert.equal(ev1.system.length, 1);
        assert.equal(ev1.system[0].type, "text");
        const text1 = ev1.system[0].text;
        assert.ok(text1.startsWith(SECTION_HEAD), "恒定引导应在最前");
        assert.ok(text1.includes(`当前知识库：default（${fx.bundle}）`));
        assert.match(text1, /可用目录：/);
        assert.ok(text1.includes("QA_OC_ROOT_V1_1111"));
        assert.ok(text1.includes("QA_OC_TABLE_2222"));
        assert.ok(text1.includes(`【当前工作区 Wiki】${join(workA, ".llm-wiki", "workspace")}`));
        assert.ok(text1.includes("QA_OC_LOCAL_V1_3333"));
        assert.match(text1, /wiki_local/);

        // 每个模型步骤的新 event.system 都要重新注入，并保留宿主已有项
        const ev2 = { sessionID: "sess-a", system: [{ type: "text", text: "HOST_PROMPT_BLOCK" }] };
        await hook(ev2);
        assert.equal(ev2.system.length, 2);
        assert.equal(ev2.system[0].text, "HOST_PROMPT_BLOCK");
        assert.equal(ev2.system[1].type, "text");
        assert.ok(ev2.system[1].text.includes(SECTION_HEAD));
        assert.ok(ev2.system[1].text.includes("QA_OC_ROOT_V1_1111"));

        // 改 bundle APPEND 与工作区 AGENTS.md：下一次 hook 调用立即看到新内容
        await writeFile(join(fx.bundle, "APPEND_SYSTEM_PROMPT.md"), "# QA\n\nQA_OC_ROOT_V2_4444\n", "utf8");
        await writeFile(join(workA, ".llm-wiki", "workspace", "AGENTS.md"), "# 本地\n\nQA_OC_LOCAL_V2_5555\n", "utf8");
        const ev3 = { sessionID: "sess-a", system: [] };
        await hook(ev3);
        const text3 = ev3.system[0].text;
        assert.ok(text3.includes("QA_OC_ROOT_V2_4444"));
        assert.equal(text3.includes("QA_OC_ROOT_V1_1111"), false);
        assert.ok(text3.includes("QA_OC_LOCAL_V2_5555"));
        assert.equal(text3.includes("QA_OC_LOCAL_V1_3333"), false);

        // 另一个会话按自己的 location.directory 生成工作区上下文
        const ev4 = { sessionID: "sess-b", system: [] };
        await hook(ev4);
        const text4 = ev4.system[0].text;
        assert.ok(text4.includes(`【当前工作区 Wiki】${join(workB, ".llm-wiki", "workspace")}`));
        assert.equal(text4.includes(`【当前工作区 Wiki】${join(workA, ".llm-wiki", "workspace")}`), false);

        // 会话查询失败 / 非法事件：不抛错，仍注入恒定层与全局 bundle
        const failing = await setupOpencodeEntry({ fx, workA, workB, failSessionGet: true });
        const ev5 = { sessionID: "sess-a", system: [] };
        await assert.doesNotReject(() => failing.state.hooks.context(ev5));
        assert.equal(ev5.system.length, 1);
        assert.ok(ev5.system[0].text.startsWith(SECTION_HEAD));
        assert.ok(ev5.system[0].text.includes(`当前知识库：default（${fx.bundle}）`));
        await assert.doesNotReject(() => failing.state.hooks.context(null));
        await assert.doesNotReject(() => failing.state.hooks.context({ sessionID: "sess-a" }));
      });
    } finally {
      await fx.cleanup();
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Trae CLI 2.0 兼容（静态 + 真实 CLI 隔离安装）
// ────────────────────────────────────────────────────────────────────────────

const TRAECLI = findExecutable(process.env.TRAECLI_BIN || "traecli");

describe("Trae CLI 2.0 兼容验收", () => {
  test("Codex 插件原样可用：MCP --check 暴露 14 工具且无 wiki_local", async () => {
    const fx = await makeFixture("qa-trae-codex-");
    try {
      const r = spawnSync(process.execPath, [join(CODEX, "bin", "wiki-mcp.mjs"), "--check"], {
        env: claudeEnv(fx.root, fx.bundle),
        encoding: "utf8",
        timeout: 20000,
      });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /--- tools（14）---/);
      assert.match(r.stdout, /wiki_list/);
      assert.match(r.stdout, /wiki_sync/);
      assert.equal(r.stdout.includes("wiki_local"), false, "Trae 通过 Codex 插件不提供 wiki_local");
      assert.match(r.stdout, new RegExp(fx.bundle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    } finally {
      await fx.cleanup();
    }
  });

  test("本机 traecli 隔离 TRAE_HOME：validate 接受未修改的 packages/codex，隔离安装得到 1 skill / 1 MCP / 2 hooks", { skip: TRAECLI ? false : "traecli 不在 PATH" }, async () => {
    const base = existsSync("/tmp") ? "/tmp" : tmpdir();
    const root = await mkdtemp(join(base, "qa-trae-"));
    try {
      const src = join(root, "plugin-src");
      await cp(CODEX, src, { recursive: true });
      const traeHome = join(root, "trae-home");
      await mkdir(traeHome, { recursive: true });
      const env = {
        ...process.env,
        TRAE_HOME: traeHome,
        TRAECLI_HOME: join(traeHome, "cli"),
      };
      const run = (args) => spawnSync(TRAECLI, args, { env, encoding: "utf8", timeout: 120000 });

      const pathValidate = run(["plugin", "validate", "--path", CODEX]);
      assert.equal(pathValidate.status, 0, pathValidate.stderr);
      assert.match(pathValidate.stdout, /✓ codex/);
      assert.match(pathValidate.stdout, /provides: 1 skill, MCP server config/);

      const install = run(["plugin", "install", src, "--name", "llm-wiki-qa", "--yes"]);
      assert.equal(install.status, 0, `${install.stdout}\n${install.stderr}`);
      assert.match(install.stdout, /Installed native plugin `llm-wiki-qa` as `llm-wiki-qa@local`/);
      assert.match(install.stdout, /Installed plugin root: .*plugins\/cache\/local\/llm-wiki-qa\//);

      const installed = run(["plugin", "validate", "llm-wiki-qa"]);
      assert.equal(installed.status, 0, installed.stderr);
      assert.match(installed.stdout, /provides: 1 skill, 1 MCP server, 2 hooks/);
      const hookLines = installed.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("· "));
      assert.deepEqual(hookLines, ["· SessionStart", "· UserPromptSubmit"], "只应有 Codex 插件自带的 2 个 hooks，无额外单独安装");

      const list = run(["plugin", "list"]);
      assert.equal(list.status, 0, list.stderr);
      assert.match(list.stdout, /llm-wiki-qa/);
      assert.match(list.stdout, /id: llm-wiki-qa@local/);

      const mcp = run(["mcp", "list"]);
      assert.equal(mcp.status, 0, mcp.stderr);
      const wikiLine = mcp.stdout.split("\n").find((line) => /^wiki\s+/.test(line));
      assert.ok(wikiLine, `mcp list 应包含 wiki 服务：${mcp.stdout}`);
      assert.match(wikiLine, /wiki-mcp\.mjs/);
      assert.match(wikiLine, /enabled/);
      assert.ok(wikiLine.includes(traeHome), "MCP cwd 应在临时 TRAE_HOME 的插件缓存内");

      const toml = await readFile(join(traeHome, "traecli.toml"), "utf8");
      assert.match(toml, /\[plugins\."llm-wiki-qa@local"\]\s*\nenabled = true/);
      const hookStateEntries = toml.match(/\[hooks\.state\."llm-wiki-qa@local:hooks\/hooks\.json:/g) || [];
      assert.equal(hookStateEntries.length, 2, "traecli.toml 只记录来自 hooks/hooks.json 的两条 hook 信任项");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// WorkBuddy 探针证据与结论范围
// ────────────────────────────────────────────────────────────────────────────

describe("WorkBuddy 结论范围（探针证据，不是端到端桌面验证）", () => {
  test("没有 packages/workbuddy 实现；探针报告与证据一致，明确桌面 UI 未实测", async () => {
    assert.equal(existsSync(join(ROOT, "packages", "workbuddy")), false, "WorkBuddy 只有探针，不应有实现包");

    const reportPath = join(ROOT, "docs", "probes", "workbuddy-hook-probe-2026-12-17.md");
    const evidencePath = join(ROOT, "docs", "probes", "workbuddy-hook-probe-evidence-2026-12-17.json");
    const report = await readFile(reportPath, "utf8");
    const evidence = await readJson(evidencePath);

    assert.equal(evidence.workBuddy.appVersion, "5.13.1");
    assert.equal(evidence.workBuddy.cliVersion, "2.185.0");
    assert.match(evidence.plugin.manifestFormat, /no top-level hooks field/);
    assert.deepEqual([...evidence.plugin.hookEvents].sort(), ["SessionStart", "UserPromptSubmit"]);

    // 探针源码：Agent Plugins 清单没有 hooks 字段，运行时从插件根 hooks/hooks.json 发现
    const probeDir = join(ROOT, "docs", "probes", "workbuddy-hook-probe");
    const manifest = await readJson(join(probeDir, ".codebuddy-plugin", "plugin.json"));
    assert.equal(manifest.name, "llm-wiki-hook-probe");
    assert.equal("hooks" in manifest, false);
    const probeHooks = await readJson(join(probeDir, "hooks", "hooks.json"));
    assert.deepEqual(Object.keys(probeHooks.hooks).sort(), ["SessionStart", "UserPromptSubmit"]);
    assert.equal(await exists(join(probeDir, "hooks", "run.mjs")), true);

    // CLI 运行时证据：exit 0；两个事件都记录了 hook 调用
    assert.equal(evidence.cliRun.exitCode, 0);
    const markerEvents = evidence.cliRun.markers.map((m) => m.event);
    assert.ok(markerEvents.includes("SessionStart"));
    assert.ok(markerEvents.includes("UserPromptSubmit"));
    assert.ok(evidence.cliRun.markers.every((m) => m.pluginRoot.endsWith("llm-wiki-hook-probe/0.0.1")));

    // 注入发生在 user message 的 system-reminder（不是 system prompt、不是 GUI 证据）
    const req = evidence.cliRun.capturedModelRequest;
    assert.equal(req.messageCount, 2);
    assert.equal(req.messages[0].role, "system");
    assert.equal(req.messages[1].role, "user");
    assert.deepEqual(req.tokenLocations.sessionStart, [1]);
    assert.deepEqual(req.tokenLocations.userPromptSubmit, [1]);
    assert.equal(req.hookBlocks.length, 2);
    for (const block of req.hookBlocks) {
      assert.equal(block.messageIndex, 1);
      assert.equal(block.role, "user");
      assert.match(block.text, /<system-reminder data-role="hook">/);
    }
    assert.ok(req.hookBlocks.some((b) => b.text.includes("LLM_WIKI_HOOK_PROBE_SESSIONSTART_20261217")));
    assert.ok(req.hookBlocks.some((b) => b.text.includes("LLM_WIKI_HOOK_PROBE_USERPROMPT_20261217")));

    // 桌面窗口会话未产生证据
    assert.equal(evidence.desktopAttempt.launched, true);
    assert.equal(evidence.desktopAttempt.appWindowVisible, true);
    assert.equal(evidence.desktopAttempt.messageSent, false);
    assert.match(evidence.desktopAttempt.desktopSessionHookEvidence, /^none/);

    // 报告结论必须与证据范围一致，不把 CLI 证据写成桌面端到端验证
    assert.match(report, /WorkBuddy 5\.13\.1/);
    assert.match(report, /CLI 运行时/);
    assert.match(report, /桌面 UI 会话级确认待补/);
    assert.match(report, /桌面窗口发起的会话未实测/);
    assert.match(report, /不能把[^\n]*桌面 UI 端到端注入[^\n]*写成已验证/);
    assert.match(report, /桌面会话实测前[^\n]*不应宣称[^\n]*端到端可用/);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// 真实 CLI 加载检查（隔离环境）
// ────────────────────────────────────────────────────────────────────────────

const CLAUDE_BIN = findExecutable(process.env.CLAUDE_BIN || "claude");
const OPENCODE_BIN = findExecutable(process.env.OPENCODE_CLI_BIN || "/Applications/OpenCode.app/Contents/Resources/opencode-cli");

describe("真实 CLI 加载检查（隔离 HOME，不改用户配置）", () => {
  test("Claude Code 2.1.326 `plugin validate` 识别插件清单：2 hooks / 1 MCP server / 1 skill", { skip: CLAUDE_BIN ? false : "claude 不在 PATH" }, async () => {
    const root = await mkdtemp(join(tmpdir(), "qa-claude-cli-"));
    try {
      const env = {
        ...process.env,
        HOME: root,
        CLAUDE_CONFIG_DIR: join(root, ".claude"),
      };
      const r = spawnSync(
        CLAUDE_BIN,
        ["plugin", "validate", join(CLAUDE, ".claude-plugin", "plugin.json"), "--json"],
        { env, encoding: "utf8", timeout: 60000 },
      );
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
      const report = JSON.parse(r.stdout);
      assert.equal(report.success, true);
      assert.deepEqual(report.manifest.errors, []);
      assert.deepEqual(report.manifest.warnings, []);
      const events = report.provides.hooks.map((h) => h.event).sort();
      assert.deepEqual(events, ["SessionStart", "UserPromptSubmit"]);
      assert.equal(report.provides.mcpServers.length, 1);
      assert.equal(report.provides.mcpServers[0].name, "wiki");
      assert.equal(report.provides.mcpServers[0].target, "node");
      assert.ok(report.provides.mcpServers[0].args.some((a) => a.endsWith("/server/wiki-mcp.mjs")));
      assert.ok(report.provides.skills.includes("llm-wiki:wiki"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("OpenCode 2.6.0 CLI 在隔离 HOME/XDG 下实际加载本地插件入口（日志确认）", { skip: OPENCODE_BIN ? false : "opencode CLI 不存在" }, async () => {
    const fx = await makeFixture("qa-opencode-cli-");
    try {
      const configDir = join(fx.root, "config", "opencode");
      await mkdir(configDir, { recursive: true });
      await writeFile(
        join(configDir, "opencode.jsonc"),
        JSON.stringify({ plugins: [{ package: OPENCODE, options: { dataDir: fx.bundle } }] }, null, 2),
        "utf8",
      );
      const env = {
        ...process.env,
        HOME: fx.root,
        XDG_CONFIG_HOME: join(fx.root, "config"),
        XDG_DATA_HOME: join(fx.root, "data"),
        XDG_CACHE_HOME: join(fx.root, "cache"),
        WIKI_REGISTRY_FILE: join(fx.root, "registry.json"),
      };
      delete env.WIKI_BUNDLES;
      delete env.WIKI_DATA_DIR;
      const r = spawnSync(
        OPENCODE_BIN,
        ["--standalone", "--print-logs", "--log-level", "debug", "plugin", "list"],
        { env, cwd: fx.root, encoding: "utf8", timeout: 60000 },
      );
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);

      const logPath = join(fx.root, "data", "opencode", "log", "opencode.log");
      let log = "";
      for (let i = 0; i < 20; i += 1) {
        try {
          log = await readFile(logPath, "utf8");
        } catch {
          log = "";
        }
        if (log.includes("loading plugin")) break;
        await sleep(50);
      }
      assert.ok(log.length > 0, `未找到 OpenCode 日志 ${logPath}（输出：${r.stdout}${r.stderr}）`);
      assert.match(log, /loading plugin/);
      assert.match(log, /entrypoint=file:\/\/.*packages\/opencode\/index\.mjs/);
      assert.equal(/level=ERROR/.test(log), false, `OpenCode 加载插件时出现 ERROR：\n${log.slice(-2000)}`);
    } finally {
      await fx.cleanup();
    }
  });
});
