import { useEffect, useRef, useState } from "react"
import { getSessionStatus, type SessionMeta } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"

interface ManagementState { idle: boolean; hasMessages: boolean }

export function ChatSettings({ host, session, active, current, onClose, onChanged }: {
  host: WebHost; session: SessionMeta; active: boolean; current?: ManagementState
  onClose: () => void; onChanged: (removed: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState<"clear" | "delete" | null>(null)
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
      setBackground({ idle: status.data.status === "idle", hasMessages: Boolean(status.data.messageCount) })
    }
    void load().catch(err => { if (valid) setError(err instanceof Error ? err.message : String(err)) })
    return () => { valid = false }
  }, [active, host, isCurrent, session.id, session.updatedAt])
  const state = current ?? background
  const idle = !active && state?.idle
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  async function submit(action: "rename" | "clear" | "delete") {
    if (busy || (action !== "rename" && !idle)) return
    setBusy(true)
    try {
      if (action === "delete") {
        unwrap(await host.chats.delete(session.id))
      } else if (action === "clear") {
        unwrap(await host.chats.clearMessages(session.id))
      } else {
        unwrap(await host.chats.rename(session.id, title))
      }
      onChanged(action === "delete")
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="tools-dialog chat-settings" aria-labelledby="chat-settings-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
    <div><header><h2 id="chat-settings-title">管理对话</h2><button className="icon-button" aria-label="关闭对话管理" disabled={busy} onClick={onClose}><Icon name="x"/></button></header>
      {confirm ? <><p>{confirm === "delete" ? "永久删除「" + session.title + "」及其聊天历史、计划和会话笔记？"
        : "清空「" + session.title + "」的聊天历史？对话、模型设置、计划和会话笔记会保留。"}</p>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => { setConfirm(null); setError("") }}>返回</button>
          <button className="danger" disabled={busy || !idle} onClick={() => void submit(confirm)}>{confirm === "delete" ? "确认删除" : "确认清空"}</button></div></>
        : <form onSubmit={e => { e.preventDefault(); void submit("rename") }}>
          <label>对话名称<input autoFocus required value={title} onChange={e => setTitle(e.target.value)}/></label>
          <div className="actions"><button type="button" className="text-action remove-chat" disabled={busy || !idle}
            title={idle ? undefined : "完成或停止此轮后可以删除对话"} onClick={() => setConfirm("delete")}>删除对话</button>
            <button type="button" className="secondary" disabled={busy || !idle || !state?.hasMessages} onClick={() => setConfirm("clear")}>清空历史</button>
            <button className="primary" type="submit" disabled={busy || !title.trim()}>保存名称</button></div></form>}
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div>
  </dialog>
}
