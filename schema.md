# llm-wiki 格式规范（OKF v0.3 对齐）

> 本文是知识 bundle 的**格式规范唯一事实源**。格式层遵守
> [Open Knowledge Format v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)，
> 本文件只做落地约定说明。`AGENTS.md` 与 `APPEND_SYSTEM_PROMPT.md` 是本项目声明的目录规则扩展文件，见 [SPEC-EXTENSIONS.md](SPEC-EXTENSIONS.md)。

## 1. Bundle

一个 **knowledge bundle** 是自包含、可分层、以 git 分发的 markdown 目录树。

```
<dataDir>/                     # 默认 ~/.agents/wiki，可配置覆盖
├── index.md                   # OKF 保留：目录索引（渐进披露入口）+ bundle 元数据
├── log.md                     # OKF 保留：时间线（ISO-8601 日期标题，最新在前，无 frontmatter）
├── AGENTS.md                  # 本项目扩展：bundle 级规则
├── APPEND_SYSTEM_PROMPT.md    # 本项目扩展：bundle 级 system prompt 注入
├── <领域>/                    # 目录自由分层，路径即分组
│   ├── AGENTS.md              # 可选：该目录规则（缺失时向上遍历）
│   ├── APPEND_SYSTEM_PROMPT.md  # 可选：该目录自定义注入（注入层每轮下发给 agent）
│   ├── index.md               # 可选：该目录索引（不得有 frontmatter）
│   ├── <concept>.md           # 概念文档（frontmatter + 非空 type）
│   └── <asset>                # 非 .md 文件：asset
```

新 bundle 的根 `index.md` 写 `okf_version: "0.3"`。bundle 根 `index.md` 还可带 `title`、`description`、`license` 及 `x-*` 扩展键（§8.1）；重建根索引时必须保留这些既有元数据。

## 2. 保留文件与概念识别（§3）

| 文件名 | 用途 |
|--------|------|
| `index.md` | 目录索引。子目录无 frontmatter；根可带 `okf_version` / `title` / `description` / `license` / `x-*` |
| `log.md` | 变更历史。日期标题 `YYYY-MM-DD`，最新在前；**不得有 frontmatter** |
| `AGENTS.md` | **本项目扩展**：该目录（子树）的 agent 规则。无 frontmatter、不作 concept、不参与 OKF type 校验 |
| `APPEND_SYSTEM_PROMPT.md` | **本项目扩展**：该目录用户自定义的规则注入内容。无 frontmatter、不作 concept |

概念判据（OKF v0.3 §3.2）：

1. 文件名以 `.md` 结尾、不是 `index.md` / `log.md`、且 frontmatter 含**非空 `type`** → concept。
2. `.md` 没有 frontmatter 或没有 `type` → **不是 concept**，消费者跳过；本项目校验器只给 warning（README、SKILL 等因此合法）。
3. 非 `.md` 文件是 asset（可被链接或 path field 指向，但不是 concept）。
4. 名称以 `.` 开头的文件/目录不属于 bundle。

概念 id = 相对 bundle 根的路径去掉 `.md`（如 `tables/orders`）。

## 3. Concept 文档

每个 concept = UTF-8 markdown 文件：**YAML frontmatter**（首行 `---`，到下一行 `---` 结束）+ **markdown 正文**。

### 3.1 frontmatter 字段

```yaml
---
type: <Type name>                  # REQUIRED，唯一强制字段
title: <display name>             # 推荐：缺省从文件名推导
description: <one-line summary>   # 推荐：进 index 条目与检索摘要
resource: <canonical URI>         # 可选：底层资产 URI（path field）
tags: [tag1, tag2]                # 可选：跨域标注；单值按单元素列表
# 来源族
sources:
  - id: <stable key>              # 可选：供正文 [^id] 脚注引用
    resource: <URI or scope>      # REQUIRED（条目内）；path field
    title: <label>
    author: <actor>
    usage_count: <int>
    last_modified: <RFC 3339>
usage_window: { from: <RFC 3339>, to: <RFC 3339> }
# 信任族
generated: { by: <actor>, at: <RFC 3339> }
verified: [{ by: <actor>, at: <RFC 3339> }]   # 或单映射 {by, at}
# 生命周期族
status: stable                     # draft | stable | deprecated，缺省 stable
superseded_by: /path/to/new.md     # 仅 deprecated 时有效：替代概念路径
stale_after: <RFC 3339>            # 可选：绝对过期时刻
# Attested Computation 族（type: Attested Computation 时）
runtime: bigquery                  # REQUIRED：bigquery/postgres/dbt/python…
parameters: [{name, type, required}]   # 可选；条目必须有 name + type，required 默认 false
computation: <path>                # 可选（path field）：指向计算文件，替代正文 # Computation
executor: { resource: <path>, receipt: [fields] }
attester: { resource: <path> }
# … 其他 producer 扩展键（未知键保留；建议 x-<producer>-<name>）
---
```

