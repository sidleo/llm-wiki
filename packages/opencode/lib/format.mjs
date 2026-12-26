/**
 * format.mjs —— 同步结果的文本化（与 dsh 插件逐字一致，保证跨形态输出相同）。
 * 从 packages/dsh/wiki.mjs 复制；改动 dsh 侧时需同步这里（test/parity 会因工具输出对拍而报警）。
 */

import { t as tr } from '../vendor-core/lib/i18n.mjs'

/** git 结果文本化（wiki_sync 工具与诊断共用）。 */
export function formatGitResult(action, r) {
  const lines = []
  if (action === 'status') {
    if (!r.ok) return tr(
      `同步状态：不可用\n- ${r.error}${r.next ? `\n- 下一步：${r.next}` : ''}`,
      `Sync status: unavailable\n- ${r.error}${r.next ? `\n- Next step: ${r.next}` : ''}`,
    )
    lines.push(tr(`同步状态：${r.remote || '(未配置远端)'}`, `Sync status: ${r.remote || '(no remote configured)'}`))
    lines.push(tr(
      `- 分支：${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : '（未设 upstream）'}`,
      `- Branch: ${r.branch || '(detached)'}${r.upstream ? ` → ${r.upstream}` : ' (no upstream)'}`,
    ))
    lines.push(tr(`- 领先 ${r.ahead} / 落后 ${r.behind}`, `- Ahead ${r.ahead} / behind ${r.behind}`))
    lines.push(tr(`- 工作区改动：${r.dirty.length} 个文件`, `- Working tree changes: ${r.dirty.length} ${r.dirty.length === 1 ? 'file' : 'files'}`))
    if (r.conflicts.length) lines.push(tr(`- 冲突：${r.conflicts.join('、')}`, `- Conflicts: ${r.conflicts.join(', ')}`))
    lines.push(tr(`- 最后提交：${r.lastCommit || '(无)'}`, `- Last commit: ${r.lastCommit || '(none)'}`))
    return lines.join('\n')
  }
  if (r.ok) {
    if (action === 'clone') return tr(
      `已克隆：${r.dir}${r.registered ? `（注册为「${r.registered}」）` : ''}\n${(r.steps || []).join('\n')}`,
      `Cloned: ${r.dir}${r.registered ? ` (registered as "${r.registered}")` : ''}\n${(r.steps || []).join('\n')}`,
    )
    lines.push(tr(
      `${action === 'init' ? '初始化完成' : '同步完成'}${r.bundle ? `：${r.bundle.name} → ${r.bundle.path}` : ''}`,
      `${action === 'init' ? 'Initialized' : 'Sync complete'}${r.bundle ? `: ${r.bundle.name} → ${r.bundle.path}` : ''}`,
    ))
    if (r.committed) lines.push(tr(`- 本地提交：${r.committed} 个文件`, `- Local commit: ${r.committed} ${r.committed === 1 ? 'file' : 'files'}`))
    if (r.merged) lines.push(tr('- 已合并远端变更', '- Merged remote changes'))
    if (r.pushed) lines.push(tr('- 已推送', '- Pushed'))
    if (r.status) lines.push(tr(`- 现在：领先 ${r.status.ahead} / 落后 ${r.status.behind}`, `- Now: ahead ${r.status.ahead} / behind ${r.status.behind}`))
    if (r.files) lines.push(tr(`- 重建 index：${r.files.length} 个文件`, `- Rebuilt index: ${r.files.length} ${r.files.length === 1 ? 'file' : 'files'}`))
    if (r.steps && r.steps.length) lines.push(...r.steps.map((s) => `  · ${s}`))
    return lines.join('\n')
  }
  lines.push(tr(
    `${action === 'init' ? '初始化' : '同步'}失败（${r.step || 'unknown'}）：${r.error || '未知错误'}`,
    `${action === 'init' ? 'Initialization' : 'Sync'} failed (${r.step || 'unknown'}): ${r.error || 'unknown error'}`,
  ))
  if (r.conflicts && r.conflicts.length) lines.push(tr(`- 冲突文件：${r.conflicts.join('、')}`, `- Conflict files: ${r.conflicts.join(', ')}`))
  if (r.next) lines.push(tr(`- 下一步：${r.next}`, `- Next step: ${r.next}`))
  return lines.join('\n')
}
