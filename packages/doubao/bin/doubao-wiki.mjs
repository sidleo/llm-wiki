#!/usr/bin/env node
/**
 * doubao-wiki —— 豆包工作插件包构建 / 自检 / 常驻要求生成。
 *
 * 豆包工作支持「上传插件」（单个 ZIP 插件包，Agent Plugins 1.0.0 + com.doubao 扩展）。
 * 本工具把 llm-wiki 打成可上传的插件包：
 *   plugin.json + skills/llm-wiki/{SKILL.md,scripts/wiki.mjs,scripts/wiki-core/**}
 *   + com.doubao/assets/plugin-icon.png
 *
 * 用法：
 *   doubao-wiki [build] [--out DIR|FILE] [--json]
 *   doubao-wiki check [--zip PATH | --dir PATH] [--json]
 *   doubao-wiki instructions [--json]
 *   doubao-wiki --version | --help
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { loadCore, PACKAGE_ROOT, VERSION } from "../lib/core.mjs";
import { assemblePlugin, collectFiles, PLUGIN_NAME } from "../lib/plugin.mjs";
import { validatePluginArchive, validatePluginDir } from "../lib/validate.mjs";
import { createZip } from "../lib/zip.mjs";

const DEFAULT_ZIP = `${PLUGIN_NAME}-plugin-${VERSION}.zip`;

const HELP = `doubao-wiki ${VERSION} —— 豆包工作 llm-wiki 插件包

用法:
  doubao-wiki [build] [--out DIR|FILE] [--json]
  doubao-wiki check [--zip PATH | --dir PATH] [--json]
  doubao-wiki instructions [--json]
  doubao-wiki --version | --help

命令:
  build         生成可上传的插件 ZIP（缺省到 packages/doubao/dist/${DEFAULT_ZIP}）
  check         上传前自检：包结构 / plugin.json / Skill / 图标 / ZIP 限额
  instructions  打印「常驻要求」文本（可选贴进项目 AGENTS.md 或豆包自定义指令）

上传: 豆包工作 → 市场 / 管理 → 添加 → 上传插件 → 选择 build 生成的 ZIP。
插件内容 = 一个自带命令行的 Skill（skills/llm-wiki），不需要远程 MCP 服务或 API Key。
`;

function has(args, name) {
  return args.includes(name);
}

function arg(args, name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  return value && !value.startsWith("--") ? value : fallback;
}

function bytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KiB";
  return (n / 1024 / 1024).toFixed(2) + " MiB";
}

async function resolveOut(outArg) {
  if (!outArg) return join(PACKAGE_ROOT, "dist", DEFAULT_ZIP);
  const abs = resolve(outArg);
  const info = await stat(abs).catch(() => null);
  if (info?.isDirectory()) return join(abs, DEFAULT_ZIP);
  if (abs.toLowerCase().endsWith(".zip")) return abs;
  return join(abs, DEFAULT_ZIP);
}

async function build(args) {
  const started = Date.now();
  const work = await mkdtemp(join(tmpdir(), "doubao-wiki-build-"));
  try {
    const root = join(work, "plugin");
    await assemblePlugin(root);
    const report = await validatePluginDir(root);
    if (!report.ok) {
      for (const error of report.errors) console.error("ERROR " + error);
      for (const warning of report.warnings) console.warn("WARN " + warning);
      console.error("插件包未通过自检，未生成 ZIP。");
      process.exitCode = 1;
      return;
    }
    const files = await collectFiles(root);
    const entries = [];
    for (const rel of files) entries.push({ path: rel, data: await readFile(join(root, rel)) });
    const zip = createZip(entries);
    const archive = await validatePluginArchive(zip);
    if (!archive.ok) {
      for (const error of archive.errors) console.error("ERROR " + error);
      process.exitCode = 1;
      return;
    }
    const out = await resolveOut(arg(args, "--out"));
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, zip);
    const result = {
      ok: true,
      plugin: report.name,
      version: report.version,
      zip: out,
      bytes: zip.length,
      files: files.length,
      skills: report.skills,
      tookMs: Date.now() - started,
    };
    if (has(args, "--json")) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    for (const warning of report.warnings) console.warn("WARN " + warning);
    console.log("已生成豆包插件包：" + out);
    console.log("- 插件：" + report.name + " " + report.version + "｜文件 " + files.length + " 个｜" + bytes(zip.length) + "（ZIP 上限 16 MiB）");
    console.log("- Skill：" + report.skills.join("、") + "（自带 CLI，无需远程 MCP）");
    console.log("- 上传：豆包工作 → 市场/管理 → 添加 → 上传插件 → 选择上面的 ZIP");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function check(args) {
  const zipPath = arg(args, "--zip");
  const dirPath = arg(args, "--dir");
  let report;
  if (zipPath) {
    report = await validatePluginArchive(await readFile(resolve(zipPath)));
    report.source = resolve(zipPath);
  } else if (dirPath) {
    report = await validatePluginDir(resolve(dirPath));
    report.source = resolve(dirPath);
  } else {
    const work = await mkdtemp(join(tmpdir(), "doubao-wiki-check-"));
    try {
      const root = join(work, "plugin");
      await assemblePlugin(root);
      report = await validatePluginDir(root);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
    report.source = "(assembled)";
  }
  if (has(args, "--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("豆包插件包自检：" + (report.ok ? "通过 ✓" : "未通过 ✗") + "（" + report.source + "）");
    for (const error of report.errors) console.log("ERROR " + error);
    for (const warning of report.warnings) console.log("WARN " + warning);
    if (report.ok) {
      console.log("- 插件：" + report.name + " " + report.version);
      console.log("- Skill：" + report.skills.join("、"));
      console.log("- 文件：" + report.files.length + " 个，" + bytes(report.totalBytes || 0));
    }
  }
  if (!report.ok) process.exitCode = 1;
}

async function instructions(args) {
  const core = await loadCore();
  let name = "";
  let path = "";
  try {
    const resolved = await core.resolveBundleRoot({}, {});
    name = resolved.name || "";
    path = resolved.path || "";
  } catch {
    // 未注册也照常输出
  }
  const text = [
    "命令说明：本插件的命令是 node \"<llm-wiki 技能目录>/scripts/wiki.mjs\" <子命令>（技能目录即插件安装后的 skills/llm-wiki；PATH 里有 wiki 时也可直接用）。下文提到 wiki 时，均指这一条命令。",
    "",
    core.buildAgentPrompt({ name, path }),
    "",
    "个人插件 hooks 当前只支持拦截/反馈、不能注入上下文；把上面这段写进项目主文件夹的 AGENTS.md，或豆包的「设置 → 自定义指令」，即可每轮生效。",
  ].join("\n");
  if (has(args, "--json")) console.log(JSON.stringify({ text }, null, 2));
  else console.log(text);
}

async function main() {
  const argv = process.argv.slice(2);
  if (has(argv, "--help") || has(argv, "-h")) {
    console.log(HELP);
    return;
  }
  if (has(argv, "--version") || has(argv, "-v")) {
    console.log(VERSION);
    return;
  }
  const command = argv[0] && !argv[0].startsWith("--") ? argv[0] : "build";
  const args = command === argv[0] ? argv.slice(1) : argv;
  if (command === "build") return build(args);
  if (command === "check") return check(args);
  if (command === "instructions") return instructions(args);
  throw new Error("未知命令：" + command + "（可用 build / check / instructions；--help 看用法）");
}

main().catch((error) => {
  console.error("错误：" + (error && error.message ? error.message : String(error)));
  process.exit(1);
});
