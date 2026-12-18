/**
 * instructions.test.mjs —— 常驻要求文本（没有可用的上下文注入 hook，输出给用户贴 AGENTS.md / 自定义指令）。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BIN = join(__dirname, "..", "bin", "doubao-wiki.mjs");

function run(args) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });
}

describe("常驻要求", () => {
  test("包含插件命令、core 的通用条款与写入方式说明", () => {
    const r = run(["instructions"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /命令说明：本插件的命令是 node/);
    assert.match(r.stdout, /【llm-wiki 知识库使用要求】/);
    assert.match(r.stdout, /wiki rules/);
    assert.match(r.stdout, /AGENTS\.md/);
    // 标题只出现一次（core 的 prompt 自带标题，不要再包一层）
    assert.equal(r.stdout.split("【llm-wiki 知识库使用要求】").length - 1, 1);
  });

  test("--json 输出纯 JSON", () => {
    const r = run(["instructions", "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const parsed = JSON.parse(r.stdout);
    assert.match(parsed.text, /命令说明/);
  });
});
