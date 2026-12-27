/**
 * 写入安全工具：跨进程锁 + 原子替换。
 *
 * 锁目录放在系统临时目录（按 bundle 绝对路径哈希命名），不进入 bundle，
 * 避免被 Git 同步或扫描；同一 root 的 create/update/ingest/migrate/sync
 * 共享一把锁。锁按 owner PID 回收陈旧锁。
 *
 * 同一进程内可重入（AsyncLocalStorage），由外层持锁的写入调用内部
 * appendLog/updateIndex 时不会死锁。锁只保护调用方的写操作，读操作不持锁。
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { t } from './i18n.mjs'

const LOCK_TIMEOUT_MS = 5000
const heldLocks = new AsyncLocalStorage()
let writeGeneration = 0

/** 进程内写入计数：供读缓存判断本进程是否刚写过 bundle。 */
export function writeGenerationValue() {
  return writeGeneration
}

function lockInfo(root) {
  const key = resolve(root)
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 24)
  return { key, dir: join(tmpdir(), 'llm-wiki-locks', `lock-${hash}`) }
}

async function releaseLock(lock, owner) {
  try {
    await unlink(join(lock, owner))
    await rmdir(lock)
  } catch (error) {
    // 下一位写入者可能已经把自己的目录原子地移到这个空目录的位置。
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  }
}

async function recoverLock(lock) {
  const entries = await readdir(lock).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const owner = entries.length === 1 && entries[0]
  const pid = owner && /^([1-9]\d*)-/.exec(owner)?.[1]
  if (!pid) return
  try {
    process.kill(Number(pid), 0)
  } catch (error) {
    if (error.code === 'ESRCH') await releaseLock(lock, owner)
  }
}

/**
 * 在 bundle 级跨进程写锁内执行 fn；同一 root 可重入。
 * @template T
 * @param {string} root bundle 根目录
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withWriteLock(root, fn) {
  const { key, dir } = lockInfo(root)
  const held = heldLocks.getStore()
  if (held && held.has(key)) return fn()
  return heldLocks.run(new Set([...(held || []), key]), async () => {
    const parent = dirname(dir)
    await mkdir(parent, { recursive: true })
    const candidate = await mkdtemp(join(parent, 'candidate-'))
    const owner = `${process.pid}-${randomBytes(4).toString('hex')}`
    try {
      await writeFile(join(candidate, owner), '')
      const deadline = Date.now() + LOCK_TIMEOUT_MS
      while (true) {
        try {
          await rename(candidate, dir)
          break
        } catch (error) {
          if (!['ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
          await recoverLock(dir)
          if (Date.now() >= deadline) {
            throw new Error(t('知识库正在写入，请稍后重试', 'The knowledge base is being written; please try again later'))
          }
          await delay(35)
        }
      }
      try {
        return await fn()
      } finally {
        await releaseLock(dir, owner)
      }
    } finally {
      await rm(candidate, { recursive: true, force: true })
    }
  })
}

/**
 * 原子写文件：同目录临时文件 + rename。读取方不会看到半截内容。
 * @param {string} file
 * @param {string|Buffer} data
 * @param {object} [opts] fs.writeFile 选项
 */
export async function atomicWriteFile(file, data, opts) {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `.${basename(file)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  try {
    await writeFile(tmp, data, opts)
    await rename(tmp, file)
    writeGeneration++
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}
