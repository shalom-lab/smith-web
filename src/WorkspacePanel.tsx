import { useEffect, useMemo, useState, type FormEvent } from "react"
import type { Project, SessionMeta, WorkspaceMount } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"
import "./WorkspacePanel.css"

type RecordRow = { id: string; name: string; kind: "opfs" | "directory" }
type ProjectUse = { project: Project; mount: WorkspaceMount }
type SessionUse = { session: SessionMeta; inherited?: ProjectUse; direct?: WorkspaceMount }
type Usage = { projects: ProjectUse[]; sessions: SessionUse[] }

function indexUsage(projects: Project[], sessions: SessionMeta[]) {
  const index = new Map<string, Usage>()
  function usage(id: string) {
    let entry = index.get(id)
    if (!entry) { entry = { projects: [], sessions: [] }; index.set(id, entry) }
    return entry
  }
  const byProject = new Map(projects.map(project => [project.id, project]))
  for (const project of projects) for (const mount of project.workspaces)
    usage(mount.workspaceId).projects.push({ project, mount })
  for (const session of sessions) {
    const links = new Map<string, SessionUse>()
    for (const direct of session.workspaces) links.set(direct.workspaceId, { session, direct })
    const project = session.projectId && byProject.get(session.projectId)
    if (project) for (const mount of project.workspaces)
      links.set(mount.workspaceId, { ...links.get(mount.workspaceId), session, inherited: { project, mount } })
    for (const [id, link] of links) usage(id).sessions.push(link)
  }
  return index
}

const modeName = (mount: WorkspaceMount) => mount.mode === "read-only" ? "只读" : "可读写"
const empty: Usage = { projects: [], sessions: [] }

