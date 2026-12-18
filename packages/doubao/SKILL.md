---
name: llm-wiki
description: 使用 llm-wiki 工作知识库（OKF v0.2 markdown bundle，插件自带 CLI）检索与沉淀知识。当任务要引用既有事实或结构（表、字段、接口、清单、术语、组织）、遵守既有约定或口径（指标算法、命名、流程、权限、过滤范围）、按既有做法执行（写 SQL、写代码、配环境、出报表、发布）、排查数据或结果不一致、复盘踩坑，或用户提到「按我们的规定」「上次那个坑」「库里的口径」「知识库」「llm-wiki」「OKF」「豆包工作知识库」时，先查库再回答或动手。也负责把探查结论、业务规则和坑点主动写回库，以及维护当前项目/工作区自己的知识。
metadata:
  display_name: llm-wiki 知识库
  display_description: 检索与沉淀可复用的工作知识（表结构、指标口径、流程规范、踩坑）；自带命令行，先查库再动手，把确认过的结论写回库。
---

# llm-wiki 知识库

本插件把 llm-wiki 知识库接入豆包工作。**插件自带 CLI**：命令和 core 都在本技能目录的
`scripts/` 下，不需要额外安装、不需要网络或 API Key：

```bash
node "<本技能目录>/scripts/wiki.mjs" <子命令>
```

> 路径含空格（豆包应用的技能目录常带空格）时务必用双引号包住。
> 对照 `wiki` 命令的写法一致；若宿主的 PATH 里恰好有 `wiki`，也可以直接用。

数据目录默认 `~/.agents/wiki`（与 DSH / Codex / Pi / skill 形态同一份 bundle）；
多个命名库用注册表 `~/.agents/wiki-registry.json` 管理。

## 0. 主动使用条款（本技能的核心价值）

**先查库、再动手。** 以下情况**必须**先查库，不许凭记忆答：

- 要引用**既有事实或结构**（字段/接口/清单/术语表/组织架构）→ 先检索，命中就读全文
- 要遵守**既有约定或口径**（算法、命名、流程、权限、过滤与时间范围）→ 先检索；没命中就先实际探查再回答，不臆造
- **动手之前**（写 SQL / 写代码 / 配环境 / 出报表 / 发布）→ 先读该分类的规则与红线；读到的坑点（Pitfall）必须遵守
- **对不上 / 不一致 / 报错要排查** → 先查同类踩坑记录，再排查、再下结论
- 用户说「按我们的规定」「上次那个坑」「库里的口径」→ 先查库

**主动记录**（不必等用户吩咐；具体规则以 `rules` 的输出为准）：

- 用到库里没有的**事实/结构**（新表、新接口、新系统、新术语）→ 探查后用 `create` 补录
- 踩了坑 / 查出根因 → 记 `Pitfall`；与用户确认过的口径/约定 → 记 `Metric` 或 `Attested Computation`
- 规则声明需 human 确认的类型 → 先向用户展示、确认后加 `--confirmed`（并把 `WIKI_USER` 设为用户名）
- 收尾可 `lint` 看断链/缺失清单

## 1. 标准链路（渐进披露）

先把下文 `$W` 替换成实际命令：

```bash
W='node "<本技能目录>/scripts/wiki.mjs"'
```

0. `$W rules` —— **开工第一步**：载入各分类 `APPEND_SYSTEM_PROMPT.md` 行为规则全文
   （本形态没有 system prompt 注入钩子，这一步就是替代入口；`get/create/update` 的响应
   也会自动附带目标目录规则，兜住忘记的情况）
1. `$W list` —— 目录树与全部概念（type/title/id）
2. `$W search <关键词> [--type T] [--tag TAG]` —— 关键词检索（frontmatter + 正文）
3. `$W get <id 或 title>` —— 读单个概念全文，**自动附 backlinks**（引用它的坑点/概念）+ 该目录生效规则
4. 需要校验/体检：`$W validate` / `$W lint`

## 2. 命令速查

