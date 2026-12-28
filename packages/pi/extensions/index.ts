/**
 * pi-wiki — Pi 扩展（llm-wiki 通用知识库，OKF v0.3）。
 *
 * 复用 @sidleo3/llm-wiki-core 的全部逻辑（与 DSH 插件 / skill CLI 同一实现），
 * 注册 15 个 wiki_* 工具 + wiki_local（当前工作区 Wiki），并在 before_agent_start
 * 每回合刷新：恒定引导 + 当前 bundle/目录/APPEND 规则 + 当前工作区 Wiki 上下文。
 * 数据目录默认 ~/.agents/wiki，环境变量 PI_WIKI_DATA_DIR 覆盖；多目录用命名 bundle
 * （注册表 ~/.agents/wiki-registry.json，env WIKI_REGISTRY_FILE 覆盖），wiki_use
 * 总是写全局默认（没有临时切换）。
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getLocale, t as tr } from "../vendor-core/lib/i18n.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 扩展版本（写入门控的 producer 版本；随 package.json 同步）。 */
const PI_VERSION = "0.11.1";

// 加载 core：优先同包 vendor-core（复制安装/自包含），回退本仓库 packages/core（开发态）
let corePromise: Promise<any> | null = null;
function loadCore(): Promise<any> {
  if (corePromise) return corePromise;
  const vendorPath = path.join(__dirname, "..", "vendor-core", "index.mjs");
  corePromise = import(vendorPath).catch(async () => {
    const devPath = path.join(__dirname, "..", "..", "core", "index.mjs");
    return import(devPath);
  });
  return corePromise;
}

const WIKI_GUIDELINES = [
  tr(
    "llm-wiki 知识库（OKF v0.3）：概念 = frontmatter(type 必填)+正文的 .md 文件，收录反复要用到的知识（事实与结构、约定与口径、流程与规范、经验与坑点），目录自由分层，真实链接交叉引用；index.md/log.md/AGENTS.md 是保留文件。",
    "llm-wiki knowledge base (OKF v0.3): a concept is a .md file with frontmatter (type required) + body, capturing knowledge that is reused (facts and structures, conventions and definitions, workflows and standards, experience and pitfalls). Directories may be nested freely, and concepts cross-reference each other with real links; index.md/log.md/AGENTS.md are reserved files.",
  ),
  tr(
    "【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查，或用户说「按我们的规定」「上次那个坑」时——先查库再回答，别凭记忆。",
    "【When you must query the wiki】When you need to cite existing facts or structures (fields/interfaces/checklists/glossaries), follow existing conventions or definitions (algorithms/naming/workflows/permissions), when prior practices and red lines apply before acting, when something doesn't add up or is inconsistent and needs investigation, or when the user says “per our rules” or “that pitfall from last time” — query the wiki before answering; don't rely on memory.",
  ),
  tr(
    "做知识相关工作第一步先 wiki_list 看全貌（渐进披露），再 wiki_search / wiki_get 按需取明细。",
    "For knowledge-related work, the first step is wiki_list for the full picture (progressive disclosure), then wiki_search / wiki_get for details as needed.",
  ),
  tr(
    "wiki_get 自动附 backlinks（引用它的概念/坑点）。写入前先 wiki_rules <目录> 看 AGENTS.md 门控。",
    "wiki_get automatically includes backlinks (concepts/pitfalls that reference it). Before writing, run wiki_rules <directory> to check the AGENTS.md gate.",
  ),
  tr(
    "各分类目录 APPEND_SYSTEM_PROMPT.md 的正文每回合已注入 system prompt（【知识库自定义规则】段），照做；要复查或看某目录单独规则用 wiki_rules。",
    "The body of each category directory's APPEND_SYSTEM_PROMPT.md is injected into the system prompt every turn (the 【Knowledge base custom rules】 section); follow it. To review it or see a single directory's rules, use wiki_rules.",
  ),
  tr(
    "frontmatter 只用 OKF 字段，不引入自定义字段；断链 = 未写入知识由 lint 归集（wiki_create/update 会自动回报本次写入的断链；移动后路径失效的模糊链接用 wiki_lint 的 fix: true 改写）。",
    "Use only OKF fields in frontmatter; do not introduce custom fields. Broken links = knowledge not yet written, collected by lint (wiki_create/update automatically report broken links from that write; use wiki_lint with fix: true to rewrite fuzzy links whose paths became invalid after moving entries).",
  ),
  tr(
    "在线知识库用 wiki_sync：status 看远端/领先落后/冲突，sync 提交+拉取合并+推送（概念冲突会停止并报清单，index.md 自动重生成、log.md 取并集）；绝不 force push。",
    "For online wikis use wiki_sync: status shows remote/ahead-behind/conflicts; sync commits + fetches/merges + pushes (concept conflicts stop and report the list; index.md is regenerated automatically and log.md takes the union); never force push.",
  ),
].join("\n")

