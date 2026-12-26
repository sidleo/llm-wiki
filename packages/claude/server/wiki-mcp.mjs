#!/usr/bin/env node
/**
 * wiki-mcp —— Claude Code 插件内置的 llm-wiki MCP 服务端（stdio）。
 *
 * 零运行时依赖：直接实现 MCP stdio transport 所需的 JSON-RPC 消息
 * （initialize / ping / tools-list / tools-call）。14 个 wiki_* 工具的实现来自
 * 同步的 packages/mcp/lib/tools.mjs，保证与 DSH / Codex / Pi / MCP 形态同名同参同输出；
 * 第 15 个 wiki_local 由 lib/local-wiki.mjs 提供（读写当前工作区 .llm-wiki/workspace/）。
 *
 * 用法：
 *   node server/wiki-mcp.mjs            # 由插件 .mcp.json 启动
 *   node server/wiki-mcp.mjs --check    # 安装自检（不打模型请求、不写任何文件）
 *
 * 【硬约束】stdout 只允许输出 JSON-RPC；日志一律写 stderr。
 * 本文件路径不在插件 bin/ 下：Claude Code 会把插件 bin/ 加进 Bash 的 PATH，这里不需要。
 */

import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { buildConfig, DEFAULTS, MCP_VERSION, PRODUCER } from '../lib/config.mjs'
import { loadCore } from '../lib/core.mjs'
import { createClaudeWiki } from '../lib/claude-wiki.mjs'
import { resolveWorkspaceRoot } from '../lib/local-wiki.mjs'
import { SECTION_TEXT, buildServerInstructions } from '../lib/instructions.mjs'
import { t } from '../vendor-core/lib/i18n.mjs'

const argv = process.argv.slice(2)
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const LATEST_PROTOCOL = SUPPORTED_PROTOCOLS[0]

function helpText() {
  return t(
    `llm-wiki Claude Code MCP 服务端 ${MCP_VERSION}（stdio）

用法：
  node server/wiki-mcp.mjs [--data-dir DIR] [--bundles 名=路径[,名=路径]] [--check]

选项：
  --data-dir, --dataDir DIR   数据目录（缺省 $WIKI_DATA_DIR 或 ~/.agents/wiki）
  --bundles SPEC              声明命名 bundle，如 --bundles 工作=/abs/wiki,个人=~/notes/wiki
  --check                     打印生效目录 / instructions / 工具 / 工作区根后退出
  --version, --help

环境变量：WIKI_DATA_DIR / WIKI_BUNDLES / WIKI_REGISTRY_FILE
工作区 Wiki：CLAUDE_PROJECT_DIR（Claude Code 为插件 MCP 服务注入）；未设置时用 cwd
数据目录默认：${DEFAULTS.dataDir}
`,
    `llm-wiki Claude Code MCP server ${MCP_VERSION} (stdio)

Usage:
  node server/wiki-mcp.mjs [--data-dir DIR] [--bundles name=path[,name=path]] [--check]

Options:
  --data-dir, --dataDir DIR   Data directory (default: $WIKI_DATA_DIR or ~/.agents/wiki)
  --bundles SPEC              Declare named bundles, e.g. --bundles work=/abs/wiki,personal=~/notes/wiki
  --check                     Print the effective directories / instructions / tools / workspace root, then exit
  --version, --help

Environment variables: WIKI_DATA_DIR / WIKI_BUNDLES / WIKI_REGISTRY_FILE
Workspace Wiki: CLAUDE_PROJECT_DIR (injected by Claude Code for the plugin MCP server); cwd when unset
Default data directory: ${DEFAULTS.dataDir}
`,
  )
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(helpText())
  process.exit(0)
}
if (argv.includes('--version') || argv.includes('-V')) {
  process.stdout.write(MCP_VERSION + '\n')
  process.exit(0)
}

/**
 * 输出一行 JSON-RPC，并在该行写完后 resolve（stdout.write 的写回调）。
 *
 * 【为什么必须 await】stdin 立即关闭时，readline 的 close 事件会在响应尚未刷完时触发；
 * 若此时 process.exit(0)，大响应（尤其是多字节中文）会被截在 UTF-8 序列中间，JSON 行损坏。
 * 调用方 await 本 Promise，close 时也不强制退出，让事件循环把 stdout 自然排空后再结束。
 */
