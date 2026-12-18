/**
 * core.mjs —— 加载本包内嵌的 llm-wiki core（vendor-core，回退仓库开发态）。
 *
 * 与 dsh / pi / mcp / codex 形态同一实现：本包只做打包与上传前自检（插件清单、
 * Skill 目录、图标与 ZIP 限额），不重复实现 parse/rules/prompt。
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = join(HERE, "..");

/** 版本（来自 package.json，避免与插件清单双写）。 */
export const VERSION = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")).version;

let corePromise = null;

/** 优先同包 vendor-core（npm 安装自包含），回退仓库 packages/core（开发态）。 */
export function loadCore() {
  if (!corePromise) {
    const vendor = join(PACKAGE_ROOT, "vendor-core", "index.mjs");
    corePromise = import(vendor).catch(async () => {
      return import(join(PACKAGE_ROOT, "..", "core", "index.mjs"));
    });
  }
  return corePromise;
}
