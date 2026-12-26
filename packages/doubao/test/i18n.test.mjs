/**
 * i18n.test.mjs —— 豆包插件 CLI / 自检文案随环境自动中英切换（WIKI_LANG 显式指定）。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG = join(__dirname, "..");
const BIN = join(PKG, "bin", "doubao-wiki.mjs");
const CJK = /[\u4e00-\u9fff]/;

function run(args, lang) {
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: "utf8",
    env: { ...process.env, WIKI_LANG: lang },
  });
}

async function withTemp(fn) {
  const tmp = await mkdtemp(join(tmpdir(), "doubao-i18n-"));
  try {
    return await fn(tmp);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

describe("豆包插件文案双语", () => {
  test("--help 中英切换", () => {
    const zh = run(["--help"], "zh");
    assert.equal(zh.status, 0, zh.stderr);
    assert.match(zh.stdout, /^doubao-wiki 0\.10\.0 —— 豆包工作 llm-wiki 插件包$/m);
    assert.match(zh.stdout, /^用法:$/m);
    assert.match(zh.stdout, /上传: 豆包工作 → 市场 \/ 管理/);

    const en = run(["--help"], "en");
    assert.equal(en.status, 0, en.stderr);
    assert.match(en.stdout, /^doubao-wiki 0\.10\.0 — Doubao Work llm-wiki plugin package$/m);
    assert.match(en.stdout, /^Usage:$/m);
    assert.match(en.stdout, /^Commands:$/m);
    assert.match(en.stdout, /Upload: Doubao Work → Marketplace \/ Manage/);
    assert.doesNotMatch(en.stdout, CJK);
  });

  test("instructions 包装文案中英切换，--json 结构不变", () => {
    const zh = run(["instructions"], "zh");
    assert.equal(zh.status, 0, zh.stderr);
    assert.match(zh.stdout, /^命令说明：本插件的命令是 node /);
    assert.match(zh.stdout, /个人插件 hooks 当前只支持拦截\/反馈/);

    const en = run(["instructions"], "en");
    assert.equal(en.status, 0, en.stderr);
    assert.match(en.stdout, /^Command note: this plugin's command is node /);
    assert.match(en.stdout, /Personal plugin hooks currently only support interception\/feedback/);
    assert.match(en.stdout, /AGENTS\.md/);

    const json = run(["instructions", "--json"], "en");
    assert.equal(json.status, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.deepEqual(Object.keys(parsed), ["text"]);
    assert.match(parsed.text, /^Command note:/);
  });

  test("check / build 文本中英切换，JSON 字段不变", () => withTemp(async (tmp) => {
    const zhCheck = run(["check"], "zh");
    assert.equal(zhCheck.status, 0, zhCheck.stderr);
    assert.match(zhCheck.stdout, /^豆包插件包自检：通过 ✓/);
    assert.match(zhCheck.stdout, /^- 插件：llm-wiki 0\.10\.0$/m);
    assert.match(zhCheck.stdout, /^- Skill：llm-wiki$/m);
    assert.match(zhCheck.stdout, /^- 文件：\d+ 个，/m);

    const enCheck = run(["check"], "en");
    assert.equal(enCheck.status, 0, enCheck.stderr);
    assert.match(enCheck.stdout, /^Doubao plugin package check: passed ✓/);
    assert.match(enCheck.stdout, /^- Plugin: llm-wiki 0\.10\.0$/m);
    assert.match(enCheck.stdout, /^- Skills: llm-wiki$/m);
    assert.match(enCheck.stdout, /^- Files: \d+, /m);
    assert.doesNotMatch(enCheck.stdout, CJK);

    const json = run(["check", "--json"], "en");
    assert.equal(json.status, 0, json.stderr);
    const report = JSON.parse(json.stdout);
    for (const key of ["ok", "errors", "warnings", "files", "totalBytes", "skills", "name", "version"]) {
      assert.ok(key in report, "缺字段 " + key);
    }
    assert.equal(report.ok, true);

    const zhOut = join(tmp, "zh.zip");
    const zhBuild = run(["build", "--out", zhOut], "zh");
    assert.equal(zhBuild.status, 0, zhBuild.stderr);
    assert.match(zhBuild.stdout, /^已生成豆包插件包：/);
    assert.match(zhBuild.stdout, /^- 插件：llm-wiki 0\.10\.0｜文件 \d+ 个｜.*（ZIP 上限 16 MiB）$/m);
    assert.match(zhBuild.stdout, /^- Skill：llm-wiki（自带 CLI，无需远程 MCP）$/m);
    assert.match(zhBuild.stdout, /^- 上传：豆包工作 → 市场\/管理 → 添加 → 上传插件 → 选择上面的 ZIP$/m);

    const enOut = join(tmp, "en.zip");
    const enBuild = run(["build", "--out", enOut, "--json"], "en");
    assert.equal(enBuild.status, 0, enBuild.stderr);
    const built = JSON.parse(enBuild.stdout);
    assert.equal(built.ok, true);
    assert.equal(built.plugin, "llm-wiki");

    const enText = run(["build", "--out", join(tmp, "en2.zip")], "en");
    assert.equal(enText.status, 0, enText.stderr);
    assert.match(enText.stdout, /^Doubao plugin package generated:/m);
    assert.match(enText.stdout, /^- Plugin: llm-wiki 0\.10\.0 \| \d+ files \| .+ \(ZIP limit 16 MiB\)$/m);
    assert.match(enText.stdout, /^- Skills: llm-wiki \(bundled CLI; no remote MCP required\)$/m);
    assert.match(enText.stdout, /^- Upload: Doubao Work → Marketplace\/Manage → Add → Upload plugin → select the ZIP above$/m);
    assert.doesNotMatch(enText.stdout, CJK);
  }));

  test("自检错误与 ZIP 错误：中英切换", () => withTemp(async (tmp) => {
    const empty = join(tmp, "empty");
    await mkdir(empty);
    const zhBad = run(["check", "--dir", empty, "--json"], "zh");
    assert.equal(zhBad.status, 1);
    const zhReport = JSON.parse(zhBad.stdout);
    assert.equal(zhReport.ok, false);
    assert.ok(zhReport.errors.some((e) => /plugin\.json：无法读取或不是合法 JSON/.test(e)), zhReport.errors.join("\n"));
    assert.ok(zhReport.errors.some((e) => /skills\/：插件至少需要一份 Skill/.test(e)), zhReport.errors.join("\n"));

    const enBad = run(["check", "--dir", empty, "--json"], "en");
    assert.equal(enBad.status, 1);
    const enReport = JSON.parse(enBad.stdout);
    assert.equal(enReport.ok, false);
    assert.ok(enReport.errors.some((e) => /plugin\.json: cannot read or invalid JSON/.test(e)), enReport.errors.join("\n"));
    assert.ok(enReport.errors.some((e) => /skills\/: plugin requires at least one Skill/.test(e)), enReport.errors.join("\n"));
    assert.doesNotMatch(enReport.errors.join("\n"), CJK);

    const badZip = join(tmp, "bad.zip");
    await writeFile(badZip, "not a zip");
    const zhZip = run(["check", "--zip", badZip, "--json"], "zh");
    assert.equal(zhZip.status, 1);
    assert.ok(JSON.parse(zhZip.stdout).errors.some((e) => /不是有效的 ZIP：找不到 EOCD/.test(e)));
    const enZip = run(["check", "--zip", badZip, "--json"], "en");
    assert.equal(enZip.status, 1);
    assert.ok(JSON.parse(enZip.stdout).errors.some((e) => /Not a valid ZIP: EOCD not found/.test(e)));
  }));

  test("未知命令：中英切换", () => {
    const zh = run(["bogus"], "zh");
    assert.equal(zh.status, 1);
    assert.match(zh.stderr, /错误：未知命令：bogus（可用 build \/ check \/ instructions；--help 看用法）/);

    const en = run(["bogus"], "en");
    assert.equal(en.status, 1);
    assert.match(en.stderr, /^Error: Unknown command: bogus \(available: build \/ check \/ instructions; run --help for usage\)$/m);
    assert.doesNotMatch(en.stderr, CJK);
  });
});
