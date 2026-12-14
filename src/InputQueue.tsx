import { useState } from "react"
import type { InputQueueEntry } from "smith-agent-harness"
import { Icon } from "./Icons"

type QueueActions = {
  taskId?: string
  disabled: boolean
  update: (id: string, text: string) => Promise<boolean>
  remove: (id: string) => Promise<boolean>
  steer: (id: string, taskId: string) => Promise<boolean>
}

function QueueRow({ item, taskId, disabled, update, remove, steer }: QueueActions & { item: InputQueueEntry }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function act(action: () => Promise<boolean>) {
    setBusy(true)
    try { if (await action()) setDraft(null) }
    finally { setBusy(false) }
  }
  const locked = busy || disabled
  if (draft !== null) return <li><form className="queue-editor" onSubmit={e => {
    e.preventDefault()
    if (!locked && draft.trim()) void act(() => update(item.id, draft.trim()))
  }}>
    <textarea autoFocus aria-label="编辑排队消息" value={draft} onChange={e => setDraft(e.target.value)}
      onKeyDown={e => { if (e.key === "Escape") setDraft(null) }}/>
    <button type="button" disabled={busy} onClick={() => setDraft(null)}>取消</button>
    <button disabled={locked || !draft.trim()}>保存修改</button>
  </form></li>
  return <li><span className="queue-text" title={item.text}>{item.text}</span>
    <button type="button" disabled={locked || !taskId} onClick={() => taskId && void act(() => steer(item.id, taskId))}>立即发送</button>
    <button type="button" title="编辑排队消息" aria-label="编辑排队消息" disabled={locked} onClick={() => setDraft(item.text)}><Icon name="pen" size={15}/></button>
    <button type="button" title="删除排队消息" aria-label="删除排队消息" disabled={locked} onClick={() => void act(() => remove(item.id))}><Icon name="trash" size={15}/></button>
  </li>
}

export function InputQueue({ items, onContinue, ...actions }: QueueActions & { items: InputQueueEntry[]; onContinue?: () => void }) {
  if (!items.length) return null
  return <section className="input-queue" aria-label="待发送消息">
    <strong>排队中 · {items.length}</strong>
    {onContinue && <button type="button" disabled={actions.disabled} onClick={onContinue}>继续处理队列</button>}
    <ul>{items.map(item => <QueueRow key={item.id} item={item} {...actions}/>)}</ul>
  </section>
}
