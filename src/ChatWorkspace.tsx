import { useState } from "react"
import { ConvertWorkspace, LinkWorkspace } from "./WorkspaceActions"
import { privateWorkspaceIds } from "./workspace-usage"
import type { Project, SessionMeta, WorkspaceMount } from "smith-agent-harness"
import { Icon } from "./Icons"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"
import { unwrap } from "./useChat"

type Mode = WorkspaceMount["mode"]

export function ChatWorkspace({ host, session, project, draftBuiltIn, setDraftBuiltIn, sessions, projects, mounts, defaultId, add, refresh, close, manage }: {
  host: WebHost
  sessions: SessionMeta[]
  projects: Project[]
  session?: SessionMeta
  project?: Project
  draftBuiltIn: boolean
  setDraftBuiltIn(value: boolean): void
  mounts: WorkspaceMount[]
  defaultId?: string | null
  add(existingId?: string, mode?: Mode): Promise<void>
  refresh(): Promise<unknown>
  close(): void
  manage(): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const builtIn = session?.workspaces.find(m => m.builtIn)
  const enabled = session ? builtIn?.builtIn === "enabled" : draftBuiltIn
  const privateIds = privateWorkspaceIds(projects, sessions)
  const name = (mount: WorkspaceMount) => mount.id === builtIn?.id ? "自带工作区" : mount.builtIn ? "项目工作区" : mount.label
  const onlyBuiltIn = builtIn && enabled && mounts.length === 1 && mounts[0].id === builtIn.id
  const inherited = mounts.find(m => m.id === project?.defaultMountId)
  const fallback = inherited ?? mounts.find(m => m.id === builtIn?.id)
  for (const m of [...mounts, ...(session?.workspaces ?? [])]) privateIds.add(m.workspaceId)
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
      <label className="workspace-switch"><span>{project ? "对话专属工作区" : "自带工作区"}{onlyBuiltIn && <b className="mount-access">{builtIn.mode === "read-only" ? "只读" : "可读写"}</b>}<small>{project ? "仅此对话使用，项目目录仍会继承" : "保存在此浏览器，关闭后文件仍保留"}</small></span>
        <input data-dialog-focus type="checkbox" role="switch" aria-label="自带工作区" checked={enabled}
          onChange={() => void run(async () => {
            if (!session && enabled) setDraftBuiltIn(false)
            else if (enabled && session && builtIn) {
              unwrap(await host.chats.workspaces.update(session.id, builtIn.id, { enabled: false }))
              await refresh()
            } else await add()
          })}/></label>
      {enabled && session && builtIn && <ConvertWorkspace convert={() => void run(async () => {
        unwrap(await host.chats.workspaces.update(session.id, builtIn.id, { makeIndependent: true }))
        await refresh()
      })}/>}
      {!onlyBuiltIn && mounts.length === 1 && defaultId === mounts[0].id && <div className="single-mount">
        <span>{name(mounts[0])}</span><small>{mounts[0].mode === "read-only" ? "只读" : "可读写"}</small>
      </div>}
      {session && mounts.length > 0 && (mounts.length > 1 || !defaultId) && <label className="sw-field">对话默认目录
        <select value={defaultId ?? ""} onChange={event => {
          const value = event.target.value
          void run(async () => {
            unwrap(await host.chats.workspaces.setDefaultMount(session.id, value === fallback?.id ? null : value || null))
            await refresh()
          })
        }}>
          {!fallback && <option value="">不设默认目录</option>}
          {mounts.map(m => <option key={m.id} value={m.id}>{m.id === inherited?.id ? "继承项目 · " : ""}{name(m)} · {m.mode === "read-only" ? "只读" : "可读写"}</option>)}
        </select></label>}
      <LinkWorkspace host={host} target="对话" excluded={privateIds} link={(mode, existingId) => void run(async () => {
        const id = existingId ?? unwrap(await host.pickWorkspace(mode === "read-only" ? "read" : "readwrite"))?.id
        if (id) await add(id, mode)
      })}/>
      {error && <p className="sw-error" role="alert">{error}</p>}
    </fieldset>
  </Drawer>
}
