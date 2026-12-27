# SPEC-EXTENSIONS.md —— 对 OKF 的项目级扩展声明

本项目以 **Open Knowledge Format v0.3** 为格式层的唯一事实标准，遵守其全部强制性条款。唯一的有意扩展如下，特此公开声明，保证开源透明与互操作可预期。

## 扩展 1：`AGENTS.md` 作为保留文件（目录规则）

**OKF v0.3 规定**保留文件只有 `index.md` 与 `log.md`；`.md` 文件有 frontmatter 且 `type` 非空才是 concept，无 frontmatter 或无 `type` 的 `.md` 跳过。

**本项目的扩展**：将 `AGENTS.md`（任意层级）声明为项目级目录规则文件——无 frontmatter、不作 concept，语义为「该目录（及整棵子树）的 agent 规则」（写门控、宿主约定等）。规则解析采用「向上遍历取最近 + 逐级叠加、子目录覆盖父目录」。

**动机**：`AGENTS.md` 在 agent 生态（Claude Code / Codex / pi 等）已有「按目录自动加载规则」的既有语义。本项目将知识库的目录级「怎么写、写前是否需确认」等规则承载于此，使规则与知识同库、随 bundle 分发、各形态行为一致。

## 扩展 2：`APPEND_SYSTEM_PROMPT.md` 作为保留文件（目录提示词注入）

**本项目的扩展**：将 `APPEND_SYSTEM_PROMPT.md`（任意层级）声明为项目级目录规则文件——无 frontmatter、不作 concept，语义为「该目录用户自定义的 system prompt 追加内容」。

**动机**：本项目是通用知识库，宿主插件**不含任何场景写死的提示词**。各分类可放一个 `APPEND_SYSTEM_PROMPT.md` 声明自己的「行为规则」——注入层每轮把根 + 全部子目录的该文件正文，连同当前 bundle（名 + 路径）与目录清单一起下发给 agent。例：在 `业务/sql/` 下放一份写「用了库中没有的表→自动建 Table、踩坑→自动记 Pitfall、新口径先确认」的规则，就实现了该分类的主动记录行为；其他用途的知识库不写它也能用。

**注入通道（宿主相关，语义一致）**：各形态最终都是「agent 在做该分类工作前看到规则正文」，但通道不同：

| 形态 | 通道 | 注入口 |
|------|------|--------|
| DSH 插件 | `system-prompt/assemble` 瀑布：工具引导 = **恒定 section**（任何会话/分支逐字节相同）；bundle/目录/规则 = **runtime context 快照**（会话尾部，内容未变不产生新消息）；改动下一轮自动重读 | `wiki_list` 等 15 个工具 + 注入层 |
| Codex 插件 | 插件 hook：`SessionStart` 在会话开始/compact 后注入一次；`UserPromptSubmit` 仅在快照 hash 变化时注入；规则改动下一轮刷新，内容未变不重复塞上下文 | 15 个 `wiki_*` MCP 工具 + 内置 skill |
| Claude Code 插件 | `SessionStart` / `UserPromptSubmit` 的 `hookSpecificOutput.additionalContext`：恒定引导 + 当前 bundle/目录/APPEND + 工作区上下文；SessionStart 在 startup/resume/clear/compact/fork 重注，UserPromptSubmit 按 hash 去重；system-reminder（非 system prompt），单条上限 10,000 字符 | 15 个 `wiki_*` MCP 工具 + `wiki_local` + 内置 skill |
| OpenCode 插件 | V2 `ctx.session.hook("context")`：每个模型步骤（含工具续跑）前注入恒定引导 + 当前 bundle/目录/APPEND + 工作区上下文；每次现读 | 15 个 `wiki_*` + `wiki_local` 原生 JSON-Schema 工具 |
| pi 扩展 | `before_agent_start` 钩子：事件带已组装好的 `systemPrompt`，处理器每回合**现读**规则并返回追加后的字符串（多扩展链式，失败不影响本轮） | 15 个 `wiki_*` 工具 |
| MCP 服务端 | `initialize` 响应的 **`instructions` 字段**：恒定引导 + 当前 bundle/目录/APPEND 规则一次下发（协议只在连接时下发一次）；改动后重连，或靠 `wiki_rules`（MCP 工具响应不附带规则） | 15 个 `wiki_*` 工具（stdio） |
| MiMo Code 插件 | `experimental.chat.system.transform`：每次 LLM 调用前往 system prompt 追加恒定引导 + 当前 bundle/目录/APPEND 规则（现读，规则改了下一次调用就生效；无会话 ID 的调用如标题生成跳过） | 15 个 `wiki_*` 工具 + `wiki_local` |
| skill / CLI | 宿主无注入钩子：`wiki rules`（无参数）载入全部规则全文；`wiki get/create/update` 响应末尾**自动附带**目标目录生效规则 | `wiki` CLI |

Trae CLI 2.0 可直接安装未修改的 Codex 插件：同一套 skill + MCP 工具 + `SessionStart` / `UserPromptSubmit` hooks 随插件一起交付；仅 CLI 实测，无 `wiki_local`，Trae CN GUI 3.4.22 未验证。WorkBuddy 5.13.1 的本地第三方插件 hooks 已在其自带 CLI 运行时实测能注入 `additionalContext`，但桌面 UI 会话未验证，目前无形态包。

DSH 之所以把规则放在 runtime context 而非 system prompt：那是整体字符串，任何一字节变化的最小代价是重发一整份 prompt。pi 的注入内容在文件未改时逐回合字节相同，因此前缀缓存同样保持有效。Codex hook 把同一段 runtime context 做成按 session 去重的 developer context，避免每轮重复膨胀。MCP 的 `instructions` 是单一静态字段，所以 `wiki rules` 显式入口 + `wiki_use` 切库时把新库规则附在结果里，是规则随数据到达的兜底。skill 形态同理，把规则**附在数据响应上**（与 backlinks 同一招），即使 agent 忘了先跑 `wiki rules`，读写时也一定会看到规则与门控。相应地，**概念计数不参与注入**（每次写入都会变的高频源），清单按需用 `wiki_list` / `wiki_dirs` 获取。

**互操作影响评估**（扩展 1、2 公共）：

- OKF v0.3 conformance 很宽松——consumer 必须容忍「未知额外键 / 未知 type / 断链 / 缺 index」；无 frontmatter 或无 `type` 的 `.md` 本就不是 concept（§3.2），validator SHOULD warn。
- 本项目 `wiki_validate` 将 `AGENTS.md` / `APPEND_SYSTEM_PROMPT.md` 视为项目级目录规则文件，不作为 concept，也豁免未声明类型的警告。
- 第三方 consumer（Graph 渲染、其他 agent 工具）可将上述文件视为普通文件忽略或加载，不影响其余概念文档的可读性。

**本扩展不影响 OKF 的任何必选字段、保留文件名、链接与合规判据的其余部分。**

## 明确不扩展的部分

- 不新增任何 OKF 之外的 frontmatter 必选/自定义语义字段（`name`/`summary`/`related`/`enabled` 等旧设计一律不使用）。
- 不改变 OKF 保留文件名、链接形式、conformance 判据；本项目声明的目录规则文件（AGENTS.md / APPEND_SYSTEM_PROMPT.md / CLAUDE.md / CODEBUDDY.md）不是 OKF concept。
- 消费层行为（检索/backlinks/lint/门控交互）不写入格式层。
