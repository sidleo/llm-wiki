/**
 * plugin.mjs —— 组装豆包工作插件包（Agent Plugins 1.0.0 + com.doubao 扩展）。
 *
 * 产物（ZIP 根即插件根）：
 *   plugin.json
 *   skills/llm-wiki/SKILL.md
 *   skills/llm-wiki/scripts/wiki.mjs          # 自包含 CLI（与 packages/skill 同步）
 *   skills/llm-wiki/scripts/wiki-core/**      # core（与 packages/core 同步）
 *   com.doubao/assets/plugin-icon.png
 *
 * 插件里的能力全在这个 Skill 里，不依赖远程 MCP 服务；Skill 自带 CLI，安装后
 * 豆包在本地执行 `node "<skill>/scripts/wiki.mjs" ...` 即可。
 */

import { chmod, copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { PACKAGE_ROOT, VERSION } from "./core.mjs";
import { t } from "../vendor-core/lib/i18n.mjs";

export const PLUGIN_NAME = "llm-wiki";
export const SKILL_NAME = "llm-wiki";

/** 插件包内 skill 目录（相对插件根）。 */
export const SKILL_DIR = "skills/" + SKILL_NAME;

/** 递归列文件；目录项一律返回相对插件根的 POSIX 路径。遇到符号链接直接报错（包内不允许）。 */
export async function collectFiles(root) {
  const out = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error(t("插件包内不允许符号链接：", "Symbolic links are not allowed in the plugin package: ") + full);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      out.push(relative(root, full).split(sep).join("/"));
    }
  }
  await walk(root);
  return out.sort();
}

/** 把插件树写到 target（会先清空 target）。 */
export async function assemblePlugin(target) {
  const { rm } = await import("node:fs/promises");
  await rm(target, { recursive: true, force: true });
  await mkdir(join(target, "skills", SKILL_NAME, "scripts", "wiki-core", "lib"), { recursive: true });
  await mkdir(join(target, "com.doubao", "assets"), { recursive: true });

  // 根清单：版本以 package.json 为准，避免双写漂移
  const manifest = JSON.parse(await readFile(join(PACKAGE_ROOT, "plugin.json"), "utf8"));
  manifest.version = VERSION;
  await writeFile(join(target, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // 图标
  await copyFile(join(PACKAGE_ROOT, "assets", "icon.png"), join(target, "com.doubao", "assets", "plugin-icon.png"));

  // Skill 说明 + 自带 CLI + core
  await copyFile(join(PACKAGE_ROOT, "SKILL.md"), join(target, "skills", SKILL_NAME, "SKILL.md"));
  await copyFile(join(PACKAGE_ROOT, "vendor-skill", "wiki.mjs"), join(target, "skills", SKILL_NAME, "scripts", "wiki.mjs"));
  await chmod(join(target, "skills", SKILL_NAME, "scripts", "wiki.mjs"), 0o755).catch(() => {});
  await copyFile(join(PACKAGE_ROOT, "vendor-core", "index.mjs"), join(target, "skills", SKILL_NAME, "scripts", "wiki-core", "index.mjs"));
  for (const name of await readdir(join(PACKAGE_ROOT, "vendor-core", "lib"))) {
    if (!name.endsWith(".mjs")) continue;
    await copyFile(join(PACKAGE_ROOT, "vendor-core", "lib", name), join(target, "skills", SKILL_NAME, "scripts", "wiki-core", "lib", name));
  }
  return target;
}
