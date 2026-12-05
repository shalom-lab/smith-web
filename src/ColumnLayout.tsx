import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Icon } from "./Icons"
import "./ColumnLayout.css"

type Column = "chat" | "files" | "preview"
const names: Record<Column, string> = { chat: "对话", files: "文件树", preview: "文件预览" }
const minimum: Record<Column, number> = { chat: 320, files: 190, preview: 240 }
const ids: Record<Column, string> = { chat: "chat-column", files: "workspace-files", preview: "workspace-preview" }
const key = "smith-web-column-layout"
const defaults = () => ({ order: ["chat", "files", "preview"] as Column[], hidden: [] as Column[], widths: { chat: 1.8, files: .8, preview: 1.2 } })
type Layout = ReturnType<typeof defaults>
function saved(): Layout {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null")
    if (value && value.order?.length === 3 && new Set(value.order).size === 3 &&
      value.order.every((id: string) => Object.hasOwn(names, id)) && Array.isArray(value.hidden) && value.hidden.every((id: string) => Object.hasOwn(names, id)) &&
      Object.keys(names).every(id => Number.isFinite(value.widths?.[id]) && value.widths[id] > 0)) return value
  } catch { /* Browser storage is optional. */ }
  return defaults()
}
interface LayoutContext {
  enabled: boolean; layout: Layout; visible: Column[]
  register(id: Column, present: boolean): void
  update(next: Layout, persist?: boolean): void
  reveal(id: Column): void
}
const Context = createContext<LayoutContext | null>(null)
export function ColumnLayout({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [layout, setLayout] = useState(saved)
  const [present, setPresent] = useState<Column[]>([])
  const [settings, showSettings] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const register = useCallback((id: Column, active: boolean) => {
    setPresent(prev => active ? prev.includes(id) ? prev : [...prev, id] : prev.includes(id) ? prev.filter(c => c !== id) : prev)
  }, [])
  const current = useRef(layout)
  function update(next: Layout, persist = true) {
    current.current = next; setLayout(next)
    if (persist) try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Keep the current page usable. */ }
  }
  const available = layout.order.filter(id => present.includes(id))
  const selected = available.filter(id => !layout.hidden.includes(id))
  const visible = selected.length ? selected : available.slice(0, 1)
  useEffect(() => {
    if (!enabled || !settings) return
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [enabled, settings])
  function move(id: Column, direction: number) {
    const order = [...layout.order], index = order.indexOf(id), destination = index + direction
    const displaced = order[destination]
    order[destination] = id; order[index] = displaced
    update({ ...layout, order })
  }
  return <Context.Provider value={{ enabled, layout, visible, register, update,
    reveal(id) { const value = current.current; if (value.hidden.includes(id)) update({ ...value, hidden: value.hidden.filter(c => c !== id) }) } }}>
    {children}
    {enabled && <><button type="button" className="column-layout-trigger" aria-label="调整分栏布局" title="调整分栏布局"
      onClick={() => showSettings(true)}><Icon name="panelRight" size={15}/>布局</button>
      <dialog className="column-layout-dialog" ref={dialog} aria-label="分栏布局" onCancel={e => { e.preventDefault(); showSettings(false) }}
        onClick={e => { if (e.target === e.currentTarget) showSettings(false) }}>
        <header><strong>分栏布局</strong><button type="button" aria-label="关闭布局设置" onClick={() => showSettings(false)}><Icon name="x" size={16}/></button></header>
        {layout.order.map((id, index) => <div key={id} className="column-layout-row">
          <label title={!present.includes(id) ? "打开对应内容后可调节显隐" : undefined}>
            <input type="checkbox" checked={visible.includes(id)} disabled={!present.includes(id) || visible.length === 1 && visible.includes(id)}
              onChange={e => update({ ...layout, hidden: e.target.checked ? layout.hidden.filter(c => c !== id) : [...layout.hidden, id] })}/>{names[id]}</label>
          <button type="button" aria-label={names[id] + "向左移"} disabled={index === 0} onClick={() => move(id, -1)}><Icon name="chevron" size={14} style={{ transform: "rotate(90deg)" }}/></button>
          <button type="button" aria-label={names[id] + "向右移"} disabled={index === 2} onClick={() => move(id, 1)}><Icon name="chevron" size={14} style={{ transform: "rotate(-90deg)" }}/></button>
        </div>)}
        <button type="button" className="column-layout-reset" onClick={() => update(defaults())}>恢复默认布局</button>
      </dialog></>}
  </Context.Provider>
}
export function useRevealColumn() {
  const context = useContext(Context)
  return (id: Column) => context?.reveal(id)
}
function useColumn(id: Column | undefined, present: boolean) {
  const context = useContext(Context)
  const register = context?.register
  useEffect(() => {
    if (!id) return
    register?.(id, present)
    return () => register?.(id, false)
  }, [register, id, present])
  if (!context?.enabled || !id) return { hidden: false, style: undefined }
  return { hidden: present && !context.visible.includes(id), style: {
    order: context.layout.order.indexOf(id) * 2 + 2,
    flex: context.layout.widths[id] + " 1 0px", minWidth: minimum[id]
  } as CSSProperties }
}
export function ChatColumn({ inert, children }: { inert: boolean; children: ReactNode }) {
  const column = useColumn("chat", true)
  return <><ColumnSeparator id="chat"/><main id={ids.chat} className="main-pane" inert={inert} style={{ ...column.style, ...(column.hidden && { display: "none" }) }}>{children}</main></>
}
export function useDockColumn(id: string | undefined, open: boolean) {
  return useColumn(id === ids.files ? "files" : id === ids.preview ? "preview" : undefined, open && (id === ids.files || id === ids.preview))
}
export function ColumnSeparator({ id }: { id: Column }) {
  const context = useContext(Context)
  const drag = useRef<{ x: number; left: Column; widths: Record<Column, number>; start: Layout } | null>(null)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const stop = () => { drag.current = null; setDragging(false) }
    window.addEventListener("blur", stop)
    return () => window.removeEventListener("blur", stop)
  }, [dragging])
  if (!context?.enabled) return null
  const index = context.visible.indexOf(id)
  if (index <= 0) return null
  const left = context.visible[index - 1]
  function resize(start: NonNullable<typeof drag.current>, delta: number, persist = false) {
    const before = start.widths[start.left], after = start.widths[id]
    const value = Math.max(minimum[start.left] - before, Math.min(delta, after - minimum[id]))
    context!.update({ ...start.start, widths: { ...start.widths, [start.left]: before + value, [id]: after - value } }, persist)
  }
  return <div className="column-boundary" style={{ order: context.layout.order.indexOf(id) * 2 + 1 }}>
    <div role="separator" aria-orientation="vertical" aria-label={"调整" + names[left] + "与" + names[id] + "宽度"}
    aria-valuenow={Math.round(context.layout.widths[left] / (context.layout.widths[left] + context.layout.widths[id]) * 100)}
    aria-valuemin={0} aria-valuemax={100} tabIndex={0} className={"column-separator" + (dragging ? " dragging" : "")}
    onPointerDown={e => {
      if (e.button !== 0) return
      e.preventDefault()
      const widths = { ...context.layout.widths }
      for (const name of context.visible) widths[name] = document.getElementById(ids[name])!.getBoundingClientRect().width
      drag.current = { x: e.clientX, left, widths, start: context.layout }
      e.currentTarget.setPointerCapture(e.pointerId); setDragging(true)
    }}
    onPointerMove={e => { if (drag.current) resize(drag.current, e.clientX - drag.current.x) }}
    onPointerUp={e => { if (drag.current) resize(drag.current, e.clientX - drag.current.x, true); drag.current = null; setDragging(false) }}
    onPointerCancel={() => { if (drag.current) context.update(drag.current.start, false); drag.current = null; setDragging(false) }}
    onLostPointerCapture={() => { drag.current = null; setDragging(false) }}
    onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      e.preventDefault()
      const widths = { ...context.layout.widths }
      for (const name of context.visible) widths[name] = document.getElementById(ids[name])!.getBoundingClientRect().width
      resize({ x: 0, left, widths, start: context.layout }, (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 50 : 10), true)
    }}/>
    <button type="button" className="column-swap" aria-label={"交换" + names[left] + "与" + names[id]}
      title={"交换" + names[left] + "与" + names[id]} onClick={() => {
        const order = [...context.layout.order]
        const before = order.indexOf(left), after = order.indexOf(id)
        order[before] = id; order[after] = left
        context.update({ ...context.layout, order })
      }}><Icon name="swap" size={12}/></button>
  </div>
}
