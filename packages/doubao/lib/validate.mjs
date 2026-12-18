/**
 * validate.mjs —— 豆包工作插件包校验（按开放平台「插件总览 / 展示信息 / Skills」规范）。
 *
 * 只做不依赖平台的上传前自检：包结构、plugin.json 字段、Skill frontmatter / metadata、
 * 图标尺寸与格式、ZIP 限额、路径逃逸与符号链接。平台侧校验以官方文档为准。
 */

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { collectFiles } from "./plugin.mjs";
import { loadCore } from "./core.mjs";
import { readZip } from "./zip.mjs";

export const LIMITS = {
  zipBytes: 16 * 1024 * 1024,
  entries: 1024,
  fileBytes: 2 * 1024 * 1024,
  skills: 10,
  mcpServers: 10,
  iconBytes: 500 * 1024,
  iconSize: 512,
  nameMax: 64,
  descriptionMax: 1024,
  displayNameMax: 128,
  displayDescriptionMax: 1024,
};

const PLUGIN_NAME_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+].*)?$/;
const LANG_RE = /^[a-z]{2}$/;

function chars(value) {
  return [...String(value)].length;
}

function isInside(root, target) {
  const rel = resolve(target);
  return rel === resolve(root) || rel.startsWith(resolve(root) + sep);
}

async function readImageInfo(path) {
  const buf = await readFile(path);
  let width;
  let height;
  let format;
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    format = "png";
    width = buf.readUInt32BE(16);
    height = buf.readUInt32BE(20);
  } else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    format = "jpeg";
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      const size = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        height = buf.readUInt16BE(offset + 5);
        width = buf.readUInt16BE(offset + 7);
        break;
      }
      offset += 2 + size;
    }
  }
  return { format, width, height, bytes: buf.length };
}

async function checkIcon(root, relPath, where, errors) {
  if (typeof relPath !== "string" || !relPath.startsWith("./")) {
    errors.push(where + "：图标路径必须以 ./ 开头");
    return;
  }
  const target = normalize(join(root, relPath));
  if (!isInside(root, target)) {
    errors.push(where + "：图标路径解析后不在插件包内");
    return;
  }
  let info;
  try {
    info = await readImageInfo(target);
  } catch {
    errors.push(where + "：图标文件不存在（" + relPath + "）");
    return;
  }
  if (info.format !== "png" && info.format !== "jpeg") errors.push(where + "：图标必须是 PNG 或 JPEG");
  if (info.width !== LIMITS.iconSize || info.height !== LIMITS.iconSize) {
    errors.push(where + `：图标必须是 ${LIMITS.iconSize}×${LIMITS.iconSize}（当前 ${info.width}×${info.height}）`);
  }
  if (info.bytes > LIMITS.iconBytes) errors.push(where + "：图标不得超过 500 KiB");
}

function checkTextMap(value, field, maxChars, errors) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push(field + "：必须是多语言对象（如 {\"zh\": \"...\"}）");
    return;
  }
  const keys = Object.keys(value);
  if (!keys.length) errors.push(field + "：至少提供一个语言值");
  let nonEmpty = 0;
  for (const key of keys) {
    if (!LANG_RE.test(key)) errors.push(field + `：语言键必须是两位小写 ISO 639-1（当前 "${key}"）`);
    const text = value[key];
    if (typeof text !== "string") {
      errors.push(field + `：语言 "${key}" 的值必须是字符串`);
      continue;
    }
    if (text.trim()) nonEmpty++;
    if (chars(text) > maxChars) errors.push(field + `：语言 "${key}" 超过 ${maxChars} 字符`);
  }
  if (!nonEmpty) errors.push(field + "：至少一个语言值非空");
}

