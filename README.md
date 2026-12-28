# llm-wiki

**One Markdown knowledge base that every AI agent can share.**

[English](README.md) · [简体中文](README.zh-CN.md)

Every new session, your coding agent starts from zero: the schema quirks, the SQL traps, the decisions you already made — gone. llm-wiki gives your agents a persistent, local knowledge base in plain Markdown. One agent writes down what it learned; every other agent can find it later. You can open the same files in Obsidian, review them in Git, and carry them to another tool.

The file layer follows the **[Open Knowledge Format v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)**; the maintenance loop follows Karpathy's **[llm-wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)** (ingest / query / lint, with an index and a log). Ten host integrations — DSH, Claude Code, Codex, OpenCode, pi, MiMo Code, Doubao Work, Trae CLI, an MCP server, and a skill/CLI — share one core library and read/write the same bundle.

![llm-wiki CLI demo: list, search, and get with automatic backlinks](docs/assets/demo.gif)

## Why llm-wiki

- **Knowledge outlives the tool.** The bundle is a folder of Markdown files. Switch agents, editors, or machines and the knowledge stays; sync it through Git when you want it shared.
- **Built for agents to use.** Progressive disclosure (`list → search → get`), real cross-links with automatic backlinks, and directory-level rules (`AGENTS.md`, `APPEND_SYSTEM_PROMPT.md`) delivered through each host's supported channel — injected automatically where hooks exist, or attached to CLI responses.
- **It stays healthy.** `wiki_validate` checks OKF compliance; `wiki_lint` reports broken links, orphans, stale entries, and missing indexes. `index.md` and `log.md` are maintained automatically, and `AGENTS.md` write gates plus `verified` provenance record what a human has confirmed.
- **No lock-in, no magic.** Strictly OKF v0.3, zero custom frontmatter fields. Every form shares one core implementation, so the same tools and rules work everywhere.

## Quick Start

Try the bundled demo — no install, just Node:

```bash
git clone https://github.com/sidleo/llm-wiki.git
cd llm-wiki
export WIKI_DATA_DIR=examples/demo-bundle
node packages/skill/bin/wiki.mjs list                      # the whole tree first
node packages/skill/bin/wiki.mjs search revenue            # then search
node packages/skill/bin/wiki.mjs get computations/revenue  # read it — backlinks included
```

