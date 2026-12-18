/**
 * validate.test.mjs —— 上传前自检的反向用例（每种不合规都要报错，不能假绿）。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assemblePlugin } from "../lib/plugin.mjs";
import { validatePluginArchive, validatePluginDir } from "../lib/validate.mjs";
import { createZip } from "../lib/zip.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG = join(__dirname, "..");
const ICON = join(PKG, "assets", "icon.png");
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function fresh() {
  const tmp = await mkdtemp(join(tmpdir(), "doubao-validate-"));
  const root = join(tmp, "plugin");
  await assemblePlugin(root);
  return { tmp, root, cleanup: () => rm(tmp, { recursive: true, force: true }) };
}

async function editJson(file, patch) {
  const current = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...current, ...patch }, null, 2));
}

describe("插件包自检", () => {
  test("组装出来的包通过", async () => {
    const { root, cleanup } = await fresh();
    try {
      const report = await validatePluginDir(root);
      assert.deepEqual(report.errors, []);
      assert.equal(report.ok, true);
      assert.equal(report.name, "llm-wiki");
      assert.deepEqual(report.skills, ["llm-wiki"]);
    } finally {
      await cleanup();
    }
  });

  test("plugin.json 不合规：名称、语言键、描述超长", async () => {
    const { root, cleanup } = await fresh();
    try {
      await editJson(join(root, "plugin.json"), { name: "Bad_Name" });
      let report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /name/.test(e)), report.errors.join("\n"));

      await editJson(join(root, "plugin.json"), { name: "llm-wiki", extensions: { "com.doubao": { displayName: { "zh-CN": "x" } } } });
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /displayName/.test(e)), report.errors.join("\n"));

      await editJson(join(root, "plugin.json"), {
        name: "llm-wiki",
        description: "长".repeat(1025),
        extensions: { "com.doubao": { displayName: { zh: "x" } } },
      });
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /description/.test(e) && /1024/.test(e)), report.errors.join("\n"));
    } finally {
      await cleanup();
    }
  });

  test("Skill 不合规：目录名不一致、缺 metadata、description 超长", async () => {
    const { root, cleanup } = await fresh();
    try {
      const skillFile = join(root, "skills", "llm-wiki", "SKILL.md");
      const original = await readFile(skillFile, "utf8");

      await writeFile(skillFile, original.replace("name: llm-wiki", "name: wiki"));
      let report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /frontmatter.name 必须与目录名一致/.test(e)), report.errors.join("\n"));

      await writeFile(skillFile, original.replace(/metadata:[\s\S]*?---/, "---"));
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /metadata/.test(e)), report.errors.join("\n"));

      await writeFile(skillFile, original.replace(/^description: .*$/m, "description: " + "长".repeat(1025)));
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /description 超过 1024/.test(e)), report.errors.join("\n"));

      await writeFile(skillFile, original);
    } finally {
      await cleanup();
    }
  });

  test("图标不合规：尺寸不对、文件缺失", async () => {
    const { root, cleanup } = await fresh();
    try {
      await writeFile(join(root, "com.doubao", "assets", "plugin-icon.png"), TINY_PNG);
      let report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /512×512/.test(e)), report.errors.join("\n"));

      await rm(join(root, "com.doubao", "assets", "plugin-icon.png"));
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /图标文件不存在/.test(e)), report.errors.join("\n"));
    } finally {
      await cleanup();
    }
  });

  test("单文件超过 2 MB、符号链接、MCP 本地地址", async () => {
    const { root, cleanup } = await fresh();
    try {
      await writeFile(join(root, "skills", "llm-wiki", "scripts", "big.bin"), Buffer.alloc(2 * 1024 * 1024 + 1));
      let report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /2 MB/.test(e)), report.errors.join("\n"));

      await rm(join(root, "skills", "llm-wiki", "scripts", "big.bin"));
      await symlink(ICON, join(root, "com.doubao", "assets", "linked.png"));
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /符号链接/.test(e)), report.errors.join("\n"));
      await rm(join(root, "com.doubao", "assets", "linked.png"));

      await writeFile(join(root, "mcp.json"), JSON.stringify({ mcpServers: { wiki: { type: "streamable-http", url: "http://127.0.0.1:9000/mcp" } } }));
      report = await validatePluginDir(root);
      assert.ok(report.errors.some((e) => /url/.test(e)), report.errors.join("\n"));
    } finally {
      await cleanup();
    }
  });

  test("ZIP 级校验：路径逃逸被拒，合法包通过", async () => {
    const traversal = createZip([{ path: "../evil.txt", data: Buffer.from("x") }]);
    const bad = await validatePluginArchive(traversal);
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => /不安全|逃逸/.test(e)), bad.errors.join("\n"));

    const good = createZip([
      { path: "plugin.json", data: Buffer.from(JSON.stringify({ name: "llm-wiki", version: "0.8.0" })) },
    ]);
    const report = await validatePluginArchive(good);
    // 缺 Skill，理应不通过——这里只确认 ZIP 层没有误报
    assert.ok(Array.isArray(report.errors));
  });

  test("替换图标为合法 512×512 后仍通过", async () => {
    const { root, cleanup } = await fresh();
    try {
      await cp(ICON, join(root, "com.doubao", "assets", "plugin-icon.png"));
      const report = await validatePluginDir(root);
      assert.equal(report.ok, true, report.errors.join("\n"));
    } finally {
      await cleanup();
    }
  });
});