function writeMessage(message) {
  const line = JSON.stringify(message) + '\n'
  return new Promise((resolve, reject) => {
    process.stdout.write(line, (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

async function main() {
  const config = buildConfig({ argv })
  const core = await loadCore()
  const wiki = createClaudeWiki({ core, config, version: MCP_VERSION, producer: PRODUCER })

  let active = null
  let instructions = SECTION_TEXT
  try {
    active = await wiki.state.globalActive()
    instructions = await buildServerInstructions({ core, active })
  } catch {
    // bundle 不可读时仍启动协议层，工具调用时会返回可读错误。
  }

  if (argv.includes('--check')) {
    let workspace = t('（无法定位）', '(cannot be located)')
    let localWiki = ''
    try {
      const resolved = resolveWorkspaceRoot()
      workspace = t(
        `${resolved.root}（来源：${resolved.source}）`,
        `${resolved.root} (source: ${resolved.source})`,
      )
      localWiki = join(resolved.root, '.llm-wiki', 'workspace')
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      workspace = t(`（错误：${message}）`, `(error: ${message})`)
    }
    const bundles = Object.keys(config.dataDirs)
    const activeLine = active
      ? t(
          `${active.name}（${active.kind}）→ ${active.path}`,
          `${active.name} (${active.kind}) → ${active.path}`,
        )
      : t('（无法解析）', '(could not be resolved)')
    const lines = [
      t(`llm-wiki Claude Code MCP 服务端 ${MCP_VERSION}`, `llm-wiki Claude Code MCP server ${MCP_VERSION}`),
      t(`数据目录：${config.dataDir}`, `Data directory: ${config.dataDir}`),
      t(
        `命名 bundle：${bundles.length ? bundles.join('、') : '（仅注册表）'}`,
        `Named bundles: ${bundles.length ? bundles.join(', ') : '(registry only)'}`,
      ),
      t(`当前生效：${activeLine}`, `Active: ${activeLine}`),
      t(`工作区根：${workspace}`, `Workspace root: ${workspace}`),
      ...(localWiki ? [t(`工作区 Wiki：${localWiki}`, `Workspace Wiki: ${localWiki}`)] : []),
      '',
      t(
        `--- instructions（${instructions.length} 字符，本包上限 ${DEFAULTS.instructionsMaxChars}；Claude Code 在 4,096 处截断）---`,
        `--- instructions (${instructions.length} chars; package limit ${DEFAULTS.instructionsMaxChars}; Claude Code truncates at 4,096) ---`,
      ),
      instructions,
      '',
      t(`--- tools（${wiki.tools.size}）---`, `--- tools (${wiki.tools.size}) ---`),
      ...[...wiki.tools.values()].map(
        (tool) =>
          `  ${tool.name}  (${Object.keys(tool.parameters.properties || {}).join(', ') || t('无参数', 'no parameters')})`,
      ),
      '',
      t('OK：.mcp.json 已指向本文件。', 'OK: .mcp.json points to this file.'),
    ]
    process.stdout.write(lines.join('\n') + '\n')
    return null
  }

  const ok = (id, result) => writeMessage({ jsonrpc: '2.0', id, result })
  const fail = (id, code, message) => writeMessage({ jsonrpc: '2.0', id, error: { code, message } })

  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      if (message && Object.prototype.hasOwnProperty.call(message, 'id')) {
        await fail(message.id ?? null, -32600, 'Invalid Request')
      }
      return
    }

    const { id, method, params = {} } = message
    const notification = !Object.prototype.hasOwnProperty.call(message, 'id')

    if (notification) return
    try {
      if (method === 'initialize') {
        const requested = params && typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : LATEST_PROTOCOL
        await ok(id, {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'claude-wiki', title: 'LLM Wiki for Claude Code', version: MCP_VERSION },
          instructions,
        })
        return
      }

      if (method === 'ping' || method === 'logging/setLevel' || method === 'shutdown') {
        await ok(id, {})
        return
      }

      if (method === 'tools/list') {
        await ok(id, {
          tools: [...wiki.tools.values()].map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
          })),
        })
        return
      }

      if (method === 'tools/call') {
        const name = String(params && params.name ? params.name : '')
        const tool = wiki.tools.get(name)
        if (!tool) {
          await ok(id, {
            content: [{
              type: 'text',
              text: t(
                `未知工具：${name}。可用：${[...wiki.tools.keys()].join(' | ')}`,
                `Unknown tool: ${name}. Available: ${[...wiki.tools.keys()].join(' | ')}`,
              ),
            }],
            isError: true,
          })
          return
        }
        try {
          const result = await tool.run((params && params.arguments) || {})
          await ok(id, { content: [{ type: 'text', text: result.text }] })
        } catch (e) {
          await ok(id, {
            content: [{
              type: 'text',
              text: t('错误：', 'Error: ') + (e && e.message ? e.message : String(e)),
            }],
            isError: true,
          })
        }
        return
      }

      await fail(id, -32601, `Method not found: ${method}`)
    } catch (e) {
      await fail(id, -32603, e && e.message ? e.message : String(e))
    }
  }

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let chain = Promise.resolve()
  rl.on('line', (line) => {
    const raw = line.trim()
    if (!raw) return
    chain = chain.then(async () => {
      let message
      try {
        message = JSON.parse(raw)
      } catch (e) {
        await writeMessage({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${e.message}` } })
        return
      }
      await handle(message)
    })
  })
  rl.on('close', () => {
    // 不强制 process.exit：chain 里每条响应都 await 了写回调；让事件循环在 stdout
    // 排空后自然退出，避免 stdin 立即关闭时截断尚未刷出的响应。
    chain.catch(() => {})
  })
  return null
}

main().catch((e) => {
  process.stderr.write(
    t(
      `wiki-mcp 启动失败：${e && e.stack ? e.stack : e}\n`,
      `wiki-mcp failed to start: ${e && e.stack ? e.stack : e}\n`,
    ),
  )
  process.exit(1)
})