/** 恒定引导（与 DSH / MCP 的 SECTION_TEXT 同源，按 pi 形态改写配置行）。 */
const SECTION_TEXT = [
  tr("## 通用知识库（llm-wiki · OKF v0.3）", "## Common knowledge base (llm-wiki · OKF v0.3)"),
  tr(
    "> 收录反复要用到的知识：事实与结构、约定与口径、流程与规范、经验与坑点；目录自由分层（type 由各库自定），概念间用真实链接交叉引用。",
    "> Stores knowledge you will use repeatedly: facts and structures, conventions and definitions, processes and standards, experience and pitfalls. Directories are freely layered (each bundle defines its own types), and concepts cross-reference one another with real links.",
  ),
  tr(
    "> 【硬要求】涉及知识检索/写入的第一步：先 `wiki_list` 看全貌（渐进披露），再决定下一步——不要凭印象直接搜或写。",
    "> 【Hard requirement】Whenever a task involves knowledge retrieval or writing, start by calling `wiki_list` to see the full picture (progressive disclosure), then decide the next step — do not search or write from memory.",
  ),
  tr(
    "> 【何时必须查库】要引用既有事实或结构（字段/接口/清单/术语表）、要遵守既有约定或口径（算法/命名/流程/权限）、动手前有既有做法与红线、出现对不上或不一致要排查、或用户说「按我们的规定」「上次那个坑」时——先查库再回答。",
    "> 【When you must consult the knowledge base】When you need to cite existing facts or structures (fields, interfaces, lists, glossaries), follow established conventions or definitions (algorithms, naming, processes, permissions), respect existing practices or red lines before acting, investigate a mismatch or inconsistency, or the user mentions “per our rules” or “the pitfall from last time” — consult the knowledge base before answering.",
  ),
  tr("- 步骤1 wiki_list — 目录树 + 概念清单（type/title/id）", "- Step 1 wiki_list — directory tree + concept index (type/title/id)"),
  tr("- 步骤2 wiki_search — 关键词检索（匹配 frontmatter + 正文）", "- Step 2 wiki_search — keyword search (matches frontmatter + body)"),
  tr("- 步骤3 wiki_get — 读取单个概念完整正文（自动附 backlinks：引用它的坑点/概念）", "- Step 3 wiki_get — read one concept in full (automatically includes backlinks: pitfalls and concepts that reference it)"),
  tr("- wiki_create / wiki_update — 写入（门控读目录 AGENTS.md 规则，确认后带 human verified）", "- wiki_create / wiki_update — write (the gate reads the directory AGENTS.md rules; confirmed writes carry human verified)"),
  tr("- wiki_validate — OKF v0.3 合规校验；wiki_lint — 体检（断链/孤儿/过期/缺 index）；wiki_migrate — v0.2 → v0.3 迁移（默认干跑）", "- wiki_validate — OKF v0.3 compliance check; wiki_lint — health check (broken links, orphans, stale pages, missing index); wiki_migrate — v0.2 → v0.3 migration (dry run by default)"),
  tr("- wiki_ingest — 摄取外部资料（文件/目录/URL → 原件 + 抽取缓存 + 编译指引）；编译候选概念由 agent 用 wiki_create 生成 status: draft 与来源脚注，人工确认后才 confirmed。见 wiki_help ingest；wiki_deprecate — 目录级批量停用（status: deprecated）", "- wiki_ingest — ingest external material (file/directory/URL → raw + extraction cache + compilation guide); the agent compiles status: draft candidates with wiki_create and source footnotes, confirming with the user before confirmed. See wiki_help ingest; wiki_deprecate — directory-level bulk deprecation (status: deprecated)"),
  tr("- wiki_dirs — 查看已配置的目录分支；wiki_use <name> — 切换全局默认分支（写注册表 active，影响所有形态与新会话）", "- wiki_dirs — list configured directory branches; wiki_use <name> — switch the global default branch (writes active to the registry; affects all forms and new sessions)"),
  tr("- wiki_sync — 在线知识库同步（Git 远端，status/sync/pull/push/init/clone）：提交+拉取合并+推送；冲突停下来报清单，绝不 force/覆盖。见 wiki_help sync。", "- wiki_sync — online knowledge base sync (Git remote, status/sync/pull/push/init/clone): commit + fetch/merge + push; on conflicts, stop and report the list, never force or overwrite. See wiki_help sync."),
  tr("- wiki_local — 当前工作区/项目 Wiki（list/search/get/rules/create/update/validate/migrate）；有工作区时自动可用。", "- wiki_local — current workspace/project Wiki (list/search/get/rules/create/update/validate/migrate); available automatically when there is a workspace."),
  tr("- 命名目录：wiki_dirs 查看、wiki_use 切换；注册新目录编辑 `~/.agents/wiki-registry.json`，或在插件配置 dataDirs 声明（本形态无图形化配置）。", "- Named directories: list with wiki_dirs, switch with wiki_use; to register a new directory, edit `~/.agents/wiki-registry.json` or declare it in the plugin config dataDirs (this form has no graphical settings)."),
  tr("- wiki_help — 查机制文档（保留文件/怎么写 AGENTS.md/怎么写 APPEND_SYSTEM_PROMPT.md/frontmatter/门控/多目录）。想给某分类加行为规则 → 在该目录建 APPEND_SYSTEM_PROMPT.md（正文即追加的 system prompt）；想定写门控 → 在该目录 AGENTS.md 写「## 门控」节。详情 wiki help。", "- wiki_help — read mechanics docs (reserved files / how to write AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md / frontmatter / gate / multiple directories). To add behavior rules to a category, create APPEND_SYSTEM_PROMPT.md in that directory (its body is appended to the system prompt); to define a write gate, add a `## 门控` section to that directory’s AGENTS.md. Run wiki help for details."),
].join("\n")

const MAX_CONTEXT_CHARS = 12000

/** 当前 bundle 名 + 路径 + 可用目录 + 各目录 APPEND 规则（与 DSH 的会话层同结构）。 */
async function buildContextText(core: any, active: any, maxChars = MAX_CONTEXT_CHARS): Promise<string> {
  const lines = [tr(
    `当前知识库：${active.name || "default"}（${active.path}）`,
    `Current knowledge base: ${active.name || "default"} (${active.path})`,
  )];
  try {
    const tree = await core.listBundle(active.path);
    if (tree.length) lines.push(tr(
      `可用目录：${tree.map((t: any) => t.dir || "(root)").join("、")}`,
      `Available directories: ${tree.map((t: any) => t.dir || "(root)").join(", ")}`,
    ));
  } catch {
    // 读盘失败不影响规则注入
  }
  try {
    const prompts = await core.collectInjectPrompts(active.path);
    if (prompts.length) {
      lines.push("", tr(
        "【知识库自定义规则】以下内容来自各目录 APPEND_SYSTEM_PROMPT.md（用户为该分类定义的 system prompt 追加）：",
        "【Knowledge base custom rules】The content below comes from each directory’s APPEND_SYSTEM_PROMPT.md (user-defined additions to the system prompt for that category):",
      ), "");
      for (const p of prompts) {
        lines.push(p.dir ? `### [${p.dir}]` : tr("### (bundle 根规则)", "### (bundle root rules)"), "", p.content, "");
      }
    }
  } catch {
    // 注入失败不影响描述层（静默降级）
  }
  let text = lines.join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + tr("\n…（上下文超限截断）", "\n… (context truncated at limit)");
  return text;
}
;

const textOut = { text: Type.String() };
const ok = (text: string) => ({ content: [{ type: "text", text }], details: {}, text });
const err = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  const text = tr(`错误：${message}`, `Error: ${message}`);
  return { content: [{ type: "text", text }], details: {}, text };
};
const listVal = (v: unknown): string[] =>
  v === undefined || v === null || v === ""
    ? []
    : String(v).split(/\s*,\s*/).filter(Boolean);

/**
 * 输出上限（与 DSH 形态的 maxGetChars 默认一致）。
 * pi 原先没有上限、直接整段返回，概览远小于它；接上截断只为兜住「目录/示例极多」的极端
 * 情况，且截断时**必定自述**（core 的 truncateByLine 保证），不静默丢内容。
 */
const MAX_GET_CHARS = 40000;

/**
 * 按整行截断兜底（概念行含长路径，字符级 slice 会切出半条路径）。
 * 旧 vendor 缺该函数时退回原样返回——概览本身远低于上限，不发提示比切断半行安全。
 */
function truncateOut(core: any, text: string): string {
  if (typeof core.truncateByLine === "function") {
    try {
      return core.truncateByLine(text, MAX_GET_CHARS);
    } catch {
      // 见上：退回原样
    }
  }
  return text;
}

/**
 * 目录概览渲染（方案 A，见 core/lib/overview.mjs）。
 *
 * 平铺全部条目会撞宿主输出上限被**字符级硬切**（真实库 364 概念只完整给出 184 个，
 * 180 个静默丢失），而 wiki_list 的定位是「第一步看全貌」——给半份且不说比不给更危险。
 * pi 形态本身没有 maxGetChars，但仍统一走概览：五形态输出语义一致，模型换宿主不会看到
 * 两套「全貌」。`renderOverview` 同样来自 vendor / 开发态 core，旧 vendor 快照可能缺失 →
 * 退回平铺（不抛错）。
 */
