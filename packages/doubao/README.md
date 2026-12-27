# @sidleo3/doubao-wiki — 豆包工作（DoubaoWork）插件包

把 llm-wiki 通用知识库打成**豆包工作可上传的插件包**（单个 ZIP），从
「市场 / 管理 → 添加 → 上传插件」安装，而不是手动往 `.agents/skills` 放技能。

插件遵循 Agent Plugins 1.0.0 包结构 + 豆包 `com.doubao` 扩展（官方文档：
[包构成](https://open.doubao.com/document/plugin-docs-center/getting-started/core-concepts/plugin-package-structure-plugin-json.md)、
[Manifest 配置规范](https://open.doubao.com/document/plugin-docs-center/reference/generic-plugin-protocol-fields.md)、
[插件总览（上传限制）](https://open.doubao.com/document/plugin-docs-center/build/mcp-server-development/plugin-development-spec/plugin-development-specification-overview.md)）。
同一个 bundle 与 core 和 DSH / Codex / Pi / MCP / skill 形态共用。

## 打包

```bash
node packages/doubao/bin/doubao-wiki.mjs build
# → packages/doubao/dist/llm-wiki-plugin-0.11.0.zip

node packages/doubao/bin/doubao-wiki.mjs check        # 上传前自检（组装后校验）
node packages/doubao/bin/doubao-wiki.mjs check --zip packages/doubao/dist/llm-wiki-plugin-0.11.0.zip
```

| 命令 | 作用 |
|------|------|
| `doubao-wiki` / `build` | 生成可上传的插件 ZIP（`--out DIR\|FILE`，`--json`） |
| `check` | 校验包结构 / plugin.json / Skill / 图标 / ZIP 限额；`--zip` 校验现有 ZIP，`--dir` 校验目录 |
| `instructions` | 打印「常驻要求」文本（个人插件 hooks 目前不支持注入上下文，建议贴进项目 `AGENTS.md` 或豆包自定义指令） |

## 上传

1. 豆包工作 → 左侧 **市场 / 管理** → 右上角 **添加** → **上传插件**；
2. 选择 `packages/doubao/dist/llm-wiki-plugin-0.11.0.zip`（单个 ZIP；插件仅自己可见）；
3. 上传后按提示启用插件；新开一个工作任务，让它「先加载知识库规则，再查 X」；
4. 需要每轮强制先查库时，把 `doubao-wiki instructions` 的文本贴进**项目主文件夹的 `AGENTS.md`**
   或豆包的「设置 → 自定义指令」。

同名插件再次上传会提示替换；插件里的 Skill 与已有 Skill 重名时会提示覆盖。

## 包结构

```text
llm-wiki-plugin-0.11.0.zip
├── plugin.json                          # 根清单（name=llm-wiki、version、com.doubao 展示信息）
├── com.doubao/
│   └── assets/plugin-icon.png           # 512×512 PNG，≤500 KiB
└── skills/
    └── llm-wiki/                        # Skill 名与目录名一致
        ├── SKILL.md                     # 何时用、怎么查、怎么记
        └── scripts/
            ├── wiki.mjs                 # 与 packages/skill/bin/wiki.mjs 同步的 CLI
            └── wiki-core/               # core（index.mjs + lib/），零外部依赖
```

能力全在 Skill 里，**不需要远程 MCP 服务、API Key 或额外安装**：豆包在本地执行
`node "<技能目录>/scripts/wiki.mjs" <子命令>` 即可（技能目录含空格时命令要加引号）。

> 豆包插件平台的 MCP 只支持远程 HTTPS 服务（不支持本地 stdio），所以本插件走「Skill + 自带 CLI」
> 这条官方允许的路径；如果你另有远程 wiki MCP 网关，也可以在「新建自定义连接器」里单独添加。
>
> 豆包**个人插件**已有 Hooks（`com.doubao/hooks/hooks.json`，2026-11 起），但官方规范写明本期只支持 `UserPromptSubmit` / `PreToolUse` / `PostToolUse` / `Stop` 的拦截/反馈，**不支持注入额外上下文**；因此本插件仍未声明 hooks，自动注入类能力仍缺。

## 能力

- 15 个核心动作（list / search / get / create / update / validate / lint / migrate / ingest / deprecate /
  rules / help / dirs / use / sync），以 `node scripts/wiki.mjs <命令>` 形式提供；
- `wiki local`：当前项目/工作区 Wiki（`<项目>/.llm-wiki/workspace/`，与 DSH 工作区同一布局）；
- 目录规则 `AGENTS.md` 门控、`APPEND_SYSTEM_PROMPT.md` 规则、backlinks、OKF 校验/体检、
  Git 远端在线同步；与其它形态读写**同一份** bundle（默认 `~/.agents/wiki`）。

## 与其它形态的对照

| | 豆包工作插件 | DSH 插件 | Codex 插件 | pi 扩展 | skill + CLI |
|---|---|---|---|---|---|
| 安装方式 | 上传插件 ZIP | 插件安装 | 插件安装 | 扩展安装 | 放技能目录 / CLI |
| 工具形态 | 技能内置 CLI | 原生工具 | MCP 工具 | 原生工具 | CLI |
| 工作区/项目 Wiki | ✅ `local` | ✅ | ✅ | ❌ | ✅ |
| 规则自动注入 | ⚠️ 无注入通道（hooks 只拦截/反馈）：`AGENTS.md` 常驻要求 + `rules` + 响应附带 | ✅ 每轮 | ✅ hook | ✅ 每回合 | ❌ |
| `wiki use` 全局默认切换 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 图形配置页 | ❌ | ✅ | ❌ | ❌ | ❌ |

## 开发

```bash
node packages/doubao/scripts/sync-vendor.mjs   # core → vendor-core，skill CLI → vendor-skill
npm --prefix packages/doubao run check
npm --prefix packages/doubao test              # 构建 / 校验 / ZIP / 常驻要求 + vendor 闸门
```

改了 `packages/core` 或 `packages/skill/bin/wiki.mjs` 后必须重跑 `sync-vendor.mjs`；
`tests/vendor-sync.test.mjs` 会逐字节校验这两份副本。上传限额：ZIP ≤16 MB、≤1024 条目、
单文件 ≤2 MB、整包解压 ≤16 MB、Skill ≤10 个——`check` 会在本地拦住超限。

## 许可

MIT
