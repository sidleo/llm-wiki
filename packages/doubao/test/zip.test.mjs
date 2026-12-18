/**
 * zip.test.mjs —— store-only ZIP 读写（插件包打包用）的自检。
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createZip, readZip } from "../lib/zip.mjs";

describe("插件包 ZIP", () => {
  test("写入后能原样读回（含中文路径与二进制）", () => {
    const entries = [
      { path: "plugin.json", data: Buffer.from('{"name":"llm-wiki"}', "utf8") },
      { path: "skills/llm-wiki/说明.txt", data: Buffer.from("你好，知识库", "utf8") },
      { path: "bin/data.bin", data: Buffer.from([0, 1, 2, 255, 254]) },
    ];
    const zip = createZip(entries);
    const back = readZip(zip);
    assert.deepEqual(back.map((e) => e.path).sort(), entries.map((e) => e.path).sort());
    for (const entry of entries) {
      const hit = back.find((e) => e.path === entry.path);
      assert.ok(hit, entry.path);
      assert.ok(hit.data.equals(entry.data), entry.path + " 内容一致");
    }
  });

  test("输出可复现（同输入逐字节相同）", () => {
    const entries = [{ path: "a.txt", data: Buffer.from("x") }];
    assert.ok(createZip(entries).equals(createZip(entries)));
  });

  test("被篡改的条目会被 CRC 检出", () => {
    const zip = createZip([{ path: "a.txt", data: Buffer.from("hello") }]);
    const at = zip.indexOf(Buffer.from("hello"));
    zip[at] = "H".charCodeAt(0);
    assert.throws(() => readZip(zip), /CRC|大小/);
  });

  test("系统 unzip 能识别（有 unzip 时）", async () => {
    const probe = spawnSync("unzip", ["-v"], { encoding: "utf8" });
    if (probe.error) return;
    const tmp = await mkdtemp(join(tmpdir(), "doubao-zip-"));
    try {
      const file = join(tmp, "t.zip");
      await writeFile(file, createZip([{ path: "plugin.json", data: Buffer.from("{}") }]));
      const list = spawnSync("unzip", ["-l", file], { encoding: "utf8" });
      assert.equal(list.status, 0, list.stderr);
      assert.match(list.stdout, /plugin\.json/);
      const content = spawnSync("unzip", ["-p", file, "plugin.json"], { encoding: "utf8" });
      assert.equal(content.stdout.trim(), "{}");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
