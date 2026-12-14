import { useEffect, useState } from "react"
import type { SessionMeta, WorkspaceMount } from "smith-agent-harness"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

type Mode = WorkspaceMount["mode"]

export function ChatWorkspace({ host, session, mounts, defaultId, add, refresh, close, manage }: {
  host: WebHost
  session?: SessionMeta
  mounts: WorkspaceMount[]
  defaultId?: string | null
  add(existingId?: string, mode?: Mode): Promise<void>
  refresh(): Promise<unknown>
  close(): void
  manage(): void
}) {
  const [rows, setRows] = useState<{ id: string; name: string }[]>([])
  const [selected, setSelected] = useState("")
  const [mode, setMode] = useState<Mode>("read-only")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const builtIn = session?.workspaces.find(m => m.builtIn)
  const enabled = builtIn?.builtIn === "enabled"
  const choices = rows.filter(row => !mounts.some(m => m.workspaceId === row.id) &&
    !session?.workspaces.some(m => m.workspaceId === row.id))
  useEffect(() => {
    let active = true
    host.listWorkspaceRecords().then(result => {
      if (!active) return
      if (result.ok) setRows(result.data)
      else setError(result.msg)
    })
    return () => { active = false }
  }, [host])
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    try { await action(); close() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return <Drawer title="对话工作区" icon="folder" placement="center" onClose={() => { if (!busy) close() }}>
    <fieldset disabled={busy} className="sw-panel-body chat-workspaces">
      <label className="workspace-switch"><span>自带工作区<small>保存在此浏览器，关闭后文件仍保留</small></span>
        <input data-dialog-focus type="checkbox" role="switch" aria-label="自带工作区" checked={enabled}
          onChange={() => void run(async () => {
            if (enabled && session) {
              unwrap(await host.chats.workspaces.update(session.id, builtIn.id, { enabled: false }))
              await refresh()
            } else await add()
          })}/></label>
      {session && mounts.length > 0 && <label className="sw-field">对话默认目录
        <select value={session.defaultMountId && mounts.some(m => m.id === session.defaultMountId) ? session.defaultMountId : ""}
          onChange={event => {
            const value = event.target.value
            void run(async () => { unwrap(await host.chats.workspaces.setDefaultMount(session.id, value || null)); await refresh() })
          }}>
          <option value="">自动选择{!session.defaultMountId && (defaultId ? " · " + mounts.find(m => m.id === defaultId)?.label : " · 请指定目录")}</option>
          {mounts.map(m => <option key={m.id} value={m.id}>{m.label} · {m.mode === "read-only" ? "只读" : "可读写"}</option>)}
        </select></label>}
      <label className="sw-field">关联已有工作区
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{choices.length ? "选择目录" : "暂无其他工作区"}</option>
          {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
      {(selected || host.canPickWorkspace) && <label className="sw-field">新增目录权限
        <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
          <option value="read-only">只读</option><option value="read-write">可读写</option>
        </select></label>}
      {error && <p className="sw-error" role="alert">{error}</p>}
      <div className="sw-dialog-actions">
        <button className="sw-link" onClick={manage}>管理工作区</button>
        {host.canPickWorkspace && <button className="sw-secondary" onClick={() => void run(async () => {
          const ws = unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))
          if (ws) await add(ws.id, mode)
        })}>关联本地文件夹</button>}
        <button className="sw-primary" disabled={!selected} onClick={() => void run(() => add(selected, mode))}>关联到对话</button>
      </div>
    </fieldset>
  </Drawer>
}
