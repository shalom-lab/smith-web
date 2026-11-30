import { useEffect, useRef, useState } from "react"
import { getSessionStatus, type AgentEvent, type AgentRuntime, type Outcome, type Result, type SessionMeta,
  type SessionStatus, type StoredMessage } from "smith-agent-harness"
import { openWebHost, type WebHost } from "./host"

interface Checkpoint { history: StoredMessage[]; status: SessionStatus | null }
interface LiveTurn {
  optimistic: string
  startCount: number
  stream: string
  progress: string
}
const empty: Checkpoint = { history: [], status: null }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
export function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new Error(result.msg)
  return result.data
}

export function useChat() {
  const [host, setHost] = useState<WebHost | null>(null)
  const [sessions, setSessions] = useState<SessionMeta[]>([])
  const [id, setId] = useState<string | null>(null)
  const selected = useRef<string | null>(null)
  const [view, setView] = useState<Checkpoint>(empty)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [runs, setRuns] = useState<Record<string, LiveTurn>>({})
  const agents = useRef(new Map<string, AgentRuntime>())
  const viewRevision = useRef(0)
  const directoryRevision = useRef(0)
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)

  async function refreshDirectory(h: WebHost) {
    const version = ++directoryRevision.current
    const rows = unwrap(await h.chats.list())
    if (version === directoryRevision.current) setSessions(rows)
    return rows
  }

  async function loadView(h: WebHost, sessionId: string) {
    if (selected.current !== sessionId) return
    const version = ++viewRevision.current
    try {
      const [messages, status] = await Promise.all([h.chats.getHistory(sessionId), getSessionStatus(h.smith.sessions, sessionId)])
      if (version !== viewRevision.current || selected.current !== sessionId) return
      setView({ history: unwrap(messages), status: unwrap(status) })
    } catch (err) {
      if (version === viewRevision.current) setError(errorText(err))
    } finally {
      if (version === viewRevision.current) setLoading(false)
    }
  }

  function select(h: WebHost, sessionId: string | null) {
    selected.current = sessionId
    ++viewRevision.current
    setId(sessionId)
    setView(empty)
    setError("")
    setLoading(Boolean(sessionId))
    h.selectSession(sessionId)
    if (sessionId) void loadView(h, sessionId)
  }

  useEffect(() => {
    let alive = true
    let opened: WebHost | undefined
    async function initialize() {
      const h = await openWebHost()
      if (!alive) { h.close(); return }
      opened = h
      const rows = await refreshDirectory(h)
      if (!alive) return
      setHost(h)
      const latest = h.selectedSession()
      select(h, rows.some(row => row.id === latest) ? latest : null)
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
      opened?.close()
    }
  }, [])

  useEffect(() => {
    if (!host) return
    const unsubscribe = host.smith.events.subscribe((event: AgentEvent) => {
      if (!("sessionId" in event)) return
      if (event.type === "session_model_changed") {
        void refreshDirectory(host).catch(err => setError(errorText(err)))
        return
      }
      if (event.type !== "model_delta" && event.type !== "model_start" && event.type !== "tool_call" && event.type !== "tool_progress") return
      const target = event.sessionId
      if (!agents.current.has(target)) return
      setRuns(previous => {
        const entry = previous[target]
        if (!entry) return previous
        const change = event.type === "model_delta" ? { stream: entry.stream + event.detail, progress: "正在生成回复" }
          : event.type === "model_start" ? { stream: "", progress: "Smith 正在思考" }
          : { progress: event.type === "tool_call" ? "正在调用 " + event.detail : event.detail }
        return { ...previous, [target]: { ...entry, ...change } }
      })
    })
    return () => { unsubscribe() }
  }, [host])

  async function getOrCreate(h: WebHost, title?: string) {
    if (selected.current) return selected.current
    if (creatingRef.current) throw new Error("正在创建对话")
    creatingRef.current = true
    setCreating(true)
    try {
      const chat = unwrap(await h.createChat(title))
      setSessions(rows => [chat, ...rows])
      select(h, chat.id)
      return chat.id
    } finally { creatingRef.current = false; setCreating(false) }
  }

  async function perform(action: (agent: AgentRuntime) => Promise<Result<Outcome>>, text = "") {
    if (!host || creatingRef.current) return
    let target: string | undefined
    let claimed = false
    try {
      const startCount = view.history.length
      target = await getOrCreate(host, text.trim().slice(0, 44) || undefined)
      if (agents.current.has(target)) return
      const agent = host.open(target)
      agents.current.set(target, agent)
      claimed = true
      const key = target
      setRuns(previous => ({ ...previous, [key]: { optimistic: text, startCount, stream: "", progress: "Smith 正在思考" } }))
      setError("")
      unwrap(await action(agent))
    } catch (err) {
      if (!target || selected.current === target) setError(errorText(err))
    } finally {
      if (target && claimed) {
        try {
          await Promise.all([loadView(host, target), refreshDirectory(host)])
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
  }

  async function stop() {
    if (!host || !id) return
    try {
      const running = agents.current.get(id)
      unwrap(await (running ?? host.open(id)).stop())
      if (!running) await loadView(host, id)
    } catch (err) { setError(errorText(err)) }
  }

  async function changeModel(provider: "demo" | "openai-compatible" | null, name: string) {
    if (!host) return
    const target = await getOrCreate(host)
    unwrap(provider ? await host.chats.setModel(target, provider, name) : await host.chats.setModel(target, null))
    await refreshDirectory(host)
  }
  return { host, id, sessions, view, loading, error, setError, live: id ? runs[id] : undefined, creating,
    select: (target: string | null) => { if (host) select(host, target) },
    perform, stop, changeModel, refresh: () => host && refreshDirectory(host).catch(err => setError(errorText(err))) }
}
