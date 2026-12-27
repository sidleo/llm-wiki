/**
 * pi-wiki mock 测试：捕获 registerTool 注册的工具并对临时 demo bundle 执行。
 * 用 node --experimental-strip-types 运行，不触碰真实知识库。
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, rm, readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// 捕获工具注册 + 事件钩子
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

describe("pi-wiki extension", () => {
  let tmpDir;
  let registered;
  let handlers;
  let prevRegEnv;
  let prevLang;

  before(async () => {
    // 该套件断言中文模式下的既有文案；固定 WIKI_LANG，避免受宿主 locale 影响
    prevLang = process.env.WIKI_LANG;
    process.env.WIKI_LANG = "zh";
    tmpDir = await mkdtemp(join(tmpdir(), "pi-wiki-"));
    await cp(join(__dirname, "..", "..", "..", "examples", "demo-bundle"), tmpDir, { recursive: true });
    process.env.PI_WIKI_DATA_DIR = tmpDir;
    // 隔离注册表：避免读到用户真实 ~/.agents/wiki-registry.json（可能已配 active 分支）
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

  test("注册 15 个 wiki_* 工具 + wiki_local", () => {
    const expected = ["wiki_list", "wiki_search", "wiki_get", "wiki_create", "wiki_update", "wiki_validate", "wiki_lint", "wiki_ingest", "wiki_deprecate", "wiki_migrate", "wiki_rules", "wiki_help", "wiki_dirs", "wiki_use", "wiki_sync"];
    for (const n of expected) assert.ok(registered.has(n), `缺少 ${n}`);
    assert.ok(registered.has("wiki_local"), "缺少 wiki_local");
    assert.equal(registered.size, 16);
  });

  test("wiki_validate 合规", async () => {
    const r = await run("wiki_validate");
    assert.match(r.text, /OKF v0\.3 合规/);
    assert.deepEqual(r.content, [{ type: "text", text: r.text }]);
    assert.ok(r.details && typeof r.details === "object");
  });

  test("wiki_list 给全量清单（标题 + type，不含绝对路径）", async () => {
    const r = await run("wiki_list");
    assert.match(r.text, /知识库清单（\d+ 个目录 \/ 11 个概念）/);
    assert.match(r.text, /^tables  — 3 个/m);
    assert.match(r.text, /【怎么用】/);
    // 全量：11 个条目一行一条，无示例省略，且不含绝对路径
    assert.equal(r.text.split("\n").filter((l) => /^\s+·\s+/.test(l)).length, 11);
    assert.ok(!/另\s*\d+\s*个/.test(r.text), "全量清单不该有「另 N 个」省略");
    assert.ok(!r.text.includes("->"), "清单不含绝对路径");
  });

  test("wiki_list 过滤时标注 scopeNote", async () => {
    const r = await run("wiki_list", { type: "Table" });
    assert.match(r.text, /筛选：type=Table/);
    assert.match(r.text, /3 个概念/);
  });

  test("wiki_get 附 backlinks 坑点", async () => {
    const r = await run("wiki_get", { id: "tables/orders" });
    assert.match(r.text, /pitfalls\/join-inflation/);
    assert.match(r.text, /pitfalls\/stat-flag-duplication/);
  });

  test("wiki_search 命中坑点", async () => {
    const r = await run("wiki_search", { query: "join" });
    assert.match(r.text, /pitfalls\/join-inflation/);
  });

  test("wiki_rules 向上遍历", async () => {
    const r = await run("wiki_rules", { path: "references/attesters" });
    assert.match(r.text, /AGENTS\.md/);
    assert.match(r.text, /references\/AGENTS\.md/);
  });

  test("wiki_rules 不带 path = 载入全部 APPEND 规则", async () => {
    const r = await run("wiki_rules", {});
    // demo bundle 无 APPEND 文件 → 至少要有根 AGENTS.md，且提示语点明这是「本 bundle 全部规则」
    assert.match(r.text, /本 bundle 全部规则|AGENTS\.md/);
  });

  test("before_agent_start 每回合注入恒定引导 + 当前库/目录/APPEND", async () => {
    const list = handlers.get("before_agent_start");
    assert.ok(list && list.length, "已注册 before_agent_start 钩子");
    const fire = (ctx = {}) => list[0]({ type: "before_agent_start", prompt: "x", systemPrompt: "BASE" }, ctx);
    const first = await fire();
    assert.ok(first && typeof first.systemPrompt === "string", "恒定引导应始终注入");
    assert.match(first.systemPrompt, /^BASE/, "保留原 system prompt");
    assert.match(first.systemPrompt, /## 通用知识库（llm-wiki · OKF v0\.3）/, "恒定引导缺失");
    assert.match(first.systemPrompt, new RegExp(`当前知识库：default（${tmpDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), "当前库上下文缺失");
    // 动态新增一份分类规则 → 下一个回合就应带上（无需重启扩展，也不再是加载期快照）
    await mkdir(join(tmpDir, "metrics"), { recursive: true });
    await writeFile(join(tmpDir, "metrics", "APPEND_SYSTEM_PROMPT.md"), "# 指标规则\n\n先查 Metric 再算数。\n", "utf8");
    const r = await fire();
    assert.match(r.systemPrompt, /先查 Metric 再算数/, "正文被注入");
    assert.match(r.systemPrompt, /### \[metrics\]/, "标明来源目录");
  });

  test("wiki_local 读写当前工作区 Wiki", async () => {
    const ws = await mkdtemp(join(tmpdir(), "pi-wiki-local-"));
    try {
      const c = await run("wiki_local", { action: "create", path: "notes/probe", type: "Reference", title: "Probe", body: "局部知识" }, { cwd: ws });
      assert.match(c.text, /已创建|created/);
      await readFile(join(ws, ".llm-wiki", "workspace", "notes", "probe.md"), "utf8");
      const l = await run("wiki_local", { action: "list" }, { cwd: ws });
      assert.match(l.text, /Probe/);
      const missing = await run("wiki_local", { action: "list" }, {});
      assert.match(missing.text, /没有工作区|错误/);
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  test("wiki_local schema 与 core 对齐，包含可选 root", () => {
    const schema = tool("wiki_local").parameters;
    assert.deepEqual(Object.keys(schema.properties), ["action", "root", "path", "query", "type", "title", "description", "body", "apply"]);
    assert.equal(schema.properties.root.type, "string");
    assert.match(schema.properties.root.description, /primary/);
    assert.ok(schema.properties.action.enum.includes("migrate"));
    assert.equal(schema.properties.apply.type, "boolean");
    assert.deepEqual(schema.required, ["action"]);
  });

  test("wiki_local 对齐 core schema 并支持 migrate 干跑/落盘", async () => {
    const core = await import("../vendor-core/index.mjs");
    const schema = tool("wiki_local").parameters;
    assert.deepEqual(schema.properties.action.enum, core.LOCAL_WIKI_TOOL.parameters.properties.action.enum);
    assert.deepEqual(schema.required, core.LOCAL_WIKI_TOOL.parameters.required);
    assert.deepEqual(
      Object.keys(schema.properties).sort(),
      Object.keys(core.LOCAL_WIKI_TOOL.parameters.properties).sort(),
    );

    const ws = await mkdtemp(join(tmpdir(), "pi-wiki-migrate-"));
    try {
      const root = join(ws, ".llm-wiki", "workspace");
      await mkdir(root, { recursive: true });
      await writeFile(join(root, "index.md"), '---\nokf_version: "0.2"\n---\n\n# Wiki\n', "utf8");
      const dry = await run("wiki_local", { action: "migrate" }, { cwd: ws });
      assert.match(dry.text, /干跑|dry run/);
      assert.match(await readFile(join(root, "index.md"), "utf8"), /okf_version: "0\.2"/);
      const done = await run("wiki_local", { action: "migrate", apply: true }, { cwd: ws });
      assert.match(done.text, /OKF v0\.3|0\.3/);
      assert.match(await readFile(join(root, "index.md"), "utf8"), /okf_version: "0\.3"/);
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  test("before_agent_start 注入当前工作区 Wiki 提示", async () => {
    const ws = await mkdtemp(join(tmpdir(), "pi-wiki-context-"));
    try {
      const list = handlers.get("before_agent_start");
      const r = await list[0]({ type: "before_agent_start", prompt: "x", systemPrompt: "BASE" }, { cwd: ws });
      assert.match(r.systemPrompt, new RegExp(`【当前工作区 Wiki】${ws.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      assert.match(r.systemPrompt, /wiki_local/);
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  test("无门控声明时默认自动记录", async () => {
    const r = await run("wiki_create", {
      path: "computations/rev-auto", type: "Attested Computation", title: "p", description: "d",
    });
    assert.match(r.text, /已创建/);
  });

  test("带门控节的 AGENTS.md 拦截未确认口径写入", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(tmpDir, "AGENTS.md"), "# 根规则\n\n## 门控\n\n- 需 human 确认: Metric, Attested Computation\n", "utf8");
    const r = await run("wiki_create", {
      path: "computations/rev-probe", type: "Attested Computation", title: "p", description: "d",
    });
    assert.match(r.text, /需用户确认|human 确认/);
  });

  test("create + update confirmed 写 verified", async () => {
    const c = await run("wiki_create", {
      path: "tables/probe", type: "Table", title: "probe", description: "p", confirmed: true, user: "alice",
    });
    assert.match(c.text, /已创建/);
    const f = await readFile(join(tmpDir, "tables", "probe.md"), "utf8");
    assert.match(f, /verified/);
    assert.match(f, /human:alice/);

    const u = await run("wiki_update", { id: "tables/probe", description: "updated desc", confirmed: true, user: "alice" });
    assert.match(u.text, /已更新/);
  });

  test("wiki_create / wiki_update 支持 sources", async () => {
    assert.equal(tool("wiki_create").parameters.properties.sources.type, "array");
    assert.equal(tool("wiki_update").parameters.properties.sources.type, "array");
    const c = await run("wiki_create", {
      path: "probe/sources",
      type: "Reference",
      title: "Sources Probe",
      body: "Body [^raw].",
      status: "draft",
      sources: [{ id: "raw", resource: "/references/raw/source.txt", title: "source" }],
    });
    assert.match(c.text, /已创建/);
    let f = await readFile(join(tmpDir, "probe", "sources.md"), "utf8");
    assert.match(f, /sources: \[\{ id: raw, resource: \/references\/raw\/source\.txt, title: source \}\]/);
    assert.match(f, /status: draft/);

    const u = await run("wiki_update", {
      id: "probe/sources",
      status: "stable",
      sources: [{ id: "raw", resource: "/references/raw/updated.txt", title: "updated" }],
    });
    assert.match(u.text, /已更新/);
    f = await readFile(join(tmpDir, "probe", "sources.md"), "utf8");
    assert.match(f, /resource: \/references\/raw\/updated\.txt/);
    assert.match(f, /status: stable/);
  });

  test("wiki_lint 无断链", async () => {
    const r = await run("wiki_lint");
    assert.match(r.text, /"broken":0/);
  });

  test("写入自动回报本次出链的断链；lint fix 干跑给清单", async () => {
    const c = await run("wiki_create", {
      path: "tables/probe-links",
      type: "Table",
      title: "probe links",
      description: "d",
      body: "[ok](orders.md)\n[bad](orderers.md)",
    });
    assert.match(c.text, /链接自查：1 条断链/);
    assert.match(c.text, /tables\/orders/);
    // fix 默认干跑：只给清单，不写文件
    const l = await run("wiki_lint", { fix: true });
    assert.match(l.text, /relink: /);
  });

  test("wiki_help 返回机制文档", async () => {
    const r = await run("wiki_help", { topic: "append" });
    assert.match(r.text, /APPEND_SYSTEM_PROMPT/);
    const q = await run("wiki_help", {});
    assert.match(q.text, /quickstart|快速上手/);
  });

  test("wiki_dirs 列出分支（注册表 + default）", async () => {
    const regFile = join(tmpDir, "reg.json");
    const prev = process.env.WIKI_REGISTRY_FILE;
    process.env.WIKI_REGISTRY_FILE = regFile;
    try {
      const { writeRegistry } = await import(join(__dirname, "..", "..", "..", "packages", "core", "index.mjs"));
      await writeRegistry({ bundles: { demo: tmpDir }, active: "demo" });
      const d = await run("wiki_dirs", {});
      assert.match(d.text, /\[demo\]/);
      assert.match(d.text, /全局默认/);
    } finally {
      if (prev === undefined) delete process.env.WIKI_REGISTRY_FILE;
      else process.env.WIKI_REGISTRY_FILE = prev;
    }
  });

  test("wiki_use 写全局默认并生效", async () => {
    const regFile = join(tmpDir, "reg2.json");
    const prev = process.env.WIKI_REGISTRY_FILE;
    process.env.WIKI_REGISTRY_FILE = regFile;
    try {
      const w = await run("wiki_use", { name: "default" });
      assert.match(w.text, /default/);
      assert.match(w.text, /全局默认/);
      const l = await run("wiki_list", {});
      assert.match(l.text, /知识库清单/, "切换后仍能读 bundle");
    } finally {
      if (prev === undefined) delete process.env.WIKI_REGISTRY_FILE;
      else process.env.WIKI_REGISTRY_FILE = prev;
    }
  });
});