/** 校验 plugin.json。 */
export async function validatePluginManifest(root, errors) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(root, "plugin.json"), "utf8"));
  } catch (error) {
    errors.push("plugin.json：无法读取或不是合法 JSON（" + error.message + "）");
    return null;
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    errors.push("plugin.json：根结构必须是 JSON 对象");
    return null;
  }
  const name = manifest.name;
  if (typeof name !== "string" || !name) errors.push("plugin.json：name 必填");
  else {
    if (chars(name) > LIMITS.nameMax) errors.push("plugin.json：name 超过 64 字符");
    if (!PLUGIN_NAME_RE.test(name) || name.includes("--") || name.includes("..")) {
      errors.push("plugin.json：name 只能用小写字母/数字/连字符/点号，首尾为字母或数字，且不能有 -- 或 ..");
    }
  }
  if (manifest.version !== undefined) {
    if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
      errors.push("plugin.json：version 使用语义化版本（如 1.0.0）");
    }
  }
  if (manifest.description !== undefined) {
    if (typeof manifest.description !== "string") errors.push("plugin.json：description 必须是字符串");
    else if (chars(manifest.description) > LIMITS.descriptionMax) errors.push("plugin.json：description 超过 1024 字符");
  }
  const ext = manifest.extensions && manifest.extensions["com.doubao"];
  if (manifest.extensions !== undefined && (!manifest.extensions || typeof manifest.extensions !== "object" || Array.isArray(manifest.extensions))) {
    errors.push("plugin.json：extensions 必须是对象");
  }
  if (ext !== undefined && (!ext || typeof ext !== "object" || Array.isArray(ext))) {
    errors.push("plugin.json：extensions[\"com.doubao\"] 必须是对象");
  }
  if (ext && typeof ext === "object") {
    checkTextMap(ext.displayName, "plugin.json extensions.com.doubao.displayName", LIMITS.displayNameMax, errors);
    checkTextMap(ext.displayDescription, "plugin.json extensions.com.doubao.displayDescription", LIMITS.displayDescriptionMax, errors);
    for (const field of ["icon", "chatIcon"]) {
      if (ext[field] !== undefined) await checkIcon(root, ext[field], "plugin.json extensions.com.doubao." + field, errors);
    }
    if (ext.mcpServers !== undefined) {
      if (!ext.mcpServers || typeof ext.mcpServers !== "object" || Array.isArray(ext.mcpServers)) {
        errors.push("plugin.json：mcpServers 必须是对象");
      }
    }
  }
  return manifest;
}

/** 校验 skills/<name>/SKILL.md。 */
export async function validateSkills(root, errors) {
  const core = await loadCore();
  const skillsDir = join(root, "skills");
  let entries;
  try {
    entries = await readdir(skillsDir, { withFileTypes: true });
  } catch {
    errors.push("skills/：插件至少需要一份 Skill（本插件为 skills/llm-wiki/SKILL.md）");
    return [];
  }
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      errors.push("skills/：" + entry.name + " 不是 Skill 目录（skills 下只能放直接子目录）");
      continue;
    }
    const dir = entry.name;
    const file = join(skillsDir, dir, "SKILL.md");
    let text;
    try {
      text = await readFile(file, "utf8");
    } catch {
      errors.push("skills/" + dir + "：缺少 SKILL.md");
      continue;
    }
    if (!SKILL_NAME_RE.test(dir) || chars(dir) > LIMITS.nameMax) {
      errors.push("skills/" + dir + "：目录名只能用小写字母、数字和连字符（1～64）");
    }
    const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text.trimStart());
    if (!match) {
      errors.push("skills/" + dir + "/SKILL.md：缺少 YAML frontmatter");
      continue;
    }
    let meta;
    try {
      meta = core.parseYaml(match[1]);
    } catch (error) {
      errors.push("skills/" + dir + "/SKILL.md：frontmatter 解析失败（" + error.message + "）");
      continue;
    }
    if (meta.name !== dir) errors.push("skills/" + dir + "/SKILL.md：frontmatter.name 必须与目录名一致");
    if (typeof meta.description !== "string" || !meta.description.trim()) {
      errors.push("skills/" + dir + "/SKILL.md：description 必填");
    } else if (chars(meta.description) > LIMITS.descriptionMax) {
      errors.push("skills/" + dir + "/SKILL.md：description 超过 1024 字符");
    }
    const display = meta.metadata;
    if (!display || typeof display !== "object" || Array.isArray(display)) {
      errors.push("skills/" + dir + "/SKILL.md：metadata 必须是对象（至少含 display_name / display_description）");
    } else {
      for (const [field, max] of [["display_name", LIMITS.displayNameMax], ["display_description", LIMITS.displayDescriptionMax]]) {
        const value = display[field];
        if (typeof value !== "string" || !value.trim()) errors.push("skills/" + dir + "/SKILL.md：metadata." + field + " 必填且非空");
        else if (chars(value) > max) errors.push("skills/" + dir + "/SKILL.md：metadata." + field + " 超过 " + max + " 字符");
      }
      if (display.icon !== undefined) {
        if (typeof display.icon !== "string" || !display.icon.startsWith("./")) errors.push("skills/" + dir + "/SKILL.md：metadata.icon 必须以 ./ 开头");
        else await checkIcon(join(skillsDir, dir), display.icon, "skills/" + dir + " metadata.icon", errors);
      }
    }
    skills.push(dir);
  }
  if (!skills.length) errors.push("skills/：至少需要一份 Skill");
  if (skills.length > LIMITS.skills) errors.push("skills/：Skill 数量超过 10");
  return skills;
}

