/**
 * llm-wiki core —— 统一入口。
 *
 * 纯 ESM、无宿主依赖。三形态（dsh 插件 / pi 扩展 / skill CLI）都只依赖本包。
 *
 * 导出工具函数（与 wiki_* 工具一一对应）：
 *   list / search / get / create / update / validate / lint / migrate / ingest / deprecate
 * 加 OKF v0.3 规则（okf.mjs）：时间戳、信任层级、生命周期、path fields；
 * 加辅助：resolveRules（AGENTS.md 规则解析）、appendLog/updateIndex/refreshIndex（维护）、
 * Git 远端同步（gitStatus/gitSync/gitInit/gitClone）、
 * parseDoc/serializeDoc（格式工具，供上层自定义编辑）。
 */

import { dirname } from 'node:path'

export { parseYaml, stringifyYaml } from './lib/yaml.mjs'
export { getLocale, setLocale, normalizeLocale, localeFromEnv, t } from './lib/i18n.mjs'
export { splitFrontmatter, serializeDoc, extractLinks, extractLinkDetails, normalizeLink, stripCode, extractFootnoteIds } from './lib/doc.mjs'
export { scanMarkdownPaths, scanConceptPaths, readConcept, buildGraph, createResolver, suggestTargets, isReserved, RESERVED, readOkfVersion, collectInjectPrompts } from './lib/bundle.mjs'
export {
  OKF_VERSION,
  OKF_SPEC_URL,
  asList,
  parseOkfTime,
  currentVerifications,
  trustTier,
  legacyTrustTier,
  statusOf,
  OKF_STATUSES,
  isCurrentStatus,
  isDeprecated,
  parseOkfVersion,
  isLegacyOkfVersion,
  pathFieldValues,
  timestampFieldValues,
  hasUriScheme,
} from './lib/okf.mjs'
export { migrateBundle, formatMigrateReport } from './lib/okf-migrate.mjs'
export { validateBundle } from './lib/validate.mjs'
export { lintBundle } from './lib/lint.mjs'
export { relinkBundle, formatRelinkReport } from './lib/relink.mjs'
export { searchGraph, getConcept } from './lib/search.mjs'
export { findRules, readRules, resolveRules, readAppends, ruleContextFor, formatRuleContext, formatRuleAppendix, extractGateSection, parseGateDecl, gateForType } from './lib/rules.mjs'
export { getHelp, HELP_TOPICS } from './lib/help.mjs'
export { buildAgentPrompt, buildAgentPromptDoc } from './lib/prompt.mjs'
export { LOCAL_WIKI_TOOL, buildLocalWikiTool, buildLocalWikiContext, runLocalWiki } from './lib/local-wiki.mjs'
export { renderIndexBody, writeDirIndex, updateIndex, refreshIndex, mergeLogText, appendLog } from './lib/indexlog.mjs'
export { createConcept, updateConcept, deprecateDir, linkReportOf, formatLinkReport, nowIso, checkId } from './lib/write.mjs'
export {
  ingestSource,
  formatIngestReport,
  INGEST_EXTRACTOR_VERSION,
  INGEST_RECORD_VERSION,
  INGEST_MANIFEST_VERSION,
} from './lib/ingest.mjs'
export { conceptAbsPath, conceptLinkTarget, formatConceptRef, bundleRootOf } from './lib/ref.mjs'
export { renderOverview, truncateByLine } from './lib/overview.mjs'

// Git 远端同步（在线知识库 · 本地目录后端）：headless、无三方依赖、凭证交给 git
export { gitAvailable, gitStatus, gitSync, gitInit, gitClone, DEFAULT_GIT_TIMEOUT_MS } from './lib/git.mjs'

// 命名 bundle 注册表：默认数据目录 ~/.agents/wiki + 多目录注册/切换（跨三形态）
export {
  defaultDataDir,
  registryFile,
  readRegistry,
  writeRegistry,
  writeRegistryActive,
  removeBundle,
  expandTilde,
  effectiveBundles,
  normalizeBundleSpec,
  fallbackPath,
  resolveBundleRoot,
  listBundles,
} from './lib/registry.mjs'

/** 列出 bundle 树（目录 → 概念列表 + 该目录 rules 提示），供 wiki_list。 */
export async function listBundle(root, { type, status } = {}) {
  const { buildGraph } = await import('./lib/bundle.mjs')
  const graph = await buildGraph(root)
  const tree = new Map() // dir -> concepts[]
  for (const [id, concept] of graph.nodes) {
    if (type && concept.type !== type) continue
    if (status && concept.meta.status !== status) continue
    const d = dirname(id).replace(/\\/g, '/') === '.' ? '' : dirname(id).replace(/\\/g, '/')
    if (!tree.has(d)) tree.set(d, [])
    tree.get(d).push({ id, type: concept.type, title: concept.title, desc: concept.desc, status: concept.meta.status })
  }
  const dirs = [...tree.keys()].sort()
  const out = []
  for (const d of dirs) {
    out.push({ dir: d, concepts: tree.get(d).sort((a, b) => a.title.localeCompare(b.title, 'zh')) })
  }
  return out
}