### 3.2 信任层级（v0.3 §5.3）

`verified` 是验证事件列表（单个 `{by, at}` 映射按单元素列表处理）。事件必须有 `by` 和 `at` 才有效。

**只有当前验证事件才计入信任层级**：`verified.at >= generated.at`；`generated` 缺失时所有有效验证事件都算当前。较早事件保留为历史，不计入当前层级。

- 没有当前事件 ⇒ `unverified`
- 当前事件都是非 `human:` actor ⇒ `machine-confirmed`
- 当前事件里有 `human:<id>` ⇒ `human-reviewed`

agent 重写内容后 `generated.at` 变新，旧人工确认自动降级；重新确认应**追加**新的验证事件，不改写历史事件。

### 3.3 时间戳（§5）

时间戳字段：`generated.at`、`verified[].at`、`stale_after`、`sources[].last_modified`、`usage_window.from`、`usage_window.to`。

只接受 RFC 3339：

- date-time 必须带偏移（`Z` 或 `±HH:MM`）；无偏移的 date-time 无效
- date-only（`YYYY-MM-DD`）按 UTC 当日 0 点

`generated.at` 记录内容的最后一次**实质变更**；格式/空白/修链不算。

### 3.4 Actor 约定

- agent/工具：`<producer>/<version>`，如 `llm-wiki/0.1.0`
- 人：`human:<id>`（信任分级按 `human:` 前缀）
- 进程：`process:<id>`

### 3.5 正文常规标题

| 标题 | 用途 |
|------|------|
| `# Schema` | 结构化字段清单（表/API/数据集） |
| `# Examples` | 用法示例（fenced code block） |
| `# Computation` | Attested Computation 的计算体（唯一 fenced code block） |
| `# Gotchas` / `# Constraints` | 坑点（表级坑直接写这里） |

正文方言：CommonMark + GFM 表格 + `[^id]` 脚注（label 键到 `sources[].id`）。

### 3.6 常用 type 约定

| type | 用途 | 关键字段/正文 |
|------|------|--------------|
| `Table` | SQL 表/数据集 | `resource` 指中台；`# Schema` 字段清单 |
| `Attested Computation` | 参数化口径计算 | `runtime`/`parameters`/`# Computation`（或 `computation` 指向文件）/`executor`/`attester` |
| `Pitfall` | 跨表/口径级坑点 | 正文链接相关 Table/Computation |
| `Reference` | 概念/经验/笔记/口径文档 | 自由 |
| `Playbook` / `Metric` | 流程 / 指标定义 | OKF 常规用法 |

type 值**不注册中心**、可自定义、consumer 容忍未知值。

### 3.7 扩展与容错（§4.1 / §11.2）

- **扩展键**：producer 可在任意层级增加键；未来版本不定义 `x-` 开头的键；本项目的建议命名是 `x-<producer>-<name>`。消费者不得因未知键拒收，写操作必须保留未知键。
- 空值/null/空列表等价于缺省。
- `tags`、`sources`、`verified`、`parameters` 单值按单元素列表接受；标量 `tags` 是一个标签（不按逗号拆）。
- 未知 `status` 不算 `stable`；过滤当前知识时排除 deprecated 与未知 status（保留 draft/stable/缺省）。
- 未知 `type` / 断链 / 缺 `index.md` / 缺可选字段都不拒收。

## 4. 交叉链接与路径字段

