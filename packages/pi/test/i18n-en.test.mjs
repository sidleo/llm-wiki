/**
 * pi-wiki 英文模式覆盖：固定 WIKI_LANG=en，验证插件自有文案（引导、上下文、
 * 工具描述/参数描述、工具返回与错误、提示）均为英文，用户内容原样保留。
 * node --test 每个测试文件独立进程运行，不会与中文套件互相影响。
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CJK = /[\u4e00-\u9fff]/;
// `## 门控` 是 AGENTS.md 门控节的结构标记（core 按中文字面解析），必须原样保留
const stripStructural = (s) => String(s).replaceAll("## 门控", "");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function mockPi() {
  const tools = new Map();
  const handlers = new Map();
  return {
    tools,
    handlers,
    api: {
      registerTool(def) {
        tools.set(def.name, def);
      },
      on(event, handler) {
        const list = handlers.get(event) || [];
        list.push(handler);
        handlers.set(event, list);
      },
    },
  };
}

describe("pi-wiki extension (en)", () => {
  let tmpDir;
  let registered;
  let handlers;
  let prevRegEnv;
  let prevLang;

  before(async () => {
    prevLang = process.env.WIKI_LANG;
    process.env.WIKI_LANG = "en";
    tmpDir = await mkdtemp(join(tmpdir(), "pi-wiki-en-"));
    await cp(join(__dirname, "..", "..", "..", "examples", "demo-bundle"), tmpDir, { recursive: true });
    process.env.PI_WIKI_DATA_DIR = tmpDir;
    prevRegEnv = process.env.WIKI_REGISTRY_FILE;
    process.env.WIKI_REGISTRY_FILE = join(tmpDir, "reg0.json");

    const extMod = await import(join(__dirname, "..", "extensions", "index.ts"));
    const mocked = mockPi();
    registered = mocked.tools;
    handlers = mocked.handlers;
    await extMod.default(mocked.api, {});
  });

  after(async () => {
    if (prevLang === undefined) delete process.env.WIKI_LANG;
    else process.env.WIKI_LANG = prevLang;
    delete process.env.PI_WIKI_DATA_DIR;
    if (prevRegEnv === undefined) delete process.env.WIKI_REGISTRY_FILE;
    else process.env.WIKI_REGISTRY_FILE = prevRegEnv;
    await rm(tmpDir, { recursive: true, force: true });
  });

  const tool = (name) => registered.get(name);
  const run = async (name, params, ctx = {}) => {
    const t = tool(name);
    assert.ok(t, `工具 ${name} 已注册`);
    return t.execute("id", params || {}, undefined, undefined, ctx);
  };

  test("注册 15 个工具，描述/参数描述/提示全部英文（结构标记除外）", () => {
    assert.equal(registered.size, 15);
    for (const [name, t] of registered) {
      const texts = [
        ["description", t.description],
        ["promptSnippet", t.promptSnippet],
        ...(t.promptGuidelines || []).map((g, i) => [`promptGuidelines[${i}]`, g]),
      ];
      for (const [field, text] of texts) {
        assert.equal(typeof text, "string", `${name}.${field} 应为字符串`);
        assert.ok(text.length > 0, `${name}.${field} 不应为空`);
        assert.ok(!CJK.test(stripStructural(text)), `${name}.${field} 含未翻译中文：${text}`);
      }
      for (const [pname, p] of Object.entries(t.parameters?.properties || {})) {
        if (typeof p.description === "string" && p.description) {
          assert.ok(!CJK.test(stripStructural(p.description)), `${name}.${pname} 参数描述含未翻译中文：${p.description}`);
        }
      }
    }
    assert.match(tool("wiki_list").description, /Show a directory overview/);
    assert.match(tool("wiki_search").description, /Search the llm-wiki knowledge base/);
    assert.match(tool("wiki_get").description, /Read a full concept/);
    assert.match(tool("wiki_create").description, /Add a concept/);
    assert.match(tool("wiki_update").description, /Update an existing concept/);
    assert.match(tool("wiki_validate").description, /OKF v0\.2/);
    assert.match(tool("wiki_lint").description, /health check/);
    assert.match(tool("wiki_ingest").description, /Register an external source file/);
    assert.match(tool("wiki_deprecate").description, /Directory-level deprecation/);
    assert.match(tool("wiki_rules").description, /effective rules/);
    assert.match(tool("wiki_dirs").description, /directory branches/);
    assert.match(tool("wiki_use").description, /global default/);
    assert.match(tool("wiki_help").description, /mechanics documentation/);
    assert.match(tool("wiki_sync").description, /Git remote/);
    assert.match(tool("wiki_local").description, /Read and write the Wiki/);
    assert.match(tool("wiki_list").promptGuidelines[0], /When you must query the wiki/);
    assert.match(tool("wiki_search").parameters.properties.query.description, /Keywords/);
    assert.match(tool("wiki_create").parameters.properties.type.description, /OKF type/);
    assert.match(tool("wiki_local").parameters.properties.root.description, /primary/);
  });

  test("before_agent_start 注入英文引导与上下文，用户 APPEND 正文原样保留", async () => {
    await mkdir(join(tmpDir, "metrics"), { recursive: true });
    await writeFile(join(tmpDir, "metrics", "APPEND_SYSTEM_PROMPT.md"), "# 指标规则\n\n先查 Metric 再算数。\n", "utf8");
    await writeFile(join(tmpDir, "APPEND_SYSTEM_PROMPT.md"), "# 根目录规则\n\n先看 AGENTS.md。\n", "utf8");
    const list = handlers.get("before_agent_start");
    assert.ok(list && list.length, "已注册 before_agent_start 钩子");
    const fire = (ctx = {}) => list[0]({ type: "before_agent_start", prompt: "x", systemPrompt: "BASE" }, ctx);
    const r = await fire();
    assert.match(r.systemPrompt, /^BASE/, "保留原 system prompt");
    assert.match(r.systemPrompt, /## Common knowledge base \(llm-wiki · OKF v0\.2\)/, "英文恒定引导缺失");
    assert.match(r.systemPrompt, /【Hard requirement】.*`wiki_list`/);
    assert.match(r.systemPrompt, new RegExp(`Current knowledge base: default \\(${esc(tmpDir)}\\)`), "英文当前库上下文缺失");
    assert.match(r.systemPrompt, /Available directories: .*tables/, "英文目录清单缺失");
    assert.match(r.systemPrompt, /【Knowledge base custom rules】/, "英文自定义规则标题缺失");
    assert.match(r.systemPrompt, /### \(bundle root rules\)/, "英文根规则标记缺失");
    assert.match(r.systemPrompt, /先看 AGENTS\.md。/, "根 APPEND 中文正文被改动");
    assert.match(r.systemPrompt, /### \[metrics\]/, "标明来源目录");
    assert.match(r.systemPrompt, /先查 Metric 再算数。/, "用户 APPEND 正文被改动");
    assert.doesNotMatch(r.systemPrompt, /当前知识库：|可用目录：|知识库自定义规则/, "不应残留中文标题");
  });

  test("before_agent_start 工作区上下文使用英文标签", async () => {
    const ws = await mkdtemp(join(tmpdir(), "pi-wiki-en-context-"));
    try {
      const list = handlers.get("before_agent_start");
      const r = await list[0]({ type: "before_agent_start", prompt: "x", systemPrompt: "BASE" }, { cwd: ws });
      assert.match(r.systemPrompt, new RegExp(`Current workspace Wiki.*${esc(ws)}`));
      assert.match(r.systemPrompt, /wiki_local/);
      assert.doesNotMatch(r.systemPrompt, /当前工作区/);
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  test("wiki_list 走概览且输出英文", async () => {
    const r = await run("wiki_list");
    assert.match(r.text, /Knowledge base index \(\d+ directories \/ 11 concepts\)/);
    assert.match(r.text, /【How to use】/);
    assert.match(r.text, /wiki_search/);
    assert.deepEqual(r.content, [{ type: "text", text: r.text }]);
    assert.equal(typeof r.details, "object");
  });

  test("wiki_search 空 query / 无匹配为英文提示", async () => {
    const empty = await run("wiki_search", { query: "  " });
    assert.equal(empty.text, "query must not be empty");
    const none = await run("wiki_search", { query: "qzxqzxqzx" });
    assert.match(none.text, /^No matches\./);
    assert.match(none.text, /wiki_create/);
    assert.match(none.text, /wiki_list/);
  });

  test("wiki_get 未找到 / 命中均为英文包装", async () => {
    const missing = await run("wiki_get", { id: "does/not-exist" });
    assert.match(missing.text, /^Not found: does\/not-exist\./);
    assert.match(missing.text, /wiki_create/);
    assert.deepEqual(missing.content, [{ type: "text", text: missing.text }]);
    assert.equal(typeof missing.details, "object");
    const hit = await run("wiki_get", { id: "tables/orders" });
    assert.match(hit.text, /--- backlinks \(\d+\) ---/);
    assert.match(hit.text, /--- body ---/);
    assert.doesNotMatch(hit.text, /无入链/);
  });

  test("wiki_validate 输出英文合规结论", async () => {
    const r = await run("wiki_validate");
    assert.match(r.text, /^OKF v0\.2 compliant ✓/);
  });

  test("wiki_create / wiki_update / wiki_get 英文包装，无入链提示英文", async () => {
    const c = await run("wiki_create", { path: "enprobe/no-links", type: "Table", title: "No Links Probe" });
    assert.match(c.text, /^Created enprobe\/no-links/);
    const g = await run("wiki_get", { id: "enprobe/no-links" });
    assert.match(g.text, /--- backlinks \(0\) ---/);
    assert.match(g.text, /\(no incoming links\)/);
    const u = await run("wiki_update", { id: "enprobe/no-links", description: "updated desc" });
    assert.match(u.text, /^Updated enprobe\/no-links/);
  });

  test("门控拦截提示为英文，用户 AGENTS.md 原样保留", async () => {
    await mkdir(join(tmpDir, "gate"), { recursive: true });
    const gateRules = "# Gate rules\n\n## 门控\n\n- 需 human 确认: Attested Computation\n";
    await writeFile(join(tmpDir, "gate", "AGENTS.md"), gateRules, "utf8");
    const r = await run("wiki_create", { path: "gate/needs-confirm", type: "Attested Computation", title: "p", description: "d" });
    assert.match(r.text, /This write requires user confirmation/);
    assert.match(r.text, /AGENTS\.md gate rule/);
    assert.match(r.text, /confirmed:true/);
    assert.doesNotMatch(r.text, /需用户确认/);
  });

  test("wiki_deprecate 批量停用结果为英文", async () => {
    await run("wiki_create", { path: "deprocheck/one", type: "Table", title: "Depro One" });
    const r = await run("wiki_deprecate", { path: "deprocheck" });
    assert.equal(r.text, "Deprecated 1/1 concept");
  });

  test("wiki_rules 英文标题与核心规则输出", async () => {
    const all = await run("wiki_rules", {});
    assert.match(all.text, /^\[All rules in this bundle\] /);
    assert.match(all.text, /AGENTS\.md/);
    const scoped = await run("wiki_rules", { path: "references/attesters" });
    assert.match(scoped.text, /AGENTS\.md/);
    assert.match(scoped.text, /references\/AGENTS\.md/);
    assert.doesNotMatch(scoped.text, /生效规则/);
  });

  test("wiki_ingest 英文结果且保留字段/路径", async () => {
    const srcDir = await mkdtemp(join(tmpdir(), "pi-wiki-en-src-"));
    try {
      const src = join(srcDir, "source-note.md");
      await writeFile(src, "# External\n\ncontent\n", "utf8");
      const r = await run("wiki_ingest", { source: src });
      assert.match(r.text, /^ingested → /);
      assert.match(r.text, /source concept /);
      assert.doesNotMatch(r.text, /来源概念/);
    } finally {
      await rm(srcDir, { recursive: true, force: true });
    }
  });

  test("wiki_help 英文文档", async () => {
    const r = await run("wiki_help", { topic: "gate" });
    assert.ok(r.text.length > 0);
    assert.match(r.text, /gate/i);
  });

  test("wiki_dirs / wiki_use 英文输出", async () => {
    const regFile = join(tmpDir, "reg-en.json");
    const prev = process.env.WIKI_REGISTRY_FILE;
    process.env.WIKI_REGISTRY_FILE = regFile;
    try {
      const { writeRegistry } = await import(join(__dirname, "..", "..", "..", "packages", "core", "index.mjs"));
      await writeRegistry({ bundles: { demo: tmpDir }, active: "demo" });
      const d = await run("wiki_dirs", {});
      assert.match(d.text, /\[demo\]/);
      assert.match(d.text, /← global default/);
      assert.match(d.text, /Active directory: /);
      assert.doesNotMatch(d.text, /全局默认|当前生效目录/);
      const w = await run("wiki_use", { name: "default" });
      assert.match(w.text, /set as the global default/);
      assert.doesNotMatch(w.text, /全局默认/);
    } finally {
      if (prev === undefined) delete process.env.WIKI_REGISTRY_FILE;
      else process.env.WIKI_REGISTRY_FILE = prev;
    }
  });

  test("wiki_sync 英文错误与状态包装", async () => {
    const cloneMissing = await run("wiki_sync", { action: "clone" });
    assert.equal(cloneMissing.text, "clone requires url and dir.");
    const unknown = await run("wiki_sync", { action: "bogus" });
    assert.match(unknown.text, /^Unknown action "bogus": available actions are status \| sync \| pull \| push \| init \| clone\.$/);
    const status = await run("wiki_sync", { action: "status" });
    assert.match(status.text, /^Sync status: /);
    assert.doesNotMatch(status.text, /同步状态|未配置远端|下一步/);
  });

  test("wiki_local 缺少工作区时的包装错误为英文", async () => {
    const missing = await run("wiki_local", { action: "list" }, {});
    assert.equal(missing.text, "Error: No workspace directory for the current session");
    assert.deepEqual(missing.content, [{ type: "text", text: missing.text }]);
    assert.equal(typeof missing.details, "object");
  });

  test("buildContextText 超限时给英文截断提示", async () => {
    const bigDir = join(tmpDir, "bigrules");
    await mkdir(bigDir, { recursive: true });
    await writeFile(join(bigDir, "APPEND_SYSTEM_PROMPT.md"), "x".repeat(13000), "utf8");
    try {
      const list = handlers.get("before_agent_start");
      const r = await list[0]({ type: "before_agent_start", prompt: "x", systemPrompt: "BASE" }, {});
      assert.match(r.systemPrompt, /\(context truncated at limit\)/);
      assert.doesNotMatch(r.systemPrompt, /上下文超限截断/);
    } finally {
      await rm(bigDir, { recursive: true, force: true });
    }
  });
});
