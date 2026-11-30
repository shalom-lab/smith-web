import { useEffect, useRef, useState } from "react"
import type { SessionMeta } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"

export function ChatSettings({ host, session, canDelete, onClose, onSaved, onDeleted }: {
  host: WebHost; session: SessionMeta; canDelete: boolean; onClose: () => void;
  onSaved: () => void; onDeleted: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  async function submit(remove: boolean) {
    if (busy || (remove && !canDelete)) return
    setBusy(true)
    try {
      unwrap(remove ? await host.chats.delete(session.id) : await host.chats.rename(session.id, title))
      if (remove) onDeleted()
      else onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="tools-dialog chat-settings" aria-labelledby="chat-settings-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
    <div><header><h2 id="chat-settings-title">管理当前对话</h2><button className="icon-button" aria-label="关闭对话管理" disabled={busy} onClick={onClose}><Icon name="x"/></button></header>
      {confirm ? <><p>永久删除「{session.title}」及其聊天历史、计划和会话笔记？</p>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => setConfirm(false)}>返回</button>
          <button className="danger" disabled={busy || !canDelete} onClick={() => void submit(true)}>确认删除</button></div></>
        : <form onSubmit={e => { e.preventDefault(); void submit(false) }}>
          <label>对话名称<input autoFocus required value={title} onChange={e => setTitle(e.target.value)}/></label>
          <div className="actions"><button type="button" className="text-action remove-chat" disabled={busy || !canDelete}
            title={canDelete ? undefined : "完成或停止此轮后可以删除对话"} onClick={() => setConfirm(true)}>删除对话</button>
            <button className="primary" type="submit" disabled={busy || !title.trim()}>保存名称</button></div></form>}
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div>
  </dialog>
}
