window.__ModuleLoader__.load({
	id: "@sidleo3/dsh-wiki",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		//#endregion
		let react = require("react");
		react = __toESM(react, 1);
		/**
 * dsh-wiki 客户端半 —— llm-wiki 知识库的图形化配置页。
 *
 * 契约（DSH 0.1.7-rc.2；0.2.0-rc.1 复核一致——dsh-client-modules 两版字节相同）：
 * - bundle = 经典脚本 + CJS 工厂 `window.__ModuleLoader__.load({ id, factory })`，导出 `inject` / `apply`；
 * - React 与平台模块经 loader 模块表 require（构建期 external），服务经 `ctx.get` 取；
 *   不在 shell 种子 9 项基线内的模块必须写进 `dsh.client.external`，否则 factory 物化时抛错、
 *   整个 web boot 失败（web boot: N entries did not activate），不是单插件静默失效；
 * - DSH 0.1.7 起不再有「设置 → 插件 → 插件配置」Tab（`settings.plugin.item` 已随官方重构移除），
 *   插件配置改在侧栏「插件」页，页面注册进两个 slot（同一组件，两处入口）：
 *     `settings.section`（list，`id` 即导航项）→ 设置 → llm-wiki 知识库；
 *     `plugins.bundle.config`（keyed by 包名）→ 侧栏「插件」→ 本 bundle 页面。
 *   两者都由官方包声明（分别来自 client-ui-settings-general 的 sidebar.settings 条目、
 *   client-ui-plugin-manager 的 main 条目），`slots.inject` 等声明出现后再回调；
 * - 宿主半可用性探测：页面自绘（primitives 未导出 Field/Switch/表单渲染器）。
 *
 * 四个区（全部通过宿主 RPC /api/dsh-wiki/* 读写）：
 *   命名目录（写 core 注册表，与 CLI/pi 共享）/ 在线同步（Git）/ 体检与索引
 * 运行参数不在这里改：它是部署级配置，改 profile 的 cordis.patch.yml（插件不会自动改写它）。
 */


const inject = ['slots']

/** `settings.section` 的 id：导航项 key。官方区块 order 为 -10…20，第三方排在其后。 */
const SECTION_ID = 'llm-wiki'
const SECTION_ORDER = 62
/** `plugins.bundle.config` 的 key = 本 bundle 的包名。 */
const BUNDLE = '@sidleo3/dsh-wiki'
const API = '/api/dsh-wiki'

const e = react.default.createElement

/** 一次性注入样式；带 data-plugin 便于 HMR 卸载时清理。 */
const CSS = `
.dwPage { display:flex; flex-direction:column; gap:4px; max-width:760px; color:var(--dsw-alias-label-primary) }
.dwHead { display:flex; flex-direction:column; gap:4px; margin-bottom:8px }
.dwTitle { margin:0; font-size:18px; font-weight:600; line-height:1.4; color:var(--dsw-alias-label-primary) }
.dwIntro { margin:0; font-size:12.5px; line-height:1.5; color:var(--dsw-alias-label-tertiary) }
.dwSection { margin-bottom:14px }
.dwSectionTitle { font-size:13px; font-weight:600; line-height:1.4; color:var(--dsw-alias-label-primary); margin:0 0 6px }
.dwHint { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-tertiary); margin:2px 0 6px }
.dwWarn { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-error); margin:4px 0 }
.dwOk { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-primary); margin:4px 0 }
.dwField { display:flex; flex-direction:column; gap:3px; margin:6px 0 }
.dwLabel { font-size:12.5px; color:var(--dsw-alias-label-secondary) }
.dwInput { padding:5px 8px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-3); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px }
.dwInput:disabled { opacity:.6 }
.dwGrid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:8px }
.dwRow { display:flex; align-items:center; gap:8px; padding:6px 0; border-bottom:1px solid var(--dsw-alias-border-l2) }
.dwRowMain { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px }
.dwRowName { font-size:13px; color:var(--dsw-alias-label-primary); display:flex; align-items:center; gap:6px }
.dwRowPath { font-size:11.5px; color:var(--dsw-alias-label-tertiary); word-break:break-all }
.dwBadge { flex:none; font-size:11px; padding:1px 6px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-tertiary) }
.dwBadgeOn { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-label-dimmed) }
.dwBtn { appearance:none; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; padding:4px 10px; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12.5px; cursor:pointer }
.dwBtn:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-label-dimmed) }
.dwBtn:disabled { opacity:.45; cursor:default }
/* 实心按钮的文字色必须是它自己的底色：上面的 .dwBtn:hover 会把 color 改成 label-primary，
   与 .dwBtnPrimary 的 background 同色 → 悬停时整块黑掉。故这条要压在 :hover 之后。 */
.dwBtnPrimary, .dwBtnPrimary:hover:not(:disabled) { background:var(--dsw-alias-label-primary); color:var(--dsw-alias-bg-layer-3); border-color:transparent }
.dwBtnPrimary:hover:not(:disabled) { opacity:.85 }
.dwPre { background:var(--dsw-alias-bg-layer-2); border-radius:8px; padding:8px; margin:6px 0; max-height:200px; overflow:auto; font-size:12px; line-height:1.5; white-space:pre-wrap; word-break:break-word; color:var(--dsw-alias-label-secondary) }
.dwCheck { display:flex; align-items:center; gap:6px; font-size:12.5px; color:var(--dsw-alias-label-secondary) }
`

function injectStyles() {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-plugin-css="dsh-wiki/client"]')) return
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-wiki'
  tag.dataset.pluginCss = 'dsh-wiki/client'
  tag.textContent = CSS
  document.head.appendChild(tag)
}

async function api(path, init) {
  const res = await fetch(API + path, {
    headers: { 'content-type': 'application/json' },
    ...init,
  })
  let body = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (!res.ok || (body && body.ok === false)) {
    throw new Error((body && body.error) || `${path} 请求失败（HTTP ${res.status}）`)
  }
  return body
}

const post = (path, payload) => api(path, { method: 'POST', body: JSON.stringify(payload || {}) })

function Field(props) {
  return e(
    'label',
    { className: 'dwField' },
    e('span', { className: 'dwLabel' }, props.label),
    e('input', {
      className: 'dwInput',
      type: props.type || 'text',
      value: props.value === undefined || props.value === null ? '' : String(props.value),
      placeholder: props.placeholder || '',
      disabled: props.disabled === true,
      onChange: (ev) => props.onChange(ev.target.value),
    }),
    props.hint ? e('span', { className: 'dwHint' }, props.hint) : null,
  )
}

function Section(props) {
  return e('div', { className: 'dwSection' }, e('div', { className: 'dwSectionTitle' }, props.title), props.hint ? e('div', { className: 'dwHint' }, props.hint) : null, props.children)
}

function BundleRow(props) {
  const b = props.bundle
  const [renaming, setRenaming] = react.default.useState(false)
  const [newName, setNewName] = react.default.useState(b.name)
  const readOnly = b.source === 'config'
  const status = !b.exists ? '目录不存在' : !b.isDir ? '不是目录' : !b.isBundle ? '不像 bundle（无 .md）' : ''
  return e(
    'li',
    { className: 'dwRow' },
    e('input', {
      type: 'radio',
      name: 'dw-active',
      checked: b.active === true,
      disabled: props.busy || readOnly,
      title: '设为默认分支',
      onChange: () => props.onActivate(b.name),
    }),
    e(
      'div',
      { className: 'dwRowMain' },
      renaming
        ? e('input', { className: 'dwInput', value: newName, disabled: props.busy, onChange: (ev) => setNewName(ev.target.value) })
        : e(
            'div',
            { className: 'dwRowName' },
            b.name,
            b.active ? e('span', { className: 'dwBadge dwBadgeOn' }, '默认') : null,
            readOnly ? e('span', { className: 'dwBadge' }, 'profile 配置') : null,
            status ? e('span', { className: 'dwBadge' }, status) : null,
          ),
      e('div', { className: 'dwRowPath' }, b.path),
    ),
    renaming
      ? [
          e('button', { key: 'ok', className: 'dwBtn', disabled: props.busy, onClick: () => props.onRename(b.name, newName) }, '确定'),
          e('button', { key: 'cancel', className: 'dwBtn', onClick: () => { setRenaming(false); setNewName(b.name) } }, '取消'),
        ]
      : [
            readOnly ? null : e('button', { key: 'rename', className: 'dwBtn', disabled: props.busy, onClick: () => setRenaming(true) }, '改名'),
            readOnly ? null : props.confirmingRemove === b.name
              ? [
                  e('button', { key: 'yes', className: 'dwBtn', disabled: props.busy, onClick: () => props.onRemove(b.name) }, '确认删除'),
                  e('button', { key: 'no', className: 'dwBtn', onClick: () => props.onCancelRemove() }, '取消'),
                ]
              : e('button', { key: 'del', className: 'dwBtn', disabled: props.busy, title: '只从注册表摘除，不删除目录数据', onClick: () => props.onAskRemove(b.name) }, '删除'),
          ],
  )
}

/** 配置页：设置区块与 bundle 页面共用同一组件（`head` 只在前者渲染标题）。 */
function WikiPage(props) {
  const [state, setState] = react.default.useState(null)
  const [err, setErr] = react.default.useState('')
  const [notice, setNotice] = react.default.useState('')
  const [busy, setBusy] = react.default.useState(false)
  const syncSeq = react.default.useRef(0)
  const [confirmingRemove, setConfirmingRemove] = react.default.useState('')
  const [addName, setAddName] = react.default.useState('')
  const [addPath, setAddPath] = react.default.useState('')
  const [viewBundle, setViewBundle] = react.default.useState('')
  const [syncInfo, setSyncInfo] = react.default.useState(null)
  const [syncLoading, setSyncLoading] = react.default.useState(false)
  const [health, setHealth] = react.default.useState(null)
  const [remoteUrl, setRemoteUrl] = react.default.useState('')
  const [cloneUrl, setCloneUrl] = react.default.useState('')
  const [cloneDir, setCloneDir] = react.default.useState('')
  const [cloneName, setCloneName] = react.default.useState('')
  const [cloneUse, setCloneUse] = react.default.useState(false)
  const [showClone, setShowClone] = react.default.useState(false)

  const run = react.default.useCallback(async (fn) => {
    setBusy(true)
    setErr('')
    try {
      await fn()
    } catch (error) {
      setErr(error && error.message ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [])

  const load = react.default.useCallback(async () => {
    const next = await api('/state')
    setState(next)
    setViewBundle((cur) => (cur && next.entries.some((x) => x.name === cur) ? cur : next.active.name))
    return next
  }, [])

  react.default.useEffect(() => {
    // 页面挂载即读：设置区块与 bundle 页面都是「打开才挂载」，无需折叠态懒加载
    if (state) return
    void run(() => load())
  }, [state, run, load])

  // 在线状态是只读查询（读 git 状态），不能占用 busy 把整张卡片锁死：
  // 单独 loading 标记 + 序号防乱序（切换目标目录时旧响应不许覆盖新响应）。
  const loadSync = react.default.useCallback(async (bundle) => {
    const seq = syncSeq.current + 1
    syncSeq.current = seq
    setSyncLoading(true)
    try {
      const r = await api(`/sync${bundle ? `?bundle=${encodeURIComponent(bundle)}` : ''}`)
      if (syncSeq.current === seq) setSyncInfo({ ...r, forBundle: bundle })
    } catch (error) {
      if (syncSeq.current === seq) setErr(error && error.message ? error.message : String(error))
    } finally {
      if (syncSeq.current === seq) setSyncLoading(false)
    }
  }, [])

  react.default.useEffect(() => {
    // 默认分支未读到前不发请求：读到后 viewBundle 变化会再触发一次
    if (!viewBundle) return
    void loadSync(viewBundle)
    setHealth(null)
  }, [viewBundle, loadSync])

  const bundleNames = state ? state.entries.map((x) => x.name) : []
  const sync = syncInfo && syncInfo.forBundle === viewBundle ? syncInfo : null

  const afterMutation = async (message) => {
    setNotice(message)
    await load()
    await loadSync(viewBundle)
  }

  return e(
    'div',
    { className: 'dwPage' },
    // 设置区块自绘标题；bundle 页面已由宿主画标题+包名，这里不再重复
    props.head === false
      ? null
      : e(
          'div',
          { className: 'dwHead' },
          e('h2', { className: 'dwTitle' }, 'llm-wiki 知识库'),
          e('p', { className: 'dwIntro' }, state ? `默认：${state.active.name}（${state.active.path}）｜${state.entries.length} 个命名目录` : '正在读取…'),
        ),
    err ? e('div', { className: 'dwWarn' }, `✕ ${err}`) : null,
    notice ? e('div', { className: 'dwOk' }, `✓ ${notice}`) : null,
    busy ? e('div', { className: 'dwHint' }, '执行中…（首次同步要拉取上百个文件，约 1 分钟；请勿关闭页面，完成后自动刷新状态）') : null,

    // ── A 命名 bundle 管理 ──
      e(
        Section,
        { title: '命名目录（bundle）', hint: `写入 ${state ? state.registryPath : '~/.agents/wiki-registry.json'}，与 CLI / pi 形态共享；删除只摘除注册，不动磁盘数据。` },
        state
          ? e(
              'ul',
              { style: { listStyle: 'none', margin: 0, padding: 0 } },
              state.entries.length
                ? state.entries.map((b) => e(BundleRow, { key: b.name, bundle: b, busy, confirmingRemove, onActivate: (name) => run(async () => { await post('/bundles', { op: 'activate', name }); await afterMutation(`已把「${name}」设为默认`) }), onRename: (name, newName) => run(async () => { await post('/bundles', { op: 'rename', name, newName, path: state.entries.find((x) => x.name === name).path }); await afterMutation(`已改名为「${newName}」`) }), onRemove: (name) => run(async () => { await post('/bundles', { op: 'remove', name }); setConfirmingRemove(''); await afterMutation(`已从注册表移除「${name}」`) }), onAskRemove: (name) => setConfirmingRemove(name), onCancelRemove: () => setConfirmingRemove('') }))
                : e('li', { className: 'dwHint' }, '尚未注册任何命名目录。'),
            )
          : e('div', { className: 'dwHint' }, '正在读取…'),
        e(
          'div',
          { className: 'dwGrid' },
          e(Field, { label: '名称', value: addName, placeholder: '如 工作', onChange: setAddName }),
          e(Field, { label: '目录（绝对路径或 ~/…）', value: addPath, placeholder: '/Users/you/Documents/llm-wiki', onChange: setAddPath }),
        ),
        e('button', { className: 'dwBtn', disabled: busy || !addName || !addPath, onClick: () => run(async () => { await post('/bundles', { op: 'add', name: addName, path: addPath }); setAddName(''); setAddPath(''); await afterMutation('已注册本地目录') }) }, '＋ 添加本地目录'),
      ),

      // ── C 在线同步（Git 远端）──
      e(
        Section,
        {
          title: '在线同步',
          hint: 'Git 远端：index.md 自动重生成、log.md 取并集 → 不阻塞；概念冲突会停止并列出文件（工作区回到同步前）。',
        },
        e(
          'div',
          { className: 'dwCheck', style: { marginBottom: 6 } },
          e('span', null, '目标目录：'),
          e(
            'select',
            { className: 'dwInput', value: viewBundle, disabled: busy || !bundleNames.length, onChange: (ev) => setViewBundle(ev.target.value) },
            bundleNames.map((n) => e('option', { key: n, value: n }, n)),
          ),
          e('button', { className: 'dwBtn', disabled: busy || syncLoading, onClick: () => loadSync(viewBundle) }, syncLoading ? '读取中…' : '刷新状态'),
        ),
        state && state.git && state.git.ok === false ? e('div', { className: 'dwWarn' }, `✕ ${state.git.error || 'git 不可用'}`) : null,
        sync && sync.git
          ? sync.git.ok
            ? e(
                'div',
                null,
                e('div', { className: 'dwHint' }, `远端：${sync.git.remote || '（未配置）'}｜分支：${sync.git.branch || '(detached)'}${sync.git.upstream ? ` → ${sync.git.upstream}` : ''}｜领先 ${sync.git.ahead} / 落后 ${sync.git.behind}｜改动 ${sync.git.dirty.length} 个文件`),
                sync.git.lastCommit ? e('div', { className: 'dwHint' }, `最后提交：${sync.git.lastCommit}`) : null,
                sync.git.conflicts && sync.git.conflicts.length ? e('div', { className: 'dwWarn' }, `存在冲突：${sync.git.conflicts.join('、')}`) : null,
              )
            : e(
                'div',
                null,
                e('div', { className: 'dwHint' }, sync.git.error || 'git 状态不可用'),
                sync.git.next ? e('div', { className: 'dwHint' }, sync.git.next) : null,
              )
          : e('div', { className: 'dwHint' }, syncLoading ? '正在读取 git 状态…' : '（未读取到状态，点「刷新状态」重试）'),
        e(
          'div',
          { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
          e('button', { className: 'dwBtn dwBtnPrimary', disabled: busy, onClick: () => run(async () => { const r = await post('/sync', { op: 'sync', bundle: viewBundle }); setNotice(`已同步${r.merged ? '（含远端合并）' : ''}${r.pushed ? ' 并推送' : ''}`); await loadSync(viewBundle) }) }, sync && sync.git && sync.git.ok ? '立即同步' : '重试同步'),
          sync && sync.git && sync.git.ok
            ? null
            : e('button', { className: 'dwBtn', disabled: busy || !remoteUrl, onClick: () => run(async () => { await post('/sync', { op: 'init', bundle: viewBundle, remote: remoteUrl }); setRemoteUrl(''); await afterMutation('已初始化远端并首推') }) }, '初始化远端并首推'),
        ),
        sync && sync.git && sync.git.ok ? null : e(Field, { label: '远端 URL（init 用）', value: remoteUrl, placeholder: 'git@host:group/wiki.git', disabled: busy, onChange: setRemoteUrl }),
        e('button', { className: 'dwBtn', onClick: () => setShowClone(!showClone), disabled: busy }, showClone ? '收起「克隆远端」' : '克隆远端到本地…'),
        showClone
          ? e(
              'div',
              null,
              e(Field, { label: '远端 URL', value: cloneUrl, disabled: busy, onChange: setCloneUrl }),
              e(
                'div',
                { className: 'dwGrid' },
                e(Field, { label: '本地目标目录', value: cloneDir, disabled: busy, onChange: setCloneDir }),
                e(Field, { label: '注册名称（可选）', value: cloneName, disabled: busy, onChange: setCloneName }),
              ),
              e('label', { className: 'dwCheck' }, e('input', { type: 'checkbox', checked: cloneUse, disabled: busy, onChange: (ev) => setCloneUse(ev.target.checked) }), '注册后设为默认分支'),
              e('button', { className: 'dwBtn', disabled: busy || !cloneUrl || !cloneDir, onClick: () => run(async () => { await post('/sync', { op: 'clone', url: cloneUrl, dir: cloneDir, name: cloneName || undefined, use: cloneUse }); setCloneUrl(''); setCloneDir(''); setCloneName(''); setShowClone(false); await afterMutation('已克隆并登记') }) }, '开始克隆'),
            )
          : null,
      ),

      // ── D 体检 ──
      e(
        Section,
        { title: '体检与索引', hint: '只读校验 + 显式重建 index.md（派生文件）。' },
        e(
          'div',
          { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          e('button', { className: 'dwBtn', disabled: busy, onClick: () => run(async () => { setHealth(await api(`/health?bundle=${encodeURIComponent(viewBundle)}`)) }) }, '运行体检'),
          e('button', { className: 'dwBtn', disabled: busy, onClick: () => run(async () => { const r = await post('/index', { bundle: viewBundle }); setNotice(`已重建 index：${r.files.length} 个文件`) }) }, '重建 index'),
        ),
        health
          ? e(
              'div',
              null,
              e('div', { className: 'dwHint' }, `目录 ${health.tree.dirs} 个｜概念 ${health.tree.concepts} 个｜OKF ${health.validate.ok ? '合规 ✓' : `不合规（${health.validate.errors.length} 错 / ${health.validate.warnings.length} 警）`}｜断链 ${health.lint.summary.broken}｜过期 ${health.lint.summary.stale}｜孤儿 ${health.lint.summary.orphans}｜问题合计 ${health.lint.issues.length}`),
              health.validate.errors.length ? e('div', { className: 'dwWarn' }, health.validate.errors.slice(0, 5).join('；')) : null,
              health.lint.issues.length
                ? e('div', { className: 'dwPre' }, health.lint.issues.slice(0, 60).map((i) => `[${i.kind}] ${i.msg}`).join('\n'))
                : e('div', { className: 'dwOk' }, 'lint clean ✓'),
            )
          : null,
    ),
  )
}

function apply(ctx) {
  const slots = ctx.get('slots')
  if (slots === undefined) return
  injectStyles()
  // 设置 → llm-wiki 知识库：与旧版「插件配置」卡片同一入口语义（设置里的一等区块）
  slots.inject('settings.section', () =>
    slots.register(
      { name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER, label: 'llm-wiki 知识库' },
      () => e(WikiPage, { head: true }),
    ),
  )
  // 侧栏「插件」→ 本 bundle 页面：DSH 0.1.7 起插件配置的正式位置
  slots.inject('plugins.bundle.config', () =>
    slots.register(
      { name: 'plugins.bundle.config', key: BUNDLE },
      () => e(WikiPage, { head: false }),
    ),
  )
}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