| 命令 | 作用 |
|------|------|
| `$W rules [DIR]` | 载入规则：不带 DIR = 全部 APPEND 正文 + 根 AGENTS.md；带 DIR = 该目录生效的规则链 |
| `$W list [--type T] [--status S]` | 列出全部概念（按目录分组） |
| `$W search QUERY [--type T] [--tag TAG]` | 关键词检索 |
| `$W get ID` | 读单概念（id 或 title），附 backlinks |
| `$W create PATH --type TYPE [--title T] [--description D] [--body TEXT\|@file] [--tags a,b] [--confirmed]` | 新增概念 |
| `$W update ID [--title T] [--description D] [--body @file] [--status S] [--confirmed]` | 更新概念 |
| `$W validate` / `$W lint [--fix [--apply]]` | OKF 合规校验 / 体检（断链/模糊链接/孤儿/过期/缺 index）；`--fix` 把失效路径改写成规范 `/id.md`（缺省干跑，`--apply` 才落盘） |
| `$W status` | 一屏健康摘要：概念/目录数、OKF、体检计数、在线同步 |
| `$W ingest SOURCE [--ref-dir DIR]` | 登记外部源文件进 bundle（copy 不改源） |
| `$W deprecate DIR` | 目录级批量标 `status: deprecated` |
| `$W dirs` / `$W use NAME` / `$W use NAME --local` | 查看命名库 / 切换本机全局默认 / 切换**本项目**默认库（写 `<项目>/.llm-wiki/bundle`） |
| `$W sync [status\|pull\|push]` / `$W sync init --remote URL` | 在线同步（Git 远端） |
| `$W local <list\|search\|get\|rules\|create\|update\|validate> [--root DIR]` | **当前项目/工作区 Wiki**（见下节） |

## 3. 写入规范（门控与 trust）

- **写前先 `$W rules <目标目录>`**：该目录 `AGENTS.md` 的「## 门控」若要求 human 确认，
  先向用户展示拟写内容并征得同意，再带 `--confirmed` 写入。
- 探查事实（表结构等）可直接 `create`（自动写 `generated: {by: agent:…}`，
  无 verified = 未确认态，可消费）；口径/约定类先确认。
- frontmatter 只用 OKF 字段：`type`(必填) / `title` / `description` / `tags` / `sources` /
  `generated` / `verified` / `status` / `stale_after`。**不引入自定义字段**。
- 正文引用相关概念用 markdown 链接 `/path.md` 或 `[[wiki-link]]`；断链 = 尚未写入，不阻断保存。
- 不要把密钥、完整对话、临时过程写进库。

## 4. 项目/工作区 Wiki（wiki local）

只属于**当前项目/工作区**的知识（该项目的约定、决策、踩坑）写这里，不要混进全局库：

- 落点：`<项目根>/.llm-wiki/workspace/`（与 DSH 工作区同一布局，首次写入时创建）；
- 用法：`$W local create notes/decision --type Reference --body "..." --root "<项目根>"`；
  检索/读取同理；不带 `--root` 时用当前目录；
- 写前用 `$W local rules --root "<项目根>"` 看该 Wiki 根/子目录 `AGENTS.md` 的内容约定；
  这里的写入**直接执行**（项目 Wiki 由 agent 自主维护，不做 human 门控）；
- 只有当前项目自己的事实才写这里；跨项目/团队反复要用的知识写全局库。

## 5. 常驻要求（可选，提高触发可靠性）

本插件没有会话注入 hook：技能靠 `description` 匹配触发；个人插件 hooks 当前只支持拦截/反馈、不支持注入上下文，规则靠 `rules` + 响应附带到达。
如果希望「每轮都先看库」，把一段常驻要求写进**项目主文件夹的 `AGENTS.md`**，
或豆包的「设置 → 自定义指令 / 系统提示词」。生成文本：

```bash
node "<本技能目录>/scripts/wiki.mjs" prompt
```

（宿主已配 wiki MCP 服务端时用 `prompt --mcp` 版本。）

## 6. 多库与同步

- `dirs` 看命名库与全局默认；`use NAME` 切换全局默认（`--local` 写当前项目指针）。
- `sync status` 只读；`sync` 双向同步；冲突会停下并报清单，**绝不 force / 绝不删任一端**。

## 7. 坑与边界

- **知识库在本机**：任务要在豆包工作里选「本地电脑」执行；云电脑看不到本机 `~/.agents/wiki` 和项目文件。
- 本机需要 Node.js（≥18）来执行 `scripts/wiki.mjs`；`node -v` 不可用时，改为让用户安装 Node 或改用 MCP 形态。
- 豆包工作的 Bash 直接跑在本机；`~/.agents/wiki` 与项目目录都可读写，但仍避免把私密内容写进库。
- 路径含空格时命令必须加引号；不确定技能目录时，先按本 SKILL.md 所在目录解析。
- 数据目录若不存在，先 `list` 会报错——用 demo bundle 参考，或先 `create` 建第一个概念。
- Git 远端写入冲突：同步会停下报清单，按提示人工处理一侧后重跑，不要绕过。
