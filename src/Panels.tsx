import { FileTree } from "./FileTree"
import { FilePreview, previewType } from "./Preview"
import { openPreviewWindow } from "./preview-window"
import type { WebWorkspace } from "./workspaces"
import type { FileAction } from "./file-actions"
import type { WorkspaceEntry } from "smith-agent-harness"
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { MAX_WORKSPACE_BYTES, OPENAI_COMPATIBLE_PRESETS, OPENAI_PROTOCOLS, type OpenAIProtocol, type Project, type ProjectWorkspace, type Result } from "smith-agent-harness"
import { Icon, type IconName } from "./Icons"
import type { WebHost } from "./host"
import { ProviderModelPicker } from "./ProviderModelPicker"
import "./Panels.css"

interface PanelProps { host: WebHost; onClose: () => void }

export function Drawer({ title, icon, onClose, children, docked = false, open = true, id, actions, subheader, closeLabel = "关闭面板" }: {
  title: string; icon: IconName; onClose: () => void; children: ReactNode; docked?: boolean; open?: boolean; id?: string; actions?: ReactNode; subheader?: ReactNode; closeLabel?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    dialog.showModal()
    return () => dialog.close()
  }, [docked, open])
  const header = <header className="sw-panel-header"><span className="sw-panel-icon"><Icon name={icon} size={20}/></span>
    <h2 id={titleId}>{title}</h2>{actions}<button type="button" className="sw-panel-close" aria-label={closeLabel} title={closeLabel} onClick={onClose}><Icon name={id === "workspace-files" ? "chevron" : "x"}/></button>
    {subheader}
  </header>
  if (docked) return <aside id={id} className="sw-panel sw-file-dock" hidden={!open} tabIndex={-1} aria-labelledby={titleId}>{header}{children}</aside>
  return <dialog id={id} ref={ref} className="sw-panel sw-drawer" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target !== ref.current) return
      const rect = ref.current.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    {header}
    {children}
  </dialog>
}

type ModelSettings = ReturnType<WebHost["settings"]>
type Provider = ModelSettings["providers"][number]

interface ProviderDraft {
  id?: string
  preset: string
  name: string
  endpoint: string
  protocol?: OpenAIProtocol
  modelProtocols?: Record<string, OpenAIProtocol>
  models: string[]
  textOnlyModels: string[]
  apiKey: string
  catalogVersion: number
}

