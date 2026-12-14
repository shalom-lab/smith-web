import { useEffect, useRef, useState, type MouseEvent } from "react"
import type { Project, ProjectWorkspace, WorkspaceEntry } from "smith-agent-harness"
import type { WebHost } from "./host"
import type { WebWorkspace } from "./workspaces"
import { useColumnVisible, useRevealColumn } from "./ColumnLayout"
import { Drawer } from "./Panels"
import { Icon, type IconName } from "./Icons"
import { PopupMenu, SidebarRow, useContextMenu, type MenuPoint } from "./SidebarRow"
import { FileTree, TreeEntryInput } from "./FileTree"
import { FilePreview, previewType } from "./Preview"
import { openPreviewWindow } from "./preview-window"
import { downloadBlob, downloadEntries } from "./file-download"
import { basename, dirty, inside, join, parentOf, reconcile, useFileTabs, type FileTab, type FileTabs } from "./file-tabs"
import { unwrap } from "./useChat"

interface FilesProps {
  host: WebHost; workspace: WebWorkspace; project?: Project; defaultId?: string | null; mount?: ProjectWorkspace; mounts: ProjectWorkspace[]
  tabCache: Map<string, FileTabs>; open: boolean; docked: boolean; switching: boolean
  onClose(): void; onSelectMount(id: string): void; onBrowserWorkspace(): void; onOpenDirectory(): Promise<void>
}
type Menu = { point: MenuPoint } & ({ kind: "tabs"; path: string } | { kind: "tree"; rows: WorkspaceEntry[]; parent: string })
type Operation = { kind: "file" | "mkdir" | "rename" | "move" | "copy" | "delete" | "saveAs"; rows: WorkspaceEntry[]; parent: string; batch?: boolean; tab?: FileTab }
function topEntries(rows: WorkspaceEntry[]) {
  const folders = new Set(rows.filter(r => r.kind === "directory").map(r => r.path))
  return rows.filter(r => {
    for (let p = parentOf(r.path); p; p = parentOf(p)) if (folders.has(p)) return false
    return true
  })
}
export function FilesPanel({ host, workspace, project, defaultId, mounts, mount, onSelectMount, tabCache, onClose, docked, open, switching, onOpenDirectory, onBrowserWorkspace }: FilesProps) {
  const revealColumn = useRevealColumn()
  const filesVisible = useColumnVisible("files")
  const tabs = useFileTabs(tabCache, workspace.id)
  const { tab } = tabs
  const [selection, select] = useState<WorkspaceEntry[]>([])
  const [selecting, setSelecting] = useState(false)
  const anchor = useRef("")
  const [expanded, setExpanded] = useState(new Set<string>())
  const [treeVersion, setTreeVersion] = useState(0)
  const refresh = () => setTreeVersion(v => v + 1)
  const [menu, setMenu] = useState<Menu>()
  const [operation, setOperation] = useState<Operation>()
  const [discard, setDiscard] = useState<{ paths: string[]; proceed(): void }>()
  const [target, setTarget] = useState("")
  const [fileHidden, setFileHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const [error, setError] = useState("")
  const [readError, setReadError] = useState("")
  const [notice, setNotice] = useState("")
  const [copyResult, setCopyResult] = useState<{ path: string; error?: string }>()
  useEffect(() => {
    if (!copyResult || copyResult.error) return
    const timer = setTimeout(() => setCopyResult(undefined), 1800)
    return () => clearTimeout(timer)
  }, [copyResult])
  const input = useRef<HTMLInputElement>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const uploadParent = useRef("")
  const scope = useRef(new AbortController())
  useEffect(() => { scope.current = new AbortController(); return () => scope.current.abort() }, [])
  const readonly = mount?.mode === "read-only"
  const native = workspace.kind === "directory"
  const physicalId = mount?.workspaceId ?? workspace.id
  const path = tab?.path
  useEffect(() => {
    if (open && !fileHidden) tabList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [open, fileHidden, path])
  const revision = tab?.revision
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let ticket = 0
    async function inspect() {
      const current = ++ticket
      setReadError("")
      if (!path || !revision) return
      const result = await workspace.files.readText(path, controller.signal)
      if (controller.signal.aborted || current !== ticket) return
      if (!result.ok && result.code !== 404) { setReadError(result.msg); return }
      tabs.update(path, t => t.revision === revision ? reconcile(t, result) : t)
    }
    function changed() { refresh(); void inspect() }
    void inspect()
    const unsubscribe = host.smith.events.subscribe(e => { if (e.type === "workspace_files_changed" && e.workspaceId === physicalId) changed() })
    window.addEventListener("focus", changed)
    return () => { controller.abort(); unsubscribe(); window.removeEventListener("focus", changed) }
  }, [open, workspace, host, physicalId, path, revision])
  async function run(work: () => Promise<void>) {
    if (working.current) return
    working.current = true; setBusy(true); setError(""); setNotice("")
    try { await work() } catch (err) { if (!scope.current.signal.aborted) setError(err instanceof Error ? err.message : String(err)) }
    finally { working.current = false; setBusy(false) }
  }
  function reveal(path: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      for (let p = parentOf(path); p; p = parentOf(p)) next.add(p)
      return next
    })
  }
  function activate(path: string) {
    tabs.activate(path); setFileHidden(false); revealColumn("preview"); select([{ path, kind: "file" }]); anchor.current = path
  }
  function pick(entry: WorkspaceEntry, event: MouseEvent<HTMLButtonElement>) {
    if (busy) return
    setOperation(undefined); setError(""); setNotice("")
    if (event.shiftKey && anchor.current) {
      const buttons = Array.from(event.currentTarget.closest(".sw-file-list")!.querySelectorAll<HTMLButtonElement>("[data-path]"))
      const start = buttons.findIndex(b => b.dataset.path === anchor.current)
      const end = buttons.indexOf(event.currentTarget)
      if (start >= 0 && end >= 0) {
        select(buttons.slice(Math.min(start, end), Math.max(start, end) + 1).map(b => ({ path: b.dataset.path!, kind: b.dataset.kind as WorkspaceEntry["kind"] })))
        return
      }
    }
    anchor.current = entry.path
    if (selecting || event.ctrlKey || event.metaKey || event.shiftKey) {
      select(prev => prev.some(r => r.path === entry.path) ? prev.filter(r => r.path !== entry.path) : [...prev, entry])
      return
    }
    select([entry])
    if (entry.kind === "directory") {
      setExpanded(prev => { const next = new Set(prev); if (!next.delete(entry.path)) next.add(entry.path); return next })
    } else if (tabs.items.some(t => t.path === entry.path)) activate(entry.path)
    else void run(async () => {
      const file = unwrap(await workspace.files.readText(entry.path, scope.current.signal))
      tabs.open({ path: entry.path, ...file, savedText: file.text, editing: false }); setFileHidden(false); revealColumn("preview")
    })
  }
  function treeMenu(entry: WorkspaceEntry | undefined, point: MenuPoint) {
    if (busy) return
    const rows = entry ? selection.some(r => r.path === entry.path) ? selection : [entry] : []
    select(rows)
    if (rows.length <= 1) anchor.current = entry?.path ?? ""
    setOperation(undefined)
    const parent = entry?.kind === "directory" ? entry.path : parentOf(entry?.path ?? "")
    setMenu({ kind: "tree", rows, parent, point })
  }
  const rootMenu = useContextMenu<HTMLDivElement>((_, point) => treeMenu(undefined, point))
  function preview(path: string) {
    if (!openPreviewWindow(path, async signal => {
      const current = tabs.items.find(t => t.path === path)
      if (current && dirty(current)) return current.text
      return unwrap(await workspace.files.readText(path, signal)).text
    })) setError("预览窗口被拦截，请允许此站点打开弹窗后重试。")
  }
  async function copyText(t: FileTab) {
    setCopyResult(undefined)
    try {
      await navigator.clipboard.writeText(t.text)
      if (!scope.current.signal.aborted) setCopyResult({ path: t.path })
    } catch {
      if (!scope.current.signal.aborted) setCopyResult({ path: t.path, error: "复制失败，请允许剪贴板访问，或在编辑模式中手动复制。" })
    }
  }
  function confirmDiscard(items: FileTab[], proceed: () => void) {
    const paths = items.filter(dirty).map(t => t.path)
    if (paths.length) setDiscard({ paths, proceed })
    else proceed()
  }
  function closeTabs(paths: string[]) {
    if (working.current) return
    const closing = new Set(paths)
    confirmDiscard(tabs.items.filter(t => closing.has(t.path)), () => tabs.close(closing))
  }
  async function begin(kind: Operation["kind"], rows: WorkspaceEntry[], parent: string, sourceTab?: FileTab) {
    const source = rows[0]?.path ?? ""
    let value = kind === "rename" ? basename(source) : kind === "saveAs" ? sourceTab!.path : ""
    if (kind === "copy" && rows.length === 1) {
      const siblings = unwrap(await workspace.files.listDirectory(parentOf(source), scope.current.signal))
      const taken = new Set(siblings.map(r => r.path))
      const dot = source.lastIndexOf(".")
      const split = rows[0].kind === "file" && dot > source.lastIndexOf("/") + 1 ? dot : source.length
      let i = 1
      do { value = source.slice(0, split) + " (" + i++ + ")" + source.slice(split) } while (taken.has(value))
    }
    if (kind === "move" && rows.length === 1) value = source
    setOperation({ kind, rows: topEntries(rows), parent, batch: rows.length > 1, tab: sourceTab }); setTarget(value)
    if ((kind === "file" || kind === "mkdir") && parent) setExpanded(prev => new Set([...prev, parent]))
    if (kind === "saveAs") setFileHidden(true)
  }
  function submitOperation(op: Operation) {
    if (working.current) return
    const proceed = () => void run(() => perform(op))
    if (op.kind === "delete") confirmDiscard(tabs.items.filter(t => op.rows.some(r => inside(t.path, r.path))), proceed)
    else proceed()
  }
  async function perform(op: Operation) {
    if (readonly) return
    const signal = scope.current.signal
    if (op.kind === "file" || op.kind === "mkdir" || op.kind === "saveAs") {
      const dest = op.kind === "saveAs" ? target : join(op.parent, target)
      if (op.kind !== "mkdir" && dest !== op.tab?.path && tabs.items.some(t => t.path === dest))
        throw new Error("目标文件已在标签页中打开，请先处理该标签页")
      if (op.kind === "mkdir") unwrap(await workspace.manage({ type: "mkdir", path: dest }))
      else {
        const text = op.tab?.text ?? ""
        const result = unwrap(await workspace.files.writeText(dest, text, null, signal))
        if (op.tab && dest !== op.tab.path) tabs.close(new Set([op.tab.path]))
        tabs.open({ path: dest, revision: result.revision, savedText: text, text, editing: true })
        select([{ kind: "file", path: dest }]); anchor.current = dest; setFileHidden(false); revealColumn("preview")
      }
      reveal(dest)
    } else {
      if (op.kind === "rename" && target === basename(op.rows[0].path)) { setOperation(undefined); return }
      if (op.kind === "rename" && (!target || target.includes("/"))) throw new Error("请输入单个名称")
      const pending = [...op.rows]
      const batch = op.batch
      const completed: WorkspaceEntry[] = []
      for (const entry of op.rows) {
        const source = entry.path
        const dest = op.kind === "rename" ? join(parentOf(source), target) : batch ? join(target, basename(source)) : target
        const type = op.kind === "rename" ? "move" : op.kind
        if (type === "move" && tabs.items.some(t => inside(t.path, dest) && !inside(t.path, source))) {
          select(pending)
          if (op.kind !== "rename") setOperation(undefined)
          throw new Error("目标位置已有打开的标签页，请先处理：" + dest)
        }
        const result = await workspace.manage(type === "delete" ? { type, path: source } : { type, path: source, destination: dest })
        if (!result.ok) {
          select(pending)
          if (pending.length !== op.rows.length) setOperation(undefined)
          throw new Error(source + "：" + result.msg)
        }
        pending.shift()
        if (type === "delete") tabs.close(new Set(tabs.items.filter(t => inside(t.path, source)).map(t => t.path)))
        if (type === "move") {
          tabs.move(source, dest)
          for (const moved of tabs.items.filter(t => inside(t.path, source))) {
            const path = dest + moved.path.slice(source.length)
            const latest = await workspace.files.readText(path, signal)
            tabs.update(path, t => reconcile(t, latest))
          }
        }
        if (type === "move" || type === "delete") setExpanded(prev => new Set([...prev].flatMap(p => !inside(p, source) ? [p] : type === "delete" ? [] : [dest + p.slice(source.length)])))
        if (type !== "delete") { reveal(dest); completed.push({ ...entry, path: dest }) }
      }
      select(op.kind === "copy" ? op.rows : completed)
    }
    setOperation(undefined); refresh()
  }
  async function save(t: FileTab) {
    if (readonly || t.conflict) return
    const result = await workspace.files.writeText(t.path, t.text, t.revision, scope.current.signal)
    if (!result.ok) {
      if (result.code === 409) tabs.update(t.path, v => ({ ...v, conflict: "changed" }))
      throw new Error(result.msg)
    }
    tabs.update(t.path, v => ({ ...v, savedText: t.text, revision: result.data.revision, conflict: undefined }))
    setNotice("文件已保存。"); refresh()
  }
  function icon(label: string, name: IconName, act: (e: MouseEvent<HTMLButtonElement>) => void) {
    return <button type="button" className="sw-tree-tool" disabled={busy} aria-label={label} title={label} onClick={act}><Icon name={name} size={16}/></button>
  }
  function menuButton(label: string, action: () => void) {
    return <button onClick={() => { setMenu(undefined); setError(""); setNotice(""); action() }}>{label}</button>
  }
  const fileOpen = Boolean(tab && !fileHidden)
  const panelError = (!operation ? error : "") || (!fileOpen ? readError : "")
  const feedback = <>{panelError && <p className="sw-error" role="alert">{panelError}</p>}
    {notice && <p className="sw-notice" role="status">{notice}</p>}</>

  const location = native ? !workspace.connected ? "本地文件夹 · 待连接" : readonly ? "本地文件夹 · 只读" : "本地文件夹 · 保存后直接写入此目录" : "文件保存在此浏览器"
  const sourceBar = <div className="sw-workspace-source">
    {(project || mounts.length > 1) && mount ? <select aria-label="项目目录" title={mount.label + " · " + (mount.mode === "read-only" ? "只读" : "可读写") + " · " + location} value={mount.id} disabled={busy || switching}
      onChange={event => onSelectMount(event.target.value)}>{mounts.map(item => <option key={item.id} value={item.id}>
        {item.label}{mounts.some(other => other.id !== item.id && other.label === item.label) ? " · " + item.id.slice(-8) : ""}
        {item.id === defaultId ? " · 默认目录" : ""} · {item.mode === "read-only" ? "只读" : "可读写"}
      </option>)}</select> : <span title={workspace.name + " · " + location}>{workspace.name}</span>}
    {!project && host.canPickWorkspace && <button type="button" disabled={busy || switching} aria-label="打开本地文件夹"
      title="打开本地文件夹并新建对话" onClick={() => void run(onOpenDirectory)}><Icon name="folder" size={14}/></button>}
    {native && <button type="button" disabled={busy || switching} aria-label="重新连接文件夹" title={workspace.connected ? "重新连接文件夹" : "文件夹待连接，点击重新授权"}
      onClick={() => void run(async () => {
        const result = await workspace.requestAccess()
        if (!result.ok) throw new Error(result.msg)
        setNotice("已连接文件夹。"); refresh()
      })}><Icon name="refresh" size={14}/>{!workspace.connected && <span className="sw-visually-hidden">重新连接</span>}</button>}
    {native && !project && <button type="button" disabled={busy || switching} aria-label="返回独立对话" title="返回独立对话"
      onClick={onBrowserWorkspace}><Icon name="browser" size={14}/></button>}
  </div>
  const tabBar = <div ref={tabList} className="sw-tabs" role="tablist" aria-label="打开的文件" onKeyDown={e => {
    if (busy || !(e.target instanceof HTMLElement) || e.target.getAttribute("role") !== "tab") return
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const index = buttons.indexOf(e.target as HTMLButtonElement)
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    if (!step && e.key !== "Home" && e.key !== "End") return
    e.preventDefault()
    const next = buttons[e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + step + buttons.length) % buttons.length]
    next.focus(); activate(next.title)
  }}>{tabs.items.map(t =>
    <div key={t.path} className={"sw-tab" + (t.path === path ? " active" : "")}>
      <SidebarRow type="button" role="tab" tabIndex={t.path === path ? 0 : -1} aria-selected={t.path === path} aria-label={"标签页 " + t.path} title={t.path}
        disabled={busy} openMenu={(_, point) => { if (!working.current) setMenu({ kind: "tabs", path: t.path, point }) }} onClick={() => activate(t.path)}>
        <Icon name="file" size={14}/><span>{basename(t.path)}</span>{dirty(t) && <i aria-label="未保存"/>}
      </SidebarRow>
      {icon("关闭 " + t.path, "x", () => closeTabs([t.path]))}
    </div>)}</div>
  const single = menu && menu.kind !== "tabs" && menu.rows.length === 1 ? menu.rows[0] : undefined
  const listed = menu && menu.kind !== "tabs" ? menu.rows : []
  const count = listed.length > 1 ? " " + listed.length + " 项" : ""
  const op = (kind: Operation["kind"]) => { if (menu && menu.kind !== "tabs") void run(() => begin(kind, menu.rows, menu.parent)) }
  const entryOperation = operation && ["file", "mkdir", "rename"].includes(operation.kind) ? operation : undefined
  const operationTitle = operation?.kind === "copy" ? "复制" : operation?.kind === "move" ? "移动" : operation?.kind === "saveAs" ? "另存为" : "删除"
  const form = entryOperation ? <TreeEntryInput key={entryOperation.kind + entryOperation.parent + (entryOperation.rows[0]?.path ?? "")}
    kind={entryOperation.kind === "mkdir" ? "directory" : entryOperation.rows[0]?.kind ?? "file"}
    rename={entryOperation.kind === "rename"} value={target} busy={busy} error={error}
    change={name => { setTarget(name); setError("") }}
    cancel={() => { setOperation(undefined); setError("") }} save={() => submitOperation(entryOperation)}/>
    : operation && <form className="sw-confirm sw-file-operation" aria-label={operationTitle}
      onKeyDown={e => {
        if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); setOperation(undefined); setError("") }
        if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault()
      }}
      onSubmit={e => { e.preventDefault(); submitOperation(operation) }}>
      <div className="sw-operation-heading"><Icon name={operation.kind === "delete" ? "trash" : operation.kind === "copy" ? "copy" : "move"} size={16}/>
        <strong>{operationTitle}{operation.rows.length > 1 ? " " + operation.rows.length + " 项" : ""}</strong>
        <button type="button" className="sw-tree-tool" aria-label="取消操作" title="取消（Esc）" disabled={busy}
          onClick={() => { setOperation(undefined); setError("") }}><Icon name="x" size={14}/></button></div>
      <p className="sw-operation-source" title={operation.tab?.path ?? operation.rows.map(r => r.path).join("\n")}>
        {operation.tab?.path ?? (operation.rows.length === 1 ? operation.rows[0].path : operation.rows.map(r => basename(r.path)).join("、"))}</p>
      {operation.kind === "delete" ? <p className="sw-operation-note">删除后无法恢复{operation.rows.some(r => r.kind === "directory") ? "，包含目录内的文件" : ""}。</p>
        : <label className="sw-operation-target">{operation.batch ? "目标目录" : "目标路径"}
          <input autoFocus required={!operation.batch} value={target} disabled={busy} aria-invalid={Boolean(error)}
            placeholder={operation.batch ? "留空为根目录" : "相对于工作区的路径"}
            onChange={e => { setTarget(e.target.value); setError("") }}/></label>}
      {error && <small className="sw-operation-error" role="alert">{error}</small>}
      <div className="sw-operation-actions"><button type="button" className="sw-secondary" disabled={busy}
        onClick={() => { setOperation(undefined); setError("") }}>取消</button>
        <button type="submit" className={operation.kind === "delete" ? "sw-danger" : "sw-primary"} disabled={busy}>
          {busy ? "处理中…" : operation.kind === "delete" ? "确认删除" : "确定"}</button></div>
    </form>
  const inline = operation && ["file", "mkdir", "rename"].includes(operation.kind) ? { form,
    parent: operation.kind === "rename" ? parentOf(operation.rows[0].path) : operation.parent,
    path: operation.kind === "rename" ? operation.rows[0].path : undefined } : undefined
  return <><Drawer title="工作区文件" id="workspace-files" icon="folder" docked={docked} open={open && (docked || !fileOpen)} onClose={onClose} actions={sourceBar}>
    <div className="sw-panel-body">
      <input type="file" hidden multiple ref={input} aria-label="选择上传文件" onChange={e => {
        const files = Array.from(e.target.files ?? []); e.target.value = ""
        if (!files.length || readonly) return
        const parent = uploadParent.current
        void run(async () => {
          let successes = 0
          const errors: string[] = []
          for (const file of files) {
            scope.current.signal.throwIfAborted()
            const result = await workspace.manage({ type: "upload", path: join(parent, file.name), file })
            if (result.ok) successes++
            else errors.push(file.name + "：" + result.msg)
          }
          reveal(join(parent, files[0].name)); refresh(); setNotice("已上传 " + successes + " 个文件")
          if (errors.length) throw new Error(errors.join("；"))
        })
      }}/>
      {!readonly && workspace.connected && !operation && <div className="file-quick-actions">
        <button disabled={busy} onClick={() => void run(() => begin("file", [], ""))}><Icon name="plus" size={14}/>新建</button>
        <button disabled={busy} onClick={() => { uploadParent.current = ""; input.current?.click() }}>上传</button>
      </div>}
      {!inline && form}

      <div className="sw-file-list" role="group" aria-label="文件列表" tabIndex={0} {...rootMenu}>
        {open && <FileTree inline={inline} workspace={workspace} selected={new Set(selection.map(r => r.path))} expanded={expanded} update={treeVersion} busy={busy} onPick={pick} onMenu={treeMenu}/>}
      </div>
      {(docked || !fileOpen) && feedback}
    </div>
  </Drawer>
  {fileOpen && tab && <Drawer title="文件预览" tabs={tabBar} id="workspace-preview" icon="file" docked={docked} open={open}
    closeLabel="返回文件树" onClose={() => setFileHidden(true)}
    >
    {tabs.items.map(t => <div className="sw-panel-body sw-editor-page" key={t.path} hidden={t.path !== path} role="tabpanel" aria-label={t.path}>
      <form className="sw-file-editor" onSubmit={e => { e.preventDefault(); void run(() => save(t)) }}>
        <div className="sw-renderer-toolbar" role="toolbar" aria-label="文件工具栏">
          {dirty(t) && !readonly && <div className="sw-renderer-actions">
            <button type="submit" aria-label="保存文件" title="保存文件" disabled={busy || Boolean(t.conflict)}><Icon name="save" size={16}/></button>
            <button type="button" aria-label="放弃修改" title="放弃修改" disabled={busy} onClick={() => {
              confirmDiscard([t], () => void run(async () => {
                const result = await workspace.files.readText(t.path, scope.current.signal)
                if (!result.ok && result.code === 404) { tabs.close(new Set([t.path])); return }
                const latest = unwrap(result); tabs.open({ ...t, ...latest, savedText: latest.text, conflict: undefined })
              }))
            }}><Icon name="refresh" size={16}/></button>
          </div>}
          <div className="sw-renderer-tools">
            <div className="sw-renderer-exports" role="group" aria-label="复制与下载">
              <button type="button" aria-label="复制文本" title={copyResult?.path === t.path ? copyResult.error ?? "已复制" : "复制文件文本（含未保存修改）"} disabled={busy}
                onClick={() => void copyText(t)}><Icon name={copyResult?.path === t.path && !copyResult.error ? "check" : "copy"} size={16}/></button>
              <button type="button" aria-label="下载文件" title={dirty(t) ? "下载当前草稿" : "下载文件"} disabled={busy}
                onClick={() => downloadBlob(new Blob([t.text], { type: "text/plain;charset=utf-8" }), basename(t.path))}><Icon name="download" size={16}/></button>
              <span className="sw-visually-hidden" role="status">{copyResult?.path === t.path && !copyResult.error ? "文本已复制" : ""}</span>
            </div>
            {previewType(t.path) && <div className="sw-renderer-modes" role="group" aria-label="预览与编辑">
              <button type="button" aria-label="预览" title="预览" aria-pressed={!t.editing} disabled={busy}
                onClick={() => tabs.update(t.path, v => ({ ...v, editing: false }))}><Icon name="eye" size={16}/></button>
              <button type="button" aria-label={readonly ? "查看源码" : "编辑"} title={readonly ? "查看源码（只读）" : "编辑源码"} aria-pressed={t.editing} disabled={busy}
                onClick={() => tabs.update(t.path, v => ({ ...v, editing: true }))}><Icon name="code" size={16}/></button>
            </div>}
          </div>
        </div>
        {(readError || copyResult?.path === t.path && copyResult.error) &&
          <p className="sw-error sw-editor-error" role="alert">{readError || copyResult?.error}</p>}
        {t.editing || !previewType(t.path) ? <textarea aria-label="文件内容" value={t.text} disabled={busy} readOnly={readonly} spellCheck={false}
          onChange={e => { const text = e.target.value; tabs.update(t.path, v => ({ ...v, text })); setNotice(""); setCopyResult(undefined) }}/> : <FilePreview path={t.path} text={t.text}/>}
        {t.conflict && <div className="sw-confirm"><p>{t.conflict === "missing" ? "原文件已移除，当前内容已保留。" : "文件已在别处更改，当前修改已保留。"}</p>
          {!readonly && <button type="button" className="sw-secondary" disabled={busy} onClick={() => void run(() => begin("saveAs", [], "", t))}>另存为新文件</button>}</div>}
      </form>
      {(!docked || !filesVisible) && feedback}
    </div>)}
  </Drawer>}
  {menu && <PopupMenu point={menu.point} label={menu.kind === "tabs" ? "标签页操作" : "文件操作"} close={() => setMenu(undefined)}>
    {menu.kind === "tabs" ? <>
      {menuButton("关闭当前标签页", () => closeTabs([menu.path]))}
      {menuButton("关闭其他标签页", () => closeTabs(tabs.items.filter(t => t.path !== menu.path).map(t => t.path)))}
      {menuButton("关闭右侧标签页", () => closeTabs(tabs.items.slice(tabs.items.findIndex(t => t.path === menu.path) + 1).map(t => t.path)))}
      {menuButton("关闭全部标签页", () => closeTabs(tabs.items.map(t => t.path)))}
    </> : <>
      {!readonly && (!listed.length || single?.kind === "directory") && <>
        <small title={menu.parent}>添加到 {menu.parent || "根目录"}</small>
        {menuButton("新建文件", () => op("file"))}{menuButton("新建目录", () => op("mkdir"))}
        {menuButton("上传文件", () => { uploadParent.current = menu.parent; input.current?.click() })}
      </>}
      {listed.length > 0 && <>
        {single && !selecting && menuButton("多选", () => setSelecting(true))}
        {single?.kind === "file" && menuButton("在新窗口预览", () => preview(single.path))}
        {menuButton("下载" + count, () => void run(() => downloadEntries(workspace, topEntries(listed), scope.current.signal)))}
        {!readonly && <>{single && menuButton("重命名", () => op("rename"))}
          {menuButton("复制" + count, () => op("copy"))}{menuButton("移动" + count, () => op("move"))}
          {menuButton("删除" + count, () => op("delete"))}</>}
      </>}
      {selecting && menuButton("完成多选", () => setSelecting(false))}
      {readonly && !listed.length && <small>此目录只读</small>}
    </>}
  </PopupMenu>}
  {discard && <Drawer title="放弃未保存修改？" icon="file" placement="center" closeLabel="取消放弃修改" onClose={() => setDiscard(undefined)}>
    <div className="sw-panel-body sw-discard-confirm">
      <p>以下文件有未保存的修改，放弃后无法恢复。</p>
      <ul aria-label="未保存的文件">{discard.paths.map(path => <li key={path} title={path}>{path}</li>)}</ul>
      <div className="sw-dialog-actions">
        <button type="button" className="sw-secondary" data-dialog-focus onClick={() => setDiscard(undefined)}>取消</button>
        <button type="button" className="sw-danger" onClick={() => { setDiscard(undefined); discard.proceed() }}>确认放弃</button>
      </div>
    </div>
  </Drawer>}</>
}