function renderOverview(core: any, tree: any, scopeNote: string): string {
  if (typeof core.renderOverview === "function") {
    try {
      return core.renderOverview(tree, scopeNote ? { scopeNote } : {});
    } catch {
      // 渲染失败退回平铺（见下）
    }
  }
  const dirs: any[] = Array.isArray(tree) ? tree : [];
  const lines: string[] = [];
  for (const t of dirs) {
    lines.push(`[${t.dir || "(root)"}]`);
    for (const c of t.concepts || []) {
      lines.push(`  ${c.type ? `${c.type}: ` : ""}${c.title || ""}  (${c.id || ""})${c.status === "deprecated" ? " [deprecated]" : ""}`);
    }
  }
  const total = dirs.reduce((n, t) => n + (t.concepts ? t.concepts.length : 0), 0);
  lines.push(`\n${tr(`共 ${total} 个概念。`, `${total} ${total === 1 ? "concept" : "concepts"} in total.`)}`);
  return lines.join("\n");
}

/**
 * 概念行渲染：`type: title  (id)  ->  </abs/path.md>`（见 core/lib/ref.mjs 的来由：
 * 工具只给 bundle 相对 id，宿主会把它当 cwd 相对路径 → bundle 挂在 cwd 之外时必死链）。
 *
 * `formatConceptRef` 来自 vendor-core / 开发态 core——自包含安装的 vendor 可能是**没有
 * ref.mjs 的旧快照**（此时 vendor import 成功但不含该函数），故降级为旧形态而非抛错。
 * id 始终是概念身份，这里只追加展示用路径。
 */
function formatRef(core: any, root: string, concept: any, opts?: { typePrefix?: string }): string {
  if (typeof core.formatConceptRef === "function") {
    try {
      return core.formatConceptRef(root, concept, opts);
    } catch {
      // 渲染失败（异常 root 等）不该拖垮整个工具调用
    }
  }
  const prefix = (opts && opts.typePrefix) || "";
  return `${prefix}${concept && concept.type ? `${concept.type}: ` : ""}${(concept && concept.title) || ""}  (${(concept && concept.id) || ""})`;
}

/**
 * 概念 id → 附加在 `# title  (id)` 行尾的绝对路径后缀；拿不到就返回空串（旧输出）。
 * 用 core 的 conceptLinkTarget（含尖括号、内部已含 `?`/控制字符降级）——
 * 尖括号必加：bundle 路径可能含空格（如 `.../My Documents/my wiki/...`），
 * 不加 `<>` 会被 CommonMark 在第一个空格处截断。形态由 core 统一，避免五形态漂移。
 */
function absSuffix(core: any, root: string, id: string): string {
  if (typeof core.conceptLinkTarget !== "function") return "";
  try {
    const target = core.conceptLinkTarget(root, id);
    return target ? `  ->  ${target}` : "";
  } catch {
    return "";
  }
}

/**
 * wiki_local 的英文文案优先取 core 的本地化工具定义（旧 vendor 快照没有
 * buildLocalWikiTool 时退回内置英文）；中文保持本形态既有措辞。
 */
function localWikiField(localWikiDef: any, key: string | null, zh: string, en: string): string {
  if (getLocale() === "en" && localWikiDef) {
    const candidate = key
      ? localWikiDef.parameters?.properties?.[key]?.description
      : localWikiDef.description;
    if (typeof candidate === "string" && candidate && !/[\u4e00-\u9fff]/.test(candidate)) return candidate;
  }
  return tr(zh, en);
}

