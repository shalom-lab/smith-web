import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { ApprovalRequest, History, OperationRecovery, Questions, TextMessage } from "./Conversation"
import { Icon, type IconName } from "./Icons"
import { InputQueue } from "./InputQueue"
import { SettingsPage } from "./SettingsPage"
import { ColumnLayout, ChatColumn } from "./ColumnLayout"
import { FilesPanel } from "./FilesPanel"
import type { FileTabs } from "./file-tabs"
import { useChat } from "./useChat"
import { SidebarRow, type MenuPoint } from "./SidebarRow"
import { privateWorkspaceIds } from "./workspace-usage"
import { ChatWorkspace } from "./ChatWorkspace"
import { ChatSettings } from "./ChatSettings"
import { ContextMeter } from "./ContextMeter"
import { ToolCatalog } from "./ToolCatalog"
import { useTabDrafts } from "./drafts"
import { scopedWorkspace } from "./project-workspaces"
import type { WebWorkspace } from "./workspaces"
import { routeKey } from "./host"
import { DeleteProjectDialog, ProjectPanel } from "./ProjectPanel"
import type { ToolScope } from "smith-agent-harness/interfaces"
import { countConversationProgress, type Project, type SessionMeta, type SessionWorkspace } from "smith-agent-harness"

function PinMark() {
  return <i className="pin-mark" title="已置顶" aria-label="已置顶" role="img"><Icon name="pin" size={13}/></i>
}

function currentPage() {
  if (location.hash.startsWith("#settings")) return "settings"
  if (location.hash === "#archive") return "archive"
  return location.hash === "#workspaces" ? "workspaces" : ""
}

const WorkspacePage = lazy(() => import("./WorkspacePanel"))

const logo = import.meta.env.BASE_URL + "smith-logo.svg"
const starters: { icon: IconName; title: string; description: string; prompt: string; needsWorkspace?: boolean }[] = [
  { icon: "list", title: "制定计划", description: "把任务拆成可执行的步骤", prompt: "请为我的工作区制定一个三步计划。" },
  { icon: "chat", title: "交互提问", description: "让 Smith 先向你提问", prompt: "提问" },
  { icon: "pen", title: "创建文件", needsWorkspace: true, description: "在工作区写下第一份草稿", prompt: "写入 草稿.md\n# 我的第一份草稿\n" },
]

function Welcome({ onPick, demo, planning }: { planning: boolean; onPick: (text: string, needsWorkspace?: boolean) => void; demo: boolean }) {
  const tasks = planning ? [...starters.slice(0, 2), {
    icon: "file" as const, title: "规划文档", description: "先拟大纲，不写入文件", prompt: "请先规划一份项目说明文档的大纲。", needsWorkspace: false
  }] : starters
  return <div className="welcome">
    <section className="hero" aria-labelledby="welcome-title">
      <div className="hero-info">
        <div className="hero-mode"><i/>{demo ? "本地演示模式" : "模型对话模式"}</div>
        <h1 id="welcome-title">你好，我是 <b>Smith<span>.</span></b></h1>
        <p>{demo ? "选个任务试试，或直接告诉我你的想法。" : "告诉我你想完成什么，我们一起从第一步开始。"}</p>
      </div>
      <img className="hero-art" aria-hidden="true" alt="" src={import.meta.env.BASE_URL + "smith-hills.svg"}/>
    </section>
    <section className="starters" aria-labelledby="starter-title"><h2 id="starter-title">从一个任务开始</h2>
      <div className="starter-grid">{tasks.map(item => <button className="starter" key={item.title} onClick={() => onPick(item.prompt, item.needsWorkspace)}>
        <span className="starter-icon"><Icon name={item.icon} size={19}/></span>
        <strong>{item.title}</strong><span className="starter-detail">{item.description}</span>
        <span className="starter-arrow"><Icon name="diagonal" size={14}/></span>
      </button>)}</div>
    </section>
  </div>
}

type Panel = "workspace" | "tools" | "chat" | "project" | null
const noSettings = () => null
const noSubscription = () => () => {}
const navigationBreakpoint = "(max-width: 760px)"
const collapsedNavigationKey = "smith-web-navigation-collapsed"
const filesBreakpoint = "(min-width: 1040px)"
const filesDockKey = "smith-web-files-docked"

function layoutPreference(key: string, fallback = false): boolean {
  try { return (localStorage.getItem(key) ?? String(fallback)) === "true" }
  catch { return fallback }
}
function rememberLayout(key: string, value: boolean) {
  try { localStorage.setItem(key, String(value)) }
  catch { /* Storage may be unavailable; the layout remains usable in this tab. */ }
}

