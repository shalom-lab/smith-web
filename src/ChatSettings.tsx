import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { getSessionStatus, type SessionMeta } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import { unwrap } from "./useChat"

interface ManagementState { idle: boolean; hasMessages: boolean }

export function ChatSettings({ host, session, active, current, anchor, onClose, onChanged }: {
  host: WebHost; session: SessionMeta; active: boolean; current?: ManagementState
  anchor: HTMLElement | null
  onClose: () => void; onChanged: (removed: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [renaming, setRenaming] = useState(false)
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
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  const menu = Boolean(anchor && !renaming && !confirm)
  useLayoutEffect(() => {
    if (!anchor) return
    const node = dialog.current!
    function position() {
      const bounds = anchor!.getBoundingClientRect()
      const padding = 8
      const x = Math.max(padding, Math.min(bounds.right - node.offsetWidth, window.innerWidth - node.offsetWidth - padding))
      const below = bounds.bottom + 4
      const y = below + node.offsetHeight <= window.innerHeight - padding ? below : Math.max(padding, bounds.top - node.offsetHeight - 4)
      node.style.left = x + "px"
      node.style.top = y + "px"
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(node)
    window.addEventListener("resize", position)
    window.addEventListener("scroll", position, true)
    return () => { observer.disconnect(); window.removeEventListener("resize", position); window.removeEventListener("scroll", position, true) }
  }, [anchor, menu])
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
  return <dialog ref={dialog} className={"tools-dialog chat-settings" + (anchor ? " chat-anchored" : "") + (menu ? " chat-actions-popup" : "")}
    aria-label={menu ? "管理对话：" + session.title : undefined} aria-labelledby={menu ? undefined : "chat-settings-title"}
    onClick={event => {
      if (!anchor || busy || event.target !== event.currentTarget) return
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
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(session.id); onClose() }
        catch { setError("浏览器未允许复制会话 ID。") }
      }}><Icon name="copy" size={15}/>复制会话 ID</button>
      <hr/>
      <button disabled={!idle || !state?.hasMessages} onClick={() => setConfirm("clear")}><Icon name="list" size={15}/>清空历史</button>
      <button className="chat-delete-item" disabled={!idle} onClick={() => setConfirm("delete")}><Icon name="trash" size={15}/>删除对话</button>
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div> : <div><header><h2 id="chat-settings-title">{anchor ? confirm === "delete" ? "删除对话" : confirm === "clear" ? "清空历史" : "重命名" : "管理对话"}</h2><button className="icon-button" aria-label="关闭对话管理" disabled={busy} onClick={onClose}><Icon name="x"/></button></header>
      {confirm ? <><p>{confirm === "delete" ? "永久删除「" + session.title + "」及其聊天历史、计划和会话笔记？"
        : "清空「" + session.title + "」的聊天历史？对话、模型设置、计划和会话笔记会保留。"}</p>
        <div className="actions"><button className="secondary" disabled={busy} onClick={() => { setConfirm(null); setError("") }}>返回</button>
          <button className="danger" disabled={busy || !idle} onClick={() => void submit(confirm)}>{confirm === "delete" ? "确认删除" : "确认清空"}</button></div></>
        : <form onSubmit={e => { e.preventDefault(); void submit("rename") }}>
          <label>对话名称<input autoFocus required value={title} onChange={e => setTitle(e.target.value)}/></label>
          <div className="actions">{anchor ? <button type="button" className="secondary" onClick={() => setRenaming(false)}>返回</button> : <><button type="button" className="text-action remove-chat" disabled={busy || !idle}
            title={idle ? undefined : "完成或停止此轮后可以删除对话"} onClick={() => setConfirm("delete")}>删除对话</button>
            <button type="button" className="secondary" disabled={busy || !idle || !state?.hasMessages} onClick={() => setConfirm("clear")}>清空历史</button></>}
            <button className="primary" type="submit" disabled={busy || !title.trim()}>保存名称</button></div></form>}
      {error && <p role="alert" className="error-bar">{error}</p>}
    </div>}
  </dialog>
}
