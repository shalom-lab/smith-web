import { useEffect, useState, type FormEvent } from "react"
import type { Project, ProjectDeletion, ProjectWorkspace } from "smith-agent-harness"
import { Icon } from "./Icons"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

interface Props {
  host: WebHost
  sessionCount: number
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

export function ProjectPanel({ host, project, sessionCount, onChange, onDelete, onClose }: Props) {
  const [name, setName] = useState(project?.name ?? "")
  const activeMounts = project?.workspaces.filter(m => m.builtIn !== "disabled") ?? []
  const builtIn = project?.workspaces.find(m => m.builtIn)
  const [primary, setPrimary] = useState("none")
  const [mode, setMode] = useState<ProjectWorkspace["mode"]>("read-only")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState(false)
  async function apply(operation: () => Promise<Project | undefined>, created = false) {
    if (busy) return
    setBusy(true); setError("")
    try {
      const updated = await operation()
      if (!updated) return
      await onChange(created ? updated : undefined)
      if (created || updated.archived !== project?.archived) onClose()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    void apply(async () => {
      if (project) return unwrap(await host.projects.rename(project.id, name.trim()))
      const directory = primary === "directory" ? unwrap(await host.pickWorkspace("readwrite")) : undefined
      if (directory === null) return
      return unwrap(await host.createProject(name.trim(), directory, primary === "opfs"))
    }, !project)
  }
  return <Drawer title={project ? "项目设置" : "新建项目"} icon="folder" placement={project ? "side" : "center"} onClose={() => { if (!busy) onClose() }}>
    <fieldset className="sw-panel-body project-body" disabled={busy}>
      <form className="project-form" onSubmit={submit}>
        <label className="sw-field">项目名称<input required data-dialog-focus disabled={project?.archived} title={project?.archived ? "恢复项目后可改名" : undefined} value={name} placeholder="例如，写作素材"
          onChange={event => setName(event.target.value)}/></label>
        {!project && <label className="sw-field">初始工作区<select value={primary} onChange={event => setPrimary(event.target.value)}>
          <option value="none">暂不关联目录</option>
          <option value="opfs">开启自带工作区</option>
          {host.canPickWorkspace && <option value="directory">本地文件夹</option>}
        </select></label>}
        {project ? name.trim() !== project.name && <button type="submit" className="sw-primary" disabled={!name.trim()}>保存项目名称</button>
          : <div className="sw-dialog-actions">
            <button type="button" className="sw-secondary" onClick={onClose}>取消</button>
            <button type="submit" className="sw-primary" disabled={!name.trim()}>{primary === "directory" ? "选择文件夹并创建" : "创建项目"}</button>
          </div>}
      </form>
      {project && <>
        <section className="project-roots"><h3>项目目录</h3>
          {!project.archived && <label className="workspace-switch"><span>项目自带工作区<small>保存在此浏览器，项目内的对话共享</small></span>
            <input type="checkbox" role="switch" aria-label="项目自带工作区" checked={builtIn?.builtIn === "enabled"}
              onChange={() => void apply(async () => unwrap(await (builtIn
                ? host.projects.updateMount(project.id, builtIn.id, { enabled: builtIn.builtIn !== "enabled" })
                : host.addProjectWorkspace(project))))}/></label>}
          {project.archived ? <p>项目已归档。可解除目录关联或恢复项目。</p> : activeMounts.length > 0 && <label className="sw-field">默认工作区
            <select aria-label="默认工作区" value={project.defaultMountId ?? ""} onChange={e => void apply(async () => unwrap(await host.projects.setDefaultMount(project.id, e.target.value || null)))}>
              <option value="">不设默认目录</option>{activeMounts.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select></label>}
          {!project.workspaces.length && <p>暂未关联工作区。</p>}
          {activeMounts.map(mount => project.archived ? <div key={mount.id} className="project-root"><strong>{mount.label}</strong><button className="sw-secondary" onClick={() => void apply(async () => unwrap(await host.projects.detach(project.id, mount.id)))}>解除目录关联</button></div> : <ProjectWorkspaceEditor key={JSON.stringify([mount.id, mount.label, mount.mode])} mount={mount}
            primary={mount.id === project.defaultMountId}
            save={(label, access) => void apply(async () => unwrap(await host.projects.updateMount(project.id, mount.id,
              { ...(label !== mount.label && { label }), ...(access !== mount.mode && { mode: access }) })))}
            detach={() => void apply(async () => unwrap(await host.projects.detach(project.id, mount.id)))}/>)}
          {!project.archived && host.canPickWorkspace && <div className="project-attach">
            <label className="sw-field">新目录权限<select value={mode} onChange={event => setMode(event.target.value as ProjectWorkspace["mode"])}>
              <option value="read-only">只读</option><option value="read-write">可读写</option></select></label>
            <button type="button" className="sw-secondary" onClick={() => void apply(async () => {
              const folder = unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))
              if (folder) return unwrap(await host.attachWorkspace(project.id, folder, mode))
            })}><Icon name="plus" size={16}/>添加本地目录</button>
          </div>}
        </section>
        <section className="lifecycle"><h3>归档与恢复</h3>
        <p>保留项目文件和 {sessionCount} 个对话，归档后仅供查阅。</p>
        {project.archived ? <button className="sw-primary" onClick={() => void apply(async () => unwrap(await host.projects.restore(project.id)))}>恢复项目</button> : confirm ? <div className="sw-confirm"><p>归档「{project.name}」？历史对话会保留，项目将停止接受新任务。</p>
          <button type="button" className="sw-secondary" onClick={() => setConfirm(false)}>取消</button>
          <button type="button" className="sw-primary" onClick={() => void apply(async () => unwrap(await host.projects.archive(project.id)))}>确认归档</button>
        </div> : <button type="button" className="sw-link" onClick={() => setConfirm(true)}>归档项目</button>}
        </section>
        <section className="lifecycle destructive"><h3>永久删除</h3>
        <p>删除全部对话和项目专属的自带工作区。下一步将列出删除范围。</p>
        <button type="button" className="sw-link" onClick={onDelete}>删除项目</button></section>
      </>}
      {error && <p className="sw-error" role="alert">{error}</p>}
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
          {preview.workspaceIds.length > 0 && "项目专属的自带工作区及其中的所有文件也将被删除。"}</p>
        <p>共享工作区、对话单独关联的目录和本地文件夹会保留。</p>
      </> : <p>正在核对删除范围…</p>}
      <div className="sw-actions">
        <button type="button" data-dialog-focus className="sw-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="sw-danger" disabled={!preview || busy || !!error} onClick={confirmDeletion}>
          {busy ? "正在删除…" : "确认删除项目"}</button>
      </div>
    </div>
  </Drawer>
}
