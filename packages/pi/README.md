# @sidleo3/pi-wiki — Pi 的 llm-wiki 知识库扩展

为 [Pi](https://github.com/earendil-works/pi)（AI coding agent）提供 llm-wiki 通用知识库访问：
**内嵌 vendor-core，与 DSH 插件 `@sidleo3/dsh-wiki` / Codex 插件 `@sidleo3/codex-wiki` / MCP 服务端 `@sidleo3/mcp-wiki` / skill CLI 完全相同的实现**，读写同一份
OKF v0.3 bundle（默认 `~/.agents/wiki`），各形态共享同一份数据、无重复维护。

## 能力

Pi 会话注入 15 个 `wiki_*` 工具 + `wiki_local`（当前工作区 Wiki），并用 `before_agent_start` 钩子**每回合现读**恒定引导、当前 bundle/目录/`APPEND_SYSTEM_PROMPT.md` 与当前工作区 Wiki 上下文，追加进本回合 system prompt（改规则立刻生效，不依赖加载期快照）：

| 工具 | 用途 |
|------|------|
| `wiki_list` | 目录树 + 概念清单（**知识工作第一步先调用**） |
| `wiki_search` | 关键词检索（frontmatter + 正文；type/tag 过滤；★ 强匹配） |
| `wiki_get` | 读单概念全文，**自动附 backlinks**（引用它的坑点/概念） |
| `wiki_create` | 新增概念（门控读 AGENTS.md 规则；确认后带 human verified） |
| `wiki_update` | 更新概念字段/正文（只更新传入字段） |
| `wiki_validate` | OKF v0.3 合规校验 |
| `wiki_migrate` | OKF v0.2 → v0.3 迁移（默认干跑） |
| `wiki_lint` | 体检：断链/孤儿/过期/缺 index |
| `wiki_ingest` | 摄取文件 / 目录 / URL（原件 + 抽取缓存 + 编译指引；目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`；`allow_private` 仅用于可信内网 URL） |
| `wiki_deprecate` | 目录级批量停用（status: deprecated，零删除） |
| `wiki_rules` | 目录生效规则：APPEND（行为规则）+ AGENTS.md 门控；不带 path = 全部 APPEND 全文 |
| `wiki_help` | 机制文档自助查（AGENTS/APPEND 写法、frontmatter、门控） |
| `wiki_dirs` | 查看全部 wiki 目录分支（命名 bundle）与当前激活项 |
| `wiki_use` | 切换全局默认目录分支（写注册表 active；pi 无会话态） |
| `wiki_sync` | 在线知识库同步：本地目录→Git 远端（status/sync/pull/push/init/clone）。index.md 重生成、log.md 取并集；两侧都改则停下报清单，绝不 force/覆盖 |
| `wiki_local` | 当前工作区 Wiki（`<cwd>/.llm-wiki/workspace/`）：list/search/get/rules/create/update/validate/migrate（默认干跑，`apply: true` 落盘）；与 DSH 同一 core 实现 |

## 安装

```bash
# 本地源码目录（改代码即生效）
pi install /path/to/packages/pi

# 或发布后
pi install npm:@sidleo3/pi-wiki
```

## 配置

- 数据目录默认 `~/.agents/wiki`（与 DSH / Codex 插件同一份 bundle），环境变量 `PI_WIKI_DATA_DIR` 覆盖。
- 文案语言自动中英切换：按 `WIKI_LANG`（`zh` / `en` / `auto`）→ 终端或系统 locale，非中文用英文；用户 APPEND/AGENTS/知识条目不翻译。
- 多目录（命名 bundle）：注册表 `~/.agents/wiki-registry.json`（env `WIKI_REGISTRY_FILE` 覆盖）；`wiki_dirs` 查看、`wiki_use <name>` 切换全局默认。
- 工作区 Wiki：以会话 `cwd` 为根，落 `<cwd>/.llm-wiki/workspace/`；`wiki_local` 或每回合注入的「当前工作区 Wiki」上下文可用。
- 自包含：core 已内嵌为 `vendor-core/`（`npm run sync-vendor` 从仓库 `packages/core` 同步），安装即用无需额外依赖。

## 知识库格式

与 schema.md 一致（OKF v0.3）：概念 = 有 YAML frontmatter 且 `type` 非空的 `.md` + 正文 markdown；无 frontmatter 或无 `type` 的 `.md` 不是概念，会被跳过；`index.md` / `log.md` 是 OKF 保留文件，`AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` 是本项目声明的目录规则扩展文件；真实链接交叉引用；`stale_after` 过期、`status: deprecated`（可配 `superseded_by`）停用。`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_migrate` 默认干跑。详见仓库根 `schema.md` 与 `SPEC-EXTENSIONS.md`。

## 开发

```bash
npm install            # 安装 devDependencies（typebox）；无需 --legacy-peer-deps
node --experimental-strip-types --check extensions/index.ts
npm test               # mock pi 单测（不触碰真实库）
```

`typebox` 同时声明在 `peerDependencies`（`*`，宿主侧提供）与 `devDependencies`（`^1.3.16`，本地开发/测试用），洁净检出执行 `npm install` 后 `npm test` 即可直接运行。
