import { useEffect, useState } from "react"
import { privateWorkspaceIds } from "./workspace-usage"
import type { Project, SessionMeta, WorkspaceMount } from "smith-agent-harness"
import { Icon } from "./Icons"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

type Mode = WorkspaceMount["mode"]

export function ChatWorkspace({ host, session, sessions, projects, mounts, defaultId, add, refresh, close, manage }: {
  host: WebHost
  sessions: SessionMeta[]
  projects: Project[]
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
  const privateIds = privateWorkspaceIds(projects, sessions)
  const name = (mount: WorkspaceMount) => mount.id === builtIn?.id ? "自带工作区" : mount.builtIn ? "项目工作区" : mount.label
  const onlyBuiltIn = enabled && mounts.length === 1 && mounts[0].id === builtIn.id
  const choices = rows.filter(row => !privateIds.has(row.id) && !mounts.some(m => m.workspaceId === row.id) &&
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
  return <Drawer title="对话工作区" icon="folder" placement="center"
    actions={<button type="button" className="manage-workspaces" disabled={busy} aria-label="管理工作区" title="管理工作区"
      onClick={manage}><Icon name="settings" size={15}/>管理</button>}
    onClose={() => { if (!busy) close() }}>
    <fieldset disabled={busy} className="sw-panel-body chat-workspaces">
      <label className="workspace-switch"><span>自带工作区{onlyBuiltIn && <b className="mount-access">{builtIn.mode === "read-only" ? "只读" : "可读写"}</b>}<small>保存在此浏览器，关闭后文件仍保留</small></span>
        <input data-dialog-focus type="checkbox" role="switch" aria-label="自带工作区" checked={enabled}
          onChange={() => void run(async () => {
            if (enabled && session) {
              unwrap(await host.chats.workspaces.update(session.id, builtIn.id, { enabled: false }))
              await refresh()
            } else await add()
          })}/></label>
      {!onlyBuiltIn && mounts.length === 1 && defaultId === mounts[0].id && <div className="single-mount">
        <span>{name(mounts[0])}</span><small>{mounts[0].mode === "read-only" ? "只读" : "可读写"}</small>
      </div>}
      {session && mounts.length > 0 && (mounts.length > 1 || !defaultId) && <label className="sw-field">对话默认目录
        <select value={session.defaultMountId && mounts.some(m => m.id === session.defaultMountId) ? session.defaultMountId : ""}
          onChange={event => {
            const value = event.target.value
            void run(async () => { unwrap(await host.chats.workspaces.setDefaultMount(session.id, value || null)); await refresh() })
          }}>
          <option value="">自动选择</option>
          {mounts.map(m => <option key={m.id} value={m.id}>{name(m)} · {m.mode === "read-only" ? "只读" : "可读写"}</option>)}
        </select></label>}
      {choices.length > 0 && <label className="sw-field">关联已有工作区
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">选择目录</option>
          {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>}
      <div className="sw-dialog-actions">
        {(selected || host.canPickWorkspace) && <label className="link-mode">关联权限
          <select aria-label="新增目录权限" value={mode} onChange={e => setMode(e.target.value as Mode)}>
            <option value="read-only">只读</option><option value="read-write">可读写</option>
          </select></label>}
        {host.canPickWorkspace && <button className="sw-secondary" onClick={() => void run(async () => {
          const ws = unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))
          if (ws) await add(ws.id, mode)
        })}><Icon name="folderPlus" size={15}/>关联本地文件夹</button>}
        {selected && <button className="sw-primary" onClick={() => void run(() => add(selected, mode))}>关联到对话</button>}
      </div>
      {error && <p className="sw-error" role="alert">{error}</p>}
    </fieldset>
  </Drawer>
}
