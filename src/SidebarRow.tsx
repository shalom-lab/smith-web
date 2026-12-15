import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type ComponentProps, type RefObject } from "react"

export type MenuPoint = { x: number; y: number }

export function usePopupPosition(ref: RefObject<HTMLDialogElement | null>, point?: MenuPoint) {
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !point) return
    const position = () => {
      node.style.left = Math.max(8, Math.min(point.x, innerWidth - node.offsetWidth - 8)) + "px"
      node.style.top = Math.max(8, Math.min(point.y, innerHeight - node.offsetHeight - 8)) + "px"
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(node)
    window.addEventListener("resize", position)
    return () => { observer.disconnect(); window.removeEventListener("resize", position) }
  }, [ref, point])
}

export function useContextMenu<T extends HTMLElement>(openMenu?: (element: T, point: MenuPoint) => void,
  onClick?: HTMLAttributes<T>["onClick"]): HTMLAttributes<T> {
  function nestedControl(target: EventTarget, container: T) {
    const control = target instanceof Element && target.closest("button,input,form")
    return control && control !== container && container.contains(control)
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const touch = useRef<MenuPoint>(undefined)
  const held = useRef(false)
  const cancel = () => { clearTimeout(timer.current); touch.current = undefined }
  useEffect(() => cancel, [])
  return {
    "aria-haspopup": openMenu ? "dialog" : undefined,
    onContextMenu: event => {
      if (!openMenu || event.defaultPrevented || nestedControl(event.target, event.currentTarget)) return
      event.preventDefault()
      if (touch.current) held.current = true
      cancel()
      openMenu(event.currentTarget, { x: event.clientX, y: event.clientY })
    },
    onKeyDown: event => {
      if (!openMenu || event.defaultPrevented || nestedControl(event.target, event.currentTarget) || !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      openMenu(event.currentTarget, { x: rect.left + 12, y: rect.bottom })
    },
    onPointerDown: event => {
      held.current = false
      cancel()
      if (!openMenu || event.pointerType !== "touch" || nestedControl(event.target, event.currentTarget)) return
      const element = event.currentTarget, point = { x: event.clientX, y: event.clientY }
      touch.current = point
      timer.current = setTimeout(() => { held.current = true; openMenu(element, point) }, 550)
    },
    onPointerMove: event => {
      const point = touch.current
      if (point && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 9) cancel()
    },
    onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel,
    onClick: event => { if (!held.current || event.detail === 0) onClick?.(event); held.current = false }
  }
}

export function SidebarRow({ openMenu, onClick, ...props }: ComponentProps<"button"> & {
  openMenu?: (element: HTMLButtonElement, point: MenuPoint) => void
}) {
  const handlers = useContextMenu(openMenu, onClick)
  return <button {...props} {...handlers}/>
}

export function PopupMenu({ point, label, close, children }: {
  point: MenuPoint; label: string; close: () => void; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close() }, [])
  usePopupPosition(dialog, point)
  return <dialog ref={dialog} aria-label={label} className="tools-dialog chat-settings chat-anchored chat-actions-popup"
    onClick={event => { if (event.target === dialog.current) close() }}
    onCancel={event => { event.preventDefault(); close() }}>
    <ActionList label={label}>{children}</ActionList>
  </dialog>
}

export function ActionList({ label, children }: { label: string; children: ReactNode }) {
  return <div className="chat-action-list" aria-label={label} onKeyDown={event => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]
    if (!items.length) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
    items[next].focus()
  }}>{children}</div>
}
