import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react"
import type { Project, SessionMeta, WorkspaceMount } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"
import "./WorkspacePanel.css"
import { privateWorkspaceIds } from "./workspace-usage"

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
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("shared")
  const privateIds = useMemo(() => privateWorkspaceIds(projects, sessions), [projects, sessions])
  const [action, setAction] = useState<"create" | "rename" | "link" | "delete">()
  const [name, setName] = useState("")
  const [target, setTarget] = useState("")
  const [mode, setMode] = useState<WorkspaceMount["mode"]>("read-only")
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const [error, setError] = useState("")
  const [loadError, setLoadError] = useState("")
  const [refreshToken, retry] = useState(0)
  const usage = useMemo(() => indexUsage(projects, sessions), [projects, sessions])
  useEffect(() => {
    let alive = true, revision = 0
    async function refresh() {
      const ticket = ++revision
      try {
        const result = unwrap(await host.listWorkspaceRecords())
        if (alive && ticket === revision) {
          setRows(result.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id)))
          setLoadError("")
        }
      } catch (err) {
        if (alive && ticket === revision) setLoadError(err instanceof Error ? err.message : String(err))
      }
    }
    void refresh()
    const unsubscribe = host.smith.events.subscribe(event => { if (event.type === "workspaces_changed") void refresh() })
    return () => { alive = false; unsubscribe() }
  }, [host, refreshToken])
  const activeProjects = useMemo(() => new Set(projects.filter(p => !p.archived).map(p => p.id)), [projects])
  const filtered = useMemo(() => {
    const text = query.trim().toLocaleLowerCase()
    return rows?.filter(item => {
      const refs = usage.get(item.id) ?? empty
      const unused = !refs.projects.length && !refs.sessions.length
      const matches = [item.name, item.id, ...refs.projects.map(r => r.project.name), ...refs.sessions.map(r => r.session.title)]
        .some(value => value.toLocaleLowerCase().includes(text))
      return matches && (filter === "all" || filter === "unused" && unused || filter === "private" && privateIds.has(item.id) || filter === "shared" && !privateIds.has(item.id))
    }) ?? []
  }, [rows, query, filter, usage, privateIds])
  const row = filtered.find(item => item.id === id) ?? filtered[0]
  useLayoutEffect(() => { setAction(value => value === "create" ? value : undefined); setError(""); setTarget("") }, [row?.id])
  const links = usage.get(row?.id ?? "") ?? empty
  const used = Boolean(links.projects.length || links.sessions.length)
  const linkedProjects = new Set(links.projects.map(r => r.project.id))
  const linkedSessions = new Set(links.sessions.map(r => r.session.id))
  const projectChoices = projects.filter(p => !p.archived && !linkedProjects.has(p.id))
  const sessionChoices = sessions.filter(s => !s.archived && !s.unreadable && (!s.projectId || activeProjects.has(s.projectId)) && !linkedSessions.has(s.id))
  function select(next?: string) { setId(next); setAction(undefined); setError(""); setTarget("") }
  function reveal(next: string) { setQuery(""); setFilter("shared"); select(next) }
  async function run(work: () => Promise<void>) {
    if (working.current) return
    working.current = true; setBusy(true); setError("")
    try { await work(); setAction(undefined) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { working.current = false; setBusy(false) }
  }
  function saveName(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (action === "create") reveal(unwrap(await host.createWorkspace(name)).id)
      else if (row) unwrap(await host.workspaces.update(row.id, { name }))
    })
  }
  const cancel = <button type="button" className="secondary" onClick={() => { setAction(undefined); setError("") }}>取消</button>
  const nameForm = <form className="wd-form" onSubmit={saveName}>
    <label>工作区名称<input autoFocus required aria-label="工作区名称" placeholder="例如，论文资料" value={name} onChange={e => setName(e.target.value)}/></label>
    <div className="wd-form-actions">{cancel}<button className="primary" disabled={!name.trim()}>{action === "create" ? "创建" : "保存"}</button></div>
  </form>
  return <section className="wd-page" aria-label="工作区">
    <fieldset disabled={busy} className="wd-body">
      <div className="wd-toolbar"><div><h1>工作区 <small>{rows ? filtered.length : "…"}</small></h1><p>默认显示独立和共享目录。专用目录可在「自带」中查看。</p></div>
        <div className="wd-toolbar-actions"><button className="primary" title="创建浏览器文件目录" onClick={() => { setName(""); setAction("create"); setError("") }}>
          <Icon name="plus" size={15}/>新建工作区</button>
          {host.canPickWorkspace && <button className="secondary" title="选择本地目录" onClick={() => void run(async () => {
            const picked = unwrap(await host.pickWorkspace())
            if (picked) reveal(picked.id)
          })}><Icon name="folder" size={15}/>连接文件夹</button>}</div>
      </div>
      {action === "create" && <div className="wd-create"><h2>新建工作区</h2>{nameForm}{error && <p role="alert" className="wd-error">{error}</p>}</div>}
      {loadError && <p role="alert" className="wd-error">{loadError}<button type="button" onClick={() => retry(v => v + 1)}>重试</button></p>}
      <div className="wd-search"><input type="search" aria-label="搜索工作区" placeholder="搜索名称、项目或对话" value={query} onChange={e => { setQuery(e.target.value); setAction(undefined) }}/>
        <select aria-label="筛选工作区" value={filter} onChange={e => { setFilter(e.target.value); setAction(undefined) }}>
          <option value="shared">独立与共享</option><option value="private">自带</option><option value="unused">未关联</option><option value="all">全部工作区</option>
        </select></div>
      <div className="wd-layout">
        <nav className="wd-catalog" aria-label="工作区列表">
          <ul className="wd-list">{filtered.map(item => {
            const refs = usage.get(item.id) ?? empty
            const active = item.id === row?.id
            return <li key={item.id} data-workspace-id={item.id}>
              <button className="wd-row" aria-expanded={active} aria-current={active ? "true" : undefined} onClick={() => select(item.id)}>
                <span className={"wd-kind-icon " + item.kind}><Icon name={item.kind === "directory" ? "folder" : "browser"} size={18}/></span>
                <span className="wd-row-content"><strong className="wd-name" title={item.name}>{item.name}</strong>
                  <span className="wd-row-meta"><span className="wd-badge" data-private={privateIds.has(item.id)}>{privateIds.has(item.id) ? refs.projects.length ? "项目自带" : "对话自带" : item.kind === "directory" ? "本地目录" : "浏览器"}</span></span>
                  <small>{refs.projects.length || refs.sessions.length ? refs.projects.length + " 项目 · " + refs.sessions.length + " 对话" : "未关联"}</small></span>
                <Icon name="chevron" size={13}/>
              </button>
            </li>
          })}</ul>
          {!filtered.length && <p className="wd-empty">{rows ? rows.length ? filter === "shared" && !query ? "暂无独立或共享目录" : "没有匹配的工作区" : "暂无工作区" : "正在读取…"}</p>}
        </nav>
        {row ? <article className="wd-detail" key={row.id}>
          <header className="wd-detail-header"><div><span className="wd-eyebrow">{row.kind === "directory" ? "本地文件夹" : "浏览器存储"}</span>
            <h2 title={row.name}>{row.name}</h2><code title={row.id}>{row.id.slice(-8)}</code></div>
            <div className="wd-actions"><button title="编辑工作区名称" onClick={() => { setName(row.name); setAction("rename"); setError("") }}><Icon name="pen" size={14}/>改名</button>
              <button className="primary" disabled={!projectChoices.length && !sessionChoices.length} title={!projectChoices.length && !sessionChoices.length ? "暂无可关联的项目或对话" : "关联项目或对话"}
                onClick={() => { setAction("link"); setTarget(""); setMode("read-only"); setError("") }}><Icon name="plus" size={14}/>添加关联</button></div>
          </header>
          {action === "rename" && nameForm}
          {action === "link" && <form className="wd-form" onSubmit={event => {
            event.preventDefault()
            void run(async () => {
              const isProject = target.startsWith("project:")
              unwrap(await host.linkWorkspace(row.id, isProject ? "project" : "session", target.slice(target.indexOf(":") + 1), mode))
            })
          }}>
            <label>关联对象<select aria-label="关联对象" value={target} onChange={e => setTarget(e.target.value)} required>
              <option value="">选择项目或对话</option>
              <optgroup label="项目">{projectChoices.map(p => <option key={p.id} value={"project:" + p.id}>{p.name}</option>)}</optgroup>
              <optgroup label="对话">{sessionChoices.map(s => <option key={s.id} value={"session:" + s.id}>{s.title}{s.projectId ? " · " + projects.find(p => p.id === s.projectId)?.name : " · 独立对话"}</option>)}</optgroup>
            </select></label>
            <label>权限<select aria-label="关联权限" value={mode} onChange={e => setMode(e.target.value as WorkspaceMount["mode"])}>
              <option value="read-only">只读</option><option value="read-write">可读写</option>
            </select></label>
            <div className="wd-form-actions">{cancel}<button className="primary" disabled={!target}>关联</button></div>
          </form>}
          {error && action !== "create" && <p role="alert" className="wd-error">{error}</p>}
          <section className="wd-references"><h3>关联项目 <small>{links.projects.length}</small></h3>
            {!links.projects.length && <p className="wd-empty">暂无项目关联</p>}
            <ul>{links.projects.map(({ project, mount }) => {
              const primary = mount.id === project.defaultMountId
              return <li key={project.id}><Icon name="folder" size={16}/><div className="wd-reference-content">
                <button className="wd-link" onClick={() => openProject(project.id)} title={project.name}>{project.name}</button>
                <small>{project.archived ? "已归档 · 已停用" : mount.builtIn === "disabled" ? "已停用" : modeName(mount)} · {primary ? "默认目录" : "关联目录"}</small></div>
                <button className="wd-unlink" onClick={() => void run(async () => { unwrap(await host.projects.detach(project.id, mount.id)) })}>解除关联</button>
              </li>
            })}</ul>
          </section>
          <section className="wd-references"><h3>关联对话 <small>{links.sessions.length}</small></h3>
            {!links.sessions.length && <p className="wd-empty">暂无对话关联</p>}
            <ul>{links.sessions.map(({ session, inherited, direct }) => {
              const inactive = session.archived || (inherited?.mount ?? direct)?.builtIn === "disabled" || session.projectId && !activeProjects.has(session.projectId)
              return <li key={session.id}><Icon name="chat" size={16}/><div className="wd-reference-content">
                <button className="wd-link" title={session.title} onClick={() => openSession(session.id)}>{session.title}</button>
                <small title={inherited?.project.name}>{inherited ? "继承自 " + inherited.project.name : "直接关联"}{inherited && direct ? " · 直接权限被覆盖" : ""} · {inactive ? "已停用" : modeName((inherited?.mount ?? direct)!)}</small></div>
                {direct ? <div className="wd-direct-actions"><select aria-label={"对话权限 " + session.id} title={inherited ? "直接权限被项目覆盖，移出项目后恢复" : "修改这条会话的目录权限"}
                  value={direct.mode} onChange={e => void run(async () => { unwrap(await host.chats.workspaces.update(session.id, direct.id, { mode: e.target.value as WorkspaceMount["mode"] })) })}>
                  <option value="read-only">只读</option><option value="read-write">可读写</option></select>
                  <button className="wd-unlink" title={inherited ? "解除直接关联后，项目继承仍保留" : "解除关联后，文件保留"} onClick={() => void run(async () => {
                    unwrap(await host.chats.workspaces.detach(session.id, direct.id))
                  })}>解除直接关联</button></div> : <span className="wd-retained" title="在项目处管理继承的工作区">{inactive ? "已停用" : "项目继承"}</span>}
              </li>
            })}</ul>
          </section>
          {used ? <p className="wd-retention"><Icon name="shield" size={16}/>此目录仍在使用。请先解除上方关联，再{row.kind === "directory" ? "断开文件夹" : "删除工作区"}。</p> :
          <footer className="wd-delete-area"><div><strong>{row.kind === "directory" ? "断开文件夹" : "删除工作区"}</strong>
            <p>{row.kind === "directory" ? "移除连接记录，磁盘文件保留。" : "永久删除此目录及其中的文件。"}</p></div>
            <button className="wd-remove" onClick={() => { setAction("delete"); setError("") }}>{row.kind === "directory" ? "断开文件夹" : "删除工作区"}</button>
          </footer>}
          {!used && action === "delete" && <div className="wd-confirm" role="group" aria-label={row.kind === "directory" ? "断开文件夹" : "删除工作区"}>
            <p>{row.kind === "directory" ? "确认断开「" + row.name + "」？" : "永久删除「" + row.name + "」及全部文件？"}</p>
            <div>{cancel}<button className="danger" onClick={() => void run(async () => {
              unwrap(await host.workspaces.delete(row.id)); select()
            })}>{row.kind === "directory" ? "确认断开" : "确认删除"}</button></div>
          </div>}
        </article> : <div className="wd-detail wd-detail-empty"><Icon name="folder" size={32}/><p>{query || filter !== "all" ? "调整筛选以查看工作区" : "创建工作区或连接本地文件夹"}</p>
          {error && <p role="alert" className="wd-error">{error}</p>}</div>}
      </div>
    </fieldset>
  </section>
}