/** 校验插件目录。 */
export async function validatePluginDir(root) {
  const errors = [];
  const warnings = [];
  let files = [];
  try {
    files = await collectFiles(root);
  } catch (error) {
    errors.push(error.message);
  }
  let totalBytes = 0;
  for (const rel of files) {
    const info = await stat(join(root, rel));
    totalBytes += info.size;
    if (info.size > LIMITS.fileBytes) errors.push(rel + "：单个文件解压后超过 2 MB");
    if (/\.(pem|key)$/i.test(rel)) warnings.push(rel + "：看起来像密钥文件，插件包不应包含凭据");
    if (/\.md$|\.json$|\.mjs$/.test(rel)) {
      const text = await readFile(join(root, rel), "utf8").catch(() => "");
      if (text.includes("BEGIN PRIVATE KEY")) errors.push(rel + "：包含私钥内容");
    }
  }
  if (files.length > LIMITS.entries) errors.push("文件数量超过 1024");
  if (totalBytes > LIMITS.zipBytes) errors.push("整包解压总量超过 16 MB");
  const skills = await validateSkills(root, errors);
  const manifest = await validatePluginManifest(root, errors);
  if (manifest) {
    const mcpPath = join(root, "mcp.json");
    try {
      const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
      if (!mcp.mcpServers || typeof mcp.mcpServers !== "object") errors.push("mcp.json：必须包含 mcpServers 对象");
      const servers = Object.keys(mcp.mcpServers || {});
      if (servers.length > LIMITS.mcpServers) errors.push("mcp.json：MCP 服务数量超过 10");
      for (const [key, server] of Object.entries(mcp.mcpServers || {})) {
        if (!server || typeof server !== "object") {
          errors.push("mcp.json：" + key + " 必须是对象");
          continue;
        }
        if (server.type !== "streamable-http" && server.type !== "sse") errors.push("mcp.json：" + key + "：type 只支持 streamable-http / sse");
        if (typeof server.url !== "string" || !/^https:\/\//.test(server.url)) errors.push("mcp.json：" + key + "：url 必须是 HTTPS 绝对地址");
        else if (/^https:\/\/(localhost|127\.|\[::1\])/.test(server.url)) errors.push("mcp.json：" + key + "：不允许 localhost / 回环地址");
      }
    } catch (error) {
      if (error.code !== "ENOENT") errors.push("mcp.json：解析失败（" + error.message + "）");
    }
  }
  return { ok: errors.length === 0, errors, warnings, files, totalBytes, skills, name: manifest && manifest.name, version: manifest && manifest.version };
}

/** 校验 ZIP 文件（解压到临时目录后按目录规则校验，另查 ZIP 级限额）。 */
export async function validatePluginArchive(buffer) {
  const errors = [];
  if (buffer.length > LIMITS.zipBytes) errors.push("ZIP 文件超过 16 MB");
  let entries;
  try {
    entries = readZip(buffer);
  } catch (error) {
    return { ok: false, errors: [...errors, error.message], warnings: [], files: [], totalBytes: buffer.length, skills: [] };
  }
  if (entries.length > LIMITS.entries) errors.push("ZIP 条目数超过 1024");
  const seen = new Set();
  for (const entry of entries) {
    if (entry.path.startsWith("/") || entry.path.split("/").includes("..") || entry.path.includes("\\")) {
      errors.push("ZIP 条目路径不安全：" + entry.path);
    }
    if (seen.has(entry.path)) errors.push("ZIP 条目重复：" + entry.path);
    seen.add(entry.path);
    if (entry.data.length > LIMITS.fileBytes) errors.push("ZIP 条目超过 2 MB：" + entry.path);
  }
  const tmp = await mkdtemp(join(tmpdir(), "doubao-plugin-"));
  try {
    for (const entry of entries) {
      const target = resolve(join(tmp, entry.path));
      if (!isInside(tmp, target)) {
        errors.push("ZIP 条目逃逸出包根：" + entry.path);
        continue;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, entry.data);
    }
    const dirReport = await validatePluginDir(tmp);
    return {
      ...dirReport,
      errors: [...errors, ...dirReport.errors],
      ok: errors.length === 0 && dirReport.ok,
      compressedBytes: buffer.length,
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
