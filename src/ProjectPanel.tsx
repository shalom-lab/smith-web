import { useEffect, useState, type FormEvent } from "react"
import type { Project, ProjectDeletion, ProjectWorkspace } from "smith-agent-harness"
import { Icon } from "./Icons"
import { ConvertWorkspace, LinkWorkspace } from "./WorkspaceActions"
import { PopupMenu, type MenuPoint } from "./SidebarRow"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

interface Props {
  host: WebHost
  sessionCount: number
  point?: MenuPoint
  onNewChat(): void
  privateIds: Set<string>
  project?: Project
  onClose(): void
  onDelete(): void
  onChange(created?: Project): Promise<void>
}

interface ProjectWorkspaceEditorProps {
  mount: ProjectWorkspace
  primary: boolean
  save: (label: string, mode: ProjectWorkspace["mode"]) => void
  detach: () => void
}

function ProjectWorkspaceEditor({ mount, primary, save, detach }: ProjectWorkspaceEditorProps) {
  const [label, setLabel] = useState(mount.label)
  const [mode, setMode] = useState(mount.mode)
  const [confirm, setConfirm] = useState(false)
  const changed = label.trim() !== mount.label || mode !== mount.mode
  return <form className="project-root" onSubmit={event => { event.preventDefault(); save(label.trim(), mode) }}>
    <div className="project-root-heading"><Icon name="folder" size={16}/><strong>{primary ? "默认目录" : "关联目录"}</strong>
      {<button type="button" className="sw-link" onClick={() => setConfirm(true)}>移除目录</button>}
    </div>
    <label className="sw-field">目录名称<input required value={label} onChange={event => setLabel(event.target.value)}/></label>
    {<label className="sw-field">目录权限<select value={mode} onChange={event => setMode(event.target.value as ProjectWorkspace["mode"])}>
        <option value="read-only">只读</option><option value="read-write">可读写</option></select></label>}
    {changed && <button className="sw-primary" type="submit" disabled={!label.trim()}>保存目录设置</button>}
    {confirm && <div className="sw-confirm"><p>从项目移除「{mount.label}」？文件仍保存在原位置。</p>
      <button type="button" className="sw-secondary" onClick={() => setConfirm(false)}>取消</button>
      <button type="button" className="sw-secondary" onClick={detach}>确认移除目录</button></div>}
  </form>
}