export function SettingsPanel({ host, settings, onClose }: PanelProps & { settings: ModelSettings }) {
  const [draft, setDraft] = useState<ProviderDraft | null>(null)
  const [confirm, setConfirm] = useState<"clear" | "remove" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [target, setTarget] = useState("")
  const testRequest = useRef<AbortController | null>(null)
  useEffect(() => () => testRequest.current?.abort(), [])
  const existing = settings.providers.find(item => item.id === draft?.id)
  const selected = settings.defaultModel
  const model = draft?.models.includes(target) ? target : draft?.models[0]
  const canConnect = !!draft?.endpoint.trim() && (!!draft.apiKey.trim() || (!!existing?.hasKey && existing.endpoint === draft.endpoint.trim()))

  function edit(provider?: Provider) {
    const preset = provider ? OPENAI_COMPATIBLE_PRESETS.find(item => item.baseUrl === provider.endpoint) : OPENAI_COMPATIBLE_PRESETS[0]
    setDraft({
      id: provider?.id, preset: preset?.id ?? "custom", name: provider?.name ?? preset?.name ?? "",
      endpoint: provider?.endpoint ?? preset?.baseUrl ?? "", protocol: provider?.protocol ?? preset?.protocol,
      modelProtocols: provider?.modelProtocols, models: [...(provider?.models ?? [])], textOnlyModels: [...(provider?.textOnlyModels ?? [])], apiKey: "", catalogVersion: 0
    })
    setTarget(""); setConfirm(null); setError(""); setNotice("")
  }
  function back() { setDraft(null); setConfirm(null); setError(""); setNotice("") }
  async function apply(action: () => Promise<Result<unknown>>, message: string, done?: () => void) {
    setBusy(true); setError(""); setNotice("")
    try {
      const result = await action()
      if (!result.ok) { setError(result.msg); return }
      done?.()
      setNotice(message)
    } catch { setError("更新提供方设置失败，请重试。") }
    finally { setBusy(false) }
  }
  function choosePreset(id: string) {
    const preset = OPENAI_COMPATIBLE_PRESETS.find(item => item.id === id)
    setDraft(current => current && { ...current, preset: id, name: preset?.name ?? "", endpoint: preset?.baseUrl ?? "",
      protocol: preset?.protocol, apiKey: "", models: [], modelProtocols: undefined, textOnlyModels: [], catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice(""); setConfirm(null)
  }
  function changeEndpoint(endpoint: string) {
    setDraft(current => current && { ...current, endpoint, apiKey: "", models: [], modelProtocols: undefined, textOnlyModels: [], catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice("")
  }
  function changeKey(apiKey: string) {
    setDraft(current => current && { ...current, apiKey, catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice("")
  }
  async function testSelectedModel() {
    if (!draft || !model || busy) return
    const controller = new AbortController()
    testRequest.current = controller
    try {
      await apply(() => host.testModel(draft, model, controller.signal), "「" + model + "」已通过文本生成测试。")
    } finally { testRequest.current = null }
  }

  return <Drawer title={draft ? (draft.id ? "编辑提供方" : "添加提供方") : "模型提供方"} icon="settings" onClose={() => { if (!busy) onClose() }}>
    <div className="sw-panel-body">
      {draft ? <form className="sw-provider-form" onSubmit={event => {
        event.preventDefault()
        if (busy) return
        if (!draft.models.length) return
        void apply(() => host.saveProvider(draft), "模型目录验证通过，提供方已保存。", back)
      }}>
        <label className="sw-field">提供方预设<select autoFocus aria-label="提供方预设" disabled={busy} value={draft.preset}
          onChange={event => choosePreset(event.target.value)}>
          {OPENAI_COMPATIBLE_PRESETS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="custom">自定义兼容服务</option></select></label>
        <label className="sw-field">提供方名称<input required value={draft.name} disabled={busy} autoComplete="off"
          placeholder="例如 工作账号" onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
        <label className="sw-field">API 根地址<input type="url" required value={draft.endpoint} disabled={busy} readOnly={draft.preset !== "custom"}
          autoComplete="off" spellCheck={false} placeholder="https://example.com/v1" onChange={event => changeEndpoint(event.target.value)}/></label>
        <label className="sw-field">对话协议<select aria-label="对话协议" value={draft.protocol ?? ""} disabled={busy}
          onChange={event => {
            setDraft({ ...draft, protocol: OPENAI_PROTOCOLS.find(value => value === event.target.value) })
            setError(""); setNotice("")
          }}>
          <option value="">按服务地址自动选择</option><option value="responses">Responses</option>
          <option value="chat-completions">Chat Completions</option></select></label>
        {existing && existing.endpoint !== draft.endpoint.trim() && <small className="sw-help">
          更换地址后，使用「{existing.name}」的会话将连接到新地址。请填写该地址的密钥。</small>}
        <label className="sw-field">API Key<input type="password" value={draft.apiKey} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder={existing?.hasKey && existing.endpoint === draft.endpoint.trim() ? "已保存，留空沿用" : "输入此服务的密钥"}
          onChange={event => changeKey(event.target.value)}/></label>
        <small className="sw-help">密钥保存在此浏览器。获取模型或保存时会请求此服务的模型目录。</small>
        <ProviderModelPicker key={draft.catalogVersion} host={host} connection={draft}
          selected={draft.models} onSelect={models => {
            setDraft({ ...draft, models, modelProtocols: Object.fromEntries(Object.entries(draft.modelProtocols ?? {}).filter(([id]) => models.includes(id))), textOnlyModels: draft.textOnlyModels.filter(id => models.includes(id)) })
            setError(""); setNotice("")
          }} disabled={busy} canDiscover={canConnect}/>
        {model && <fieldset className="sw-picker" disabled={busy}><legend>模型选项</legend>
          <label className="sw-field">选择模型<select aria-label="选择模型" value={model}
            onChange={event => { setTarget(event.target.value); setError(""); setNotice("") }}>
            {draft.models.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
          <label className="sw-field">此模型的协议<select aria-label="此模型的协议" value={Object.hasOwn(draft.modelProtocols ?? {}, model) ? draft.modelProtocols![model] : ""}
            onChange={event => {
              const value = OPENAI_PROTOCOLS.find(item => item === event.target.value)
              const overrides = { ...draft.modelProtocols, ...(value && { [model]: value }) }
              if (!value) delete overrides[model]
              setDraft({ ...draft, modelProtocols: overrides })
              setNotice(""); setError("")
            }}>
            <option value="">跟随提供方</option><option value="responses">Responses</option>
            <option value="chat-completions">Chat Completions</option></select></label>
          <label><input type="checkbox" checked={draft.textOnlyModels.includes(model)} onChange={event =>
            setDraft({ ...draft, textOnlyModels: event.target.checked ? [...draft.textOnlyModels, model] : draft.textOnlyModels.filter(id => id !== model) })}/>
            仅文本（关闭工具）</label>
          <small className="sw-help">测试会发送一次独立的文本生成请求，可能产生费用。</small>
          <button type="button" className="sw-secondary" disabled={!canConnect || !!confirm} onClick={() => void testSelectedModel()}>测试文本生成</button>
        </fieldset>}
        {busy && testRequest.current && <button type="button" className="sw-link" onClick={() => testRequest.current?.abort()}>取消测试</button>}
        <div className="sw-provider-buttons"><button type="submit" className="sw-primary" disabled={busy || !!confirm || !draft.models.length}>
          <Icon name="check" size={16}/>{busy ? "正在处理…" : "验证目录并保存"}</button>
          <button type="button" className="sw-secondary" disabled={busy} onClick={back}>返回列表</button></div>
        {existing && (confirm ? <div className="sw-confirm">
          <p>{confirm === "remove" ? "删除「" + existing.name + "」及其密钥？固定使用它的会话需要重新选择提供方。"
            : "清除「" + existing.name + "」在此浏览器保存的密钥？"}</p>
          <button type="button" className="sw-secondary" disabled={busy} onClick={() => setConfirm(null)}>取消</button>
          <button type="button" className="sw-danger" disabled={busy} onClick={() => {
            if (confirm === "remove") void apply(() => host.removeProvider(existing.id), "提供方已删除。", back)
            else void apply(() => host.clearKey(existing.id), "密钥已清除。", () => { changeKey(""); setConfirm(null) })
          }}>{confirm === "remove" ? "确认删除" : "确认清除"}</button></div> :
          <div className="sw-provider-management">
            {existing.hasKey && <button type="button" className="sw-link" disabled={busy}
              onClick={() => setConfirm("clear")}>清除已保存的密钥</button>}
            <button type="button" className="sw-link" disabled={busy} onClick={() => setConfirm("remove")}>删除提供方</button>
          </div>)}
      </form> : <>
        <p className="sw-panel-intro">添加提供方后，可从对话输入框选择服务和模型。</p>
        {settings.providers.length > 0 && <label className="sw-field">默认模型<select aria-label="默认模型" disabled={busy}
          value={selected ? JSON.stringify([selected.providerId, selected.modelName]) : ""} onChange={event => {
            const [id, model] = JSON.parse(event.target.value) as [string, string]
            void apply(() => host.setDefaultModel(id, model), "默认模型已更新。")
          }}>
          {!selected && <option value="" disabled>当前使用本地演示</option>}
          {settings.providers.map(provider => <optgroup key={provider.id} label={provider.name}>
            {provider.models.map(model => <option key={model} value={JSON.stringify([provider.id, model])}>
              {provider.name} · {model}</option>)}
          </optgroup>)}
        </select></label>}
        <div className="sw-providers">{settings.providers.map(provider =>
          <button type="button" key={provider.id} className="sw-provider-card" disabled={busy} aria-label={"编辑 " + provider.name}
            onClick={() => edit(provider)}>
            <span><strong>{provider.name}</strong><small>{provider.endpoint}</small>
              <small>{provider.models.length} 个模型 · {provider.hasKey ? "已保存密钥" : "未设置密钥"}</small></span>
            <Icon name="pen" size={16}/>
          </button>)}</div>
        <button type="button" className="sw-primary" disabled={busy} onClick={() => edit()}><Icon name="plus" size={16}/>添加提供方</button>
      </>}
      {error && <p className="sw-error" role="alert">{error}</p>}
      {notice && <p className="sw-notice" role="status">{notice}</p>}
    </div>
  </Drawer>
}

export interface FileDraft {
  path: string; text: string; savedText: string; revision: string | null
  conflict?: "changed" | "missing"
}
const blankDraft: FileDraft = { path: "", text: "", savedText: "", revision: null }
interface FilesProps extends PanelProps {
  open: boolean
  docked: boolean
  workspace: WebWorkspace
  project?: Project
  mounts: ProjectWorkspace[]
  mount?: ProjectWorkspace
  onSelectMount: (id: string) => void
  drafts: Map<string, FileDraft>
  switching: boolean
  onOpenDirectory: () => Promise<void>
  onBrowserWorkspace: () => void
}
const isDirty = (draft: FileDraft | null) => draft && (draft.text !== draft.savedText || draft.conflict === "missing" ||
  (draft.revision === null && Boolean(draft.path)))

export function FilesPanel({ host, workspace, project, mounts, mount, onSelectMount, drafts, onClose, docked, open, switching, onOpenDirectory, onBrowserWorkspace }: FilesProps) {
  const [selection, select] = useState<WorkspaceEntry | null>(null)
  const [expanded, setExpanded] = useState(new Set<string>())
  const [treeVersion, setTreeVersion] = useState(0)
  const [fileHidden, setFileHidden] = useState(false)
  const [preview, setPreview] = useState(false)
  const [operation, setOperation] = useState<"mkdir" | "rename" | "move" | "copy" | "delete" | null>(null)
  const [target, setTarget] = useState("")
  const parentOf = (path: string) => path.split("/").slice(0, -1).join("/")
  const directory = selection?.kind === "directory" ? selection.path : parentOf(selection?.path ?? "")
  const [draft, setDraft] = useState<FileDraft | null>(() => drafts.get(workspace.id) ?? null)
  useEffect(() => {
    if (draft && isDirty(draft)) drafts.set(workspace.id, draft)
    else drafts.delete(workspace.id)
  }, [drafts, workspace.id, draft])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [readError, setReadError] = useState("")
  const scope = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const pathField = useRef<HTMLInputElement>(null)
  const physicalId = mount?.workspaceId ?? workspace.id
  const native = workspace.kind === "directory"
  const readonly = mount?.mode === "read-only"
  const refresh = useCallback(() => setTreeVersion(v => v + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    scope.current = controller
    return () => controller.abort()
  }, [workspace])
  const revision = draft?.revision
  const path = revision ? draft?.path : undefined
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let request = 0
    async function refreshEditor() {
      const current = ++request
      if (!path || !revision) { setReadError(""); return }
      const latest = await workspace.files.readText(path, controller.signal)
      if (controller.signal.aborted || current !== request) return
      setReadError(!latest.ok && latest.code !== 404 ? "无法读取当前文件的最新版本：" + latest.msg : "")
      setDraft(draft => {
        if (!draft || draft.path !== path || draft.revision !== revision) return draft
        if (!latest.ok) return latest.code === 404 && draft.conflict !== "missing" ? { ...draft, conflict: "missing" } : draft
        if (latest.data.revision === revision) return draft.conflict ? { ...draft, conflict: undefined } : draft
        if (draft.text === draft.savedText || draft.text === latest.data.text)
          return { path, ...latest.data, savedText: latest.data.text }
        if (draft.savedText === latest.data.text) return { ...draft, revision: latest.data.revision, conflict: undefined }
        return draft.conflict === "changed" ? draft : { ...draft, conflict: "changed" }
      })
    }
    function updateFiles() { void refresh(); void refreshEditor() }
    void refreshEditor()
    const unsubscribe = host.smith.events.subscribe(event => {
      if (event.type === "workspace_files_changed" && event.workspaceId === physicalId) void updateFiles()
    })
    window.addEventListener("focus", updateFiles)
    return () => { controller.abort(); unsubscribe(); window.removeEventListener("focus", updateFiles) }
  }, [open, host, workspace, physicalId, path, revision, refresh])
  function mayLeave() {
    return !isDirty(draft) || window.confirm("放弃尚未保存的文件修改？")
  }
  function choose(entry: WorkspaceEntry) {
    setOperation(null)
    if (entry.kind === "file") {
      if (draft?.revision && draft.path === entry.path) {
        select(entry)
        if (!fileHidden && !isDirty(draft)) setPreview(Boolean(previewType(entry.path)))
        setFileHidden(false)
      }
      else void openFile(entry.path)
      return
    }
    select(entry)
    setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(entry.path)) next.delete(entry.path)
      else next.add(entry.path)
      return next
    })
  }
  async function openFile(path: string) {
    if (busy || !mayLeave()) return
    select({ path, kind: "file" }); setDraft(null)
    setBusy(true); setError(""); setNotice("")
    const signal = scope.current!.signal
    const result = await workspace.files.readText(path, signal)
    if (signal.aborted) return
    setBusy(false)
    if (!result.ok) { setError(result.msg); return }
    setFileHidden(false); setDraft({ path, ...result.data, savedText: result.data.text }); setPreview(Boolean(previewType(path)))
  }
  async function connect(action: () => Promise<void>) {
    if (busy || switching) return
    setBusy(true); setError(""); setNotice("")
    try { await action() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  function revealParent(path: string) {
    const parts = path.split("/").slice(0, -1)
    if (parts.length) setExpanded(previous => new Set([...previous, ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))]))
  }
  async function startOperation(op: NonNullable<typeof operation>, parent = directory) {
    if (busy) return
    const path = selection?.path ?? ""
    let initial = op === "mkdir" ? (parent ? parent + "/" : "") : path
    if (op === "rename") initial = path.split("/").at(-1)!
    if (op === "copy" && selection) {
      const signal = scope.current!.signal
      setBusy(true)
      try {
        const siblings = await workspace.files.listDirectory(parentOf(path), signal)
        if (signal.aborted) return
        if (!siblings.ok) { setError(siblings.msg); return }
        const taken = new Set(siblings.data.map(item => item.path))
        const dot = path.lastIndexOf(".")
        const split = selection.kind === "file" && dot > path.lastIndexOf("/") + 1 ? dot : path.length
        let i = 1
        do { initial = path.slice(0, split) + " (" + i++ + ")" + path.slice(split) } while (taken.has(initial))
      } finally { if (!signal.aborted) setBusy(false) }
    }
    setOperation(op); setTarget(initial); setError(""); setNotice("")
  }

  async function perform() {
    if (!operation || busy || readonly) return
    const source = selection?.path ?? ""
    if (operation === "rename" && (!target || target.includes("/"))) { setError("请输入单个名称"); return }
    const destination = operation === "rename" ? [parentOf(source), target].filter(Boolean).join("/") : target
    const affected = (path: string) => path === source || path.startsWith(source + "/")
    if (operation === "delete" && draft && affected(draft.path) && !mayLeave()) return
    const action: FileAction = operation === "mkdir" ? { type: "mkdir", path: target }
      : operation === "delete" ? { type: "delete", path: source }
      : { type: operation === "rename" ? "move" : operation, path: source, destination }
    setBusy(true); setError(""); setNotice("")
    try {
      const result = await workspace.manage(action)
      if (!result.ok) { setError(result.msg); return }
      if (action.type === "move" || action.type === "delete") {
        const remap = (path: string) => destination + path.slice(source.length)
        setExpanded(prev => new Set([...prev].flatMap(path => !affected(path) ? [path] : action.type === "delete" ? [] : [remap(path)])))
        if (draft && affected(draft.path)) {
          if (action.type === "delete") setDraft(null)
          else {
            const path = remap(draft.path)
            if (draft.revision === null) setDraft({ ...draft, path })
            else {
              const latest = await workspace.files.readText(path, scope.current!.signal)
              if (latest.ok && latest.data.text === draft.savedText) setDraft({ ...draft, path, revision: latest.data.revision })
              else setDraft({ ...draft, path, conflict: latest.ok ? "changed" : "missing" })
            }
          }
        }
        select(action.type === "move" && selection ? { ...selection, path: destination } : null)
      }
      if (action.type !== "delete") revealParent(destination)
      setOperation(null); setNotice("操作已完成。")
    } finally { setBusy(false); refresh() }
  }
  function download() {
    if (!draft) return
    try {
      const url = URL.createObjectURL(new Blob([draft.text], { type: "application/octet-stream" }))
      const link = document.createElement("a")
      try {
        link.href = url
        link.download = draft.path.slice(draft.path.lastIndexOf("/") + 1) || "草稿.txt"
        document.body.appendChild(link)
        link.click()
      } finally {
        link.remove()
        // Allow the browser's download task to acquire the URL before freeing it.
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch { setError("浏览器未能开始下载，请重试。") }
  }
  function previewInWindow(path: string, snapshot?: string) {
    setError("")
    try {
      const opened = openPreviewWindow(path, async signal => {
        if (snapshot !== undefined) return snapshot
        if (draft && draft.path === path && draft.revision !== null && isDirty(draft)) return draft.text
        const file = await workspace.files.readText(path, signal)
        if (!file.ok) throw new Error(file.msg)
        return file.data.text
      })
      if (!opened) setError("预览窗口被拦截，请允许此站点打开弹窗后重试。")
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }
  function newFile(parent: string) {
    if (!mayLeave()) return
    setOperation(null); setFileHidden(false); setPreview(false); setNotice(""); setError("")
    setDraft({ ...blankDraft, path: parent ? parent + "/" : "" })
    requestAnimationFrame(() => pathField.current?.focus())
  }
  function actionButton(label: string, icon: IconName, action: () => void) {
    return <button type="button" className={"sw-tree-tool tool-" + icon} aria-label={label} title={label}
      disabled={busy} onClick={action}><Icon name={icon} size={15}/></button>
  }
  const tools = !readonly && <div className="sw-tree-tools" role="group" aria-label="工作区操作">
    {actionButton("导入文本", "clip", () => input.current?.click())}
    {actionButton("新建文件", "file", () => newFile(""))}
    {actionButton("新建目录", "folder", () => void startOperation("mkdir", ""))}
  </div>
  const rowTools = selection && !readonly && <div className="sw-tree-tools" role="group" aria-label={selection.path + " 的操作"}>
    {selection.kind === "directory" && <>
      {actionButton("在此目录新建文件", "file", () => newFile(selection.path))}
      {actionButton("在此目录新建目录", "folder", () => void startOperation("mkdir", selection.path))}
    </>}
    {actionButton("重命名", "pen", () => void startOperation("rename"))}
    {actionButton("复制", "copy", () => void startOperation("copy"))}
    {actionButton("移动", "move", () => void startOperation("move"))}
    {actionButton("删除", "trash", () => void startOperation("delete"))}
  </div>
  const fileOpen = Boolean(draft && !fileHidden)
  const feedback = <>
    {(error || readError) && <p className="sw-error" role="alert">{error || readError}</p>}
    {notice && !draft?.conflict && <p className="sw-notice" role="status">{notice}</p>}
  </>
  function closeFile() {
    setFileHidden(true)
    requestAnimationFrame(() => {
      const tree = document.getElementById("workspace-files")
      const trigger = tree?.querySelector<HTMLElement>('.sw-tree-label[aria-pressed="true"]') ?? tree
      trigger?.focus()
    })
  }
  const location = native ? !workspace.connected ? "本地文件夹 · 待连接" : readonly ? "本地文件夹 · 只读" : "本地文件夹 · 保存后直接写入此目录" : "文件保存在此浏览器"
  const sourceBar = <div className="sw-workspace-source">
    {(project || mounts.length > 1) && mount ? <select aria-label="项目目录" title={mount.label + " · " + location} value={mount.id} disabled={busy || switching}
      onChange={event => onSelectMount(event.target.value)}>{mounts.map(item => <option key={item.id} value={item.id}>
        {item.label}{mounts.some(other => other.id !== item.id && other.label === item.label) ? " · " + item.id.slice(-8) : ""}
        {item.id === mounts[0].id ? " · 主目录" : ""} · {item.mode === "read-only" ? "只读" : "可读写"}
      </option>)}</select> : <span title={workspace.name + " · " + location}>{workspace.name}</span>}
    {!project && host.canPickWorkspace && <button type="button" disabled={busy || switching} aria-label="打开本地文件夹"
      title="打开本地文件夹并新建对话" onClick={() => void connect(onOpenDirectory)}><Icon name="folder" size={13}/>打开目录</button>}
    {native && <button type="button" disabled={busy || switching} aria-label="重新连接文件夹" title="重新连接文件夹"
      onClick={() => void connect(async () => {
        const result = await workspace.requestAccess()
        if (!result.ok) throw new Error(result.msg)
        setNotice("已连接文件夹。"); refresh()
      })}><Icon name="refresh" size={14}/>{!workspace.connected && "重新连接"}</button>}
    {native && !project && <button type="button" disabled={busy || switching} aria-label="返回独立对话" title="返回独立对话"
      onClick={onBrowserWorkspace}><Icon name="browser" size={14}/></button>}
    {fileHidden && draft && isDirty(draft) && actionButton("继续编辑草稿", "pen", () => setFileHidden(false))}
  </div>
  return <><Drawer title="工作区文件" id="workspace-files" icon="folder" docked={docked} open={open && (docked || !fileOpen)} onClose={onClose} actions={tools} subheader={sourceBar}>
    <div className="sw-panel-body">
        <input hidden disabled={readonly} aria-label="选择文本文件" ref={input} type="file" onChange={async event => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (!file || !mayLeave()) return
          if (file.size > MAX_WORKSPACE_BYTES) { setError("请选择 1 MiB 以内的文本文件。"); return }
          setError(""); setNotice(""); setBusy(true)
          try {
            const body = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
            if (body.includes("\0")) throw new Error()
            setFileHidden(false); setPreview(false); setDraft({ ...blankDraft, path: directory ? directory + "/" + file.name : file.name, text: body })
          } catch { setError("无法读取文件，请选择 UTF-8 文本。") }
          finally { setBusy(false) }
        }}/>

      <div className="sw-file-list" aria-label="文件列表">
        {open && <FileTree workspace={workspace} selected={selection?.path ?? ""} expanded={expanded} update={treeVersion} busy={busy} actions={rowTools} onPick={choose} onPreview={previewInWindow}/>}
      </div>
      {operation && <form className="sw-confirm" onSubmit={e => { e.preventDefault(); void perform() }}>
        {operation === "delete" ? <p>确定删除「{selection?.path}」{selection?.kind === "directory" ? "及其全部内容" : ""}？</p>
          : <label className="sw-field">{operation === "rename" ? "新名称" : "目标路径（相对于工作区）"}<input autoFocus required value={target} disabled={busy} onChange={e => setTarget(e.target.value)}/></label>}
        <button className="sw-secondary" disabled={busy} type="submit">{operation === "delete" ? "确认删除" : "确定"}</button>
        <button className="sw-secondary" disabled={busy} type="button" onClick={() => setOperation(null)}>取消</button>
      </form>}
      {(docked || !fileOpen) && feedback}
    </div>
  </Drawer>
  {draft && fileOpen && <Drawer title={draft.path.split("/").at(-1) || "新建文件"} id="workspace-preview" icon="file"
    actions={actionButton("在新窗口预览", "diagonal", () => previewInWindow(draft.path, draft.text))}
    docked={docked} open={open} onClose={closeFile} closeLabel={docked ? "关闭文件预览" : "返回文件树"}>
    <div className="sw-panel-body">
      <form className="sw-file-editor" onSubmit={async event => {
        event.preventDefault()
        if (busy || readonly || draft.conflict) return
        setBusy(true); setError(""); setNotice("")
        const signal = scope.current!.signal
        const result = await workspace.files.writeText(draft.path, draft.text, draft.revision, signal)
        if (signal.aborted) return
        setBusy(false)
        if (!result.ok) {
          if (result.code === 409) setDraft({ ...draft, conflict: "changed" })
          else setError(result.msg)
          await refresh(); return
        }
        revealParent(draft.path)
        select({ path: draft.path, kind: "file" }); setOperation(null)
        setDraft({ ...draft, revision: result.data.revision, savedText: draft.text })
        setNotice("文件已保存。"); await refresh()
      }}>
        <label className="sw-field">文件路径<input required ref={pathField} disabled={busy || readonly || draft.revision !== null} value={draft.path}
          onChange={event => setDraft({ ...draft, path: event.target.value, conflict: undefined })} placeholder="docs/notes.md" spellCheck={false}/></label>
        {previewType(draft.path) && <button className="sw-secondary" type="button" onClick={() => setPreview(p => !p)}>{preview ? "查看源码" : "预览"}</button>}
        {preview && previewType(draft.path) ? <FilePreview path={draft.path} text={draft.text}/>
          : <label className="sw-field">文件内容<textarea rows={10} disabled={busy} readOnly={readonly} value={draft.text} spellCheck={false}
          onChange={event => { setNotice(""); setDraft({ ...draft, text: event.target.value }) }}/></label>}
        <div className="sw-actions sw-file-actions">
          <button type="submit" className="sw-primary" disabled={busy || readonly || Boolean(draft.conflict)}><Icon name="check" size={16}/>保存文件</button>
          <button type="button" className="sw-secondary" disabled={busy}
            title="下载编辑器中的当前内容，包含尚未保存的修改" onClick={download}><Icon name="download" size={16}/>下载到本机</button>
        </div>
        {draft.conflict && <div className="sw-confirm">
          <p role="status">{draft.conflict === "missing" ? "原文件已移除。编辑器保留了当前内容。" :
            "文件已在别处更改或存在同名文件。编辑器保留了当前内容。"}</p>
          {!readonly && <button type="button" className="sw-secondary" disabled={busy} onClick={() => {
            setDraft({ ...blankDraft, path: draft.path, text: draft.text })
            setNotice("选择保存路径后，点「保存文件」创建新文件。")
            setError("")
            requestAnimationFrame(() => { pathField.current?.focus(); pathField.current?.select() })
          }}>另存为新文件</button>}
          {draft.conflict === "changed" && <button type="button" className="sw-secondary" disabled={busy}
            onClick={() => void openFile(draft.path)}>读取最新版本</button>}
        </div>}
      </form>
      {!docked && feedback}
    </div>
  </Drawer>}</>
}
