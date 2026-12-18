# WorkBuddy 本地插件：hooks + MCP 连接器组合探针

本目录是 2026-12-17 后续验证使用的探针插件；报告见
[`../workbuddy-plugin-connector-2026-12-17.md`](../workbuddy-plugin-connector-2026-12-17.md)。

## 组装

探针只保存 WorkBuddy 专属文件；MCP 服务端直接复用 `packages/claude` 的 15 工具版本：

```bash
mkdir -p /tmp/wb-plugin-test/llm-wiki-connector-probe
cp -a docs/probes/workbuddy-plugin-connector-probe/. /tmp/wb-plugin-test/llm-wiki-connector-probe/
cp -a packages/claude/server packages/claude/lib packages/claude/vendor-core \
  /tmp/wb-plugin-test/llm-wiki-connector-probe/
```

目录名必须等于 `plugin.json` 的 `name`（`llm-wiki-connector-probe`）。
`mcp.json` 使用 `node` + `${PLUGIN_ROOT}/server/wiki-mcp.mjs`，不写 `cwd`；
WorkBuddy 5.13.1 的 CLI runtime 会把 MCP 子进程的工作目录设为会话工作区，并注入
`CLAUDE_PROJECT_DIR` / `CODEBUDDY_PROJECT_DIR`。

## 安装与验证（隔离 WorkBuddy 配置，不改用户 `~/.workbuddy`）

```bash
export CODEBUDDY_CONFIG_DIR=/tmp/wb-plugin-test/home
CLI=/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs
PLUGIN=/tmp/wb-plugin-test/llm-wiki-connector-probe
MB=$CODEBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local

# 把探针复制到 marketplace 目录（目录名=插件名），用 WorkBuddy 自带的 register_plugin.py 注册
mkdir -p "$MB"
cp -a "$PLUGIN" "$MB/llm-wiki-connector-probe"
python3 "$HOME/.workbuddy/plugins/cache/workbuddy-builtin/skill-plugin-creator/5.13.1-wb.46203104.g61cd03a9.h4e1a2bba13af/scripts/validate_plugin.py" "$MB/llm-wiki-connector-probe"
python3 "$HOME/.workbuddy/plugins/cache/workbuddy-builtin/skill-plugin-creator/5.13.1-wb.46203104.g61cd03a9.h4e1a2bba13af/scripts/register_plugin.py" \
  --marketplace-dir "$MB" "$MB/llm-wiki-connector-probe"
node "$CLI" plugin marketplace add "$MB" --name workbuddy-plugins-local
node "$CLI" plugin install 'llm-wiki-connector-probe@workbuddy-plugins-local'
```

运行真实模型时，本次用本机 Magpie gateway 作为兼容的 OpenAI Chat Completions
端点（避免用户 WorkBuddy 账号 401）：

```bash
cd /tmp/wb-plugin-test/work
CODEBUDDY_CONFIG_DIR="$CODEBUDDY_CONFIG_DIR" \
CODEBUDDY_BASE_URL=http://127.0.0.1:3425/v1 CODEBUDDY_API_KEY=<local-dummy-magpie> \
LLM_WIKI_HOOK_PROBE_DIR=/tmp/wb-plugin-test/evidence \
node "$CLI" -p '请只调用 wiki_local 工具，参数 action="list"（不要用 bash；不要修改文件）……' \
  --model xx/deepseek-v4-flash --no-session-persistence \
  --session-id wb-workspace-wiki-probe-20261217 \
  --dangerously-skip-permissions -d plugin
```

`work/.llm-wiki/workspace/probe-workspace-note.md` 是工作区 Wiki 的临时探针概念。

## 结果

- WorkBuddy CLI 日志确认：`1 skill(s), 2 hook(s), 1 MCP server(s)`；MCP server
  连接成功并索引 15 个工具。
- 模型调用 `mcp__plugin_llm_wiki_connector_probe_wiki__wiki_list` 成功。
- 模型调用 `mcp__plugin_llm_wiki_connector_probe_wiki__wiki_local`（action=list）成功，
  返回临时工作区概念 `probe-workspace-note` 与路径。
- SessionStart / UserPromptSubmit 的探针 marker 出现在模型回复中，证明 hooks 与
  connector 在同一插件里同时生效。
