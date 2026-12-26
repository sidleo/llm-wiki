/**
 * sync-vendor.mjs —— 把仓库的共享实现同步进 packages/doubao/。
 *
 * 同步两份：
 * - packages/core               → vendor-core/           （插件技能里 scripts/wiki-core/ 的来源）
 * - packages/skill/bin/wiki.mjs → vendor-skill/wiki.mjs  （插件技能里 scripts/wiki.mjs 的来源）
 *
 * 用法：node packages/doubao/scripts/sync-vendor.mjs
 */

import { readdir, copyFile, mkdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { t } from "../vendor-core/lib/i18n.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");
const repo = join(pkgRoot, "..", "..");
const coreRoot = join(repo, "packages", "core");
const skillRoot = join(repo, "packages", "skill");
const vendorCore = join(pkgRoot, "vendor-core");
const vendorSkill = join(pkgRoot, "vendor-skill");

await mkdir(join(vendorCore, "lib"), { recursive: true });
await mkdir(vendorSkill, { recursive: true });

await copyFile(join(coreRoot, "index.mjs"), join(vendorCore, "index.mjs"));
const libFiles = (await readdir(join(coreRoot, "lib"))).filter((f) => f.endsWith(".mjs"));
for (const f of libFiles) await copyFile(join(coreRoot, "lib", f), join(vendorCore, "lib", f));

const corePkg = JSON.parse(await readFile(join(coreRoot, "package.json"), "utf8"));
await writeFile(
  join(vendorCore, "package.json"),
  JSON.stringify(
    {
      name: "@sidleo3/llm-wiki-core-vendor",
      version: corePkg.version,
      description: "@sidleo3/llm-wiki-core vendored into @sidleo3/doubao-wiki (auto-generated; do not edit)",
      type: "module",
      main: "index.mjs",
    },
    null,
    2,
  ) + "\n",
);

await copyFile(join(skillRoot, "bin", "wiki.mjs"), join(vendorSkill, "wiki.mjs"));

console.log(t(
  `doubao vendor 已同步（${libFiles.length} lib 文件 + index.mjs + skill CLI）`,
  `doubao vendor synced (${libFiles.length} lib files + index.mjs + skill CLI)`,
));