export function ProjectPanel({ host, project, point, onNewChat, sessionCount, privateIds, onChange, onDelete, onClose }: Props) {
  const [name, setName] = useState(project?.name ?? "")
  const activeMounts = project?.workspaces.filter(m => m.builtIn !== "disabled") ?? []
  const builtIn = project?.workspaces.find(m => m.builtIn)
  const excluded = new Set([...privateIds, ...(project?.workspaces ?? []).map(m => m.workspaceId)])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [mode, setMode] = useState<"menu" | "settings" | "rename" | "archive">(point ? "menu" : "settings")
  const settings = !!project && mode === "settings"
  async function apply(operation: () => Promise<Project | undefined>, created = false) {
    if (busy) return
    setBusy(true); setError("")
    try {
      const updated = await operation()
      if (!updated) return
      await onChange(created ? updated : undefined)
      if (!settings || updated.archived !== project?.archived) onClose()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    void apply(async () => {
      if (project) return unwrap(await host.projects.rename(project.id, name.trim()))
      return unwrap(await host.createProject(name.trim()))
    }, !project)
  }
  const close = () => { if (!busy) onClose() }
  const alert = error && <p className="sw-error" role="alert">{error}</p>
  const restore = () => project && void apply(async () => unwrap(await host.projects.restore(project.id)))
  if (mode === "menu" && project && point) return <PopupMenu point={point} label={"项目操作：" + project.name} close={close}>
    {!project.archived && <>
      <button autoFocus disabled={busy} onClick={onNewChat}><Icon name="plus" size={15}/>在项目中新建对话</button>
      <button disabled={busy} onClick={() => void apply(async () => unwrap(await host.projects.setPinned(project.id, !project.pinned)))}>
        <Icon name={project.pinned ? "unpin" : "pin"} size={15}/>{project.pinned ? "取消置顶" : "置顶项目"}</button>
      <button disabled={busy} onClick={() => { setError(""); setMode("rename") }}><Icon name="pen" size={15}/>重命名</button>
    </>}
    <button disabled={busy} onClick={() => { setError(""); setMode("settings") }}><Icon name="settings" size={15}/>管理项目</button>
    <button disabled={busy} onClick={async () => {
      try { await navigator.clipboard.writeText(project.id); onClose() }
      catch { setError("浏览器未允许复制项目 ID。") }
    }}><Icon name="copy" size={15}/>复制项目 ID</button>
    <hr/>
    <button disabled={busy} onClick={project.archived ? restore : () => { setError(""); setMode("archive") }}>
      <Icon name="archive" size={15}/>{project.archived ? "恢复项目" : "归档项目"}</button>
    <button disabled={busy} className="chat-delete-item" onClick={onDelete}><Icon name="trash" size={15}/>删除项目</button>
    {alert}
  </PopupMenu>
  if (mode === "archive" && project) return <Drawer key="archive" placement="center" title="归档项目" icon="archive" onClose={close}>
    <div className="sw-panel-body">
      <p>归档「{project.name}」？项目文件和 {sessionCount} 个对话都会保留。归档后项目仅供查阅，可在「归档」中恢复。</p>
      {alert}
      <div className="sw-dialog-actions">
        <button type="button" data-dialog-focus className="sw-secondary" disabled={busy} onClick={close}>取消</button>
        <button type="button" className="sw-primary" disabled={busy || project.archived} onClick={() => void apply(async () => unwrap(await host.projects.archive(project.id)))}>确认归档</button>
      </div>
    </div>
  </Drawer>
  return <Drawer title={settings ? "项目设置" : project ? "重命名项目" : "新建项目"} icon="folder" placement={settings ? "side" : "center"} onClose={close}>
    <fieldset className="sw-panel-body project-body" disabled={busy}>
      <form className="project-form" onSubmit={submit}>
        <label className="sw-field">项目名称<input required data-dialog-focus disabled={project?.archived} title={project?.archived ? "恢复项目后可改名" : undefined} value={name} placeholder="例如，写作素材"
          onChange={event => setName(event.target.value)}/></label>
        {settings && project ? name.trim() !== project.name && <button type="submit" className="sw-primary" disabled={!name.trim()}>保存项目名称</button>
          : <div className="sw-dialog-actions">
            <button type="button" className="sw-secondary" onClick={onClose}>取消</button>
            <button type="submit" className="sw-primary" disabled={!name.trim() || name.trim() === project?.name}>{project ? "保存名称" : "创建项目"}</button>
          </div>}
      </form>
      {settings && project && <>
        <section className="project-roots"><h3>项目目录</h3>
          {!project.archived && <label className="workspace-switch"><span>项目自带工作区<small>保存在此浏览器，项目内的对话共享</small></span>
            <input type="checkbox" role="switch" aria-label="项目自带工作区" checked={builtIn?.builtIn === "enabled"}
              onChange={() => void apply(async () => unwrap(await (builtIn
                ? host.projects.updateMount(project.id, builtIn.id, { enabled: builtIn.builtIn !== "enabled" })
                : host.addProjectWorkspace(project))))}/></label>}
          {project.archived ? <p>项目已归档。可解除目录关联或恢复项目。</p> : (activeMounts.length > 1 || activeMounts.length === 1 && !project.defaultMountId) && <label className="sw-field">默认工作区
            <select aria-label="默认工作区" value={project.defaultMountId ?? ""} onChange={e => void apply(async () => unwrap(await host.projects.setDefaultMount(project.id, e.target.value || null)))}>
              {builtIn?.builtIn !== "enabled" && <option value="">不设默认目录</option>}{activeMounts.map(m => <option key={m.id} value={m.id}>{m.builtIn ? "自带工作区" : m.label}</option>)}
            </select></label>}
          {!project.workspaces.length && <p>暂未关联工作区。</p>}
          {!project.archived && builtIn?.builtIn === "enabled" && <ConvertWorkspace convert={() =>
            void apply(async () => unwrap(await host.projects.updateMount(project.id, builtIn.id, { makeIndependent: true })))}/>}
          {activeMounts.filter(m => !m.builtIn).map(mount => project.archived ? <div key={mount.id} className="project-root"><strong>{mount.label}</strong><button className="sw-secondary" onClick={() => void apply(async () => unwrap(await host.projects.detach(project.id, mount.id)))}>解除目录关联</button></div> : <ProjectWorkspaceEditor key={JSON.stringify([mount.id, mount.label, mount.mode])} mount={mount}
            primary={mount.id === project.defaultMountId}
            save={(label, access) => void apply(async () => unwrap(await host.projects.updateMount(project.id, mount.id,
              { ...(label !== mount.label && { label }), ...(access !== mount.mode && { mode: access }) })))}
            detach={() => void apply(async () => unwrap(await host.projects.detach(project.id, mount.id)))}/>)}
          {!project.archived && <LinkWorkspace host={host} target="项目" excluded={excluded} link={(mode, existingId) => void apply(async () => {
            const id = existingId ?? unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))?.id
            return id ? unwrap(await host.attachWorkspace(project.id, id, mode)) : undefined
          })}/>}
        </section>
        <section className="lifecycle"><h3>归档与恢复</h3>
        <p>保留项目文件和 {sessionCount} 个对话，归档后仅供查阅。</p>
        {project.archived ? <button className="sw-primary" onClick={restore}>恢复项目</button>
          : <button type="button" className="sw-link" onClick={() => { setError(""); setMode("archive") }}>归档项目</button>}
        </section>
        <section className="lifecycle destructive"><h3>永久删除</h3>
        <p>删除全部对话和专属工作区。确认前可查看删除范围。</p>
        <button type="button" className="sw-link" onClick={onDelete}>删除项目</button></section>
      </>}
      {alert}
    </fieldset>
  </Drawer>
}

