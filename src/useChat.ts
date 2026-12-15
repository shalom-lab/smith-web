import { useEffect, useRef, useState } from "react"
import { getSessionStatus, type AgentMode, type AgentEvent, type AgentRuntime, type Outcome, type Result, type SessionMeta,
  type ContextUsageSnapshot, type InputQueueEntry, type InputRoute, type Project, type SessionStatus, type StoredMessage } from "smith-agent-harness"
import { openWebHost, type WebHost } from "./host"

interface Checkpoint {
  history: StoredMessage[]
  offset: number
  progress?: { turns: number; steps: number }
  status: SessionStatus | null
  readError?: string
}
interface LiveTurn {
  mode: AgentMode
  optimistic: string
  startCount: number
  stream: string
  progress: string
  contextUsage?: ContextUsageSnapshot | null
}
const empty: Checkpoint = { history: [], offset: 0, status: null }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const draftOwner = (projectId?: string) => projectId ? "project:" + projectId : "new"
const storageKey = (projectId?: string) => "smith-web-draft-storage" + (projectId ? ":" + projectId : "")
const projectKey = "smith-web-draft-project-v2"
function tabValue(key: string) {
  try { return sessionStorage.getItem(key) ?? undefined } catch { return undefined }
}
function rememberTab(key: string, value?: string) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch { /* Selection and drafts still work within this page. */ }
}
export function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new Error(result.msg)
  return result.data
}

