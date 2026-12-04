import { useState, type FormEvent } from "react"
import type { Project, ProjectWorkspace } from "smith-agent-harness"
import { Icon } from "./Icons"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

interface Props {
  host: WebHost
  project?: Project
  onClose(): void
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
    <div className="project-root-heading"><Icon name="folder" size={16}/><strong>{primary ? "主目录" : "附加目录"}</strong>
      {!primary && <button type="button" className="sw-link" onClick={() => setConfirm(true)}>移除目录</button>}
    </div>
    <label className="sw-field">目录名称<input required value={label} onChange={event => setLabel(event.target.value)}/></label>
    {primary ? <small>可读写 · 文件工具默认使用此目录</small> :
      <label className="sw-field">目录权限<select value={mode} onChange={event => setMode(event.target.value as ProjectWorkspace["mode"])}>
        <option value="read-only">只读</option><option value="read-write">可读写</option></select></label>}
    {changed && <button className="sw-primary" type="submit" disabled={!label.trim()}>保存目录设置</button>}
    {confirm && <div className="sw-confirm"><p>从项目移除「{mount.label}」？文件仍保存在原位置。</p>
      <button type="button" className="sw-secondary" onClick={() => setConfirm(false)}>取消</button>
      <button type="button" className="sw-danger" onClick={detach}>确认移除目录</button></div>}
  </form>
}

export function ProjectPanel({ host, project, onChange, onClose }: Props) {
  const [name, setName] = useState(project?.name ?? "")
  const [primary, setPrimary] = useState("opfs")
  const [mode, setMode] = useState<ProjectWorkspace["mode"]>("read-only")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [archive, setArchive] = useState(false)
  async function apply(operation: () => Promise<Project | undefined>, created = false) {
    if (busy) return
    setBusy(true); setError("")
    try {
      const updated = await operation()
      if (!updated) return
      await onChange(created ? updated : undefined)
      if (created || updated.archived) onClose()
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
      return unwrap(await host.createProject(name.trim(), directory))
    }, !project)
  }
  return <Drawer title={project ? "项目设置" : "新建项目"} icon="folder" onClose={() => { if (!busy) onClose() }}>
    <fieldset className="sw-panel-body project-body" disabled={busy}>
      <form className="project-form" onSubmit={submit}>
        <label className="sw-field">项目名称<input required autoFocus value={name} placeholder="例如，写作素材"
          onChange={event => setName(event.target.value)}/></label>
        {!project && <label className="sw-field">主目录<select value={primary} onChange={event => setPrimary(event.target.value)}>
          <option value="opfs">浏览器私有目录</option>
          {host.canPickWorkspace && <option value="directory">本地文件夹</option>}
        </select></label>}
        {(!project || name.trim() !== project.name) && <button type="submit" className="sw-primary" disabled={!name.trim()}>
          {project ? "保存项目名称" : primary === "directory" ? "选择文件夹并创建" : "创建项目"}</button>}
      </form>
      {project && <>
        <section className="project-roots"><h3>项目目录</h3>
          {project.workspaces.map(mount => <ProjectWorkspaceEditor key={JSON.stringify([mount.id, mount.label, mount.mode])} mount={mount}
            primary={mount.id === project.workspaces[0].id}
            save={(label, access) => void apply(async () => unwrap(await host.projects.updateMount(project.id, mount.id,
              { ...(label !== mount.label && { label }), ...(access !== mount.mode && { mode: access }) })))}
            detach={() => void apply(async () => unwrap(await host.projects.detach(project.id, mount.id)))}/>)}
          {host.canPickWorkspace && <div className="project-attach">
            <label className="sw-field">新目录权限<select value={mode} onChange={event => setMode(event.target.value as ProjectWorkspace["mode"])}>
              <option value="read-only">只读</option><option value="read-write">可读写</option></select></label>
            <button type="button" className="sw-secondary" onClick={() => void apply(async () => {
              const folder = unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))
              if (folder) return unwrap(await host.attachWorkspace(project.id, folder, mode))
            })}><Icon name="plus" size={16}/>添加本地目录</button>
          </div>}
        </section>
        {archive ? <div className="sw-confirm"><p>归档「{project.name}」？历史对话会保留，项目将停止接受新任务。</p>
          <button type="button" className="sw-secondary" onClick={() => setArchive(false)}>取消</button>
          <button type="button" className="sw-danger" onClick={() => void apply(async () => unwrap(await host.projects.archive(project.id)))}>确认归档</button>
        </div> : <button type="button" className="sw-link" onClick={() => setArchive(true)}>归档项目</button>}
      </>}
      {error && <p className="sw-error" role="alert">{error}</p>}
    </fieldset>
  </Drawer>
}
