import { useEffect, useRef, useState } from "react"
import type { SessionMeta } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"

export function ChatSettings({ host, session, idle, hasMessages, onClose, onSaved, onCleared, onDeleted }: {
  host: WebHost; session: SessionMeta; idle: boolean; hasMessages: boolean; onClose: () => void;
  onSaved: () => void; onCleared: () => void; onDeleted: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState<"clear" | "delete" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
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
        onDeleted()
      } else if (action === "clear") {
        unwrap(await host.chats.clearMessages(session.id))
        onCleared()
      } else {
        unwrap(await host.chats.rename(session.id, title))
        onSaved()
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="tools-dialog chat-settings" aria-labelledby="chat-settings-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
    <div><header><h2 id="chat-settings-title">管理当前对话</h2><button className="icon-button" aria-label="关闭对话管理" disabled={busy} onClick={onClose}><Icon name="x"/></button></header>
      {confirm ? <><p>{confirm === "delete" ? "永久删除「" + session.title + "」及其聊天历史、计划和会话笔记？"
        : "清空「" + session.title + "」的聊天历史？对话、模型设置、计划和会话笔记会保留。"}</p>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => { setConfirm(null); setError("") }}>返回</button>
          <button className="danger" disabled={busy || !idle} onClick={() => void submit(confirm)}>{confirm === "delete" ? "确认删除" : "确认清空"}</button></div></>
        : <form onSubmit={e => { e.preventDefault(); void submit("rename") }}>
          <label>对话名称<input autoFocus required value={title} onChange={e => setTitle(e.target.value)}/></label>
          <div className="actions"><button type="button" className="text-action remove-chat" disabled={busy || !idle}
            title={idle ? undefined : "完成或停止此轮后可以删除对话"} onClick={() => setConfirm("delete")}>删除对话</button>
            <button type="button" className="secondary" disabled={busy || !idle || !hasMessages} onClick={() => setConfirm("clear")}>清空历史</button>
            <button className="primary" type="submit" disabled={busy || !title.trim()}>保存名称</button></div></form>}
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div>
  </dialog>
}