export function useChat() {
  const [host, setHost] = useState<WebHost | null>(null)
  const [sessions, setSessions] = useState<SessionMeta[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [draftBuiltIn, setStorage] = useState(true)
  function setDraftBuiltIn(value: boolean) {
    rememberTab(storageKey(draftProject), value ? "on" : "off")
    setStorage(value)
  }
  const [draftProject, setDraftProject] = useState<string | undefined>(() => tabValue(projectKey))
  const projectRefresh = useRef<Promise<unknown> | undefined>(undefined)
  const [id, setId] = useState<string | null>(null)
  const draftKey = id ?? draftOwner(draftProject)
  const selected = useRef<string | null>(null)
  const [view, setView] = useState<Checkpoint>(empty)
  const [preferredMode, setPreferredMode] = useState<AgentMode>()
  const [queued, setQueued] = useState<InputQueueEntry[]>([])
  const queueRevision = useRef(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [runs, setRuns] = useState<Record<string, LiveTurn>>({})
  const activeMode = view.status && view.status.status !== "idle" ? view.status.mode ?? "execute" : undefined
  const queueMode = queued.length ? queued[0].mode ?? "execute" : undefined
  const mode = (id && runs[id]?.mode) || activeMode || queueMode || preferredMode || view.status?.mode || "execute"
  const modeLocked = !!(loading || activeMode || queueMode || id && runs[id])
  function changeMode(next: AgentMode) {
    if (modeLocked) return
    setPreferredMode(next)
    rememberTab("smith:mode:" + draftKey, next)
  }
  const agents = useRef(new Map<string, AgentRuntime>())
  const unreadable = useRef(new Set<string>())
  const viewRevision = useRef(0)
  const minimumHistory = useRef(32)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const directoryRevision = useRef(0)
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)

  async function refreshDirectory(h: WebHost) {
    const version = ++directoryRevision.current
    const [chatResult, projectResult] = await Promise.all([h.listChats(), h.listProjects()])
    const rows = unwrap(chatResult)
    const catalog = unwrap(projectResult)
    if (version !== directoryRevision.current) return
    const ids = new Set(rows.map(row => row.id))
    h.retainSessions(ids)
    // A read-error refresh can supersede a cross-window deletion notification.
    // Reconcile the selection with whichever directory result actually wins.
    if (selected.current && !ids.has(selected.current)) {
      select(h, null)
      setError("此对话已在其他窗口删除。")
    }
    setSessions(rows)
    setProjects(catalog)
    unreadable.current = new Set(rows.filter(row => row.unreadable).map(row => row.id))
    return rows
  }

  async function loadQueue(h: WebHost, sessionId: string) {
    if (selected.current !== sessionId) return
    const version = ++queueRevision.current
    try {
      const items = unwrap(await (agents.current.get(sessionId) ?? h.open(sessionId)).inputQueue.list())
      if (selected.current === sessionId && version === queueRevision.current) setQueued(items)
    } catch (err) {
      if (selected.current === sessionId && version === queueRevision.current) setError(errorText(err))
    }
  }

  async function loadView(h: WebHost, sessionId: string) {
    if (selected.current !== sessionId) return
    const version = ++viewRevision.current
    let checkpoint: SessionStatus | null = null
    try {
      const [messages, status] = await Promise.all([h.chats.getHistoryWindow(sessionId, minimumHistory.current),
        getSessionStatus(h.smith.sessions, sessionId, { includeMessageCount: true }), loadQueue(h, sessionId)])
      if (version !== viewRevision.current || selected.current !== sessionId) return
      checkpoint = unwrap(status)
      setView({ ...unwrap(messages), status: checkpoint })
      if (unreadable.current.delete(sessionId)) await refreshDirectory(h)
    } catch (err) {
      if (version === viewRevision.current) {
        // An idle head is enough to offer confirmed cleanup even if an older page is unreadable.
        setView({ ...empty, status: checkpoint?.status === "idle" ? checkpoint : null, readError: errorText(err) || "读取失败" })
        await refreshDirectory(h).catch(() => {})
      }
    } finally {
      if (version === viewRevision.current) setLoading(false)
    }
  }

  async function loadEarlier() {
    if (!host || !id || selected.current !== id || !view.offset || loadingEarlier) return
    const version = viewRevision.current
    setLoadingEarlier(true)
    try {
      const minimum = view.history.length + 32
      const page = unwrap(await host.chats.getHistoryWindow(id, minimum))
      if (selected.current !== id || version !== viewRevision.current) return
      minimumHistory.current = minimum
      setView(current => ({ ...current, ...page }))
    } catch (err) {
      if (selected.current === id && version === viewRevision.current) setError(errorText(err))
    } finally { if (selected.current === id) setLoadingEarlier(false) }
  }

  function select(h: WebHost, sessionId: string | null, projectId?: string) {
    minimumHistory.current = 32
    setLoadingEarlier(false)
    selected.current = sessionId
    ++viewRevision.current
    setId(sessionId)
    const savedMode = tabValue("smith:mode:" + (sessionId ?? draftOwner(projectId)))
    setPreferredMode(savedMode === "plan" || savedMode === "execute" ? savedMode : undefined)
    setDraftProject(projectId)
    const preference = !sessionId && tabValue(storageKey(projectId))
    setStorage(preference ? preference === "on" : !projectId)
    rememberTab(projectKey, projectId)
    setView(empty)
    setQueued([])
    setError("")
    setLoading(Boolean(sessionId))
    h.selectSession(sessionId)
    if (sessionId) void loadView(h, sessionId)
  }

  useEffect(() => {
    if (!host || id || !draftProject || projects.some(p => p.id === draftProject)) return
    select(host, null)
    setError("原项目已删除，已返回独立对话。")
  }, [host, id, draftProject, projects])

  async function synchronize(h: WebHost, changed?: ReadonlySet<string>) {
    const target = selected.current
    await refreshDirectory(h)
    if (!target || target !== selected.current) return
    if ((!changed || changed.has(target)) && !agents.current.has(target)) {
      await loadView(h, target)
    }
  }

  useEffect(() => {
    let alive = true
    let opened: WebHost | undefined
    async function initialize() {
      const h = await openWebHost({ mcp: true, multiAgent: true })
      if (!alive) { h.close(); return }
      opened = h
      const rows = await refreshDirectory(h)
      if (!alive || !rows) return
      setHost(h)
      const latest = h.selectedSession()
      const restored = rows.some(row => row.id === latest) ? latest : null
      select(h, restored, restored ? undefined : tabValue(projectKey))
    }
    void initialize().catch(err => {
      if (alive) {
        opened?.close()
        opened = undefined
        setHost(null)
        setError(errorText(err))
        setLoading(false)
      }
    })
    return () => {
      alive = false
      ++viewRevision.current
      ++directoryRevision.current
      const disposing = [...agents.current.values()].map(agent => agent.dispose())
      agents.current.clear()
      void Promise.allSettled(disposing).then(() => opened?.close())
    }
  }, [])

  useEffect(() => {
    if (!host) return
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("smith-web-session-updates") : null
    const dirty = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const report = (err: unknown) => setError(errorText(err))
    const onFocus = () => { void synchronize(host).catch(report) }
    const onChange = (event: MessageEvent<unknown>) => {
      if (typeof event.data === "object" && event.data && "queue" in event.data && typeof event.data.queue === "string") {
        void loadQueue(host, event.data.queue)
        return
      }
      if (typeof event.data !== "string") return
      dirty.add(event.data)
      if (timer !== undefined) return
      timer = setTimeout(() => {
        const ids = new Set(dirty)
        dirty.clear()
        timer = undefined
        void synchronize(host, ids).catch(report)
      }, 40)
    }
    channel?.addEventListener("message", onChange)
    window.addEventListener("focus", onFocus)
    const unsubscribe = host.smith.events.subscribe((event: AgentEvent) => {
      if (event.type === "workspaces_changed") {
        void refreshDirectory(host).catch(report)
        return
      }
      if (event.type === "projects_changed") {
        channel?.postMessage("project-directory")
        const updated = refreshDirectory(host)
        projectRefresh.current = updated
        void updated.catch(report)
        return
      }
      if (!("sessionId" in event)) return
      // Local deletion is explicit. Only a missing selection discovered on refresh is external.
      if (event.type === "session_deleted" && selected.current === event.sessionId) select(host, null)
      if (event.type === "input_queue_changed") {
        channel?.postMessage({ queue: event.sessionId })
        void loadQueue(host, event.sessionId)
        return
      }
      if (event.type === "model_start" && selected.current === event.sessionId && agents.current.has(event.sessionId))
        void loadView(host, event.sessionId)
      if (["session_created", "session_renamed", "session_deleted", "session_cleared", "session_saved",
        "session_pin_changed", "session_archive_changed", "session_model_changed", "session_project_changed", "session_workspaces_changed"].includes(event.type)) channel?.postMessage(event.sessionId)
      if (["session_archive_changed", "session_model_changed", "session_project_changed", "session_workspaces_changed"].includes(event.type)) {
        void refreshDirectory(host).catch(err => setError(errorText(err)))
        return
      }
      if (event.type !== "context_ready" && event.type !== "model_delta" && event.type !== "model_start" && event.type !== "tool_call" && event.type !== "tool_progress") return
      const target = event.sessionId
      if (!agents.current.has(target)) return
      setRuns(previous => {
        const entry = previous[target]
        if (!entry) return previous
        const change = event.type === "context_ready" ? { contextUsage: event.contextUsage }
          : event.type === "model_delta" ? { stream: entry.stream + event.detail, progress: "正在生成回复" }
          : event.type === "model_start" ? { stream: "", progress: "Smith 正在思考" }
          : { progress: event.type === "tool_call" ? "正在调用 " + event.detail : event.detail }
        return { ...previous, [target]: { ...entry, ...change } }
      })
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
      window.removeEventListener("focus", onFocus)
      projectRefresh.current = undefined
      channel?.close()
    }
  }, [host])

  function selectCreated(h: WebHost, chat: SessionMeta, original: string | null = null) {
    ++directoryRevision.current
    setSessions(rows => [chat, ...rows.filter(row => row.id !== chat.id)])
    if (selected.current === original) {
      if (!original) {
        rememberTab("smith:mode:" + chat.id, preferredMode)
        rememberTab("smith:mode:" + draftKey)
        rememberTab(storageKey(draftProject))
      }
      select(h, chat.id)
      if (!original) setPreferredMode(preferredMode)
    }
    return chat.id
  }

  async function getOrCreate(h: WebHost, title?: string) {
    if (selected.current) return selected.current
    if (creatingRef.current) throw new Error("正在创建对话")
    creatingRef.current = true
    setCreating(true)
    try {
      const chat = unwrap(await h.createChat({ title, projectId: draftProject, builtIn: draftBuiltIn }))
      return selectCreated(h, chat)
    } finally { creatingRef.current = false; setCreating(false) }
  }

  async function addBrowserWorkspace(existingId?: string, mode?: "read-write" | "read-only") {
    if (!host || creatingRef.current || selected.current !== id) return
    creatingRef.current = true
    setCreating(true)
    try {
      const session = sessions.find(s => s.id === id)
      const builtIn = session?.workspaces.find(m => m.builtIn)
      if (!id) {
        const created = unwrap(await host.createChat({ projectId: draftProject, workspaceId: existingId,
          builtIn: !existingId || draftBuiltIn, mode }))
        return selectCreated(host, created)
      }
      if (!existingId && builtIn) {
        unwrap(await host.chats.workspaces.update(id, builtIn.id, { enabled: true }))
      } else {
        unwrap(await host.addChatWorkspace(id, session?.title, existingId, mode))
      }
      await refreshDirectory(host)
      return id
    } finally { creatingRef.current = false; setCreating(false) }
  }

  async function startWorkspaceChat() {
    if (!host || creatingRef.current) return
    const original = selected.current
    creatingRef.current = true
    setCreating(true)
    try {
      const workspace = unwrap(await host.pickWorkspace())
      if (!workspace || selected.current !== original) return
      const created = unwrap(await host.createChat({ title: workspace.name, workspaceId: workspace.id, mode: "read-write", useAsDefault: true }))
      selectCreated(host, created, original)
    } finally { creatingRef.current = false; setCreating(false) }
  }

  async function perform(action: ((agent: AgentRuntime) => Promise<Result<Outcome> | Result<void>>) | "drain" | null, text = "", expectedModel?: InputRoute,
    onTarget?: (target: string) => void) {
    if (!host || creatingRef.current || id !== selected.current) return { accepted: false, target: id }
    let target: string | undefined
    let claimed = false
    let accepted = false
    try {
      const startCount = view.offset + view.history.length
      target = await getOrCreate(host, text.trim().slice(0, 44) || undefined)
      const active = agents.current.get(target)
      if (active) {
        if (action) return { accepted: false, target }
        onTarget?.(target)
        unwrap(await active.inputQueue.add(text))
        accepted = true
        return { accepted, target }
      }
      onTarget?.(target)
      const agent = host.open(target, expectedModel, mode)
      agents.current.set(target, agent)
      claimed = true
      const key = target
      setRuns(previous => ({ ...previous, [key]: { mode, optimistic: text, startCount, stream: "", progress: "Smith 正在思考" } }))
      setError("")
      const result = action === "drain" ? await agent.inputQueue.drain()
        : action ? await action(agent) : await agent.inputQueue.add(text)
      accepted = result.ok
      if (!result.ok && text) {
        // Only new messages can acknowledge this draft. Older pages may contain the same text.
        const recent = await host.chats.getHistoryWindow(target)
        if (recent.ok) {
          const { offset, history } = recent.data
          accepted = history.some((row, index) => offset + index >= startCount &&
            row.role === "user" && !row.retry && row.content === text)
        }
      }
      if (!result.ok) throw new Error(result.msg)
      if (action !== "drain" && (!result.data || result.data.status === "done" || result.data.status === "truncated")) {
        unwrap(await agent.inputQueue.drain())
      }
    } catch (err) {
      if (!target || selected.current === target) setError(errorText(err))
    } finally {
      if (target && claimed) {
        try {
          await refreshDirectory(host)
          if (selected.current === target) await loadView(host, target)
        } catch (err) { if (selected.current === target) setError(errorText(err)) }
        agents.current.delete(target)
        const key = target
        setRuns(previous => {
          const next = { ...previous }
          delete next[key]
          return next
        })
      }
    }
    return { accepted, target: target ?? id }
  }

  async function stop() {
    if (!host || !id) return
    try {
      const running = agents.current.get(id)
      if (running) unwrap(await running.stop())
      else await perform(agent => agent.stop())
    } catch (err) { setError(errorText(err)) }
  }

  async function changeModel(provider: string | null, name: string) {
    if (!host) return null
    const target = await getOrCreate(host)
    unwrap(provider ? await host.chats.setModel(target, provider, name) : await host.chats.setModel(target, null))
    await refreshDirectory(host)
    return target
  }
  async function checkOperation(operationId: string) {
    if (!host || !id || id !== selected.current || agents.current.has(id)) return null
    try {
      const result = unwrap(await host.open(id, undefined, mode).operations.check(operationId))
      await loadView(host, id)
      return selected.current === id ? result.status : null
    } catch (err) { if (selected.current === id) setError(errorText(err)); return null }
  }
  async function projectChanged() {
    if (!host) return
    await (projectRefresh.current ?? refreshDirectory(host))
  }
  async function changeInput(action: (queue: AgentRuntime["inputQueue"]) => Promise<Result<void>>) {
    if (!host || !id || selected.current !== id) return false
    try {
      unwrap(await action((agents.current.get(id) ?? host.open(id, undefined, mode)).inputQueue))
      return true
    } catch (err) {
      if (selected.current === id) setError(errorText(err))
      await loadQueue(host, id)
      return false
    }
  }
  return { host, id, mode, modeLocked, changeMode, sessions, projects, draftKey, draftProject, draftBuiltIn, setDraftBuiltIn, addBrowserWorkspace, projectChanged, view, queued, loading, error, setError,
    live: id ? runs[id] : undefined, creating, loadEarlier, loadingEarlier,
    continueQueue: (model: InputRoute) => {
      return id && view.status?.status === "idle" && queued.length ? perform("drain", "", model) : undefined
    },
    select: (target: string | null, projectId?: string) => { if (host && !creatingRef.current) select(host, target, projectId) }, startWorkspaceChat,
    isRunning: (target: string) => agents.current.has(target), perform, stop, changeModel, checkOperation, changeInput,
    enqueue: (text: string, model: InputRoute, onTarget: (id: string) => void) => perform(null, text, model, onTarget),
    refreshSession: async (target: string) => { if (host) await synchronize(host, new Set([target])).catch(err => setError(errorText(err))) },
    refresh: () => host && refreshDirectory(host).catch(err => setError(errorText(err))) }
}
