/**
 * core.mjs —— 加载 llm-wiki core：优先同包 vendor-core（自包含安装），
 * 回退本仓库 packages/core（开发态）。
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let corePromise = null;

export function loadCore() {
  if (!corePromise) {
    const vendorPath = path.join(__dirname, "..", "vendor-core", "index.mjs");
    corePromise = import(vendorPath).catch(async () => {
      const devPath = path.join(__dirname, "..", "..", "core", "index.mjs");
      return import(devPath);
    });
  }
  return corePromise;
}
