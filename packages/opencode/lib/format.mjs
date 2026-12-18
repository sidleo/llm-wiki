/**
 * format.mjs —— 同步结果的文本化（与 dsh 插件逐字一致，保证跨形态输出相同）。
 * 从 packages/dsh/wiki.mjs 复制；改动 dsh 侧时需同步这里（test/parity 会因工具输出对拍而报警）。
 */

/** git 结果文本化（wiki_sync 工具与诊断共用）。 */
export function formatGitResult(action, r) {
  const lines = []
  if (action === 'status') {
    if (!r.ok) return `同步状态：不可用\n- ${r.error}${r.next ? `\n- 下一步：${r.next}` : ''}`
    lines.push(`同步状态：${r.remote || '(未配置远端)'}`)
    lines.push(`- 分支：${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : '（未设 upstream）'}`)
    lines.push(`- 领先 ${r.ahead} / 落后 ${r.behind}`)
    lines.push(`- 工作区改动：${r.dirty.length} 个文件`)
    if (r.conflicts.length) lines.push(`- 冲突：${r.conflicts.join('、')}`)
    lines.push(`- 最后提交：${r.lastCommit || '(无)'}`)
    return lines.join('\n')
  }
  if (r.ok) {
    if (action === 'clone') return `已克隆：${r.dir}${r.registered ? `（注册为「${r.registered}」）` : ''}\n${(r.steps || []).join('\n')}`
    lines.push(`${action === 'init' ? '初始化完成' : '同步完成'}${r.bundle ? `：${r.bundle.name} → ${r.bundle.path}` : ''}`)
    if (r.committed) lines.push(`- 本地提交：${r.committed} 个文件`)
    if (r.merged) lines.push('- 已合并远端变更')
    if (r.pushed) lines.push('- 已推送')
    if (r.status) lines.push(`- 现在：领先 ${r.status.ahead} / 落后 ${r.status.behind}`)
    if (r.files) lines.push(`- 重建 index：${r.files.length} 个文件`)
    if (r.steps && r.steps.length) lines.push(...r.steps.map((s) => `  · ${s}`))
    return lines.join('\n')
  }
  lines.push(`${action === 'init' ? '初始化' : '同步'}失败（${r.step || 'unknown'}）：${r.error || '未知错误'}`)
  if (r.conflicts && r.conflicts.length) lines.push(`- 冲突文件：${r.conflicts.join('、')}`)
  if (r.next) lines.push(`- 下一步：${r.next}`)
  return lines.join('\n')
}
