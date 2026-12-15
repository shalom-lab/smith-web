import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { getSessionStatus, type SessionMeta, type Project } from "smith-agent-harness"
import type { WebHost } from "./host"
import { usePopupPosition, type MenuPoint } from "./SidebarRow"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"

interface ManagementState { idle: boolean; hasMessages: boolean; unresolved: boolean }

export function ChatSettings({ host, session, active, current, point, projects, onClose, onChanged }: {
  host: WebHost; session: SessionMeta; active: boolean; current?: ManagementState
  point?: MenuPoint; projects: Project[]
  onClose: () => void; onChanged: (warning?: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [moving, setMoving] = useState(false)
  const [target, setTarget] = useState(session.projectId ?? "")
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(session.title)
  const [confirmation, setConfirm] = useState<"clear" | SessionMeta | null>(null)
  const confirm = confirmation && confirmation !== "clear" ? "delete" : confirmation
  useLayoutEffect(() => {
    if (confirm) dialog.current?.querySelector<HTMLButtonElement>(".actions .secondary")?.focus()
  }, [confirm])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [background, setBackground] = useState<ManagementState | null>(null)
  const isCurrent = current !== undefined
  useEffect(() => {
    if (isCurrent) return
    let valid = true
    async function load() {
      const status = await getSessionStatus(host.smith.sessions, session.id, { includeMessageCount: true })
      if (!valid) return
      if (!status.ok) { setBackground(null); setError(status.msg); return }
      if (!status.data) { setBackground(null); setError("此对话已被删除。"); return }
      setBackground({ idle: status.data.status === "idle", hasMessages: Boolean(status.data.messageCount), unresolved: Boolean(status.data.unresolvedOperations?.length) })
    }
    void load().catch(err => { if (valid) setError(err instanceof Error ? err.message : String(err)) })
    return () => { valid = false }
  }, [active, host, isCurrent, session.id, session.updatedAt])
  const state = current ?? background
  const idle = Boolean(session.deleting) || !active && state?.idle
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  const menu = Boolean(point && !renaming && !moving && !confirm)
  usePopupPosition(dialog, point)
  async function submit(action: "archive" | "rename" | "clear" | "delete" | "move") {
    if (busy || ((action === "clear" || action === "delete") && !idle)) return
    setBusy(true)
    let warning: string | undefined
    try {
      if (action === "archive") {
        unwrap(await (session.archived ? host.chats.restore(session.id) : host.chats.archive(session.id)))
      } else if (action === "delete") {
        if (!confirmation || confirmation === "clear") return
        const result = await host.deleteChat(confirmation, state?.unresolved)
        if (!result.ok) {
          const remaining = await host.chats.get(confirmation.id)
          if (!remaining.ok || remaining.data) throw new Error(result.msg)
          warning = result.msg
        }
      } else if (action === "move") {
        unwrap(await host.chats.setProject(session.id, target || null))
      } else if (action === "clear") {
        unwrap(await host.chats.clearMessages(session.id))
      } else {
        unwrap(await host.chats.rename(session.id, title))
      }
      onChanged(warning)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className={"tools-dialog chat-settings" + (point ? " chat-anchored" : "") + (menu ? " chat-actions-popup" : "")}
    aria-label={menu ? "管理对话：" + session.title : undefined} aria-labelledby={menu ? undefined : "chat-settings-title"}
    onClick={event => {
      if (!point || busy || event.target !== event.currentTarget) return
      const r = event.currentTarget.getBoundingClientRect()
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose()
    }}
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
    {menu ? <div className="chat-action-list" aria-label="对话操作" onKeyDown={event => {
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]
      const i = items.indexOf(document.activeElement as HTMLButtonElement)
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        items[(i + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus()
      }
    }}>
      <button autoFocus onClick={() => { setRenaming(true); setError("") }}><Icon name="pen" size={15}/>重命名</button>
      <button onClick={() => { setMoving(true); setError("") }}><Icon name="folder" size={15}/>移动到项目</button>
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(session.id); onClose() }
        catch { setError("浏览器未允许复制会话 ID。") }
      }}><Icon name="copy" size={15}/>复制会话 ID</button>
      <button disabled={!idle || busy} onClick={() => void submit("archive")}><Icon name="folder" size={15}/>{session.archived ? "恢复对话" : "归档对话"}</button>
      <hr/>
      <button disabled={!idle || !state?.hasMessages} onClick={() => setConfirm("clear")}><Icon name="list" size={15}/>清空历史</button>
      <button className="chat-delete-item" disabled={!idle} onClick={() => setConfirm(session)}><Icon name="trash" size={15}/>删除对话</button>
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div> : <div><header><h2 id="chat-settings-title">{moving ? "移动到项目" : confirm === "delete" ? "删除对话" : confirm === "clear" ? "清空历史" : point ? "重命名" : "管理对话"}</h2><button className="icon-button" aria-label="关闭对话管理" disabled={busy} onClick={onClose}><Icon name="x"/></button></header>
      {moving ? <form onSubmit={e => { e.preventDefault(); void submit("move") }}>
        <label>所属项目<select autoFocus value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">独立对话</option>{projects.filter(p => !p.archived || p.id === session.projectId).map(p =>
            <option key={p.id} value={p.id} disabled={p.archived}>{p.name}</option>)}
        </select></label>
        <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={() => setMoving(false)}>返回</button>
          <button className="primary" disabled={busy || target === (session.projectId ?? "")}>确认移动</button></div></form>
      : confirm ? <><p>{confirmation && confirmation !== "clear" ? <>永久删除「{confirmation.title}」及其聊天历史、计划和会话笔记？此操作无法撤销。
          {state?.unresolved && <strong>仍有待核实的工具操作。删除后将失去核实记录，已执行的操作不会撤销。</strong>}
          {confirmation.workspaces.some(m => m.builtIn) && "对话专属的自带工作区及其中的文件也将删除。"}
          项目目录、独立工作区和本地文件夹会保留。</>
        : "清空「" + session.title + "」的聊天历史？对话、模型设置、计划和会话笔记会保留。"}</p>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => { setConfirm(null); setError("") }}>返回</button>
          <button className="danger" disabled={busy || !idle} onClick={() => void submit(confirm)}>{confirm === "delete" ? "确认删除" : "确认清空"}</button></div></>
        : <form onSubmit={e => { e.preventDefault(); void submit("rename") }}>
          <label>对话名称<input autoFocus required value={title} onChange={e => setTitle(e.target.value)}/></label>
          <div className="actions">
            {point && <button type="button" className="secondary" onClick={() => setRenaming(false)}>返回</button>}
            <button className="primary" type="submit" disabled={busy || !title.trim()}>保存名称</button>
          </div>
          {!point && <div className="chat-management">
            <button type="button" disabled={busy} onClick={() => setMoving(true)}><Icon name="move" size={16}/>移动到项目</button>
            <button type="button" disabled={!idle || busy} onClick={() => void submit("archive")}><Icon name="archive" size={16}/>
              {session.archived ? "恢复对话" : "归档对话"}</button>
            <small>归档会保留历史和文件，可在侧栏「归档」中恢复。</small>
            <hr/>
            <button type="button" disabled={busy || !idle || !state?.hasMessages} onClick={() => setConfirm("clear")}><Icon name="list" size={16}/>清空历史</button>
            <button type="button" className="delete-action" disabled={busy || !idle} onClick={() => setConfirm(session)}><Icon name="trash" size={16}/>删除对话</button>
            <small>清空历史会保留文件。删除对话会一并删除专属的自带工作区。</small>
          </div>}
        </form>}
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div>}
  </dialog>
}