Then wire it into your agent: pick the row for your host in [Consumption Forms](#consumption-forms) below.

## Language

Every plugin-owned string is available in Chinese and English and switches automatically. The DSH settings page and injected guidance follow the DSH interface language; all other forms follow `WIKI_LANG` (`zh`, `en`, or `auto`), then the terminal or system locale (`LC_ALL` / `LC_MESSAGES` / `LANG`, then the OS locale). Any language other than Chinese falls back to English. Tool descriptions, results, errors, help text, and `wiki prompt` output follow the same rule.

User-authored content is never translated: `APPEND_SYSTEM_PROMPT.md`, `AGENTS.md`, concept pages, bundle names, and paths are used exactly as stored. Static files that hosts read without a runtime language hook (`SKILL.md`, hook manifest labels) include both Chinese and English; runtime prompts and messages switch automatically.

## Consumption Forms

| Form | Install |
|------|---------|
| DSH plugin | `dsh plugin --profile web add @sidleo3/dsh-wiki` |
| Codex plugin | `codex plugin add codex@personal` (see `packages/codex/README.md`) |
| Claude Code plugin | `claude --plugin-dir /path/to/packages/claude` or install it from its local marketplace (see `packages/claude/README.md`) |
| OpenCode plugin | OpenCode 2.6.0+; add the `/path/to/packages/opencode` directory to `plugins` in `~/.config/opencode/opencode.jsonc` (see `packages/opencode/README.md`) |
| Trae CLI 2.0 (uses the Codex plugin) | `traecli plugin install /path/to/packages/codex --name llm-wiki --yes`; CLI only (see `packages/trae/README.md`) |
| pi extension | `pi install npm:@sidleo3/pi-wiki` |
| MiMo Code plugin | CLI: `plugin` in `~/.config/mimocode/mimocode.jsonc`; desktop: `…/Xiaomi MiMo/engine-config/mimocode.jsonc` with `@sidleo3/mimo-wiki` or a local path (see `packages/mimo/README.md`) |
| MCP server | see `packages/mcp/README.md` (absolute node path in the host's MCP config) |
| skill + CLI | `~/.agents/skills/wiki/` (see `packages/skill/INSTALL.md`) |
| Doubao Work plugin | `npx @sidleo3/doubao-wiki build`, then upload the ZIP in 豆包工作 → 市场/管理 → 添加 → 上传插件 (see `packages/doubao/README.md`) |

### Capability matrix

Last reviewed: 2026-12-24 (DSH 0.4.0-alpha.1 and the local multi-folder Wiki); other hosts: 2026-12-17. Host SDKs change quickly — re-check current docs per `AGENTS.md` before changing a form.

| Capability | DSH plugin | Codex plugin | Trae CLI 2.0 | Claude Code plugin | OpenCode plugin | pi extension | MiMo Code plugin | MCP server | skill + CLI | Doubao Work plugin |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| 15 core actions (list…migrate…sync) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Native tool calls (no shell) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| Automatic directory-rule injection (`APPEND_SYSTEM_PROMPT`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓¹ | — | — |
| Rule edits take effect automatically | ✓² | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| Named bundles (`wiki_dirs` / `wiki_use`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Workspace / project Wiki (`wiki_local` / `local`) | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| Multi-folder workspace / project Wiki (`root`) | ✓ | ✓ | — | — | — | — | — | — | — | — |
| Git remote sync | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Directory rules attached to read/write responses | — | — | — | — | — | — | — | — | ✓ | ✓ |
| Graphical settings page (bundles / sync / health) | ✓ | — | — | — | — | — | — | — | — | — |

¹ MCP sends them once in the `initialize` `instructions` (constant guide + current bundle/directories/APPEND rules); reconnect or call `wiki_rules` after an edit.  
² DSH's runtime-context snapshot is cached for 30 seconds, so rule edits land in the next turn within ~30s.  
³ Claude Code injects through `SessionStart` / `UserPromptSubmit` `additionalContext` (a system-reminder, not a system prompt); OpenCode injects through the V2 `ctx.session.hook("context")` on every model step, including tool follow-ups. Trae CLI 2.0 gets its capabilities from the unmodified Codex plugin (15 `wiki_*` tools + hooks); it has no workspace `wiki_local`, and the Trae CN GUI 3.4.22 was not verified.
⁴ WorkBuddy 5.13.1's local third-party plugin hooks were verified in both its bundled CLI and the desktop UI (`additionalContext` reached the model request). The MCP connector works in the CLI (15 tools), but desktop sessions enable `strictMcpConfig`, which skips plugin MCP servers, so plugin tools are unavailable in the desktop UI. There is no llm-wiki form package yet.  
Multi-folder support is a host capability: DSH exposes ordered workspace environment resources, and Codex exposes ordered project roots. Other hosts give each session one workspace/project root, so their `wiki_local` / `local` reads and writes a single library (still accepts `root` for an explicit path or `primary`).

Workspace Wiki: `wiki_local` tool on DSH, Claude Code, OpenCode, pi and MiMo (DSH resolves a registered workspace; Claude Code uses `CLAUDE_PROJECT_DIR`; OpenCode uses the session `location.directory`; pi uses the session cwd; MiMo uses `input.directory`); a hook-provided project command on Codex; `wiki local` on skill / Doubao. `wiki_use` has the same meaning in every form: it writes the registry `active` and switches the global default (CLI also has `--local` for a project pointer). Trae CLI 2.0 reuses the Codex plugin and has no workspace `wiki_local`.

All forms read and write **the same bundle** with identical behavior — they reuse `packages/core`, no duplicated implementation.

## How it works

```mermaid
flowchart LR
    A["DSH · Codex · Claude Code"] --> CORE["packages/core"]
    B["OpenCode · pi · MiMo Code · Trae CLI"] --> CORE
    C["MCP clients · skill/CLI · Doubao Work"] --> CORE
    CORE --> BUNDLE["OKF v0.3 bundle<br/>plain Markdown + Git"]
    BUNDLE --> E["Obsidian · editor · Git remote"]
```

Agents read and write concepts through the same 15 core tools (`wiki_list`, `wiki_search`, `wiki_get`, `wiki_create`, …); some hosts add `wiki_local` for a workspace or project wiki. `index.md` gives the directory overview, links form a graph that surfaces backlinks when a concept is read, and `AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` tell each directory how it should be maintained.

## Design Principles

1. **Strictly OKF v0.3** — the official spec is the single source of truth for the format; no custom frontmatter fields, no magic features at the consumption layer.
2. **Generic and vendor-neutral** — not tied to any business or domain; the same bundle is readable and writable by any agent.

## Features

- **Progressive disclosure** — every session carries injected tool guidance plus the active bundle/category list; `wiki_list` shows the whole tree first, then you search and drill in.
- **Real cross-links + automatic backlinks** — concepts reference each other with Markdown links; reading a concept automatically surfaces the pitfalls and rules that cite it.
- **Directory-level rules (`AGENTS.md`)** — per-directory write gates (which concept types need human confirmation) and behavioral conventions, resolved bottom-up with child directories overriding parents.
- **Per-directory prompt injection (`APPEND_SYSTEM_PROMPT.md`)** — each category defines its own behavior rules; identical content across all forms and automatically refreshed after an edit (timing per form in the capability matrix below). DSH rides a constant section plus a runtime-context snapshot; the pi extension hooks `before_agent_start` to re-read them **every turn** and inject the constant guide, current bundle/directories/APPEND rules and workspace Wiki context; the Codex plugin injects the constant guide plus the current bundle/directories/APPEND rules through `SessionStart` / `UserPromptSubmit` hooks (no duplicate injection when unchanged, refresh next turn, rebuild after compaction); the Claude Code plugin injects the same guide plus current bundle/directory/APPEND rules and workspace context through `SessionStart` / `UserPromptSubmit` `additionalContext` (a system-reminder, not a system prompt; per-response limit 10,000 characters); the OpenCode V2 plugin uses a `context` session hook before every model step; Trae CLI 2.0 can install the unmodified Codex plugin (CLI only; no `wiki_local`; Trae CN GUI 3.4.22 not verified); the MCP server sends the same text through the `initialize` `instructions` field (the protocol only delivers it once per connection — reconnect or call `wiki rules` after an edit); the MiMo Code plugin uses `experimental.chat.system.transform` to inject the same constant guide plus the current bundle / directory list / `APPEND_SYSTEM_PROMPT.md` rules and workspace Wiki context before every LLM call (an edit lands on the next call); the skill/CLI form has no injection hook, so it uses `wiki rules` (no args = load every rule verbatim) plus rules automatically appended to `wiki get/create/update` responses — the rules travel with the data, so nothing depends on the agent remembering to load them; the Doubao Work plugin package has no usable auto-injection channel either (personal plugins now have hooks, but the current spec only supports blocking/feedback, not injecting context) — it ships a skill with a bundled CLI, so rules arrive through the skill body, optional standing instructions in the project `AGENTS.md`, and the same response appendices. See [SPEC-EXTENSIONS.md](SPEC-EXTENSIONS.md).
- **Source ingestion → compilation prep (`wiki_ingest`)** — file / directory / http(s) URL → immutable raw copy + extracted-text cache (incremental by sha256 + extractor version) + a `type: Reference` source page with a preview and compilation guide; unchanged content is not re-extracted. Core calls no model: the host agent compiles by reading extracted text → `wiki_search` to dedupe → `wiki_create` for `status: draft` candidates with `sources` and footnotes → only after human confirmation `confirmed`. An explicitly given PDF / Office / OCR file registers the raw source as `unsupported` for now (adapters deferred; zero dependencies preserved), while directory input only collects extractable text extensions.
- **OKF v0.3 aligned** — a concept is a `.md` with frontmatter and a non-empty `type`; the root `index.md` may carry `okf_version` / `title` / `description` / `license`; trust tiers count only current verification events (`verified.at >= generated.at`); supports `superseded_by`, path fields as graph edges, `x-*` extension keys, and preserving unknown keys. Existing v0.2 / versionless bundles remain readable; `wiki_migrate` (CLI: `wiki migrate`, dry run by default, `--apply` to write) upgrades `okf_version`, rewrites bare root-relative paths to `/`-prefixed ones, keeps root metadata, and removes `log.md` frontmatter.
- **Lifecycle** — `stale_after` expiry, `status: deprecated` + `superseded_by` (concept-level) and directory-level deprecation, auto-maintained `index.md` / `log.md`.
- **Validation & health** — `wiki_validate` (OKF compliance) and `wiki_lint` (broken links, fuzzy links from stale paths, orphans, stale entries, missing index). Writes self-check their own outbound links; `wiki_lint` with `fix: true` rewrites stale paths to canonical `/id.md`.
- **Link resolution** — markdown links (`/id.md`, relative) and `[[wiki-link]]` both resolve by full id, then unique short name, then unique title; links inside code fences are ignored. Stale paths still resolve via short name but are reported as fuzzy links so they can be rewritten.
- **Multiple bundles** — register several wiki directories as named bundles and switch the global default.
- **Workspace and project Wikis** — DSH workspace sessions and local ChatGPT Work / Codex project sessions automatically capture reusable knowledge under their workspace or primary project folder.
- **Online knowledge base (Git remote)** — `wiki_sync` / `wiki sync`: commit → fetch/merge → push for multi-machine collaboration; force-push is never used. `index.md` is regenerated locally, `log.md` is merged as a union (never blocks), and a concept / `AGENTS.md` changed on both sides **stops the sync with a conflict list** — nothing is auto-overwritten.
- **Graphical configuration (DSH Web GUI, DSH 0.1.7-rc.2+; re-verified against 0.2.1-rc.2)** — one page registered into two slots: **Settings → llm-wiki** and the **sidebar Plugins → `@sidleo3/dsh-wiki`** page. Knowledge base directories (add/rename/remove/set default), online sync status with sync/set-up remote/clone, and checks & maintenance (validation/link issue summary + rebuild index); technical notes live in inline info tips. Runtime parameters are deployment-level (the profile's `cordis.patch.yml`) and are deliberately not editable from the page.

## Workspace and Project Wikis

The plugin gives eligible sessions a separate, local OKF bundle. DSH, pi, MiMo Code, Claude Code and OpenCode store it in `<workspace>/.llm-wiki/workspace/` (DSH resolves a registered workspace; pi uses the session cwd; MiMo uses `PluginInput.directory`; Claude Code uses `CLAUDE_PROJECT_DIR`; OpenCode uses the session `location.directory`). ChatGPT Work and Codex store it in `<primary folder>/.llm-wiki/projects/<project ID>/` so projects that share a folder each have their own Wiki. Trae CLI 2.0 reuses the Codex plugin and therefore has no workspace `wiki_local`. DSH and Codex can configure several folders: every existing Wiki under those folders is read by default and labelled by source; writes go to the primary folder's Wiki by default, and a secondary folder is writable with `root` only when its Wiki already exists. The first write to a secondary also creates the primary Wiki skeleton; when in doubt, write the primary. Other forms keep one workspace root. Changing a shell's directory still does not move the Wiki. Project sessions need a primary folder accessible to the local runtime.

The plugin injects instructions to look up and save project knowledge automatically. The first actual write creates the bundle. Users can add `AGENTS.md` at the Wiki root and in its subdirectories for content and directory conventions. Writes require no Wiki confirmation and use agent provenance. The local Wiki uses built-in instructions and `AGENTS.md` as its rule sources.

## The Wiki Bundle (Directory Structure)

A knowledge base is an OKF v0.3 bundle: any directory tree; a `.md` file with frontmatter and a non-empty `type` is a concept, and other `.md` files (README, SKILL, …) are skipped.

```
my-wiki/
├── index.md                  # reserved: directory index (progressive-disclosure entry; root may carry okf_version)
├── log.md                    # reserved: timestamped change history
├── AGENTS.md                 # reserved: write gates («## 门控» section) and per-directory conventions
├── APPEND_SYSTEM_PROMPT.md   # reserved (optional): behavior rules injected into the agent's prompt
├── tables/
│   ├── orders.md             # concept: YAML frontmatter (type: Table) + Markdown body
│   └── customers.md
└── pitfalls/
    └── join-inflation.md     # type: Pitfall, cross-links back to tables/orders.md
```

- **Concept** — one `.md` file with `type`-required OKF frontmatter plus a Markdown body. The concept id is its path relative to the bundle root (e.g. `tables/orders`). A `.md` without frontmatter or `type` is not a concept; non-`.md` files are assets.
- **Cross-links** — reference other concepts with `[label](/path.md)` or `[[wiki-link]]`; reading a concept automatically surfaces backlinks (the concepts/pitfalls that cite it).
- **Reserved files** — the OKF reserved names are `index.md` / `log.md` (`log.md` must not have frontmatter); `AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` are this project's declared directory-rule extensions and are not concepts either.
- **Ingest artifacts** — `references/raw/` (immutable raw sources), `references/extracted/` (extraction cache), and `references/ingest-manifest.json` (source manifest) are assets/cache and are not scanned as concepts; `.md` raw sources are stored as `.md.raw` so they are not mistaken for concept pages. The source page itself is a `type: Reference` concept (e.g. `references/<name>.md`).
- **Progressive disclosure** — start from the injected bundle/category list → `wiki_list` → `wiki_search` → `wiki_get`.

## Repository Layout

```
llm-wiki/
├── schema.md               # Format spec, the single source of truth (OKF v0.3 aligned)
├── SPEC-EXTENSIONS.md      # Declared extensions to OKF (AGENTS.md / APPEND_SYSTEM_PROMPT.md reserved files)
├── packages/
│   ├── core/               # Shared core: parse / link graph / search / validate / lint / index-log / rules / ingest / migrate / sync
│   ├── dsh/                # DSH plugin → npm @sidleo3/dsh-wiki
│   ├── pi/                 # pi extension → npm @sidleo3/pi-wiki
│   ├── mcp/                # MCP server (stdio) → npm @sidleo3/mcp-wiki
│   ├── codex/              # Codex plugin (skill + bundled MCP + hooks) → npm @sidleo3/codex-wiki
│   ├── claude/             # Claude Code plugin (hooks + bundled MCP + skill) → npm @sidleo3/claude-wiki
│   ├── opencode/           # OpenCode V2 server plugin (JSON-Schema tools + context hook) → npm @sidleo3/opencode-wiki
│   ├── trae/               # Trae CLI 2.0 adapter (installs the unmodified Codex plugin)
│   ├── mimo/               # MiMo Code server plugin → npm @sidleo3/mimo-wiki
│   ├── skill/              # skill form → SKILL.md + `wiki` CLI
│   └── doubao/             # Doubao Work plugin package (plugin.json + skill with bundled CLI + icon) → npm @sidleo3/doubao-wiki
├── examples/demo-bundle/   # Synthetic demo bundle (openable in Obsidian)
├── scripts/                # Dev helper scripts
├── tests/fixtures/         # Synthetic test data
└── obsidian/               # Obsidian templates / Dataview examples
```

## Tools (15)

`wiki_list` · `wiki_search` · `wiki_get` (with backlinks) · `wiki_create` · `wiki_update` · `wiki_validate` · `wiki_lint` · `wiki_migrate` · `wiki_ingest` · `wiki_deprecate` · `wiki_rules` · `wiki_help` · `wiki_dirs` · `wiki_use` · `wiki_sync`

### Source ingestion and compilation (`wiki_ingest` / `wiki ingest`)

`wiki_ingest` accepts a local file, directory, or http(s) URL. The raw source goes to `references/raw/` (immutable); Markdown / text / HTML / web page text goes to `references/extracted/`; the manifest is `references/ingest-manifest.json`. Identical content skips re-extraction by sha256 + extractor version; changed content creates new raw and source page files while keeping the old raw. Each source also gets a `references/<name>.md` page (`type: Reference`) with a preview and compilation guidance.

```bash
wiki ingest ./docs/notes/             # directory (hidden and non-text files are skipped)
wiki ingest ./contract.md             # single file
wiki ingest https://example.com/article
```

PDF / Office / images / scans currently register the raw source and mark it `unsupported` (no dependencies added; adapters deferred); directory input only collects extractable text extensions. Compilation is done by the agent: read the extracted text → `wiki_search` to dedupe → `wiki_create` with `status: draft`, `sources` passed through the `sources` parameter pointing at the raw asset, and `[^raw]` footnotes → show the user and only after confirmation use `confirmed: true`.

Limits and safety: local files (and URL responses) are capped at 20 MB; an explicitly given oversized file or suspected credential/private-key file is refused. Directory input handles at most 1000 extractable files (more is refused, so split it), skipping hidden entries, `node_modules`, symlinks, non-text files, oversized files and suspected credentials, with per-category counts in the report. Text decoding handles UTF-8 / UTF-16 BOMs, HTML `<meta charset>` and HTTP charset, falling back to GB18030 / Windows-1252; HTML extraction scans tags so a `>` inside an attribute does not break the text.

URL fetching blocks loopback/private/reserved addresses and URLs with embedded credentials by default, and validates every redirect; pass `allow_private` (tool) / `--allow-private` (CLI) explicitly for trusted intranet pages. Query values other than common safe fields are redacted. See `wiki help ingest`.

### Online knowledge base (Git remote sync)

```bash
# Existing local bundle: attach a remote and push (--name also registers a named bundle)
wiki sync init --remote git@host:group/wiki.git --name team --use

# A new machine: clone and register
wiki sync clone git@host:group/wiki.git ~/Documents/llm-wiki --name team --use

# Daily: check status, then sync (commit local changes → fetch/merge → push)
wiki sync status
wiki sync --message "add pricing notes"
```

Conflict policy: `index.md` is derived and regenerated from the merged tree; `log.md` is append-only and merged as a union per date block; concepts / `AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` are authored content — on conflict the sync stops, reports the paths and restores the pre-sync working tree (local commits kept), so a human can merge and re-run. Credentials stay with git (SSH agent / credential helper): no tokens are stored and force-push is never used. See `wiki help sync`.

### Graphical configuration (DSH Web GUI)

Settings → **llm-wiki** (or the sidebar **Plugins** → `@sidleo3/dsh-wiki` page — the same page registers into both slots since DSH 0.1.7, and the slot contract was re-verified on DSH 0.2.1-rc.2):

| Section | What it edits | Where it lands |
|---------|---------------|----------------|
| Knowledge base directories | add a local directory (expanding form) / rename / remove / set default | `~/.agents/wiki-registry.json` (shared with CLI/pi; removal only unregisters, never deletes) |
| Online sync | sync status (remote/branch/to push/to pull/uncommitted/conflicts) + sync / set up remote / clone | core `git.mjs`, the same implementation as `wiki_sync` |
| Checks & maintenance | format and link checks (all clear or issue summary), rebuild index | core `validateBundle` / `lintBundle` / `refreshIndex` |

(Runtime parameters are not in the page: data dir, injection section name/order, limits and cache TTL are deployment-level and live in the profile's `cordis.patch.yml`.)

## Multiple Bundles (Named Directories)

The default data directory is `~/.agents/wiki`. To manage several wiki directories, register them as named bundles:

- **Registry file** (shared across all forms; default `~/.agents/wiki-registry.json`, overridable via env `WIKI_REGISTRY_FILE`):

  ```json
  { "bundles": { "work": "/abs/path/a", "personal": "~/notes/wiki" }, "active": "work" }
  ```

- **DSH plugin** can also declare them in its config (merged with the registry; config wins on name conflicts):

  ```yaml
  - id: wiki-registry
    config:
      dataDirs:
        work: /abs/path/a
        personal: ~/notes/wiki
  ```

- **Switching** — `wiki_use <name>` writes the registry `active` and switches the global default (all forms and new sessions follow it). `wiki_dirs` lists the branches. The CLI uses `wiki dirs` / `wiki use NAME` (`--local` writes a project pointer), and any command accepts `--wiki NAME`.
- Resolution order (no explicit name): registry `active` (if a known name) → `default` (`dataDir` fallback). See `wiki help bundle`.

## Testing

```bash
node --import ./tests/locale-zh.mjs --test --test-concurrency=1   # whole suite, 392 checks — do not use a `tests/*.test.mjs` glob: it silently skips the `*-test.mjs` DSH files
node scripts/smoke-test.mjs              # 37 checks: core tool chain + registry + ingest/lint end-to-end
node tests/dsh-mock-test.mjs             # 35 checks: DSH plugin (mock host) tools + injection layers + gates + multi-bundle + sync
node --test tests/dsh-config-test.mjs    # 9 checks: configuration page host half (/api/dsh-wiki/* routes, incl. handler execution)
node --test tests/git-sync.test.mjs      # 9 checks: Git remote sync (sequential writes / concurrent log / index / concept conflicts)
node --test tests/dsh-client-bundle-test.mjs   # 8 checks: config page bundle contract (both slots) + jsdom render smoke
node --test tests/dsh-020-contract-test.mjs    # 10 checks: DSH 0.2.0 contract pinned offline (baseline modules / peer gate / both slots / host tools + routes)
node --test tests/i18n.test.mjs           # 6 checks: core + MCP Chinese/English auto-switch
node --test tests/okf-v03.test.mjs        # 14 checks: OKF v0.3 concepts/trust/lifecycle/paths/migration
node --test tests/ingest-pipeline.test.mjs # 20 checks: file/directory/URL ingestion, raw + extraction cache, compile guide, privacy, encoding/HTML/credential scan/limits
node --test tests/p0-hardening.test.mjs  # 8 checks: YAML/CRLF, write locking, ID validation, sources tool contract
node --test tests/p1-cli.test.mjs        # 4 checks: CLI dirs, ingest failure exit code, get trust/superseded_by, help output
node --test tests/p1-okf.test.mjs        # 13 checks: single-value sources/percent-encoded migration, deterministic path fields, v0.2 fallback, reference-style links, edge cases
node --test tests/p1-host.test.mjs       # 1 check: wiki_help topic schema (DSH/MCP)
node --test tests/p1-perf.test.mjs       # 2 checks: graph cache invalidation, suggestTargets approximate names
node --test tests/p1-ref-links.test.mjs  # 3 checks: multi-line reference definitions (parse, relink, migrate)
node --test packages/dsh/test/i18n.test.mjs   # 4 checks: DSH host/client locale switch
(cd packages/pi && npm install && npm test)   # 39 + 8 checks: pi extension (mock pi, zh/en) + vendor-sync
(cd packages/mcp && npm install && npm test)   # 19 + 8 checks: MCP form (SDK stdio client end-to-end + zh/en parity with the DSH plugin + stdout purity) + vendor-sync
(cd packages/codex && npm test)               # 20 + 8 checks: Codex plugin (manifest/hook, project scope, zero-dependency MCP + zh/en tool-contract parity) + vendor-sync
(cd packages/claude && npm test)              # 31 checks: Claude Code plugin (hooks, 16-tool MCP, workspace wiki, zh/en, vendor parity)
(cd packages/opencode && npm install && npm test)  # 14 + 8 checks: OpenCode V2 plugin (context hook, 16 JSON-Schema tools, session workspace, zh/en) + vendor-sync
(cd packages/trae && npm test)               # 4 + 20 checks: Trae CLI 2.0 Codex-compatible adapter + Codex plugin tests
(cd packages/mimo && npm install && npm test)   # 10 + 8 checks: MiMo Code plugin (mock host: tools, zod args, per-call prompt injection, global default switch, zh/en) + vendor-sync
(cd packages/doubao && npm test)              # 21 + 8 checks: Doubao Work plugin package (build/ZIP/plugin.json/icon/validation/skill CLI parity, zh/en) + vendor-sync guard
(cd packages/skill && npm test)               # 4 checks: skill CLI Chinese/English output
node --test tests/local-wiki.test.mjs    # 13 checks: workspace scope, local OKF writes, multi-root root/alias selection, primary-skeleton ordering, DSH 0.4 fallbacks, and concurrent updates
node --test tests/three-forms.test.mjs   # 5 checks: all three forms read/write the same bundle consistently
node --test tests/ref-abs-path.test.mjs  # 19 checks: concept refs carry a real absolute path (angle-bracketed), id semantics intact, cwd-mismatch dead link locked out
node --test tests/overview.test.mjs      # 24 checks: wiki_list full inventory (every title listed, no absolute paths, no silent truncation, no split lines)
node --test tests/new-forms.test.mjs      # 17 checks: independent acceptance tests for Claude Code / OpenCode / Trae + real CLI loading
node --test tests/vendor-sync.test.mjs   # 8 checks: vendor-core snapshots (dsh/mcp/pi/codex/claude/opencode/doubao/mimo + skill bin/wiki-core) byte-identical to packages/core + tool-layer copies (codex, mimo, claude, opencode) + doubao vendor-skill ≡ packages/skill + skill npm file list (guards the "edited core, forgot vendor" false-green)
#   ^ also appended to packages/{mcp,pi,codex,doubao,mimo} test scripts (claude and opencode include equivalent package-local vendor/tool-layer checks; OpenCode's npm test also runs this root gate): those load vendor-core first, so a
#     stale snapshot makes them silently run old logic — the guard has to run where they do.
```

The baseline assertions pin Chinese through `tests/locale-zh.mjs`; new bilingual cases set `WIKI_LANG=en` explicitly. Set `WIKI_LANG=en` when invoking a test yourself to run it against the English copy.

CI (`.github/workflows/ci.yml`) runs on push / PR: `npm ci` installs mcp / opencode / pi / mimo dependencies from the committed `package-lock.json` files, and `pnpm install --frozen-lockfile` installs DSH build dependencies from the committed `pnpm-lock.yaml`; it then runs the root suite, smoke, DSH i18n / typecheck, and each package's tests.

Optional: set `WIKI_REAL_BUNDLE` to a local bundle path to run the read-only real-bundle checks in `tests/overview.test.mjs` and `tests/ref-abs-path.test.mjs`; they are skipped when the variable is unset.

## License

MIT