export default function WorkspacePage({ host, selected, projects, sessions, openProject, openSession }: {
  host: WebHost; selected?: string; projects: Project[]; sessions: SessionMeta[]
  openProject(id: string): void; openSession(id: string): void
}) {
  const [rows, setRows] = useState<RecordRow[]>()
  const [id, setId] = useState(selected)
  const [action, setAction] = useState<"create" | "rename" | "link" | "delete">()
  const [name, setName] = useState("")
  const [target, setTarget] = useState("")
  const [mode, setMode] = useState<WorkspaceMount["mode"]>("read-only")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const usage = useMemo(() => indexUsage(projects, sessions), [projects, sessions])
  useEffect(() => {
    let revision = 0
    async function refresh() {
      const ticket = ++revision
      const result = await host.listWorkspaceRecords()
      if (ticket !== revision) return
      if (result.ok) setRows(result.data.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id)))
      else setError(result.msg)
    }
    void refresh()
    const unsubscribe = host.smith.events.subscribe(event => { if (event.type === "workspaces_changed") void refresh() })
    return () => { revision++; unsubscribe() }
  }, [host])

  function select(next?: string) { setId(next); setAction(undefined); setError(""); setTarget("") }
  async function run(work: () => Promise<void>) {
    setBusy(true); setError("")
    try { await work(); setAction(undefined) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const row = rows?.find(item => item.id === id)
  const links = usage.get(id ?? "") ?? empty
  const used = Boolean(links.projects.length || links.sessions.length)
  const activeProjects = useMemo(() => new Set(projects.filter(p => !p.archived).map(p => p.id)), [projects])
  const blocked = links.projects.some(({ project }) => project.archived) ||
    links.sessions.some(({ session }) => session.projectId && !activeProjects.has(session.projectId))
    ? "归档或不可用项目仍保留关联，无法移除此工作区。"
    : links.projects.some(({ project, mount }) => project.workspaces[0]?.id === mount.id)
      ? "这是项目主目录，无法解除关联。" : "请先解除下方关联。"
  const linkedProjects = new Set(links.projects.map(r => r.project.id))
  const linkedSessions = new Set(links.sessions.map(r => r.session.id))
  function saveName(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (action === "create") select(unwrap(await host.createWorkspace(name)).id)
      else if (row) unwrap(await host.workspaces.update(row.id, { name }))
    })
  }
  const nameForm = <form className="wd-form" onSubmit={saveName}>
    <input autoFocus required aria-label="工作区名称" placeholder="工作区名称" value={name} onChange={e => setName(e.target.value)}/>
    <button className="primary" disabled={!name.trim()}>{action === "create" ? "创建" : "保存"}</button>
    <button type="button" className="secondary" onClick={() => setAction(undefined)}>取消</button>
  </form>

  return <section className="wd-page" aria-label="工作区管理">
    <fieldset disabled={busy} className="wd-body">
      <div className="wd-toolbar"><h1>全部工作区 <small>{rows?.length ?? "…"}</small></h1>
        <div><button className="primary" title="在浏览器中创建 OPFS 工作区" onClick={() => { setName(""); setAction("create"); setError("") }}>
          <Icon name="plus" size={15}/>新建工作区</button>
          {host.canPickWorkspace && <button className="secondary" title="连接本地目录" onClick={() => void run(async () => {
            const picked = unwrap(await host.pickWorkspace())
            if (picked) select(picked.id)
          })}><Icon name="folder" size={15}/>连接文件夹</button>}</div>
      </div>
      {action === "create" && nameForm}
      {error && <p role="alert" className="wd-error">{error}</p>}
      {!rows?.length && <p className="wd-empty">{rows ? "暂无工作区" : "正在读取…"}</p>}
      <ul className="wd-list">{rows?.map(item => {
        const refs = usage.get(item.id) ?? empty
        const expanded = item.id === id
        const local = item.kind === "directory"
        const remove = local ? "断开文件夹" : "删除工作区"
        return <li key={item.id} data-workspace-id={item.id}>
          <button className="wd-row" aria-expanded={expanded} onClick={() => select(expanded ? undefined : item.id)}>
            <Icon name={local ? "folder" : "browser"} size={19}/>
            <span className="wd-name" title={item.name + " · " + item.id}>{item.name}</span>
            <small>{local ? "本地目录" : "OPFS"}</small>
            <small>{refs.projects.length} 项目 · {refs.sessions.length} 对话</small><Icon name="chevron" size={14}/>
          </button>
          {expanded && <div className="wd-detail">
            <div className="wd-actions">
              <button onClick={() => { setAction("link"); setTarget(""); setMode("read-only") }}>添加关联</button>
              <button onClick={() => { setName(item.name); setAction("rename") }}>改名</button>
              <button className="wd-remove" onClick={() => setAction("delete")}>{remove}</button>
            </div>
            {action === "rename" && nameForm}
            {action === "link" && <form className="wd-form" onSubmit={event => {
              event.preventDefault()
              void run(async () => {
                const isProject = target.startsWith("project:")
                unwrap(await host.linkWorkspace(item.id, isProject ? "project" : "session", target.slice(target.indexOf(":") + 1), mode))
              })
            }}>
              <select aria-label="关联对象" value={target} onChange={e => setTarget(e.target.value)} required>
                <option value="">选择项目或对话</option>
                <optgroup label="项目">{projects.filter(p => !p.archived && !linkedProjects.has(p.id)).map(p =>
                  <option key={p.id} value={"project:" + p.id}>{p.name}</option>)}</optgroup>
                <optgroup label="对话">{sessions.filter(s => !s.unreadable && (!s.projectId || activeProjects.has(s.projectId)) && !linkedSessions.has(s.id)).map(s =>
                  <option key={s.id} value={"session:" + s.id}>{s.title}</option>)}</optgroup>
              </select>
              <select aria-label="关联权限" value={mode} onChange={e => setMode(e.target.value as WorkspaceMount["mode"])}>
                <option value="read-only">只读</option><option value="read-write">可读写</option>
              </select><button className="primary" disabled={!target}>关联</button>
              <button type="button" className="secondary" onClick={() => setAction(undefined)}>取消</button>
            </form>}
            {action === "delete" && <div className="wd-confirm" role="group" aria-label={remove}>
              <span>{used ? blocked : local ? "断开连接？磁盘文件会保留。" : "永久删除此工作区及全部文件？"}</span>
              {!used && <button className="danger" onClick={() => void run(async () => {
                unwrap(await host.workspaces.delete(item.id)); select()
              })}>{local ? "确认断开" : "确认删除"}</button>}
              <button className="secondary" onClick={() => setAction(undefined)}>取消</button>
            </div>}
            {!used && <p className="wd-empty">暂无关联</p>}
            {refs.projects.length > 0 && <><h2>关联项目</h2><ul>{refs.projects.map(({ project, mount }) =>
              <li key={project.id}><button className="wd-link" disabled={project.archived} onClick={() => openProject(project.id)} title={project.name}>{project.name}</button>
                <small>{project.archived ? "已归档" : modeName(mount)}{mount.id === project.workspaces[0]?.id && " · 主目录"}</small></li>)}</ul></>}
            {refs.sessions.length > 0 && <><h2>使用中的对话</h2><ul>{refs.sessions.map(({ session, inherited, direct }) =>
              <li key={session.id}><button className="wd-link" title={session.title} onClick={() => openSession(session.id)}>{session.title}</button>
                <small title={inherited?.project.name}>{inherited ? "继承自 " + inherited.project.name : "直接关联"}{inherited && direct ? " · 同时直接关联" : ""} · {session.projectId && !activeProjects.has(session.projectId) ? "已停用" : modeName((inherited?.mount ?? direct)!)}</small>
                {direct && (!session.projectId || activeProjects.has(session.projectId)) && <button className="wd-unlink" title="解除会话的直接关联，文件会保留" onClick={() => void run(async () => {
                  unwrap(await host.chats.workspaces.detach(session.id, direct.id))
                })}>解除直接关联</button>}</li>)}</ul></>}
          </div>}
        </li>
      })}</ul>
    </fieldset>
  </section>
}
