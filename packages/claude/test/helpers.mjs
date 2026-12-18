/**
 * 测试用最小 MCP stdio 客户端：只依赖 node:child_process，不引入 MCP SDK。
 * 服务端每行一条 JSON-RPC；这里按 id 匹配响应，忽略 notification。
 */

import { spawn } from 'node:child_process'

export function startMcp(bin, { env, cwd }) {
  const child = spawn(process.execPath, [bin], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  let buffer = ''
  let nextId = 0
  const pending = new Map()

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8')
    stdout += text
    buffer += text
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.id !== undefined && pending.has(message.id)) {
        const { resolve, reject, timer } = pending.get(message.id)
        clearTimeout(timer)
        pending.delete(message.id)
        if (message.error) reject(new Error(`${message.error.code}: ${message.error.message}`))
        else resolve(message.result)
      }
    }
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8')
  })
  child.on('close', () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer)
      reject(new Error(`MCP server closed before answering; stderr=${stderr}`))
    }
    pending.clear()
  })

  return {
    child,
    get stdout() {
      return stdout
    },
    get stderr() {
      return stderr
    },
    request(method, params = {}, timeoutMs = 10000) {
      const id = ++nextId
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params })
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`timeout waiting for MCP response to ${method}`))
        }, timeoutMs)
        pending.set(id, { resolve, reject, timer })
        child.stdin.write(payload + '\n')
      })
    },
    notify(method, params = {}) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    },
    async close() {
      if (child.exitCode !== null) return
      child.stdin.end()
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill()
        }, 2000)
        child.once('close', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    },
  }
}

/** 调用一个工具并取出首段 text。 */
export async function callTool(mcp, name, args = {}) {
  const result = await mcp.request('tools/call', { name, arguments: args })
  return { result, text: result && result.content && result.content[0] ? result.content[0].text : '' }
}
