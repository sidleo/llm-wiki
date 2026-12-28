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
		//#region src/client/index.ts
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
		* 界面文案（插件自有）全部走 DSH 客户端 locale 服务：`ctx.locale.register(NS, { zh, en })`
		* 注册字典，slot 注册带 `locale: NS`（框架注入随语言切换刷新的 t seat，导航 label 用
		* 函数形式按渲染时求值），中文用 zh、其余语言在字典查不到时回落到 en。
		* 同时把当前 DSH locale 上报宿主 `/api/dsh-wiki/locale`，让提示词/上下文/工具与 API
		* 报错也切到同一语言（用户 APPEND/AGENTS/知识条目与库名路径原样保留）。
		*
		* 三个区（全部通过宿主 RPC /api/dsh-wiki/* 读写）：
		*   知识库目录（写 core 注册表，与 CLI/pi 共享）/ 在线同步（Git）/ 检查与维护
		* 运行参数不在这里改：它是部署级配置，改 profile 的 cordis.patch.yml（插件不会自动改写它）。
		*/
		const inject = ["slots", "locale"];
		/** `settings.section` 的 id：导航项 key。官方区块 order 为 -10…20，第三方排在其后。 */
		const SECTION_ID = "llm-wiki";
		const SECTION_ORDER = 62;
		/** `plugins.bundle.config` 的 key = 本 bundle 的包名。 */
		const BUNDLE = "@sidleo3/dsh-wiki";
		const API = "/api/dsh-wiki";
		/** 客户端字典命名空间（只登记插件自有界面文案；用户内容不入字典）。 */
		const NS = "dsh-wiki";
		const e = react.default.createElement;
		/** 中文字典：面向使用者，维护细节只在 infotip 里出现。 */
		const ZH = {
			nav: "llm-wiki 知识库",
			pageTitle: "llm-wiki 知识库",
			loading: "正在读取…",
			busyHint: "正在处理，首次同步可能需要约 1 分钟，请保持页面打开…",
			apiFailed: "{path} 请求失败（HTTP {status}）",
			sectionBundles: "知识库目录",
			bundlesTip: "目录会出现在所有对话中；移除只取消登记，不会删除文件。与命令行版本共用同一份列表。",
			emptyBundles: "还没有知识库目录。",
			fieldName: "名称",
			placeholderName: "如 工作",
			fieldDir: "目录",
			dirTip: "填绝对路径，或以 ~ 开头表示主目录",
			addDir: "＋ 添加目录",
			addConfirm: "添加",
			noticeActivated: "已把「{name}」设为默认",
			noticeRenamed: "已改名为「{newName}」",
			noticeRemoved: "已移除「{name}」",
			noticeAdded: "已添加目录",
			setDefaultTitle: "设为默认",
			badgeDefault: "默认",
			badgeProfile: "配置指定",
			badgeProfileTitle: "来自配置文件，不能在页面里修改",
			bundleMissing: "目录不存在",
			bundleNotDir: "不是文件夹",
			bundleNotBundle: "没有知识文件",
			ok: "确定",
			cancel: "取消",
			rename: "改名",
			confirmDelete: "确认移除",
			delete: "移除",
			deleteTitle: "只取消登记，不会删除文件",
			sectionSync: "在线同步",
			syncTip: "通过 Git 远端在多台设备间同步知识库。只有内容冲突才会中断并列出文件，不会覆盖本地修改。",
			targetBundle: "知识库",
			refreshStatus: "刷新",
			syncLoading: "读取中…",
			gitUnavailable: "未检测到 Git",
			gitRemote: "远端：{remote}",
			gitBranch: "分支：{branch}",
			remoteNotConfigured: "未连接",
			upToDate: "已与远端一致",
			ahead: "待推送 {count} 个提交",
			behind: "待拉取 {count} 个提交",
			dirty: "{count} 个文件未提交",
			conflicts: "冲突文件：{list}",
			listSep: "、",
			gitStatusUnavailable: "无法读取同步状态",
			noGitStatus: "尚未读取到同步状态，点「刷新」重试",
			readingGit: "正在读取同步状态…",
			syncNow: "立即同步",
			retrySync: "重试同步",
			initRemote: "设置远端并首次同步",
			fieldRemoteInit: "仓库地址",
			showClone: "从远端克隆…",
			fieldRemote: "仓库地址",
			fieldCloneDir: "保存到",
			fieldCloneName: "名称（可选）",
			cloneSetDefault: "设为默认",
			startClone: "克隆",
			noticeSynced: "已同步",
			noticeSyncedMerged: "已同步（合并了远端改动）",
			noticeSyncedPushed: "已同步并推送",
			noticeSyncedMergedPushed: "已同步并推送（含远端合并）",
			noticeInit: "已设置远端并同步",
			noticeCloned: "已克隆并添加",
			sectionHealth: "检查与维护",
			healthTip: "检查格式与链接。重建索引只更新 index.md，不改动正文。断链：引用了不存在的条目；过期：超过有效期；孤儿：没有与其他条目互链。",
			runHealth: "检查",
			rebuildIndex: "重建索引",
			noticeIndex: "已重建索引：{count} 个文件",
			healthOk: "检查通过 ✓（{concepts} 个概念）",
			healthIssues: "发现 {issues} 个问题：断链 {broken} · 过期 {stale} · 孤儿 {orphans}",
			healthFormatBad: "格式检查未通过：{errors} 个错误、{warnings} 个警告",
			listSepSemi: "；"
		};
		/** 英文字典：与 ZH 同键；其他语言经 DSH locale 的回落链落到这里。 */
		const EN = {
			nav: "llm-wiki knowledge base",
			pageTitle: "llm-wiki knowledge base",
			loading: "Loading…",
			busyHint: "Working — the first sync may take about a minute. Keep this page open…",
			apiFailed: "{path} request failed (HTTP {status})",
			sectionBundles: "Knowledge base directories",
			bundlesTip: "Directories are available in every conversation. Removing one only unregisters it — files stay on disk. Shared with the CLI version.",
			emptyBundles: "No knowledge base directories yet.",
			fieldName: "Name",
			placeholderName: "e.g. Work",
			fieldDir: "Directory",
			dirTip: "Use an absolute path, or start with ~ for your home directory",
			addDir: "＋ Add directory",
			addConfirm: "Add",
			noticeActivated: "Set \"{name}\" as the default",
			noticeRenamed: "Renamed to \"{newName}\"",
			noticeRemoved: "Removed \"{name}\"",
			noticeAdded: "Directory added",
			setDefaultTitle: "Set as default",
			badgeDefault: "Default",
			badgeProfile: "From config",
			badgeProfileTitle: "Set in the config file; can't be changed here",
			bundleMissing: "Directory does not exist",
			bundleNotDir: "Not a folder",
			bundleNotBundle: "No knowledge files",
			ok: "OK",
			cancel: "Cancel",
			rename: "Rename",
			confirmDelete: "Remove",
			delete: "Remove",
			deleteTitle: "Only unregisters; files are not deleted",
			sectionSync: "Online sync",
			syncTip: "Syncs the knowledge base across devices through a Git remote. Only content conflicts stop the sync and list the files; local changes are never overwritten.",
			targetBundle: "Knowledge base",
			refreshStatus: "Refresh",
			syncLoading: "Loading…",
			gitUnavailable: "Git not found",
			gitRemote: "Remote: {remote}",
			gitBranch: "Branch: {branch}",
			remoteNotConfigured: "not connected",
			upToDate: "Up to date",
			ahead: "To push: {count}",
			behind: "To pull: {count}",
			dirty: "Uncommitted files: {count}",
			conflicts: "Conflicting files: {list}",
			listSep: ", ",
			gitStatusUnavailable: "Unable to read sync status",
			noGitStatus: "No status yet; click Refresh to retry",
			readingGit: "Reading sync status…",
			syncNow: "Sync now",
			retrySync: "Retry sync",
			initRemote: "Set up remote and sync",
			fieldRemoteInit: "Repository URL",
			showClone: "Clone from remote…",
			fieldRemote: "Repository URL",
			fieldCloneDir: "Save to",
			fieldCloneName: "Name (optional)",
			cloneSetDefault: "Set as default",
			startClone: "Clone",
			noticeSynced: "Synced",
			noticeSyncedMerged: "Synced (merged remote changes)",
			noticeSyncedPushed: "Synced and pushed",
			noticeSyncedMergedPushed: "Synced and pushed (with remote merge)",
			noticeInit: "Remote set up and synced",
			noticeCloned: "Cloned and added",
			sectionHealth: "Checks & maintenance",
			healthTip: "Checks formatting and links. Rebuilding the index only updates index.md and leaves content untouched. Broken links point to missing entries; stale entries are past their expiry; orphans are not linked to other entries.",
			runHealth: "Check",
			rebuildIndex: "Rebuild index",
			noticeIndex: "Rebuilt index: {count} files",
			healthOk: "All clear ✓ ({concepts} concepts)",
			healthIssues: "{issues} issues: broken links {broken} · stale {stale} · orphans {orphans}",
			healthFormatBad: "Format check failed: {errors} errors, {warnings} warnings",
			listSepSemi: "; "
		};
		/** 一次性注入样式；带 data-plugin 便于 HMR 卸载时清理。 */
		const CSS = `
.dwPage { display:flex; flex-direction:column; gap:8px; max-width:760px; color:var(--dsw-alias-label-primary) }
.dwHead { display:flex; flex-direction:column; gap:4px; margin-bottom:8px }
.dwTitle { margin:0; font-size:18px; font-weight:600; line-height:1.4; color:var(--dsw-alias-label-primary) }
.dwSection { display:flex; flex-direction:column; gap:10px; margin-bottom:16px }
.dwSection:last-child { margin-bottom:0 }
.dwSection > .dwBtn { align-self:flex-start }
.dwSectionHead { display:flex; align-items:center; gap:6px }
.dwSectionTitle { font-size:13px; font-weight:600; line-height:1.4; color:var(--dsw-alias-label-primary); margin:0 }
.dwHint { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-tertiary); margin:0 }
.dwWarn { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-error); margin:0 }
.dwOk { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-primary); margin:0 }
.dwStack { display:flex; flex-direction:column; gap:6px }
.dwField { display:flex; flex-direction:column; gap:5px; margin:0 }
.dwLabelRow { display:flex; align-items:center; gap:4px }
.dwLabel { font-size:12.5px; color:var(--dsw-alias-label-secondary) }
.dwInput { box-sizing:border-box; height:30px; padding:0 10px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-3); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; line-height:1 }
.dwInput::placeholder { color:var(--dsw-alias-label-tertiary) }
.dwInput:focus-visible { outline:none; border-color:var(--dsw-alias-state-business-primary,#4d93f8) }
.dwInput:disabled { opacity:.6 }
.dwSelect { min-width:120px }
.dwGrid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:12px }
.dwForm { display:flex; flex-direction:column; gap:10px }
.dwActions { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
.dwList { list-style:none; margin:0; padding:0 }
.dwTip { position:relative; flex:none; appearance:none; width:14px; height:14px; padding:0; margin:0; border-radius:50%; border:1px solid var(--dsw-alias-label-tertiary); background:none; color:var(--dsw-alias-label-tertiary); font:600 9px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; display:inline-flex; align-items:center; justify-content:center; cursor:help }
.dwTip:hover, .dwTip:focus { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-label-dimmed); outline:none }
.dwTip::after { content:attr(data-tip); position:absolute; left:-4px; top:calc(100% + 6px); z-index:20; display:none; width:max-content; max-width:min(300px,70vw); padding:6px 8px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-3); color:var(--dsw-alias-label-secondary); font-family:inherit; font-size:11.5px; font-weight:400; line-height:1.5; text-align:left; white-space:normal; box-shadow:0 4px 14px rgba(0,0,0,.16); pointer-events:none }
.dwTip:hover::after, .dwTip:focus::after { display:block }
.dwRow { display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid var(--dsw-alias-border-l2) }
.dwRow > input[type="radio"], .dwCheck input { margin:0; accent-color:var(--dsw-alias-state-business-primary,#4d93f8) }
.dwRowMain { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px }
.dwRowName { font-size:13px; color:var(--dsw-alias-label-primary); display:flex; align-items:center; gap:8px }
.dwRowPath { font-size:11.5px; line-height:1.4; color:var(--dsw-alias-label-tertiary); word-break:break-all }
.dwBadge { flex:none; font-size:11px; padding:1px 6px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-tertiary) }
.dwBadgeOn { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-label-dimmed) }
.dwBtn { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; height:30px; padding:0 12px; appearance:none; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12.5px; line-height:1; white-space:nowrap; cursor:pointer }
.dwBtn:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-label-dimmed) }
.dwBtn:disabled { opacity:.45; cursor:default }
/* 实心按钮的文字色必须是它自己的底色：上面的 .dwBtn:hover 会把 color 改成 label-primary，
   与 .dwBtnPrimary 的 background 同色 → 悬停时整块黑掉。故这条要压在 :hover 之后。 */
.dwBtnPrimary, .dwBtnPrimary:hover:not(:disabled) { background:var(--dsw-alias-label-primary); color:var(--dsw-alias-bg-layer-3); border-color:transparent }
.dwBtnPrimary:hover:not(:disabled) { opacity:.85 }
.dwPre { background:var(--dsw-alias-bg-layer-2); border-radius:8px; padding:10px; margin:0; max-height:200px; overflow:auto; font-size:12px; line-height:1.5; white-space:pre-wrap; word-break:break-word; color:var(--dsw-alias-label-secondary) }
.dwCheck { display:flex; align-items:center; gap:8px; font-size:12.5px; color:var(--dsw-alias-label-secondary) }
`;
		function injectStyles() {
			if (typeof document === "undefined") return;
			if (document.querySelector("style[data-plugin-css=\"dsh-wiki/client\"]")) return;
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-wiki";
			tag.dataset.pluginCss = "dsh-wiki/client";
			tag.textContent = CSS;
			document.head.appendChild(tag);
		}
		async function api(path, init) {
			const res = await fetch(API + path, {
				headers: { "content-type": "application/json" },
				...init
			});
			let body = null;
			try {
				body = await res.json();
			} catch {
				body = null;
			}
			if (!res.ok || body && body.ok === false) {
				if (body && body.error) throw new Error(body.error);
				const error = /* @__PURE__ */ new Error(`${path} request failed (HTTP ${res.status})`);
				error.i18nKey = "apiFailed";
				error.i18nParams = {
					path,
					status: res.status
				};
				throw error;
			}
			return body;
		}
		const post = (path, payload) => api(path, {
			method: "POST",
			body: JSON.stringify(payload || {})
		});
		/** 把异常转成可随语言切换的描述（服务端原文原样显示，本地兜底走字典）。 */
		function describeError(error) {
			if (error && error.i18nKey) return {
				key: error.i18nKey,
				params: error.i18nParams || {}
			};
			return { raw: error && error.message ? error.message : String(error) };
		}
		function renderMessage(t, message) {
			if (!message) return "";
			return message.key ? t(message.key, message.params || {}) : message.raw;
		}
		/** 小问号提示：悬停或键盘聚焦时展开，说明文字不占正文。 */
		function Tip(props) {
			return e("button", {
				type: "button",
				className: "dwTip",
				"aria-label": props.text,
				"data-tip": props.text
			}, "i");
		}
		function Field(props) {
			const id = react.default.useId();
			return e("div", { className: "dwField" }, e("div", { className: "dwLabelRow" }, e("label", {
				className: "dwLabel",
				htmlFor: id
			}, props.label), props.tip ? e(Tip, { text: props.tip }) : null), e("input", {
				id,
				className: "dwInput",
				type: props.type || "text",
				value: props.value === void 0 || props.value === null ? "" : String(props.value),
				placeholder: props.placeholder || "",
				disabled: props.disabled === true,
				onChange: (ev) => props.onChange(ev.target.value)
			}));
		}
		function Section(props) {
			return e("div", { className: "dwSection" }, e("div", { className: "dwSectionHead" }, e("div", { className: "dwSectionTitle" }, props.title), props.tip ? e(Tip, { text: props.tip }) : null), props.children);
		}
		function BundleRow(props) {
			const b = props.bundle;
			const t = props.t;
			const [renaming, setRenaming] = react.default.useState(false);
			const [newName, setNewName] = react.default.useState(b.name);
			const readOnly = b.source === "config";
			const status = !b.exists ? t("bundleMissing") : !b.isDir ? t("bundleNotDir") : !b.isBundle ? t("bundleNotBundle") : "";
			return e("li", { className: "dwRow" }, e("input", {
				type: "radio",
				name: "dw-active",
				checked: b.active === true,
				disabled: props.busy || readOnly,
				title: t("setDefaultTitle"),
				onChange: () => props.onActivate(b.name)
			}), e("div", { className: "dwRowMain" }, renaming ? e("input", {
				className: "dwInput",
				value: newName,
				disabled: props.busy,
				onChange: (ev) => setNewName(ev.target.value)
			}) : e("div", { className: "dwRowName" }, b.name, b.active ? e("span", { className: "dwBadge dwBadgeOn" }, t("badgeDefault")) : null, readOnly ? e("span", {
				className: "dwBadge",
				title: t("badgeProfileTitle")
			}, t("badgeProfile")) : null, status ? e("span", { className: "dwBadge" }, status) : null), e("div", { className: "dwRowPath" }, b.path)), renaming ? [e("button", {
				key: "ok",
				className: "dwBtn",
				disabled: props.busy,
				onClick: () => props.onRename(b.name, newName)
			}, t("ok")), e("button", {
				key: "cancel",
				className: "dwBtn",
				onClick: () => {
					setRenaming(false);
					setNewName(b.name);
				}
			}, t("cancel"))] : [readOnly ? null : e("button", {
				key: "rename",
				className: "dwBtn",
				disabled: props.busy,
				onClick: () => setRenaming(true)
			}, t("rename")), readOnly ? null : props.confirmingRemove === b.name ? [e("button", {
				key: "yes",
				className: "dwBtn",
				disabled: props.busy,
				onClick: () => props.onRemove(b.name)
			}, t("confirmDelete")), e("button", {
				key: "no",
				className: "dwBtn",
				onClick: () => props.onCancelRemove()
			}, t("cancel"))] : e("button", {
				key: "del",
				className: "dwBtn",
				disabled: props.busy,
				title: t("deleteTitle"),
				onClick: () => props.onAskRemove(b.name)
			}, t("delete"))]);
		}
		/** 同步结果的提示 key：按是否合并/推送选对应整句（避免把已翻译片段存进 state）。 */
		function syncNoticeKey(r) {
			if (r.merged && r.pushed) return "noticeSyncedMergedPushed";
			if (r.merged) return "noticeSyncedMerged";
			if (r.pushed) return "noticeSyncedPushed";
			return "noticeSynced";
		}
		/** 配置页：设置区块与 bundle 页面共用同一组件（`head` 只在前者渲染标题）。 */
		function WikiPage(props) {
			const t = props.t;
			const [state, setState] = react.default.useState(null);
			const [err, setErr] = react.default.useState(null);
			const [notice, setNotice] = react.default.useState(null);
			const [busy, setBusy] = react.default.useState(false);
			const syncSeq = react.default.useRef(0);
			const [confirmingRemove, setConfirmingRemove] = react.default.useState("");
			const [addName, setAddName] = react.default.useState("");
			const [addPath, setAddPath] = react.default.useState("");
			const [showAdd, setShowAdd] = react.default.useState(false);
			const [viewBundle, setViewBundle] = react.default.useState("");
			const [syncInfo, setSyncInfo] = react.default.useState(null);
			const [syncLoading, setSyncLoading] = react.default.useState(false);
			const [health, setHealth] = react.default.useState(null);
			const [remoteUrl, setRemoteUrl] = react.default.useState("");
			const [cloneUrl, setCloneUrl] = react.default.useState("");
			const [cloneDir, setCloneDir] = react.default.useState("");
			const [cloneName, setCloneName] = react.default.useState("");
			const [cloneUse, setCloneUse] = react.default.useState(false);
			const [showClone, setShowClone] = react.default.useState(false);
			const run = react.default.useCallback(async (fn) => {
				setBusy(true);
				setErr(null);
				try {
					await fn();
				} catch (error) {
					setErr(describeError(error));
				} finally {
					setBusy(false);
				}
			}, []);
			const load = react.default.useCallback(async () => {
				const next = await api("/state");
				setState(next);
				setViewBundle((cur) => cur && next.entries.some((x) => x.name === cur) ? cur : next.active.name);
				return next;
			}, []);
			react.default.useEffect(() => {
				if (state) return;
				run(() => load());
			}, [
				state,
				run,
				load
			]);
			const loadSync = react.default.useCallback(async (bundle) => {
				const seq = syncSeq.current + 1;
				syncSeq.current = seq;
				setSyncLoading(true);
				try {
					const r = await api(`/sync${bundle ? `?bundle=${encodeURIComponent(bundle)}` : ""}`);
					if (syncSeq.current === seq) setSyncInfo({
						...r,
						forBundle: bundle
					});
				} catch (error) {
					if (syncSeq.current === seq) setErr(describeError(error));
				} finally {
					if (syncSeq.current === seq) setSyncLoading(false);
				}
			}, []);
			react.default.useEffect(() => {
				if (!viewBundle) return;
				loadSync(viewBundle);
				setHealth(null);
			}, [viewBundle, loadSync]);
			const bundleNames = state ? state.entries.map((x) => x.name) : [];
			const sync = syncInfo && syncInfo.forBundle === viewBundle ? syncInfo : null;
			const gitParts = [];
			if (sync && sync.git && sync.git.ok) {
				const g = sync.git;
				gitParts.push(t("gitRemote", { remote: g.remote || t("remoteNotConfigured") }));
				if (g.branch) gitParts.push(t("gitBranch", { branch: g.branch }));
				if (g.ahead > 0) gitParts.push(t("ahead", { count: g.ahead }));
				if (g.behind > 0) gitParts.push(t("behind", { count: g.behind }));
				if (g.dirty && g.dirty.length) gitParts.push(t("dirty", { count: g.dirty.length }));
				if (g.remote && !(g.ahead > 0) && !(g.behind > 0) && !(g.dirty && g.dirty.length)) gitParts.push(t("upToDate"));
			}
			const afterMutation = async (message) => {
				setNotice(message);
				await load();
				await loadSync(viewBundle);
			};
			return e("div", { className: "dwPage" }, props.head === false ? null : e("div", { className: "dwHead" }, e("h2", { className: "dwTitle" }, t("pageTitle"))), err ? e("div", { className: "dwWarn" }, `✕ ${renderMessage(t, err)}`) : null, notice ? e("div", { className: "dwOk" }, `✓ ${renderMessage(t, notice)}`) : null, busy ? e("div", { className: "dwHint" }, t("busyHint")) : null, e(Section, {
				title: t("sectionBundles"),
				tip: t("bundlesTip")
			}, state ? e("ul", { className: "dwList" }, state.entries.length ? state.entries.map((b) => e(BundleRow, {
				key: b.name,
				bundle: b,
				busy,
				t,
				confirmingRemove,
				onActivate: (name) => run(async () => {
					await post("/bundles", {
						op: "activate",
						name
					});
					await afterMutation({
						key: "noticeActivated",
						params: { name }
					});
				}),
				onRename: (name, newName) => run(async () => {
					await post("/bundles", {
						op: "rename",
						name,
						newName,
						path: state.entries.find((x) => x.name === name).path
					});
					await afterMutation({
						key: "noticeRenamed",
						params: { newName }
					});
				}),
				onRemove: (name) => run(async () => {
					await post("/bundles", {
						op: "remove",
						name
					});
					setConfirmingRemove("");
					await afterMutation({
						key: "noticeRemoved",
						params: { name }
					});
				}),
				onAskRemove: (name) => setConfirmingRemove(name),
				onCancelRemove: () => setConfirmingRemove("")
			})) : e("li", { className: "dwHint" }, t("emptyBundles"))) : e("div", { className: "dwHint" }, t("loading")), showAdd ? e("div", { className: "dwForm" }, e("div", { className: "dwGrid" }, e(Field, {
				label: t("fieldName"),
				value: addName,
				placeholder: t("placeholderName"),
				onChange: setAddName
			}), e(Field, {
				label: t("fieldDir"),
				tip: t("dirTip"),
				value: addPath,
				placeholder: "/Users/you/Documents/llm-wiki",
				onChange: setAddPath
			})), e("div", { className: "dwActions" }, e("button", {
				className: "dwBtn",
				disabled: busy || !addName || !addPath,
				onClick: () => run(async () => {
					await post("/bundles", {
						op: "add",
						name: addName,
						path: addPath
					});
					setAddName("");
					setAddPath("");
					setShowAdd(false);
					await afterMutation({ key: "noticeAdded" });
				})
			}, t("addConfirm")), e("button", {
				className: "dwBtn",
				onClick: () => {
					setShowAdd(false);
					setAddName("");
					setAddPath("");
				}
			}, t("cancel")))) : e("button", {
				className: "dwBtn",
				disabled: busy,
				onClick: () => setShowAdd(true)
			}, t("addDir"))), e(Section, {
				title: t("sectionSync"),
				tip: t("syncTip")
			}, e("div", { className: "dwCheck" }, e("span", null, t("targetBundle")), e("select", {
				className: "dwInput dwSelect",
				value: viewBundle,
				disabled: busy || !bundleNames.length,
				onChange: (ev) => setViewBundle(ev.target.value)
			}, bundleNames.map((n) => e("option", {
				key: n,
				value: n
			}, n))), e("button", {
				className: "dwBtn",
				disabled: busy || syncLoading,
				onClick: () => loadSync(viewBundle)
			}, syncLoading ? t("syncLoading") : t("refreshStatus"))), state && state.git && state.git.ok === false ? e("div", { className: "dwWarn" }, `✕ ${state.git.error || t("gitUnavailable")}`) : null, sync && sync.git ? sync.git.ok ? e("div", { className: "dwStack" }, e("div", { className: "dwHint" }, gitParts.join(" · ")), sync.git.conflicts && sync.git.conflicts.length ? e("div", { className: "dwWarn" }, t("conflicts", { list: sync.git.conflicts.join(t("listSep")) })) : null) : e("div", { className: "dwStack" }, e("div", { className: "dwHint" }, sync.git.error || t("gitStatusUnavailable")), sync.git.next ? e("div", { className: "dwHint" }, sync.git.next) : null) : e("div", { className: "dwHint" }, syncLoading ? t("readingGit") : t("noGitStatus")), sync && sync.git && sync.git.ok ? null : e(Field, {
				label: t("fieldRemoteInit"),
				value: remoteUrl,
				placeholder: "git@host:group/wiki.git",
				disabled: busy,
				onChange: setRemoteUrl
			}), e("div", { className: "dwActions" }, e("button", {
				className: "dwBtn dwBtnPrimary",
				disabled: busy,
				onClick: () => run(async () => {
					const r = await post("/sync", {
						op: "sync",
						bundle: viewBundle
					});
					setNotice({ key: syncNoticeKey(r) });
					await loadSync(viewBundle);
				})
			}, sync && sync.git && sync.git.ok ? t("syncNow") : t("retrySync")), sync && sync.git && sync.git.ok ? null : e("button", {
				className: "dwBtn",
				disabled: busy || !remoteUrl,
				onClick: () => run(async () => {
					await post("/sync", {
						op: "init",
						bundle: viewBundle,
						remote: remoteUrl
					});
					setRemoteUrl("");
					await afterMutation({ key: "noticeInit" });
				})
			}, t("initRemote"))), showClone ? e("div", { className: "dwForm" }, e(Field, {
				label: t("fieldRemote"),
				value: cloneUrl,
				disabled: busy,
				onChange: setCloneUrl
			}), e("div", { className: "dwGrid" }, e(Field, {
				label: t("fieldCloneDir"),
				value: cloneDir,
				disabled: busy,
				onChange: setCloneDir
			}), e(Field, {
				label: t("fieldCloneName"),
				value: cloneName,
				disabled: busy,
				onChange: setCloneName
			})), e("label", { className: "dwCheck" }, e("input", {
				type: "checkbox",
				checked: cloneUse,
				disabled: busy,
				onChange: (ev) => setCloneUse(ev.target.checked)
			}), t("cloneSetDefault")), e("div", { className: "dwActions" }, e("button", {
				className: "dwBtn",
				disabled: busy || !cloneUrl || !cloneDir,
				onClick: () => run(async () => {
					await post("/sync", {
						op: "clone",
						url: cloneUrl,
						dir: cloneDir,
						name: cloneName || void 0,
						use: cloneUse
					});
					setCloneUrl("");
					setCloneDir("");
					setCloneName("");
					setCloneUse(false);
					setShowClone(false);
					await afterMutation({ key: "noticeCloned" });
				})
			}, t("startClone")), e("button", {
				className: "dwBtn",
				onClick: () => {
					setShowClone(false);
					setCloneUrl("");
					setCloneDir("");
					setCloneName("");
					setCloneUse(false);
				}
			}, t("cancel")))) : e("button", {
				className: "dwBtn",
				disabled: busy,
				onClick: () => setShowClone(true)
			}, t("showClone"))), e(Section, {
				title: t("sectionHealth"),
				tip: t("healthTip")
			}, e("div", { className: "dwActions" }, e("button", {
				className: "dwBtn",
				disabled: busy,
				onClick: () => run(async () => {
					setHealth(await api(`/health?bundle=${encodeURIComponent(viewBundle)}`));
				})
			}, t("runHealth")), e("button", {
				className: "dwBtn",
				disabled: busy,
				onClick: () => run(async () => {
					const r = await post("/index", { bundle: viewBundle });
					setNotice({
						key: "noticeIndex",
						params: { count: r.files.length }
					});
				})
			}, t("rebuildIndex"))), health ? e("div", { className: "dwStack" }, health.validate.ok ? null : e("div", { className: "dwWarn" }, t("healthFormatBad", {
				errors: health.validate.errors.length,
				warnings: health.validate.warnings.length
			})), health.validate.errors.length ? e("div", { className: "dwWarn" }, health.validate.errors.slice(0, 5).join(t("listSepSemi"))) : null, health.lint.issues.length ? [e("div", {
				key: "summary",
				className: "dwHint"
			}, t("healthIssues", {
				issues: health.lint.issues.length,
				broken: health.lint.summary.broken,
				stale: health.lint.summary.stale,
				orphans: health.lint.summary.orphans
			})), e("div", {
				key: "list",
				className: "dwPre"
			}, health.lint.issues.slice(0, 60).map((i) => `[${i.kind}] ${i.msg}`).join("\n"))] : health.validate.ok ? e("div", { className: "dwOk" }, t("healthOk", { concepts: health.tree.concepts })) : null) : null));
		}
		function apply(ctx) {
			const slots = ctx.get("slots");
			if (slots === void 0) return;
			const locale = ctx.locale || (typeof ctx.get === "function" ? ctx.get("locale") : void 0);
			if (locale === void 0) return;
			injectStyles();
			const registerDict = () => locale.register(NS, {
				zh: ZH,
				en: EN
			});
			if (typeof ctx.effect === "function") ctx.effect(registerDict, "dsh-wiki: locale dictionaries");
			else registerDict();
			const t = locale.bind(NS);
			let reported = "";
			const reportLocale = () => {
				const next = String(locale.getSnapshot().active || "").toLowerCase().startsWith("zh") ? "zh" : "en";
				if (next === reported) return;
				const previous = reported;
				reported = next;
				post("/locale", { locale: next }).catch(() => {
					reported = previous;
				});
			};
			const startLocaleSync = () => {
				reportLocale();
				return typeof locale.subscribe === "function" ? locale.subscribe(reportLocale) : () => {};
			};
			if (typeof ctx.effect === "function") ctx.effect(startLocaleSync, "dsh-wiki: host locale sync");
			else startLocaleSync();
			/** slot 组件转发 t（框架按 locale revision 刷新）与 head；独立渲染时退回绑定 t。 */
			const page = (head) => (slotProps = {}) => e(WikiPage, {
				...slotProps,
				t: slotProps.t || t,
				head
			});
			slots.inject("settings.section", () => slots.register({
				name: "settings.section",
				id: SECTION_ID,
				order: SECTION_ORDER,
				label: () => t("nav"),
				locale: NS
			}, page(true)));
			slots.inject("plugins.bundle.config", () => slots.register({
				name: "plugins.bundle.config",
				key: BUNDLE,
				locale: NS
			}, page(false)));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map