function registerTools(pi: ExtensionAPI, config: Record<string, unknown>, localWikiDef: any = null): void {
  const guidelines = () => [WIKI_GUIDELINES];

  /** 当前生效 bundle 根（全局默认：注册表 active 或 default；pi 无会话态）。 */
  async function resolveDir(): Promise<string> {
    const core = await loadCore();
    const r = await core.resolveBundleRoot(config, {});
    return r.path;
  }
  // wiki_list
  pi.registerTool({
    name: "wiki_list",
    label: "Wiki List",
    description: tr(
      "列出 llm-wiki 知识库（OKF v0.3 bundle）的目录概览（目录 → 概念数 + 类型分布 + 少量示例）。【硬要求】做知识相关工作第一步先调用本工具看全貌。本工具只给目录概览，不给全部条目：取具体内容用 wiki_search，已知 id 用 wiki_get。",
      "Show a directory overview of the llm-wiki knowledge base (OKF v0.3 bundle): directories → concept counts, type distribution, and a few examples. 【Hard requirement】As the first step of any knowledge-related work, call this tool to see the full picture. This tool only returns the directory overview, not every entry: use wiki_search for specific content, and wiki_get when you already know the id.",
    ),
    promptSnippet: tr("知识库列表：知识工作第一步先 wiki_list 看目录概览与概念全貌", "Knowledge base list: start knowledge work with wiki_list for the directory overview and the full concept index"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      type: Type.Optional(Type.String({ description: tr("按 type 过滤（Table / Attested Computation / Pitfall / Metric…）", "Filter by type (Table / Attested Computation / Pitfall / Metric…)") })),
      status: Type.Optional(Type.String({ description: tr("按 status 过滤（draft/stable/deprecated）", "Filter by status (draft/stable/deprecated)") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const tree = await core.listBundle(dataDir, { type: params.type, status: params.status });
        if (!tree.length) return ok(tr("（知识库为空或过滤后无概念）", "(The knowledge base is empty or no concepts match the filter)"));
        // 目录概览而非平铺：平铺会撞输出上限被字符级硬切（真实库 364 概念只完整给出 184 个）
        const scopeNote = [params.type ? `type=${params.type}` : "", params.status ? `status=${params.status}` : ""].filter(Boolean).join(" ");
        return ok(truncateOut(core, renderOverview(core, tree, scopeNote)));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_search
  pi.registerTool({
    name: "wiki_search",
    label: "Wiki Search",
    description: tr(
      "搜索 llm-wiki 知识库：匹配 frontmatter（type/title/description/tags）+ 正文；词元拆分、量词后缀兜底、强匹配 ★ 排前；支持 type/tag 过滤。未命中提示 wiki_list / wiki_lint。结果行尾的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。",
      "Search the llm-wiki knowledge base across frontmatter (type/title/description/tags) and body text; supports token splitting and a suffix fallback for unit words; strong matches are marked ★ and ranked first. Supports type and tag filters. On no match, suggests wiki_list / wiki_lint. Result lines end with `-> <path>`, the entry’s real file path; when citing it, copy `[Title](<path>)` verbatim (keep the angle brackets).",
    ),
    promptSnippet: tr("知识库检索：用关键词/type/tag 缩小范围", "Knowledge base search: narrow results with keywords/type/tag"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      query: Type.String({ description: tr("关键词（空格分隔多词，任一词命中即命中）", "Keywords (space-separated; any term may match)") }),
      type: Type.Optional(Type.String({ description: tr("限定 type", "Restrict to this type") })),
      tag: Type.Optional(Type.String({ description: tr("限定标签（tags 精确包含）", "Restrict to this tag (exact membership in tags)") })),
      limit: Type.Optional(Type.Number({ description: tr("最多返回条数（默认 20）", "Maximum number of results (default 20)") })),
    }),
    async execute(_id, params) {
      try {
        const q = String(params.query || "").trim();
        if (!q) return ok(tr("query 不能为空", "query must not be empty"));
        const core = await loadCore();
        const dataDir = await resolveDir();
        const graph = await core.buildGraph(dataDir);
        const res = core.searchGraph(graph, q, { type: params.type, tag: params.tag, limit: params.limit || 20 });
        if (!res.length) return ok(tr(
          "无匹配。若这是工作中真实存在的知识：可用 wiki_create 主动补录（探查类事实可直接记；口径/约定类先与用户确认）。或 wiki_list 看全貌 / wiki_lint 看缺失。",
          "No matches. If this knowledge genuinely exists in your work: use wiki_create to add it proactively (facts found through investigation can be recorded directly; metrics/conventions should be confirmed with the user first). Or use wiki_list for an overview / wiki_lint for gaps.",
        ));
        return ok(res.map((r: any) => `${formatRef(core, dataDir, r, { typePrefix: r.strong ? "★" : "" })}\n    ${r.description || ""}`).join("\n"));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_get
  pi.registerTool({
    name: "wiki_get",
    label: "Wiki Get",
    description: tr(
      "读取单个概念完整正文（id 或 title）。自动附 backlinks：引用它的概念（坑点/口径等），无需额外字段。标题行与 backlinks 行尾的 `-> <路径>` 是该条目的真实文件路径，引用时用 `[标题](<路径>)` 原样复制（尖括号必须保留）。",
      "Read a full concept by id or title. Automatically includes backlinks: concepts that reference it (pitfalls, definitions, etc.), with no extra fields needed. Title and backlink lines end with `-> <path>`, the entry’s real file path; when citing it, copy `[Title](<path>)` verbatim (keep the angle brackets).",
    ),
    promptSnippet: tr("知识库明细：按 id/title 读单个概念全文 + backlinks", "Knowledge base detail: read one concept in full by id/title + backlinks"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({ id: Type.String({ description: tr("Concept ID（如 tables/orders）或 title", "Concept ID (e.g. tables/orders) or title") }) }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const got = await core.getConcept(dataDir, params.id);
        if (!got) return ok(tr(
          `未找到: ${params.id}。若这是工作中真实存在的概念，可用 wiki_create 主动补录（探查类事实可直接记）。或 wiki_list 看全貌。`,
          `Not found: ${params.id}. If this concept genuinely exists in your work, use wiki_create to add it (facts found through investigation can be recorded directly). Or use wiki_list for an overview.`,
        ));
        if (got.ambiguous) return ok(tr(
          `标题「${params.id}」有多个候选: ${got.candidates.join(", ")}。请用完整 id。`,
          `Title "${params.id}" has multiple candidates: ${got.candidates.join(", ")}. Please use the full id.`,
        ));
        const lines = [
          `# ${got.title}  (${got.id})${absSuffix(core, dataDir, got.id)}`,
          `type: ${got.type}${got.meta.status ? ` | status: ${got.meta.status}` : ""}${got.meta.runtime ? ` | runtime: ${got.meta.runtime}` : ""}${(got.meta.generated || got.meta.verified) ? ` | trust: ${got.trust}` : ""}${got.supersededBy ? ` | superseded_by: ${got.supersededBy}` : ""}`,
          "",
          got.desc || "",
          "",
          `--- backlinks (${got.backlinks.length}) ---`,
          ...(got.backlinks.length ? got.backlinks.map((b: any) => `  ${formatRef(core, dataDir, b)}`) : [tr("  （无入链）", "  (no incoming links)")]),
          "",
          "--- body ---",
          got.body.trim(),
        ];
        return ok(lines.join("\n"));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_create
  pi.registerTool({
    name: "wiki_create",
    label: "Wiki Create",
    description: tr(
      "新增概念（纯 OKF frontmatter：type 必填 + title/description/tags…；sources 可通过 sources 参数传入，每项 {id,resource,title?}，正文用 [^id] 脚注；其余字段按需手写；generated/verified 由 confirmed 自动维护）。写入门控完全由目标目录链 AGENTS.md 的「## 门控」声明决定（子目录覆盖父目录；链上无声明则默认全部自动记录），需确认的类型以 confirmed:true 调用带 human verified。自动维护 log.md/index.md。",
      "Add a concept (pure OKF frontmatter: type required + title/description/tags…; pass sources via the sources parameter, each {id, resource, title?}, and cite with [^id] in the body; other fields can be written by hand when needed; generated/verified are maintained automatically via confirmed). The write gate is determined entirely by the `## 门控` declaration in the target directory chain’s AGENTS.md (child directories override parents; if no declaration on the chain, everything is auto-recorded by default). Types that require confirmation must be called with confirmed:true to carry human verified. Automatically maintains log.md/index.md.",
    ),
    promptSnippet: tr("知识库写入：新增概念；目录 AGENTS.md 门控决定是否需 confirmed:true", "Knowledge base write: add a concept; the directory AGENTS.md gate decides whether confirmed:true is required"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      path: Type.String({ description: tr("Concept ID（bundle 相对路径，不含 .md，如 tables/orders）", "Concept ID (bundle-relative path, omit .md, e.g. tables/orders)") }),
      type: Type.String({ description: tr("OKF type（Table / Attested Computation / Pitfall / Reference / Metric / Playbook…）", "OKF type (Table / Attested Computation / Pitfall / Reference / Metric / Playbook…)") }),
      title: Type.Optional(Type.String({ description: tr("显示名，缺省用文件名", "Display name; defaults to the file name") })),
      description: Type.Optional(Type.String({ description: tr("一句话摘要", "One-sentence summary") })),
      body: Type.Optional(Type.String({ description: tr("markdown 正文（# Schema / # Computation / # Gotchas…）", "Markdown body (# Schema / # Computation / # Gotchas…)") })),
      tags: Type.Optional(Type.String({ description: tr("逗号分隔标签", "Comma-separated tags") })),
      status: Type.Optional(Type.String({ description: "draft/stable/deprecated" })),
      sources: Type.Optional(Type.Array(Type.Object({
        id: Type.Optional(Type.String()),
        resource: Type.String(),
        title: Type.Optional(Type.String()),
      }))),
      superseded_by: Type.Optional(Type.String({ description: tr("仅 deprecated 时使用：替代概念的路径（如 /metrics/gross-margin.md）", "Only with deprecated: path to the replacement concept (e.g. /metrics/gross-margin.md)") })),
      confirmed: Type.Optional(Type.Boolean({ description: tr("true=用户已确认（写入带 human verified）", "true = user confirmed (writes human verified)") })),
      user: Type.Optional(Type.String({ description: tr("确认人标识，形如 alice", "Confirmer identifier, e.g. alice") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const dir = path.posix.dirname(params.path) === "." ? "" : path.posix.dirname(params.path);
        const gate = await core.gateForType(dataDir, dir, params.type);
        if (gate.needConfirm && !params.confirmed) {
          return ok(tr(
            `该写入需用户确认（AGENTS.md 门控规则${gate.via ? ` ${gate.via}` : ""}要求 ${params.type} 类写入需 human 确认）。请先展示拟改动内容并征得同意后以 confirmed:true 调用。`,
            `This write requires user confirmation (the AGENTS.md gate rule${gate.via ? ` ${gate.via}` : ""} requires human confirmation for writes of type ${params.type}). Show the proposed change to the user and get consent first, then call again with confirmed:true.`,
          ));
        }
        const created = await core.createConcept(dataDir, {
          id: params.path,
          type: params.type,
          title: params.title,
          description: params.description,
          body: params.body,
          tags: listVal(params.tags),
          status: params.status,
          sources: params.sources,
          supersededBy: params.superseded_by,
          opts: { confirmed: params.confirmed === true, user: params.user || "human:unknown", producer: "@sidleo3/pi-wiki", version: PI_VERSION },
        });
        return ok(tr(`已创建 ${created.id}`, `Created ${created.id}`) + `${absSuffix(core, dataDir, created.id)}${core.formatLinkReport(created.linkReport)}`);
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_update
  pi.registerTool({
    name: "wiki_update",
    label: "Wiki Update",
    description: tr("更新已有概念：只更新传入字段；trust 自动刷新；confirmed 追加 human verified。", "Update an existing concept: only supplied fields change; trust is refreshed automatically; confirmed appends human verified."),
    promptSnippet: tr("知识库更新：改已有概念字段/正文", "Knowledge base update: edit an existing concept's fields/body"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      id: Type.String({ description: "Concept ID" }),
      title: Type.Optional(Type.String()),
      description: Type.Optional(Type.String()),
      body: Type.Optional(Type.String()),
      type: Type.Optional(Type.String()),
      status: Type.Optional(Type.String()),
      superseded_by: Type.Optional(Type.String({ description: tr("仅 deprecated 时使用：替代概念的路径", "Only with deprecated: path to the replacement concept") })),
      tags: Type.Optional(Type.String()),
      sources: Type.Optional(Type.Array(Type.Object({
        id: Type.Optional(Type.String()),
        resource: Type.String(),
        title: Type.Optional(Type.String()),
      }))),
      confirmed: Type.Optional(Type.Boolean({ description: tr("true=用户已确认", "true = user confirmed") })),
      user: Type.Optional(Type.String()),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const updated = await core.updateConcept(dataDir, params.id, {
          title: params.title,
          description: params.description,
          body: params.body,
          type: params.type,
          status: params.status,
          supersededBy: params.superseded_by,
          tags: params.tags !== undefined ? listVal(params.tags) : undefined,
          sources: params.sources,
          opts: { confirmed: params.confirmed === true, user: params.user || "human:unknown", producer: "@sidleo3/pi-wiki", version: PI_VERSION },
        });
        return ok(tr(`已更新 ${params.id}`, `Updated ${params.id}`) + `${absSuffix(core, dataDir, params.id)}${core.formatLinkReport(updated.linkReport)}`);
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_validate
  pi.registerTool({
    name: "wiki_validate",
    label: "Wiki Validate",
    description: tr(
      "校验知识库 OKF v0.3 合规（frontmatter 可解析为 YAML mapping；index/log 结构正确；无 type 的 .md 不算概念）。缺可选字段/断链不判失败。",
      "Validate that the knowledge base complies with OKF v0.3 (frontmatter parses as a YAML mapping; index/log structure is valid; .md files without type are not concepts). Missing optional fields or broken links do not fail validation.",
    ),
    promptSnippet: tr("知识库校验：新增/修改后确认 OKF 合规", "Knowledge base validation: confirm OKF compliance after adding or modifying concepts"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({}),
    async execute() {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const v = await core.validateBundle(dataDir);
        const lines = [v.ok ? tr("OKF v0.3 合规 ✓", "OKF v0.3 compliant ✓") : tr("不合规：", "Not compliant:")];
        for (const e of v.errors) lines.push("ERROR " + e);
        for (const w of v.warnings) lines.push("warn " + w);
        return ok(lines.join("\n"));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_migrate
  pi.registerTool({
    name: "wiki_migrate",
    label: "Wiki Migrate",
    description: tr(
      "把当前知识库迁移到 OKF v0.3：升级根 index.md 的 okf_version（保留 title/description/license 等既有元数据）、把按文件目录解析不到但按 bundle 根可解析的裸路径改成 / 开头、移除 log.md frontmatter，并报告信任层级降级。默认干跑；apply: true 才落盘，落盘后自动校验。",
      "Migrate the current knowledge base to OKF v0.3: upgrade okf_version in root index.md (keeping title/description/license and other metadata), rewrite bare paths that resolve only from the bundle root to /-prefixed paths, remove log.md frontmatter, and report trust tier downgrades. Dry run by default; apply: true writes changes and validates.",
    ),
    promptSnippet: tr("知识库迁移：把 v0.2 bundle 升级到 OKF v0.3（默认干跑）", "Knowledge base migration: upgrade a v0.2 bundle to OKF v0.3 (dry run by default)"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      apply: Type.Optional(Type.Boolean({ description: tr("true=落盘（默认干跑，只返回将改写的清单）", "true = write changes (default is a dry run that lists pending rewrites)") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const r = await core.migrateBundle(dataDir, { apply: params.apply === true });
        return ok(core.formatMigrateReport(r));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_lint
  pi.registerTool({
    name: "wiki_lint",
    label: "Wiki Lint",
    description: tr(
      "知识库体检：断链（提及但无目标=未写入知识）、模糊链接（路径已失效/靠短名命中，fix 可改写）、孤儿页、过期（stale_after）、缺 index、缺 description、重复标题。",
      "Knowledge base health check: broken links (mentioned but no target = knowledge not yet written), fuzzy links (stale path / matched by short name; fix can rewrite them), orphan pages, stale pages (stale_after), missing index, missing description, duplicate titles.",
    ),
    promptSnippet: tr("知识库体检：断链/模糊链接/孤儿/过期/缺 index", "Knowledge base health check: broken/fuzzy links, orphans, stale pages, missing index"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      fix: Type.Optional(Type.Boolean({ description: tr("true=顺带改写模糊链接（默认只返回将改写的清单）", "true = also rewrite fuzzy links (by default only returns the pending list)") })),
      apply: Type.Optional(Type.Boolean({ description: tr("配合 fix：true 才真正落盘，缺省干跑", "With fix: true writes changes to disk; default is a dry run") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        // fix 先跑，再体检——摘要与清单反映的是改后状态
        const fixed = params.fix ? await core.relinkBundle(dataDir, { apply: params.apply === true }) : null;
        const l = await core.lintBundle(dataDir);
        const lines = l.issues.length ? l.issues.map((i: any) => `${i.sev === "warn" ? "WARN" : "info"} [${i.kind}] ${i.msg}`) : ["lint clean ✓"];
        if (fixed) lines.push(core.formatRelinkReport(fixed));
        lines.push(`\nsummary: ${JSON.stringify(l.summary)}`);
        return ok(lines.join("\n"));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_ingest
  pi.registerTool({
    name: "wiki_ingest",
    label: "Wiki Ingest",
    description: tr(
      "登记外部源文件、目录或 http(s) URL：保存不可变原件、抽取文本缓存（按内容哈希 + 抽取器版本跳过未变内容），生成带编译指引的 type: Reference 来源页。下一步由宿主 agent 用 wiki_create 生成 status: draft、带 sources 与脚注的候选概念；人工确认后带 confirmed: true。",
      "Register an external source file, directory, or http(s) URL: store an immutable raw copy, extract text into a cache (content hash + extractor version skip unchanged input), and create a type: Reference source page with compilation guidance. Next, the host agent uses wiki_create for status: draft candidates with sources and footnotes; after human confirmation use confirmed: true.",
    ),
    promptSnippet: tr("知识库收录：摄取外部资料并准备编译候选概念", "Knowledge base ingest: ingest external material and prepare candidate concepts for compilation"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      source: Type.String({ description: tr("本地文件路径、目录路径或 http(s) URL", "Local file path, directory path, or http(s) URL") }),
      ref_dir: Type.Optional(Type.String({ description: tr("登记目录（缺省 references）", "Reference directory (default references)") })),
      allow_private: Type.Optional(Type.Boolean({ description: tr("true=允许本机/内网 URL（默认拒绝私网/环回/保留地址；仅在可信场景使用）", "true = allow local/intranet URLs (private/loopback/reserved addresses are blocked by default; use only in trusted settings)") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const r = await core.ingestSource(dataDir, { source: params.source, refDir: params.ref_dir, allowPrivate: params.allow_private === true }, { producer: "@sidleo3/pi-wiki", version: PI_VERSION });
        return ok(core.formatIngestReport(r));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_deprecate
  pi.registerTool({
    name: "wiki_deprecate",
    label: "Wiki Deprecate",
    description: tr(
      "目录级批量停用：把某目录（含子目录）下全部概念标 status: deprecated（数据零删除，可恢复）。",
      "Directory-level deprecation: mark all concepts in a directory (including subdirectories) status: deprecated (no data deleted; reversible).",
    ),
    promptSnippet: tr("知识库停用：整目录批量标 deprecated", "Knowledge base deprecation: bulk-mark a directory as deprecated"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({ path: Type.Optional(Type.String({ description: tr("目录（bundle 相对，如 tables；空=全库）", "Directory (bundle-relative, e.g. tables; empty = entire bundle)") })) }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const r = await core.deprecateDir(dataDir, String(params.path || ""));
        return ok(tr(
          `已停用 ${r.deprecated}/${r.total} 个概念`,
          `Deprecated ${r.deprecated}/${r.total} ${r.total === 1 ? "concept" : "concepts"}`,
        ));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_rules
  pi.registerTool({
    name: "wiki_rules",
    label: "Wiki Rules",
    description: tr(
      "查看某目录生效的规则：APPEND_SYSTEM_PROMPT.md（行为规则，= 每回合注入 system prompt 的内容）+ AGENTS.md（门控/写入规则，向上遍历取最近、子覆盖父）。不带 path 时返回本 bundle 全部 APPEND 规则 + 根 AGENTS.md。写入前先看它确认门控。",
      "View the effective rules for a directory: APPEND_SYSTEM_PROMPT.md (behavior rules = content injected into the system prompt every turn) + AGENTS.md (gate/write rules, resolved upward to the nearest and overridden by children). With no path, returns all APPEND rules in this bundle + the root AGENTS.md. Check it before writing to confirm the gate.",
    ),
    promptSnippet: tr("知识库规则：目录行为规则（APPEND）+ 写入门控（AGENTS.md）", "Knowledge base rules: directory behavior rules (APPEND) + write gate (AGENTS.md)"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({ path: Type.Optional(Type.String({ description: tr("目录（bundle 相对，空=根；不传则返回全部 APPEND）", "Directory (bundle-relative; empty = root; omit to return all APPENDs)") })) }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const dataDir = await resolveDir();
        const dir = String(params.path || "");
        if (!dir) {
          const appends = await core.collectInjectPrompts(dataDir);
          const rules = await core.resolveRules(dataDir, "");
          const text = core.formatRuleContext({ dir: "", appends, rules }, {
            title: tr(
              "【本 bundle 全部规则】（APPEND 为行为规则，= 本应被注入 system prompt 的全文）",
              "[All rules in this bundle] (APPEND files are behavior rules = the full text injected into the system prompt)",
            ),
          });
          return ok(text || tr("（无规则：既无 APPEND_SYSTEM_PROMPT.md 也无 AGENTS.md）", "(no rules: neither APPEND_SYSTEM_PROMPT.md nor AGENTS.md exists)"));
        }
        const text = core.formatRuleContext(await core.ruleContextFor(dataDir, dir));
        return ok(text || tr(`（${dir} 无生效规则）`, `(no effective rules for ${dir})`));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_dirs
  pi.registerTool({
    name: "wiki_dirs",
    label: "Wiki Dirs",
    description: tr(
      "查看全部 wiki 目录分支（命名 bundle）与当前激活项。bundle 来源：注册表 ~/.agents/wiki-registry.json ∪ 插件配置 dataDirs（同名配置优先）；隐式 default 兜底。注册新目录：编辑注册表；切换用 wiki_use。详见 wiki_help bundle。",
      "List all wiki directory branches (named bundles) and the currently active one. Bundle sources: registry ~/.agents/wiki-registry.json ∪ plugin config dataDirs (config wins on duplicate names); implicit default as fallback. Register a new directory: edit the registry; switch with wiki_use. See wiki_help bundle.",
    ),
    promptSnippet: tr("知识库分支：查看已注册目录与当前激活项", "Knowledge base branches: list registered directories and the active one"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({}),
    async execute() {
      try {
        const core = await loadCore();
        const rows = await core.listBundles(config);
        const active = await resolveDir();
        const lines = rows.map((r: any) => `${r.active ? "*" : " "} [${r.name}] ${r.path}${r.active ? tr("  ← 全局默认", "  ← global default") : ""}`);
        lines.push(tr(`\n当前生效目录：${active}`, `\nActive directory: ${active}`));
        lines.push(tr(
          "\n切换：wiki_use <name>（全局默认）；注册新目录：~/.agents/wiki-registry.json（详见 wiki_help bundle）。",
          "\nSwitch: wiki_use <name> (global default); register a new directory: ~/.agents/wiki-registry.json (see wiki_help bundle for details).",
        ));
        return ok(lines.join("\n"));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_use
  pi.registerTool({
    name: "wiki_use",
    label: "Wiki Use",
    description: tr(
      "切换当前 wiki 目录分支（全局默认，写注册表 ~/.agents/wiki-registry.json 的 active，影响所有形态与新会话）。name = bundle 名（wiki_dirs 查看）或 default。",
      "Switch the current wiki directory branch (global default; writes active in the registry ~/.agents/wiki-registry.json, affecting all forms and new sessions). name = bundle name (see wiki_dirs) or default.",
    ),
    promptSnippet: tr("知识库切换：改全局默认目录分支（写注册表 active）", "Knowledge base switch: change the global default directory branch (writes active to the registry)"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      name: Type.String({ description: tr("bundle 名（wiki_dirs 查看）或 default", "Bundle name (see wiki_dirs) or default") }),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const resolved = await core.resolveBundleRoot(config, { name: params.name });
        await core.writeRegistryActive(resolved.name);
        return ok(tr(
          `[${resolved.name}] ${resolved.path}（已设为全局默认，所有形态与新会话生效）`,
          `[${resolved.name}] ${resolved.path} (set as the global default; affects all forms and new sessions)`,
        ));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_help
  pi.registerTool({
    name: "wiki_help",
    label: "Wiki Help",
    description: tr(
      "查 llm-wiki 机制文档：保留文件一览 / 怎么写目录 AGENTS.md / 怎么写 APPEND_SYSTEM_PROMPT.md（分类行为注入）/ OKF frontmatter 速查 / 门控判定逻辑。想给分类加行为规则或门控时先查它。",
      "Look up llm-wiki mechanics documentation: reserved files overview / how to write directory AGENTS.md / how to write APPEND_SYSTEM_PROMPT.md (category behavior injection) / OKF frontmatter cheat sheet / gate logic. Check it before adding behavior rules or gates to a category.",
    ),
    promptSnippet: tr("机制文档：查保留文件/AGENTS/APPEND 写法", "Mechanics docs: reserved files / how to write AGENTS.md and APPEND_SYSTEM_PROMPT.md"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({ topic: Type.Optional(Type.String({ description: tr("主题：quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt（缺省 quickstart）", "Topic: quickstart | files | agents | append | frontmatter | gate | bundle | sync | ingest | migrate | prompt (default quickstart)") })) }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        return ok(core.getHelp(params.topic));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_sync —— 在线知识库同步（本地目录→Git 远端），与 DSH 形态同一 core 实现
  pi.registerTool({
    name: "wiki_sync",
    label: "Wiki Sync",
    description: tr(
      "在线知识库同步：本地目录走 Git 远端（status/sync/pull/push/init/clone）。index.md 重生成、log.md 取并集；概念冲突停下来报清单，绝不 force/覆盖。",
      "Online knowledge base sync: sync a local directory through a Git remote (status/sync/pull/push/init/clone). index.md is regenerated and log.md takes the union; concept conflicts stop and report the list — never force or overwrite.",
    ),
    promptSnippet: tr("在线知识库同步：Git 远端（status/sync/pull/push/init/clone）", "Online knowledge base sync: Git remote (status/sync/pull/push/init/clone)"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      action: Type.String({ description: "status | sync | pull | push | init | clone", enum: ["status", "sync", "pull", "push", "init", "clone"] }),
      message: Type.Optional(Type.String({ description: tr("git sync 的提交信息", "Commit message for git sync") })),
      bundle: Type.Optional(Type.String({ description: tr("目标命名 bundle（缺省=当前生效）", "Target named bundle (default = currently active)") })),
      remote: Type.Optional(Type.String({ description: tr("init：远端 URL", "init: remote URL") })),
      url: Type.Optional(Type.String({ description: tr("clone：远端 URL", "clone: remote URL") })),
      dir: Type.Optional(Type.String({ description: tr("clone：本地目标目录", "clone: local target directory") })),
      name: Type.Optional(Type.String({ description: tr("init/clone：注册为命名 bundle", "init/clone: register as a named bundle") })),
      use: Type.Optional(Type.Boolean({ description: tr("init/clone：注册后设为全局默认", "init/clone: set as the global default after registering") })),
      branch: Type.Optional(Type.String({ description: tr("init：初始分支名", "init: initial branch name") })),
    }),
    async execute(_id, params) {
      try {
        const core = await loadCore();
        const action = String(params.action || "");
        if (action === "clone") {
          if (!params.url || !params.dir) return ok(tr("clone 需要 url 与 dir 参数。", "clone requires url and dir."));
          return ok(formatGit(action, await core.gitClone(params.url, params.dir, { name: params.name, use: params.use === true })));
        }
        const resolved = params.bundle
          ? await core.resolveBundleRoot(config, { name: params.bundle })
          : await core.resolveBundleRoot(config, {});
        if (action === "status") {
          return ok(formatGit(action, await core.gitStatus(resolved.path)));
        }
        if (action === "sync" || action === "push" || action === "pull") {
          return ok(formatGit(action, { ...(await core.gitSync(resolved.path, { message: params.message, push: action !== "pull" })), bundle: resolved }));
        }
        if (action === "init") {
          return ok(formatGit("init", { ...(await core.gitInit(resolved.path, { remote: params.remote, branch: params.branch, name: params.name, use: params.use === true })), bundle: resolved }));
        }
        return ok(tr(
          `未知 action「${params.action}」：可用 status | sync | pull | push | init | clone。`,
          `Unknown action "${params.action}": available actions are status | sync | pull | push | init | clone.`,
        ));
      } catch (e) {
        return err(e);
      }
    },
  });

  // wiki_local —— 当前工作区/项目 Wiki（与 DSH 的 wiki_local 同一 core 实现）
  pi.registerTool({
    name: "wiki_local",
    label: "Wiki Local",
    description: localWikiField(
      localWikiDef,
      null,
      "读写当前工作区或项目的 Wiki（可含主库和已有知识库的次要目录）。先 list 或 search，再用 get 读全文。写入前用 rules 读取目标库的 AGENTS.md，随后直接 create 或 update。migrate 把目标库迁移到 OKF v0.3（默认干跑，apply: true 才落盘）。默认操作主库；次要目录已有知识库时可用 root 指定。",
      "Read and write the Wiki for the current workspace or project (may include the primary Wiki and secondary directories with existing Wikis). Run list or search first, then read full entries with get. Before writing, use rules to read the target Wiki's AGENTS.md, then call create or update directly. migrate upgrades the target Wiki to OKF v0.3 (dry run by default; apply: true writes changes). Operations target the primary Wiki by default; pass root to target a secondary directory once its Wiki exists.",
    ),
    promptSnippet: tr("知识库工作区：读写当前项目 .llm-wiki/workspace 的 Wiki", "Knowledge base workspace: read/write the current project's .llm-wiki/workspace Wiki"),
    promptGuidelines: guidelines(),
    parameters: Type.Object({
      action: Type.String({ description: "list | search | get | rules | create | update | validate | migrate", enum: ["list", "search", "get", "rules", "create", "update", "validate", "migrate"] }),
      root: Type.Optional(Type.String({
        description: localWikiField(
          localWikiDef,
          "root",
          "目标库所在的工作区/项目目录（见 list 输出的库目录）；省略、空串或 primary = 主库。读操作省略时合并所有已有知识库；写操作指定次要目录时，该目录必须已有知识库。",
          "Workspace/project directory that contains the target Wiki (see the Wiki directories in list output); omit, pass an empty string, or pass primary for the primary Wiki. When omitted on reads, all existing Wikis are merged; when a write targets a secondary directory, that directory must already contain a Wiki.",
        ),
      })),
      path: Type.Optional(Type.String({
        description: localWikiField(
          localWikiDef,
          "path",
          "get/create/update 用概念 ID；rules 用概念所在的相对目录",
          "Concept ID for get/create/update. For rules, the relative directory of the concept; omit to read root rules.",
        ),
      })),
      query: Type.Optional(Type.String({ description: localWikiField(localWikiDef, "query", "search 的关键词", "Search query for search") })),
      type: Type.Optional(Type.String({ description: localWikiField(localWikiDef, "type", "OKF type，create 时必填", "OKF type; required for create") })),
      title: Type.Optional(Type.String()),
      description: Type.Optional(Type.String()),
      body: Type.Optional(Type.String({ description: localWikiField(localWikiDef, "body", "Markdown 正文，create 时必填", "Markdown body; required for create") })),
      apply: Type.Optional(Type.Boolean({ description: localWikiField(localWikiDef, "apply", "仅 migrate：true=落盘（默认干跑）", "migrate only: true = write changes (default is a dry run)") })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      try {
        const cwd = ctx && typeof (ctx as any).cwd === "string" ? (ctx as any).cwd : "";
        if (!cwd) return err(new Error(tr("当前会话没有工作区目录", "No workspace directory for the current session")));
        const core = await loadCore();
        const r = await core.runLocalWiki(cwd, params || {}, { producer: "@sidleo3/pi-wiki", version: PI_VERSION });
        return ok(core.truncateByLine(r, MAX_GET_CHARS));
      } catch (e) {
        return err(e);
      }
    },
  });
}

/** wiki_sync 结果文本化（与 DSH 形态语义一致）。 */
function formatGit(action: string, r: any): string {
  if (action === "status") {
    if (!r.ok) return tr(
      `同步状态：不可用\n- ${r.error}${r.next ? `\n- 下一步：${r.next}` : ""}`,
      `Sync status: unavailable\n- ${r.error}${r.next ? `\n- Next step: ${r.next}` : ""}`,
    );
    return [
      tr(`同步状态：${r.remote || "(未配置远端)"}`, `Sync status: ${r.remote || "(no remote configured)"}`),
      tr(
        `- 分支：${r.branch || "(detached)"}${r.upstream ? ` → ${r.upstream}` : "（未设 upstream）"}`,
        `- Branch: ${r.branch || "(detached)"}${r.upstream ? ` → ${r.upstream}` : " (no upstream)"}`,
      ),
      tr(`- 领先 ${r.ahead} / 落后 ${r.behind}`, `- Ahead ${r.ahead} / behind ${r.behind}`),
      tr(`- 工作区改动：${r.dirty.length} 个文件`, `- Working tree changes: ${r.dirty.length} ${r.dirty.length === 1 ? "file" : "files"}`),
      r.conflicts.length ? tr(`- 冲突：${r.conflicts.join("、")}`, `- Conflicts: ${r.conflicts.join(", ")}`) : "",
      tr(`- 最后提交：${r.lastCommit || "(无)"}`, `- Last commit: ${r.lastCommit || "(none)"}`),
    ].filter(Boolean).join("\n");
  }
  if (r.ok) {
    if (action === "clone") return tr(
      `已克隆：${r.dir}${r.registered ? `（注册为「${r.registered}」）` : ""}`,
      `Cloned: ${r.dir}${r.registered ? ` (registered as "${r.registered}")` : ""}`,
    );
    const lines = [tr(
      `${action === "init" ? "初始化完成" : "同步完成"}${r.bundle ? `：${r.bundle.name} → ${r.bundle.path}` : ""}`,
      `${action === "init" ? "Initialized" : "Sync complete"}${r.bundle ? `: ${r.bundle.name} → ${r.bundle.path}` : ""}`,
    )];
    if (r.committed) lines.push(tr(`- 本地提交：${r.committed} 个文件`, `- Local commit: ${r.committed} ${r.committed === 1 ? "file" : "files"}`));
    if (r.merged) lines.push(tr("- 已合并远端变更", "- Merged remote changes"));
    if (r.pushed) lines.push(tr("- 已推送", "- Pushed"));
    if (r.status) lines.push(tr(`- 现在：领先 ${r.status.ahead} / 落后 ${r.status.behind}`, `- Now: ahead ${r.status.ahead} / behind ${r.status.behind}`));
    return lines.join("\n");
  }
  const lines = [tr(
    `${action === "init" ? "初始化" : "同步"}失败（${r.step || "unknown"}）：${r.error || "未知错误"}`,
    `${action === "init" ? "Initialization" : "Sync"} failed (${r.step || "unknown"}): ${r.error || "unknown error"}`,
  )];
  if (r.conflicts && r.conflicts.length) lines.push(tr(`- 冲突文件：${r.conflicts.join("、")}`, `- Conflict files: ${r.conflicts.join(", ")}`));
  if (r.next) lines.push(tr(`- 下一步：${r.next}`, `- Next step: ${r.next}`));
  return lines.join("\n");
}

/**
 * Pi 扩展默认导出：注册 15 个 wiki_* 工具 + wiki_local；每回合注入恒定引导、
 * 当前 bundle/目录/APPEND 规则与当前工作区 Wiki 上下文。
 * 数据目录默认 ~/.agents/wiki，环境变量 PI_WIKI_DATA_DIR 覆盖；多目录用命名
 * bundle（注册表 ~/.agents/wiki-registry.json），wiki_use 切换全局默认。
 *
 * 注入：pi 的 before_agent_start 事件带**已组装好的 systemPrompt**，返回
 * `{systemPrompt}` 即替换本回合该值（多扩展自动链式，见 pi runner），
 * 所以这里能做到与 DSH 的 system-prompt 瀑布等价，且**每回合现读**
 * （改了 APPEND_SYSTEM_PROMPT.md 立刻生效，不依赖加载时快照）。
 */
export default async function (pi: ExtensionAPI, _ctx?: ExtensionContext): Promise<void> {
  const config: Record<string, unknown> = { dataDir: process.env.PI_WIKI_DATA_DIR || undefined };
  let localWikiDef: any = null;
  // 英文模式优先用 core 本地化的 wiki_local 定义（旧 vendor 快照没有 buildLocalWikiTool，退回内置英文）
  if (getLocale() === "en") {
    try {
      const core = await loadCore();
      localWikiDef = typeof core.buildLocalWikiTool === "function" ? core.buildLocalWikiTool() : core.LOCAL_WIKI_TOOL;
    } catch {
      // core 加载失败时仍注册工具（调用时再报错）；wiki_local 文案退回内置英文
    }
  }

  pi.on("before_agent_start", async (event, ctx) => {
    const base = typeof event?.systemPrompt === "string" ? event.systemPrompt : "";
    const parts = [SECTION_TEXT];
    try {
      const core = await loadCore();
      try {
        const active = await core.resolveBundleRoot(config, {});
        parts.push(await buildContextText(core, active, MAX_CONTEXT_CHARS));
      } catch {
        // 全局 bundle 不可用时仍保留恒定引导与工作区 Wiki 上下文
      }
      const cwd = ctx && typeof ctx.cwd === "string" ? ctx.cwd : "";
      if (cwd) {
        try {
          parts.push(await core.buildLocalWikiContext(cwd, { label: tr("当前工作区", "Current workspace"), commands: "`wiki_local`" }));
        } catch {
          // 工作区上下文读取失败不影响全局规则注入
        }
      }
    } catch {
      // 无法加载 core 时仍保留恒定引导
    }
    return { systemPrompt: `${base}\n\n${parts.join("\n\n")}` };
  });

  registerTools(pi, config, localWikiDef);
}
