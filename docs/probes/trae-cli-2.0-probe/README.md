# Trae CLI 2.0 探针脚本

配合 [../trae-cli-codex-plugin-2026-12-17.md](../trae-cli-codex-plugin-2026-12-17.md) 使用。以下脚本按验证时的
`/tmp/trae-probe` 目录布局写成，换目录运行时需要修改脚本里的路径。

| 文件 | 用途 |
|---|---|
| `mock_responses.py` | 本地 OpenAI Responses 兼容 mock（`127.0.0.1:8799`）；把每个请求体保存到 `/tmp/trae-probe/mock/req-NNN.json`；根据 `/tmp/trae-probe/mock-mode.txt` 返回普通文本或 `function_call`；第二次（带 tool output）返回文本 |
| `acp_multiturn.py` | 启动 `traecli acp serve`，`initialize` → `session/new` → 两次 `session/prompt`；第一轮后向 `demo-bundle/tables/APPEND_SYSTEM_PROMPT.md` 写入 marker 以验证 UserPromptSubmit 刷新 |
| `appserver_hooks.py` | 启动 `traecli app-server --listen stdio://`，只调用 `hooks/list`，打印已加载 hooks 的 eventName / enabled / trustStatus / 展开后的 command（无需登录） |
| `hook-probe.mjs` | 仅测试用的探针 hook：记录 hook 原始输入字段与环境变量到 `/tmp/trae-probe/hook-events.log`，并输出 `hookSpecificOutput.additionalContext` marker。把它加到一个 `packages/codex` 临时副本的 `hooks/hooks.json`（两个事件的 hooks 数组各加一条 `node "${PLUGIN_ROOT}/hooks/probe-log.mjs"`）里使用 |

验证时的辅助布局（均在 `/tmp`，不属于仓库）：

- `/tmp/trae-probe/demo-bundle` ← `examples/demo-bundle` 的副本
- `/tmp/trae-probe/trae-home`、`/tmp/trae-probe/home-demo` ← 隔离的 `TRAE_HOME`
- `/tmp/trae-probe/home-demo/traecli.toml` 的 root 级 `model` / `model_provider = "mock"` / `[model_providers.mock]`
  （`base_url = "http://127.0.0.1:8799/v1"`、`wire_api = "responses"`、`env_key = "MOCK_API_KEY"`）
- 启动 mock：`python3 mock_responses.py &`；`echo 'call:mcp__wiki__wiki_list:{}' > /tmp/trae-probe/mock-mode.txt`
  可让 mock 第一轮返回 `function_call`（调用 `wiki_list`），第二轮返回文本。
- 运行 `traecli exec` 时设置 `TRAE_HOME`、`TRAECLI_HOME=$TRAE_HOME/cli`、`MOCK_API_KEY=test-mock-key`、
  `WIKI_DATA_DIR=/tmp/trae-probe/demo-bundle`、`WIKI_REGISTRY_FILE=/tmp/trae-probe/registry.json`。
  如需让插件 MCP 子进程读 demo bundle，把这两个 WIKI 变量写进测试副本的 `.mcp.json`
  （`mcpServers.wiki.env`）后再安装（父进程 env 不会被插件 MCP 继承；见验证记录）。
- `mock-mode.txt` 的值：`text` 或 `call:<tool-name>:<json-arguments>`。
