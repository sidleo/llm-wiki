/**
 * build.test.mjs —— 豆包插件包构建：结构、清单、Skill、图标、解包后 CLI 可用。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "../lib/zip.mjs";
import { loadCore } from "../lib/core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG = join(__dirname, "..");
const BIN = join(PKG, "bin", "doubao-wiki.mjs");
const ROOT = join(PKG, "..", "..");
const DEMO = join(ROOT, "examples", "demo-bundle");
const SKILL_CLI = join(ROOT, "packages", "skill", "bin", "wiki.mjs");

function run(args) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });
}

async function extract(zipBuffer, dir) {
  const { mkdir, writeFile } = await import("node:fs/promises");
  for (const entry of readZip(zipBuffer)) {
    const target = join(dir, entry.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.data);
  }
}

describe("豆包插件包构建", () => {
  test("build 生成合法 ZIP，结构符合 Agent Plugins + com.doubao 扩展", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "doubao-build-"));
    try {
      const out = join(tmp, "plugin.zip");
      const r = run(["build", "--out", out, "--json"]);
      assert.equal(r.status, 0, r.stderr);
      const report = JSON.parse(r.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.plugin, "llm-wiki");
      assert.equal(report.version, "0.10.0");
      assert.ok((await stat(out)).size < 16 * 1024 * 1024);

      const entries = readZip(await readFile(out));
      const paths = new Set(entries.map((e) => e.path));
      for (const rel of [
        "plugin.json",
        "skills/llm-wiki/SKILL.md",
        "skills/llm-wiki/scripts/wiki.mjs",
        "skills/llm-wiki/scripts/wiki-core/index.mjs",
        "com.doubao/assets/plugin-icon.png",
      ]) {
        assert.ok(paths.has(rel), "缺少 " + rel);
      }
      assert.ok(!paths.has("mcp.json"), "纯本地插件不应带远程 MCP 配置");

      const manifest = JSON.parse(entries.find((e) => e.path === "plugin.json").data.toString("utf8"));
      assert.equal(manifest.name, "llm-wiki");
      assert.match(manifest.name, /^[a-z0-9][a-z0-9.-]*$/);
      const doubao = manifest.extensions["com.doubao"];
      assert.ok(doubao.displayName.zh && doubao.displayName.en);
      assert.ok(doubao.displayDescription.zh);
      assert.ok(doubao.icon.startsWith("./"));

      const skill = entries.find((e) => e.path === "skills/llm-wiki/SKILL.md").data.toString("utf8");
      const core = await loadCore();
      const meta = core.parseYaml(/^---\n([\s\S]*?)\n---/.exec(skill.trimStart())[1]);
      assert.equal(meta.name, "llm-wiki", "Skill name 必须与目录名一致");
      assert.ok([...String(meta.description)].length <= 1024);
      assert.ok(meta.metadata.display_name && meta.metadata.display_description);

      const icon = entries.find((e) => e.path === "com.doubao/assets/plugin-icon.png").data;
      assert.equal(icon.readUInt32BE(16), 512);
      assert.equal(icon.readUInt32BE(20), 512);
      assert.ok(icon.length <= 500 * 1024);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  test("解包后的技能 CLI 与 skill 形态输出一致，且能写项目 Wiki", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "doubao-build-"));
    try {
      const out = join(tmp, "plugin.zip");
      assert.equal(run(["build", "--out", out]).status, 0);
      const plugin = join(tmp, "plugin");
      await extract(await readFile(out), plugin);
      const cli = join(plugin, "skills", "llm-wiki", "scripts", "wiki.mjs");

      for (const args of [["list", "--dataDir", DEMO], ["search", "revenue", "--dataDir", DEMO], ["validate", "--dataDir", DEMO]]) {
        const a = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
        const b = spawnSync(process.execPath, [SKILL_CLI, ...args], { encoding: "utf8" });
        assert.equal(a.status, 0, a.stderr);
        assert.equal(a.stdout, b.stdout, "输出一致：" + args.join(" "));
      }

      const project = join(tmp, "proj");
      await (await import("node:fs/promises")).mkdir(project);
      const created = spawnSync(process.execPath, [cli, "local", "create", "notes/decision", "--type", "Reference", "--body", "Use UTC.", "--root", project], { encoding: "utf8" });
      assert.equal(created.status, 0, created.stderr);
      assert.match(await readFile(join(project, ".llm-wiki", "workspace", "notes", "decision.md"), "utf8"), /Use UTC\./);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  test("check 能校验生成的 ZIP；缺依赖时给出可读错误", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "doubao-build-"));
    try {
      const out = join(tmp, "plugin.zip");
      assert.equal(run(["build", "--out", out]).status, 0);
      const ok = run(["check", "--zip", out, "--json"]);
      assert.equal(ok.status, 0, ok.stderr);
      const report = JSON.parse(ok.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.name, "llm-wiki");
      assert.deepEqual(report.skills, ["llm-wiki"]);

      const missing = run(["check", "--zip", join(tmp, "nope.zip")]);
      assert.notEqual(missing.status, 0);
      assert.match(missing.stderr, /ENOENT|no such file/i);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