export default function App() {
  const chat = useChat()
  const { host, id, draftKey, view, live, loading } = chat
  const [drafts, setDrafts] = useTabDrafts()
  const entry = drafts[draftKey]
  const draft = entry?.afterMessage !== undefined && live ? "" : entry?.text ?? ""
  const setDraft = (text: string) => setDrafts(all => {
    if (text) return { ...all, [draftKey]: { text } }
    const { [draftKey]: previous, ...other } = all
    return previous ? other : all
  })
  useEffect(() => {
    if (!id || loading || entry?.afterMessage === undefined) return
    const start = entry.afterMessage === null ? 0 : view.history.findIndex(row => row.id === entry.afterMessage) + 1
    if (!start && entry.afterMessage !== null) return
    if (view.history.slice(start).some(row => row.role === "user" && !row.retry && row.content === entry.text.trim())) {
      setDrafts(all => {
        if (all[id] !== entry) return all
        const { [id]: _delivered, ...other } = all
        return other
      })
    }
  }, [id, entry, view.history, loading, setDrafts])
  const [archiveError, setArchiveError] = useState("")
  const [query, setQuery] = useState("")
  const [sidebar, setSidebar] = useState(false)
  const [narrowNavigation, setNarrowNavigation] = useState(() => matchMedia(navigationBreakpoint).matches)
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => layoutPreference(collapsedNavigationKey))
  const [wideFiles, setWideFiles] = useState(() => matchMedia(filesBreakpoint).matches)
  const [desktopFilesOpen, setDesktopFilesOpen] = useState(() => layoutPreference(filesDockKey, false))
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false)
  const fileTrigger = useRef<HTMLButtonElement>(null)
  const fileTabs = useRef(new Map<string, FileTabs>())
  // A catalog refresh can also remove owners deleted in another tab or during partial cleanup.
  useEffect(() => {
    if (!host) return
    const owners = new Set([...chat.sessions, ...chat.projects].map(row => row.id))
    for (const key of fileTabs.current.keys()) {
      const [owner] = JSON.parse(key)
      if (!owners.has(owner)) fileTabs.current.delete(key)
    }
    setDrafts(all => {
      const stale = Object.keys(all).filter(key => key !== "new" && !owners.has(key.replace(/^project:/, "")))
      if (!stale.length) return all
      const next = { ...all }
      for (const key of stale) delete next[key]
      return next
    })
  }, [host, chat.sessions, chat.projects, setDrafts])
  const drawerOpen = narrowNavigation && sidebar
  const navigationVisible = narrowNavigation ? drawerOpen : !desktopCollapsed
  const navigationLabel = narrowNavigation ? "打开导航" : desktopCollapsed ? "展开左侧栏" : "收起左侧栏"
  const [page, setPage] = useState(currentPage)
  const archives = page === "archive"
  const workspacePage = page === "workspaces"
  const settingsPage = page === "settings"
  useEffect(() => {
    const navigate = () => { setArchiveError(""); setPage(currentPage()); setPanel(null); setSidebar(false) }
    window.addEventListener("hashchange", navigate)
    return () => window.removeEventListener("hashchange", navigate)
  }, [])
  function showWorkspacePage(open: boolean) {
    const hash = open ? "#workspaces" : ""
    if (location.hash !== hash) location.hash = hash
    setPage(open ? "workspaces" : "")
    setPanel(null)
    setSidebar(false)
  }
  const [panel, setPanel] = useState<Panel>(null)
  const [managedProjectId, setManagedProjectId] = useState<string>()
  const [mountChoice, setMountChoice] = useState<{ scopeId: string; mountId: string }>()
  const managedProject = chat.projects.find(row => row.id === managedProjectId)
  const [menuPoint, setMenuPoint] = useState<MenuPoint>()
  const [deletingProject, setDeletingProject] = useState<string>()
  const [managedId, setManagedId] = useState<string | null>(null)
  const managedSession = chat.sessions.find(row => row.id === managedId)
  const managementTrigger = useRef<HTMLElement | null>(null)
  const composerSelection = useRef<{ id: string | null; start: number; end: number } | null>(null)
  const [modelMenu, setModelMenu] = useState(false)
  const [switchingModel, setSwitchingModel] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const streamBox = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const previousHeight = useRef<{ id: string; height: number; offset: number } | null>(null)
  useLayoutEffect(() => {
    const anchor = previousHeight.current
    const box = streamBox.current
    if (!anchor || !box) return
    if (anchor.id === id && view.offset < anchor.offset) {
      box.scrollTop += box.scrollHeight - anchor.height
      atBottom.current = false
    }
    if (!chat.loadingEarlier || anchor.id !== id) previousHeight.current = null
  }, [id, view.offset, chat.loadingEarlier])
  const menu = useRef<HTMLDivElement>(null)
  const toolsDialog = useRef<HTMLDialogElement>(null)
  const drawer = useRef<HTMLElement>(null)
  const openDrawer = useRef<HTMLButtonElement>(null)
  const session = chat.sessions.find(row => row.id === id)
  const projectId = id ? session?.projectId : chat.draftProject
  const project = projectId ? chat.projects.find(row => row.id === projectId) : undefined
  const projectClosed = !!session?.archived || !!projectId && (!project || project.archived)
  const [access, setAccess] = useState<{ scope: ToolScope; mounts: SessionWorkspace[] }>()
  useEffect(() => {
    if (!host || !id || !session || projectClosed) { setAccess(undefined); return }
    let valid = true
    async function load() {
      const scope = await host!.chats.workspaces.snapshot(id!)
      if (!valid) return
      if (!scope.ok) { setAccess(undefined); chat.setError(scope.msg); return }
      const mounts = await host!.chats.workspaces.listMounts(scope.data)
      if (!valid) return
      if (mounts.ok) setAccess({ scope: scope.data, mounts: mounts.data })
      else { setAccess(undefined); chat.setError(mounts.msg) }
    }
    void load().catch(error => { if (valid) { setAccess(undefined); chat.setError(String(error)) } })
    return () => { valid = false }
  }, [host, id, session, project, projectClosed])
  const current = id && access?.scope.id === id && session?.membershipVersion === access.scope.membershipVersion ? access : undefined
  const mounts = id ? current?.mounts ?? [] : project?.workspaces.filter(m => m.builtIn !== "disabled") ?? []
  const defaultId = id ? current?.scope.defaultMountId : project?.defaultMountId
  const scopeId = id ?? projectId
  const mount = mounts.find(m => m.id === (mountChoice?.scopeId === scopeId ? mountChoice?.mountId : undefined)) ?? mounts.find(m => m.id === defaultId) ?? mounts[0]
  const workspaceId = mount?.workspaceId
  const filesOpen = Boolean(workspaceId && !projectClosed && !session?.unreadable && !page && (wideFiles ? desktopFilesOpen : mobileFilesOpen && !panel))
  const [physical, setPhysical] = useState<WebWorkspace>()
  const [openError, setOpenError] = useState("")
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!host || !workspaceId || !filesOpen) return
    let active = true
    setOpenError("")
    void host.openWorkspace(workspaceId).then(result => {
      if (!active) return
      if (result.ok) setPhysical(result.data)
      else { setPhysical(undefined); setOpenError(result.msg) }
    })
    return () => { active = false }
  }, [host, workspaceId, filesOpen, retry])
  const workspace = useMemo(() => {
    if (!host || !physical || physical.id !== workspaceId || !mount || projectClosed || session?.unreadable) return undefined
    if (current) return scopedWorkspace(current.scope, mount, physical, host.chats.workspaces)
    if (!id && project) return scopedWorkspace({ id: project.id, version: project.version }, mount, physical, host.projects)
    return undefined
  }, [host, physical, workspaceId, mount, projectClosed, session?.unreadable, current, id, project])
  const canAddWorkspace = Boolean(host && !loading && !chat.creating && !projectClosed && (!id || current) && !session?.unreadable)
  const filesLabel = workspaceId ? filesOpen ? "收起工作区" : "展开工作区" : !id && chat.draftBuiltIn ? "展开工作区" : "添加浏览器工作区"
  const settings = useSyncExternalStore(host?.subscribeSettings ?? noSubscription, host?.settings ?? noSettings)
  const providerId = session?.providerId ?? settings?.defaultModel?.providerId
  const modelName = session?.modelName ?? settings?.defaultModel?.modelName
  const provider = settings?.providers.find(item => item.id === providerId)
  const demo = !providerId || providerId === "demo"
  const modelLabel = demo ? "Smith Local" : (provider?.name ?? "提供方已移除") + " · " + modelName
  const expectedModel = { providerId: providerId ?? "demo", modelName: modelName ?? "smith-local",
    ...(provider && modelName && { routeKey: routeKey(provider, modelName) }) }
  const progress = useMemo(() => view.progress ?? countConversationProgress(view.history), [view.progress, view.history])
  const status = view.status
  const unfinishedTaskId = status?.status === "unfinished" ? status.taskId : undefined
  const waiting = status?.status === "waiting_user_reply" || status?.status === "waiting_approval"
  const inputLocked = loading || projectClosed || chat.creating || switchingModel || !!view.readError || !!session?.unreadable || !host
  const planning = chat.mode === "plan"
  const locked = inputLocked || Boolean(live) || waiting
  const last = view.history.at(-1)
  const welcome = !projectClosed && !view.readError && !loading && !view.history.length && !live && !waiting

  function toggleNavigation() {
    if (narrowNavigation) {
      setSidebar(true)
      return
    }
    setDesktopCollapsed(!desktopCollapsed)
    rememberLayout(collapsedNavigationKey, !desktopCollapsed)
  }
  function choose(target: string | null, projectId?: string) {
    if (page) showWorkspacePage(false)
    chat.select(target, projectId)
    setSidebar(false)
    setModelMenu(false)
    atBottom.current = true
  }
  function newChat() {
    setQuery("")
    choose(null)
  }
  function showSettings() {
    location.hash = "settings/models"
    setPage("settings"); setPanel(null); setSidebar(false); setModelMenu(false)
  }
  function showPanel(target: Panel | "settings") {
    if (target === "settings") { showSettings(); return }
    setPanel(target)
    setSidebar(false)
    setModelMenu(false)
  }
  function manageProject(target?: string, point?: MenuPoint) {
    setMenuPoint(point)
    setManagedProjectId(target)
    if (point) { setModelMenu(false); setPanel("project") }
    else showPanel("project")
  }
  function projectActions(item: Project) {
    return (_element: HTMLButtonElement, point: MenuPoint) => manageProject(item.id, point)
  }
  function showFiles(open: boolean) {
    setSidebar(false)
    setModelMenu(false)
    if (wideFiles) {
      setDesktopFilesOpen(open)
      rememberLayout(filesDockKey, open)
      if (open) requestAnimationFrame(() => document.getElementById("workspace-files")?.focus())
    } else setMobileFilesOpen(open)
    if (!open) requestAnimationFrame(() => fileTrigger.current?.focus())
  }
  async function attachFiles(existingId?: string, mode?: "read-only" | "read-write", text?: string) {
    const target = await chat.addBrowserWorkspace(existingId, mode)
    if (!target) return
    if (!id || text) setDrafts(all => {
      const next = { ...all }
      if (!id) delete next[draftKey]
      const value = text ? { text } : all[draftKey]
      if (value) next[target] = value
      return next
    })
    setMountChoice(undefined)
    showFiles(true)
  }
  async function addFiles(text?: string) {
    try { await attachFiles(undefined, undefined, text) } catch (error) { chat.setError(error instanceof Error ? error.message : String(error)) }
  }
  function manage(target: string, trigger: HTMLElement, point?: MenuPoint) {
    setMenuPoint(point)
    managementTrigger.current = trigger
    setManagedId(target)
    setPanel("chat")
    if (!drawer.current?.contains(trigger)) setSidebar(false)
    setModelMenu(false)
  }
  function rememberCaret() {
    const field = input.current
    composerSelection.current = field && document.activeElement === field
      ? { id, start: field.selectionStart, end: field.selectionEnd } : null
  }
  function closeManagement() {
    setPanel(null)
    setManagedId(null)
    const caret = composerSelection.current
    composerSelection.current = null
    requestAnimationFrame(() => {
      if (caret && caret.id === id && managedId !== id && input.current) {
        input.current.focus()
        input.current.setSelectionRange(caret.start, caret.end)
      } else if (managementTrigger.current?.offsetParent && getComputedStyle(managementTrigger.current).visibility === "visible") managementTrigger.current.focus()
      else if (openDrawer.current?.offsetParent) openDrawer.current.focus()
      else input.current?.focus()
    })
  }
  useEffect(() => {
    if (panel === "chat" && !managedSession) closeManagement()
  }, [panel, managedSession])
  useEffect(() => {
    if (panel === "project" && managedProjectId && !managedProject) setPanel(null)
  }, [panel, managedProjectId, managedProject])
  async function send(continuation = false) {
    const message = continuation ? "请从上一条回复截断的地方继续。" : draft.trim()
    if (inputLocked || !message) return
    atBottom.current = true
    const submitted = { text: draft, afterMessage: last?.id ?? null }
    const { accepted, target } = await chat.enqueue(message, expectedModel, target => {
      if (continuation) return
      setDrafts(all => {
        if (all[draftKey] !== entry) return all
        const { [draftKey]: _sent, ...other } = all
        return { ...other, [target]: submitted }
      })
    })
    if (!continuation && target) setDrafts(all => {
      if (all[target] !== submitted) return all
      const { [target]: _sent, ...other } = all
      return accepted ? other : { ...other, [target]: { text: submitted.text } }
    })
  }
  useEffect(() => {
    const element = streamBox.current
    if (element && atBottom.current) element.scrollTop = element.scrollHeight
  }, [view, live, loading])
  useEffect(() => {
    const field = input.current
    if (!field) return
    field.style.height = "auto"
    field.style.height = Math.min(field.scrollHeight, 168) + "px"
  }, [draft])
  useEffect(() => {
    if (!modelMenu) return
    function outside(e: PointerEvent) { if (!menu.current?.contains(e.target as Node)) setModelMenu(false) }
    function escape(e: KeyboardEvent) { if (e.key === "Escape") setModelMenu(false) }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape) }
  }, [modelMenu])
  useEffect(() => {
    if (panel === "tools") toolsDialog.current?.showModal()
  }, [panel])
  useEffect(() => {
    const media = matchMedia(navigationBreakpoint)
    const resize = () => {
      setNarrowNavigation(media.matches)
      setSidebar(false)
      if (media.matches && drawer.current?.contains(document.activeElement)) openDrawer.current?.focus()
    }
    media.addEventListener("change", resize)
    return () => media.removeEventListener("change", resize)
  }, [])
  useEffect(() => {
    const media = matchMedia(filesBreakpoint)
    const resize = () => {
      if (document.getElementById("workspace-files")?.contains(document.activeElement))
        requestAnimationFrame(() => fileTrigger.current?.focus())
      setMobileFilesOpen(false)
      setWideFiles(media.matches)
    }
    media.addEventListener("change", resize)
    return () => media.removeEventListener("change", resize)
  }, [])
  useEffect(() => {
    if (!drawerOpen) return
    const side = drawer.current
    const opener = openDrawer.current
    side?.querySelector<HTMLElement>("button")?.focus()
    function handle(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return
      if (e.key === "Escape") setSidebar(false)
      if (e.key !== "Tab" || !side) return
      const buttons = [...side.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter(el => el.offsetParent)
      if (e.shiftKey && document.activeElement === buttons[0]) { e.preventDefault(); buttons.at(-1)?.focus() }
      else if (!e.shiftKey && document.activeElement === buttons.at(-1)) { e.preventDefault(); buttons[0]?.focus() }
    }
    document.addEventListener("keydown", handle)
    return () => {
      document.removeEventListener("keydown", handle)
      if (document.activeElement === document.body || side?.contains(document.activeElement)) opener?.focus()
    }
  }, [drawerOpen])

  async function changeModel(provider: string | null, name = "") {
    setModelMenu(false)
    setSwitchingModel(true)
    try {
      const target = await chat.changeModel(provider, name)
      if (!id && target) setDrafts(all => {
        if (!all[draftKey]) return all
        const { [draftKey]: freshDraft, ...existing } = all
        return { ...existing, [target]: existing[target] || freshDraft }
      })
    }
    catch (error) { chat.setError(error instanceof Error ? error.message : String(error)) }
    finally { setSwitchingModel(false) }
  }
  function pinnedFirst(a: { pinned?: boolean }, b: { pinned?: boolean }) {
    return Number(!!b.pinned) - Number(!!a.pinned)
  }
  function sessionList(rows: SessionMeta[]) {
    return <ul>{rows.sort(pinnedFirst).map(row => <li key={row.id}><SidebarRow openMenu={(element, point) => manage(row.id, element, point)} onMouseDown={rememberCaret}
      title={row.title} aria-current={row.id === id ? "page" : undefined} className={"nav-item" + (row.id === id ? " selected" : "")}
      onClick={() => choose(row.id)} disabled={!host || chat.creating}><Icon name="chat" size={15}/><span>{row.title}</span>
      {row.pinned && <PinMark/>}
      {row.deleting ? <small className="chat-unreadable">待清理</small> : row.unreadable && <small className="chat-unreadable">读取失败</small>}</SidebarRow></li>)}</ul>
  }
  const matches = (name: string) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const byProject = new Map<string | undefined, SessionMeta[]>()
  for (const row of chat.sessions) {
    if (row.archived || !matches(row.title)) continue
    const group = byProject.get(row.projectId)
    if (group) group.push(row)
    else byProject.set(row.projectId, [row])
  }
  const independent = byProject.get(undefined) ?? []
  const projects = chat.projects.filter(item => !item.archived && (matches(item.name) || byProject.has(item.id))).sort(pinnedFirst)
  const archived = chat.projects.filter(item => item.archived)
  const archivedIds = new Set(archived.map(item => item.id))
  const archivedChats = chat.sessions.filter(row => row.archived && !archivedIds.has(row.projectId ?? ""))
  const missing = [...byProject.keys()].filter(key => key && !chat.projects.some(item => item.id === key))
  function projectGroup(item: Project) {
    return <div key={item.id} className="project-group">
      <div className="project-row"><SidebarRow openMenu={projectActions(item)} type="button" className={"nav-item" + (item.id === projectId ? " selected" : "")}
        disabled={chat.creating} title={item.name} onClick={() => choose(null, item.id)}>
        <Icon name="folder" size={15}/><span>{item.name}</span>{item.pinned && <PinMark/>}</SidebarRow>
        <button type="button" className="project-add" aria-label={"在" + item.name + "中新建对话"} title="在项目中新建对话"
          disabled={chat.creating} onClick={() => { setQuery(""); choose(null, item.id) }}><Icon name="plus" size={16}/></button>
      </div>{sessionList(byProject.get(item.id) ?? [])}
    </div>
  }
  return <ColumnLayout enabled={wideFiles && !page} navigationVisible={navigationVisible} onSettings={showSettings}><div className="app-shell">
    {drawerOpen && <button className="scrim" tabIndex={-1} aria-label="关闭导航" onClick={() => setSidebar(false)}/>}
    <aside id="workspace-navigation" className={"sidebar" + (drawerOpen ? " open" : "")} ref={drawer} aria-label="工作区导航"
      hidden={!narrowNavigation && desktopCollapsed} inert={!navigationVisible}
      role={drawerOpen ? "dialog" : undefined} aria-modal={drawerOpen || undefined}>
      <header className="brand"><span className="brand-icon"><img src={logo} alt=""/></span>
        <span className="brand-name">Smith<span>.</span></span>
        <button className="mobile-close icon-button" aria-label="收起导航" onClick={() => setSidebar(false)}><Icon name="x"/></button>
      </header>
      <div className="nav-main">
        <button className="new-chat" disabled={!host || chat.creating} onClick={newChat}><Icon name="pen" size={17}/>新对话</button>
        <button className="new-project" disabled={!host || chat.creating} onClick={() => { setQuery(""); manageProject() }}><Icon name="folderPlus" size={17}/>新建项目</button>
      </div>
      <label className="nav-search"><Icon name="search" size={16}/><input type="search" aria-label="搜索项目和对话" placeholder="搜索项目和对话" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <section className="history-nav">
        {projects.length > 0 && <><h2 className="project-nav-heading">项目</h2>{projects.map(projectGroup)}</>}
        <h2 className="project-nav-heading">独立对话</h2>
        {independent.length ? sessionList(independent) : <p className="empty-sessions">{loading ? "正在读取…" : query ? "没有匹配的独立对话" : "发送第一条消息后，对话会出现在这里。"}</p>}
        {missing.length > 0 && <><h2>所属项目不可用</h2>
          {missing.map(key => <div key={key}>{sessionList(byProject.get(key) ?? [])}</div>)}</>}
      </section>
      <div className="sidebar-foot">
        <button className={"nav-item" + (archives ? " selected" : "")} aria-current={archives ? "page" : undefined} onClick={() => { location.hash = "archive"; setSidebar(false) }}><Icon name="archive"/>归档</button>
        <button className={"nav-item" + (workspacePage ? " selected" : "")} aria-current={workspacePage ? "page" : undefined} disabled={!host} onClick={() => showWorkspacePage(true)}><Icon name="folder"/>工作区</button>
        <button className={"nav-item" + (settingsPage ? " selected" : "")} aria-current={settingsPage ? "page" : undefined} disabled={!host} onClick={showSettings}><Icon name="settings"/>设置</button>
        <div className="local-profile"><span className="profile-icon"><Icon name="terminal" size={17}/></span>
          <span><strong>{project?.name ?? mount?.label ?? "独立对话"}</strong><small>{projectId && !project ? "项目不可用" : projectClosed ? "已归档" : project ? "项目工作区" : workspaceId?.startsWith("directory-") ? "本地文件夹" : workspaceId ? "浏览器存储" : !id && chat.draftBuiltIn ? "自带工作区" : "未关联工作区"}</small></span></div>
      </div>
    </aside>
    <ChatColumn inert={drawerOpen}><header className="workspace-header">
      <div className="headline"><button type="button" ref={openDrawer} className="navigation-toggle icon-button" aria-label={navigationLabel}
        title={navigationLabel} aria-expanded={navigationVisible} aria-controls="workspace-navigation" onClick={toggleNavigation}><Icon name="panel"/></button>
        {page ? <strong>{settingsPage ? "设置" : archives ? "归档" : "工作区"}</strong> : <><span className="workspace-label" title={project?.name}>{projectId ? project?.name ?? "项目不可用" : "独立对话"}</span>
        <i>/</i>{session ? <button className="chat-title" aria-label="管理当前对话" aria-haspopup="dialog" title="管理当前对话" onClick={e => manage(session.id, e.currentTarget)}>
          <strong>{session.title}</strong><Icon name="chevron" size={12}/></button> : <strong>新对话</strong>}</>}</div>
      {page ? <button className="tools-trigger" onClick={() => showWorkspacePage(false)}>返回对话</button> : <div className="header-actions">
        <button className="tools-trigger chat-workspace-trigger" disabled={!canAddWorkspace} aria-label="对话工作区" title="对话工作区" onClick={() => showPanel("workspace")}><Icon name="folder" size={16}/><span>工作区</span></button>
        <button className="tools-trigger catalog-trigger" aria-label="可用工具" title="可用工具" disabled={!host} onClick={() => showPanel("tools")}><Icon name="tools" size={16}/><span>可用工具</span></button>
        <button type="button" ref={fileTrigger} className="navigation-toggle workspace-toggle icon-button" disabled={workspaceId ? !host || projectClosed : !canAddWorkspace}
          aria-label={filesLabel} title={filesLabel} aria-expanded={filesOpen} aria-controls={workspaceId ? "workspace-files" : undefined}
          aria-haspopup={wideFiles ? undefined : "dialog"}
          onClick={() => workspaceId ? showFiles(!filesOpen) : void addFiles()}><Icon name="panelRight"/></button>
      </div>}
    </header>
    {archives ? <section className="archive-page">
      <div><h1>归档</h1><p>归档保留历史和文件。恢复项目时，单独归档的对话仍会留在这里。</p>
      <h2>已归档项目 · {archived.length}</h2>
      {archived.map(item => {
        const children = chat.sessions.filter(row => row.projectId === item.id)
        return <article key={item.id}><div className="archive-row"><Icon name="folder"/>
          <SidebarRow className="archive-chat" openMenu={projectActions(item)} onClick={() => manageProject(item.id)}>{item.name}</SidebarRow>
          <button className="secondary" onClick={() => manageProject(item.id)}>管理项目</button></div>
          {children.length > 0 && <details><summary>查看 {children.length} 个对话</summary>
            {children.map(row => <button className="archive-chat" key={row.id} onClick={() => choose(row.id)}>{row.title}</button>)}</details>}
        </article>
      })}
      <h2>已归档对话 · {archivedChats.length}</h2>
      {archivedChats.map(row => <article className="archive-row" key={row.id}><Icon name="chat"/>
        <button className="archive-chat" onClick={() => choose(row.id)}>{row.title}</button>
        <button className="secondary" onClick={e => manage(row.id, e.currentTarget)}>管理对话</button>
        <button className="primary" onClick={async () => {
          if (!host) return
          setArchiveError("")
          const result = await host.chats.restore(row.id)
          if (!result.ok) setArchiveError(result.msg)
          else { await chat.refresh(); choose(row.id) }
        }}>恢复对话</button></article>)}
      {!archived.length && !archivedChats.length && <p>暂无归档。右键或长按项目、对话即可归档。</p>}
      {archiveError && <p role="alert">{archiveError}</p>}</div>
    </section> : workspacePage ? host && <Suspense fallback={<p className="loading" role="status">正在读取…</p>}><WorkspacePage host={host} sessions={chat.sessions} projects={chat.projects} selected={mount?.workspaceId ?? workspaceId}
      openProject={manageProject} openSession={choose}/></Suspense> : settingsPage ? host && settings && <SettingsPage host={host} settings={settings}/> : <><div className="scroll-area" ref={streamBox} onScroll={e => { const box = e.currentTarget; atBottom.current = box.scrollHeight-box.scrollTop-box.clientHeight < 80 }}>
      <div className={"flow" + (welcome ? " welcome-flow" : "")}>
        {loading && !live && <p className="loading" role="status">正在读取对话…</p>}
        {projectClosed && <p className="notice">{project?.archived ? "项目已归档，可在此查看对话历史。" : session?.archived ? "对话已归档，恢复后可继续。" : "所属项目不可用，历史已保留。"}
          {session && !project?.archived && <button className="text-action" onClick={async () => {
            if (!host) return
            const result = session.archived ? await host.chats.restore(session.id) : await host.chats.setProject(session.id, null)
            if (!result.ok) chat.setError(result.msg)
            else { await chat.refreshSession(session.id) }
          }}>{session.archived ? "恢复对话" : "移回独立对话"}</button>}</p>}
        {projectClosed && !live && waiting && <button className="text-action" type="button" onClick={() => void chat.stop()}>停止此轮</button>}
        {welcome && <Welcome demo={demo} planning={chat.mode === "plan"} onPick={(text, needsWorkspace) => { if (needsWorkspace && !workspaceId && canAddWorkspace) void addFiles(text); else setDraft(text); input.current?.focus() }}/>}
        {session?.deleting && <p className="notice">此对话删除尚未完成。<button type="button" className="text-action" onClick={() => void host!.deleteChat(session).then(async result => { await chat.refreshSession(session.id); if (!result.ok) chat.setError(result.msg) })}>重试删除对话</button></p>}
      {view.readError && <p className="notice" role="alert">暂时无法读取这段对话。{view.readError}
          <button type="button" className="text-action" onClick={() => id && void chat.refreshSession(id)}>重新读取</button></p>}
        {view.offset > 0 && <button type="button" className="text-action" disabled={chat.loadingEarlier}
          onClick={() => {
            if (id && streamBox.current) previousHeight.current = { id, height: streamBox.current.scrollHeight, offset: view.offset }
            void chat.loadEarlier()
          }}>{chat.loadingEarlier ? "正在加载…" : "加载更早的消息"}</button>}
        <History messages={view.history}/>
        {!live && last?.role === "assistant" && last.stopReason === "length" &&
          <button type="button" className="secondary continue-reply" disabled={locked} onClick={() => void send(true)}>继续生成</button>}
        {live && <>{live.optimistic && view.offset + view.history.length <= live.startCount && <TextMessage user text={live.optimistic}/>}
          <TextMessage text={live.stream} progress={live.progress}/></>}
        {!projectClosed && !live && status?.status === "waiting_user_reply" && <Questions key={status.pending.callId} pending={status.pending}
          onAnswer={answers => void chat.perform(agent => agent.resume(status.pending.callId, answers), "", expectedModel)} onStop={() => void chat.stop()}/>}
        {!projectClosed && !live && status?.status === "waiting_approval" && <ApprovalRequest pending={status.pending}
          onDecide={allow => void chat.perform(agent => allow ? agent.approvals.approve(status.pending.approvalId) : agent.approvals.deny(status.pending.approvalId), "", expectedModel)}/>}
        {!live && status?.status === "unfinished" && <p className="notice">此轮执行尚未结束。
          {unfinishedTaskId && !projectClosed && <button type="button" className="text-action" disabled={locked}
            onClick={() => void chat.perform(agent => agent.resumeTask(unfinishedTaskId), "", expectedModel)}>恢复原任务</button>}
          <button className="text-action" onClick={() => void chat.stop()}>停止此轮</button></p>}
        {status?.unresolvedOperations?.map(op => <OperationRecovery key={op.operationId} toolName={op.toolName}
          disabled={locked || status.status !== "idle"} onCheck={() => chat.checkOperation(op.operationId)}
          onRetry={() => chat.perform(agent => agent.operations.retry(op.operationId, { requireNotCompleted: true }), "", expectedModel)}/>)}
      </div>
    </div>
    <div className="composer-wrap"><div className="composer-inner">
      {chat.error && <div className="error-bar" role="alert"><span>{chat.error}</span>
        <button className="icon-button" aria-label="关闭提示" onClick={() => chat.setError("")}><Icon name="x" size={14}/></button></div>}
      <InputQueue onContinue={!live && status?.status === "idle" && !projectClosed
        ? () => void chat.continueQueue(expectedModel) : undefined} items={chat.queued} taskId={live ? unfinishedTaskId : undefined} disabled={inputLocked}
        update={(key, text) => chat.changeInput(queue => queue.update(key, text))}
        remove={key => chat.changeInput(queue => queue.delete(key))}
        steer={(key, taskId) => chat.changeInput(queue => queue.steer(key, taskId))}/>
      {planning && !projectClosed && <div className="plan-notice"><Icon name="list" size={15}/>规划模式 · 仅分析与制定计划，不修改文件</div>}
      <form className="composer" onSubmit={e => { e.preventDefault(); send() }}>
        <textarea rows={1} ref={input} disabled={!host || loading || projectClosed} aria-label="消息" placeholder={projectClosed ? "此项目的历史对话仅供查阅" : live || waiting ? "添加到待发送队列…" : planning ? "描述目标，先制定计划…" : "给 Smith 发送消息…"}
          value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); send() }
          }}/>
        <div className="composer-tools">
          <label className={"mode-picker" + (planning ? " planning" : "")}
            title={chat.modeLocked ? "任务和排队消息结束后可切换" : planning ? "分析、提问和制定计划，不修改文件" : "按当前权限执行任务"}>
            <Icon name={planning ? "list" : "tools"} size={15}/>
            <select aria-label="任务模式" value={chat.mode} disabled={locked || chat.modeLocked}
              onChange={e => chat.changeMode(e.target.value === "plan" ? "plan" : "execute")}>
              <option value="execute">Build</option>
              <option value="plan">Plan</option>
            </select>
            <Icon name="chevron" size={12}/>
          </label>
          <div className="model-control" ref={menu}>
            <button type="button" className="model-button" disabled={locked} aria-label="切换模型"
              aria-expanded={modelMenu} onClick={() => setModelMenu(!modelMenu)}>
              <Icon name="chip" size={15}/><span title={modelLabel}>{modelLabel}</span><Icon name="chevron" size={12}/></button>
            {modelMenu && <div className="model-pop" role="group" aria-label="当前对话模型"><h3>当前对话模型</h3>
              <button type="button" onClick={() => changeModel(null)}>跟随默认设置{!session?.providerId && <Icon name="check" size={16}/>}</button>
              <button type="button" onClick={() => changeModel("demo","smith-local")}>本地演示 · Smith Local{session?.providerId === "demo" && <Icon name="check" size={16}/>}</button>
              {settings?.providers.map(item => <div className="model-provider" key={item.id} role="group" aria-label={item.name}>
                <h4>{item.name}</h4>
                {item.models.map(model => <button type="button" key={model} aria-label={item.name + " · " + model}
                  aria-pressed={session?.providerId === item.id && session.modelName === model}
                  onClick={() => changeModel(item.id, model)}>
                  <span>{model}</span>{session?.providerId === item.id && session.modelName === model && <Icon name="check" size={16}/>}
                </button>)}
              </div>)}
              <button type="button" onClick={() => showPanel("settings")}>管理提供方<Icon name="diagonal" size={14}/></button>
              {Boolean(settings?.providers.length) && <p className="model-routing">发送时，会话上下文会发往选中的提供方。</p>}
            </div>}
          </div>
          <div className="composer-send-actions">{live && <button className="send stop" type="button" aria-label="停止生成" title="停止生成" onClick={() => void chat.stop()}><Icon name="stop" size={16}/></button>}
            {(!live || draft.trim()) && <button className="send" type="submit" aria-label="发送消息" title={live || waiting ? "加入队列" : "发送消息"} disabled={inputLocked || !draft.trim()}><Icon name="up" size={20}/></button>}</div>
        </div>
      </form>
      <div className="composer-foot"><span><span className="connection-dot"/>{demo ? "本地演示" : provider?.hasKey ? "自带密钥" : "检查提供方设置"}</span>
        {!loading && !view.readError && !session?.unreadable && <span className="conversation-count"
          title="当前对话的已记录历史：独立提问算一轮，助手回复或发起工具调用算一步。">
          {!view.progress && view.offset > 0 && "已加载 "}{progress.turns} 轮 · {progress.steps} 步
        </span>}
        <span className="key-hint">Enter 发送 <i>·</i> Shift + Enter 换行</span>
        <ContextMeter key={draftKey} mode={chat.mode} lastMode={status?.mode} host={host} sessionId={id} draft={draft} model={expectedModel} modelLabel={modelLabel}
          workspaceId={workspaceId} projectId={projectId}
          textOnly={Boolean(modelName && provider?.textOnlyModels.includes(modelName))}
          snapshot={live?.contextUsage === undefined ? status?.contextUsage : live.contextUsage}
          available={Boolean(host && !projectClosed && (live || !loading) && !view.readError && !session?.unreadable)}
          busy={Boolean(live || chat.creating || switchingModel || (status && status.status !== "idle"))}
          historyTail={last?.id}/></div>
    </div></div></>}</ChatColumn>
    {panel === "workspace" && host && <ChatWorkspace host={host} session={session} mounts={mounts} defaultId={defaultId} project={project}
      draftBuiltIn={chat.draftBuiltIn} setDraftBuiltIn={chat.setDraftBuiltIn}
      sessions={chat.sessions} projects={chat.projects} add={attachFiles} close={() => setPanel(null)} manage={() => showWorkspacePage(true)}
      refresh={async () => { setMountChoice(undefined); await chat.refresh() }}/> }
    {panel === "project" && host && (!managedProjectId || managedProject) && <ProjectPanel point={menuPoint} key={managedProject?.id ?? "new"} host={host} project={managedProject} privateIds={privateWorkspaceIds(chat.projects, chat.sessions)} sessionCount={chat.sessions.filter(row => row.projectId === managedProjectId).length}
      onNewChat={() => { setPanel(null); setQuery(""); choose(null, managedProjectId) }}
      onDelete={() => { setPanel(null); setSidebar(false); setDeletingProject(managedProjectId) }}
      onClose={() => setPanel(null)} onChange={async created => {
        await chat.projectChanged()
        if (created) choose(null, created.id)
      }}/>}
    {filesOpen && !workspace && openError && <aside className="sw-panel"><p role="alert">{openError}</p>
      <button className="secondary" onClick={() => setRetry(n => n + 1)}>重试打开</button></aside>}
    {host && workspace && <FilesPanel key={workspace.id} host={host} workspace={workspace}
      tabCache={fileTabs.current} docked={wideFiles} open={filesOpen} onClose={() => showFiles(false)} switching={chat.creating}
      project={project} defaultId={defaultId} mounts={mounts} mount={mount} onSelectMount={mountId => { if (scopeId) setMountChoice({ scopeId, mountId }) }}
      onOpenDirectory={chat.startWorkspaceChat} onBrowserWorkspace={() => choose(null)}/>}
    {host && deletingProject && <DeleteProjectDialog host={host} id={deletingProject}
      onClose={() => setDeletingProject(undefined)} onDelete={async preview => {
        const result = await host.deleteProject(preview)
        if (id && preview.sessionIds.includes(id)) await chat.refreshSession(id)
        else await chat.refresh()
        if (!result.ok) throw new Error(result.msg)
        if (projectId === preview.id) choose(null)
        setDeletingProject(undefined)
      }}/>}
    {panel === "chat" && managedSession && host && <ChatSettings key={managedSession.id} host={host} session={managedSession}
      point={menuPoint} projects={chat.projects}
      active={chat.isRunning(managedSession.id)} current={managedSession.id === id ? {
        idle: !loading && !live && status?.status === "idle", unresolved: Boolean(status?.unresolvedOperations?.length),
        hasMessages: (status?.messageCount ?? view.history.length) > 0
      } : undefined} onClose={closeManagement} onChanged={async warning => {
        await chat.refreshSession(managedSession.id)
        if (warning) chat.setError(warning)
      }}/>}
    {panel === "tools" && host && <dialog ref={toolsDialog} className="tools-dialog" aria-labelledby="tools-title" onClose={() => setPanel(null)}
      onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <div><header><h2 id="tools-title">可用工具</h2><button className="icon-button" aria-label="关闭工具列表" onClick={() => toolsDialog.current?.close()}><Icon name="x"/></button></header>
      <ToolCatalog tools={host.listTools(id, chat.mode)}/></div>
    </dialog>}
  </div></ColumnLayout>
}