- **根相对**：以 `/` 开头（如 `/tables/orders.md`），按 bundle 根解析。
- **文件目录相对**：其他相对路径（如 `./other.md` / `../x.md`），按**所在文件目录**解析。
- 外部 URI（带 scheme，如 `https:`）是绝对地址；解析到 bundle 根之外的路径不读取本地文件（v0.3 §6）。
- **v0.2 兼容（§6.2 / §12.1）**：bundle 声明 `okf_version` 0.2 或更早、或未声明版本时，无前导 `/` 的路径若按所在文件目录解析不到，可回退按 bundle 根解析。
- `[[wiki-link]]` 是本项目的 Obsidian 兼容扩展，归一化为 bundle 相对路径。
- 链接为无类型有向边；`path fields`（`resource`、`sources[].resource`、`computation`、`executor.resource`、`attester.resource`、`superseded_by`）解析到概念时也构成图边（§6.4）。
- 断链不是畸形：指向不存在目标 = 「提及但尚未写入」的知识，由 lint 归集。

链接解析顺序（core，确定性）：完整 ID → 百分号解码后 → 短名唯一 → title 唯一；指向真实存在的非概念文件不算断链。靠短名/标题才命中的链接记为模糊链接（`wiki_lint` 报 `fuzzy-link`，`wiki_lint` 的 `fix: true` 或 `wiki lint --fix` 可改写成 `/id.md`）。写入时自动自查本次写入的出链。

## 5. 合规判据（wiki_validate）

OKF v0.3 合规 = 全部满足：

1. bundle 内每个 `.md` 文件的 frontmatter 块（若有）可解析为 YAML mapping
2. 保留文件 `index.md` / `log.md` 符合 §8 / §9（子目录 index 无 frontmatter；log 无 frontmatter）

**不得**因以下原因拒绝 bundle（校验器只给 warn 或 lint 提示）：

- 缺可选 frontmatter 字段
- 未知 `type` 值
- 未知额外 frontmatter 键
- 断链
- 缺 `index.md`
- `.md` 没有 frontmatter 或没有 `type`（跳过，不作概念；校验器 SHOULD warn）

校验器额外以 warning 提示：非法时间戳、`verified` 条目缺 `by`/`at`、未知 `status`、`superseded_by` 未配 deprecated、`sources` 缺 `resource`、根索引缺少 `okf_version`、bundle 声明旧版本（可运行 `wiki_migrate` 迁移）。

## 6. 过期与生效

- **过期**：`stale_after`（RFC 3339 绝对时刻），`now >= stale_after` 即过期；无法解析的 `stale_after` **不得视为新鲜**（lint 报 `stale-malformed`）。只提示不替探查。
- **停用**：`status: deprecated`，概念级；数据零删除，可恢复。目录级批量用 `wiki_deprecate <path>`。
- **替代**：`superseded_by` 指向替代概念；消费者过滤当前知识时应给出替代概念；`wiki_get` 显示 `superseded_by` 与 `replacedBy`。移动/改名概念时建议保留旧路径的 deprecated 墓碑并设置 `superseded_by`（v0.3 §5.4）。
- `draft`：未评审/可能不完整；`stable`：缺省；`deprecated`：保留供链接与历史，不再推荐使用。

## 7. 目录规则（AGENTS.md）

对任意目录 D 或 concept 所在目录，生效规则 = 从 D 向上遍历到 bundle 根**取最近的 `AGENTS.md`**；存在多条时**逐级叠加、子目录覆盖父目录**（最近优先）。core 的 `resolveRules(dir)` 返回从根到叶的有序规则列表，各形态共用。规则正文可含门控约定（如「`Attested Computation` 写入前需 human 确认」），写入门控按它执行。

## 8. v0.2 → v0.3 迁移

`wiki_migrate`（工具）/ `wiki migrate`（CLI）执行迁移，默认干跑；`apply: true`（CLI `--apply`）才落盘。迁移动作：

1. 根 `index.md` 的 `okf_version` 升到 `"0.3"`，保留 `title` / `description` / `license` / `x-*` 等既有元数据
2. 正文里按文件目录解析不到、按 bundle 根可解析的裸路径 → 改为 `/` 开头的根相对路径
3. path fields 的根相对裸路径同样改为 `/` 开头
4. `log.md` 含 frontmatter → 移除 frontmatter
5. 报告信任层级降级（v0.3 只计当前验证事件；验证数据不改写）

迁移不删除概念、不改写非概念 `.md`。落盘后自动重建根索引并校验。未迁移的 v0.2 / 未声明版本 bundle 仍可读（按 §4 的根相对回退）。