export function DeleteProjectDialog({ host, id, onClose, onDelete }: {
  host: WebHost
  id: string
  onClose(): void
  onDelete(preview: ProjectDeletion): Promise<void>
}) {
  const [preview, setPreview] = useState<ProjectDeletion>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    host.projects.previewDeletion(id).then(result => {
      if (active) setPreview(unwrap(result))
    }).catch(err => { if (active) setError(err instanceof Error ? err.message : String(err)) })
    return () => { active = false }
  }, [host, id])

  async function confirmDeletion() {
    if (!preview || busy || error) return
    setBusy(true)
    try { await onDelete(preview) }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return <Drawer placement="center" title="删除项目" icon="trash" closeLabel="取消删除项目" onClose={() => { if (!busy) onClose() }}>
    <div className="sw-panel-body project-delete">
      {error ? <p role="alert">{error}</p> : preview ? <>
        <strong>永久删除「{preview.name}」？此操作无法撤销。</strong>
        <p>将删除全部 {preview.sessionIds.length} 个对话（含已归档对话），以及对应的历史记录、计划和笔记。
          {preview.workspaceIds.length > 0 && "项目及其对话专属的自带工作区（共 " + preview.workspaceIds.length + " 个）和其中的所有文件也将被删除。"}</p>
        <p>独立工作区、共享目录和本地文件夹会保留。</p>
      </> : <p>正在核对删除范围…</p>}
      <div className="sw-actions">
        <button type="button" data-dialog-focus className="sw-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="sw-danger" disabled={!preview || busy || !!error} onClick={confirmDeletion}>
          {busy ? "正在删除…" : "确认删除项目"}</button>
      </div>
    </div>
  </Drawer>
}
