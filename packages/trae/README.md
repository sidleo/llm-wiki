# @sidleo3/trae-wiki — Trae CLI 2.0 的 llm-wiki 知识库（复用 Codex 插件）

Trae CLI 2.0（`traecli`，Codex 分支）原生接受 Codex 插件格式。本形态**不复制插件实现**：直接把
[`packages/codex`](../codex/) 原样安装进 Trae CLI 2.0，即得到同一个技能、14 个 `wiki_*` MCP 工具与
`SessionStart` / `UserPromptSubmit` 上下文注入。manifest 不需要 Trae 特有改动（实测 `traecli 0.223.0`）。

> 适用范围：**仅 Trae CLI 2.0**。Trae CN IDE 3.4.22 的插件清单是 `.trae-plugin/plugin.json`，不是本路线；
> 其宿主级 hooks（`~/.trae-cn/hooks.json`）需要单独安装，属于被排除的「插件包 + 独立 hooks」方案，本形态不使用。
> 详见 [验证记录](../../tests/probes/trae-cli-codex-plugin-2026-12-17.md)。

## 安装

前置：本机已安装 Trae CLI 2.0 并**登录**（CLI 目前面向企业账号；`traecli login status` 可查状态）。
官方安装方式（[快速开始](https://docs.trae.cn/cli_get-started-with-trae-cli-2)）：

```bash
sh -c "$(curl -fsSL https://trae.cn/trae-cli/install_v2.sh)"
traecli --version
```

从本仓库安装 Codex 插件（源目录保持不变，`traecli` 会复制到自己的插件缓存）：

```bash
traecli plugin install /absolute/path/to/llm-wiki/packages/codex --name llm-wiki --yes
traecli plugin validate llm-wiki     # 应显示 1 skill, 1 MCP server, 2 hooks
traecli plugin list                  # ✓ llm-wiki  id: llm-wiki@local
traecli mcp list                     # wiki  enabled，cwd = 插件缓存根目录
```

- `--name llm-wiki` 让技能名显示为 `llm-wiki:wiki`（不指定则沿用清单名 `codex:wiki`）。插件会被复制到
  `$TRAE_HOME/plugins/cache/local/llm-wiki/<version>/`（默认 `TRAE_HOME=~/.trae`）。
- 0.223.0 实测：`--yes` 本地安装后，`$TRAE_HOME/traecli.toml` 已写入 `[plugins."llm-wiki@local"] enabled = true`
  与两条 `[hooks.state."llm-wiki@local:hooks/hooks.json:…"]` 信任记录，`hooks/list` 中两条 hook 为
  `enabled: true, trustStatus: trusted`。若安装方式或版本不同没有自动信任，请启动 `traecli` 后在 `/hooks`
  里 review 并启用；未信任的 hook 不会执行。更新插件后若 hook 定义变化，`/hooks` 可能要求重新信任。
- 安装后新开一个 `traecli` 会话生效。卸载：`traecli plugin uninstall llm-wiki`（以 `traecli plugin list` 显示的插件名为准）。

## 工作方式

| 能力 | Trae CLI 2.0 + Codex 插件 | 说明 |
|---|---|---|
| 14 个 `wiki_*` 工具 | ✅ | MCP 服务 `wiki`；模型看到的工具名是 `mcp__wiki__wiki_*`（Codex 代码模式下经 `exec` 的 ALL_TOOLS 列出） |
| 内置 skill | ✅ | 插件 `skills/wiki/SKILL.md`，模型技能清单里显示为 `llm-wiki:wiki` |
| 恒定引导 + 当前 bundle / 目录 / APPEND 规则 | ✅ | `SessionStart` 注入为 **developer message**，不是 system prompt |
| 规则改动下一轮生效 | ✅ | `UserPromptSubmit` 现读；内容未变不重复注入，规则变化后注入新内容 |
| `wiki_use` / 共享注册表 | ✅ | 与 DSH / Codex 等形态同一份 `~/.agents/wiki-registry.json` |
| 项目/工作区 Wiki | ❌ | Codex 的 project-wiki 依赖 Codex 桌面会话数据库，Trae CLI 会话没有对应记录；本形态没有 `wiki_local`。（hook 的 `cwd` 是工作区根，MCP 进程 cwd 是插件根，见下） |
| GUI 设置卡片 | ❌ | 走 `traecli plugin` 命令管理；没有 DSH 那种图形化设置页 |
| Trae CN IDE（GUI）3.4.22 | ❌ | IDE 的插件体系不是 `.codex-plugin`；不要用本形态宣称 GUI 支持 |

### hook 事件与注入

实测 `traecli 0.223.0` 传给 hook 的字段：

- `SessionStart`：`session_id`、`transcript_path`、`cwd`、`hook_event_name`、`model`、`permission_mode`、`source`
- `UserPromptSubmit`：上述字段再加 `turn_id`、`prompt`、`event_type`、`user_prompt_submit`
- 环境变量：hook 进程有 `PLUGIN_ROOT`（并设 `CLAUDE_PLUGIN_ROOT`）、`PLUGIN_DATA`；`traecli mcp list` 还显示
  `CLAUDE_PLUGIN_DATA`。hook 命令里的 `${PLUGIN_ROOT}` 被替换为插件缓存目录的绝对路径；`hooks.json` 的
  `matcher`、`timeout`、`additionalContextLimit` 均被识别。
- `cwd` 是会话工作区根（`traecli -C <dir>` / ACP `session/new` 的 `cwd`）；`wiki` MCP 进程的 cwd 是**插件缓存根**
  （`.mcp.json` 里 `cwd: "."` 相对插件根解析），不是工作区。需要在工作区落东西时不要依赖 MCP 进程 cwd。
- 输出走 Codex 同款：stdout 的 `hookSpecificOutput.additionalContext` 被宿主放入该轮发给模型的 developer message。
  `--dangerously-bypass-hook-trust` 只用于自动化测试；正常使用请让 hooks 处于 trusted。

### 已知限制（0.223.0 实测）

- **必须登录 Trae CLI**。未登录时 `traecli exec` 报
  `headless Codebase Git authentication failed`，`traecli acp serve` 的 `session/new` 返回
  `Authentication required`。验证记录里的注入链路是用**本地 mock OpenAI Responses 端点**（`model_providers.*`）
  跑通的，没有使用真实 Trae 账号或真实模型；因此“真实企业账号下的模型链路”仍属未验证。
- **插件 MCP 子进程不继承父 shell 的 `WIKI_DATA_DIR` / `WIKI_BUNDLES` / `WIKI_REGISTRY_FILE`**（hook 会继承）。
  默认的 `~/.agents/wiki` 正常。若要用环境变量切换数据目录，需要把变量写进插件 `.mcp.json` 的 `env`
  （或使用 `wiki_use` 改共享注册表）；验证时只在测试副本里这样做了。`$TRAE_HOME/.env` 也不会传给插件 MCP。
- `additionalContextLimit` 超限时的截断/落盘行为未实测。
- 没有 `wiki_local` / 项目 Wiki（见能力表）。

## 测试

```bash
cd packages/trae
npm test               # compat + 本机 traecli 实测（没有 traecli 自动跳过）+ packages/codex 的测试
npm run test:compat    # 只跑静态兼容与 hook 事件形状测试（不需要 traecli）
npm run test:live      # 只跑 plugin install/validate/list/mcp list（使用临时 TRAE_HOME，不改用户配置）
```

`test:live` 只写 `/tmp/trae-wiki-*` 临时目录，并在结束前删除；不会使用、修改或卸载你已安装的插件。
`TRAECLI_BIN` 可指定 `traecli` 路径。

## 文件

```text
packages/trae/
├── README.md               # 本文件：安装、能力、限制
├── package.json            # 适配层元数据与测试脚本（不是要发布的插件载荷）
└── test/
    ├── compat.test.mjs     # Codex 插件结构契约 + 用 Trae hook 事件形状驱动原 hook
    └── traecli.test.mjs    # 本机有 traecli 时：validate --path、隔离安装、validate/list/mcp list
```

插件载荷始终是 [`packages/codex`](../codex/)；改它之后不需要在此同步第二份副本。

验证记录与证据：[tests/probes/trae-cli-codex-plugin-2026-12-17.md](../../tests/probes/trae-cli-codex-plugin-2026-12-17.md)、
[tests/probes/trae-cli-codex-plugin-evidence-2026-12-17.json](../../tests/probes/trae-cli-codex-plugin-evidence-2026-12-17.json)、
[tests/probes/trae-cli-2.0-probe/](../../tests/probes/trae-cli-2.0-probe/)。
