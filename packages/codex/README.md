# @sidleo3/codex-wiki — Codex 插件（llm-wiki 知识库）

Codex 形态把 llm-wiki 接进 Codex 插件体系，目标是尽量对齐最完整的 DSH 版：

- **内置 skill**：`skills/wiki/SKILL.md` 负责“何时必须查库、怎么检索、何时主动记录”。
- **15 个 `wiki_*` MCP 工具**（含 `wiki_migrate`、`wiki_ingest`）：与 DSH / Pi / MCP / Skill 形态同名、同参、同输出。`wiki_create` / `wiki_update` 支持 `sources` 参数；`wiki_ingest` 支持 `allow_private`（仅可信内网 URL），目录输入跳过不可抽取文件，显式指定的文件/URL 无法抽取时仍登记原件并标 `unsupported`。
- **会话规则注入**：`UserPromptSubmit` / `SessionStart` hook 注入恒定引导 + 当前 bundle/目录 + 各目录 `APPEND_SYSTEM_PROMPT.md`，规则变化后下一轮自动刷新；内容未变不重复注入。
- **项目 Wiki**：ChatGPT Work / Codex 本地项目会话按项目配置的目录读取各自已有的
  `.llm-wiki/projects/<项目 ID>/`，默认写入主目录（Primary）下的那份；副库已有知识库时才可用
  `root` 写入。查阅和主动记录提示由 hook 注入。
- **同一份数据与注册表**：默认 `~/.agents/wiki`，多目录走
  `~/.agents/wiki-registry.json`；写入门控、trust、Git 同步仍然只由 `packages/core` 实现。
- **自包含**：插件内嵌 `vendor-core` 与 MCP 工具层，自带轻量 stdio transport。

## 与 DSH 版的能力对照

| | DSH 插件 | Codex 插件 |
|---|---|---|
| 15 个 `wiki_*` 工具 | ✅ | ✅ 同名同参同输出 |
| 恒定工具引导 | system-prompt section | hook 注入（恒定引导 + 会话上下文）+ skill |
| 当前 bundle / 目录 / APPEND 规则 | runtime context，每轮现读 | hook 注入；内容变化才刷新，compact 后重建 |
| 规则改动即时生效 | 下一轮 | 下一轮 |
| `wiki_use` | 写注册表 `active`，切换全局默认 | 同左侧 |
| 图形化设置卡片 | ✅ | ❌ Codex 插件无对应设置页；用注册表 / 工具管理 |

## 安装（本地 marketplace）

插件目录必须完整复制到 marketplace 指向的位置。推荐把本仓库的
`packages/codex` 链接为 `~/plugins/codex`，再在个人 marketplace 中注册：

```bash
mkdir -p ~/plugins
ln -s /absolute/path/to/llm-wiki/packages/codex ~/plugins/codex
```

在 `~/.agents/plugins/marketplace.json` 中加入：

```json
{
  "name": "personal",
  "interface": { "displayName": "Personal" },
  "plugins": [
    {
      "name": "codex",
      "source": {
        "source": "local",
        "path": "./plugins/codex"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      },
      "category": "Productivity"
    }
  ]
}
```

然后在 Codex 中打开 Plugins / `/plugins` 安装，或执行：

```bash
codex plugin add codex@personal
```

安装或更新后请新开一个会话，让 Codex 重新加载插件 skill、MCP 工具与 hooks。
非 managed hook 首次运行前需要在 `/hooks` 中 review 并 trust。

## 项目 Wiki

插件根据当前会话 ID 查询宿主保存的项目归属，读取项目根目录列表（`project_roots` 按 position
排序，第一个可访问的根目录是主目录/Primary；顺序靠前但不存在或不是目录的根会跳过，重复或指向同一目录的根只保留一次）。每个根目录下已有的 `.llm-wiki/projects/<项目 ID>/` 都是该项目的
知识库：读操作默认合并所有已有知识库并标注来源，写操作默认写主目录；可用 `root` 指定已建库的
次要目录，没有知识库的次要目录不能写入。首次写副库时会自动建好主目录的库骨架。
worktree 与会话 `cwd` 不参与定位；共享主目录的不同项目按项目 ID 各自保存知识。
普通会话、没有可访问主目录的项目会话以及无法解析项目归属的会话不启用此功能。

插件只读本地项目状态，按 `config.toml` 中的 `sqlite_home`、`CODEX_SQLITE_HOME`、
`CODEX_HOME` 的顺序定位状态库。通过环境变量指定其他目录时，请用绝对路径，便于切换工作目录后仍能找到状态库。
读取 SQLite 时优先使用 Node 的 `node:sqlite`，旧版 Node 可使用系统 `sqlite3` 命令。
桌面客户端旧版项目归属记录也可识别。
项目 Wiki 的命令由 hook 自动告知 agent，运行时使用当前会话身份和宿主已有的文件权限。
用户可在项目 Wiki 根目录或子目录自行创建 `AGENTS.md`，写入无需 Wiki 确认。

## MCP 配置

`.mcp.json` 使用插件根目录作为 cwd，并启动同包服务：

```json
{
  "mcpServers": {
    "wiki": {
      "command": "node",
      "args": ["./bin/wiki-mcp.mjs"],
      "cwd": "."
    }
  }
}
```

可用以下命令自检：

```bash
node packages/codex/bin/wiki-mcp.mjs --check
```

## 目录结构

```text
packages/codex/
├── .codex-plugin/plugin.json   # Codex 插件 manifest
├── .mcp.json                   # 内置 wiki MCP 服务
├── bin/wiki-mcp.mjs            # 零依赖 stdio transport
├── hooks/
│   ├── hooks.json              # SessionStart / UserPromptSubmit
│   └── inject-context.mjs
├── skills/wiki/SKILL.md        # Codex 工作流说明
├── lib/                        # MCP 工具层（同步自 packages/mcp）
├── vendor-core/                # core（同步自 packages/core）
└── scripts/sync-upstream.mjs
```

## 开发与验证

```bash
node packages/codex/scripts/sync-upstream.mjs
npm --prefix packages/codex run check
npm --prefix packages/codex test
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py packages/codex
```

修改 `packages/core` 或 `packages/mcp/lib` 后，重新运行 `sync-upstream.mjs`，确保
vendor 副本同步后再提交。

`lib/vendor/smol-toml.cjs` 来自 [smol-toml 1.9.0](https://github.com/squirrelchat/smol-toml/releases/tag/v1.9.0) 的 npm 发布包 `dist/index.cjs`，内含 BSD-3-Clause 许可文本。

## 许可

MIT
