import { createRoot } from "react-dom/client"
import { FilePreview } from "./Preview"
import styles from "./preview-window.css?inline"

/** Open synchronously while the click still has browser user activation. */
export function openPreviewWindow(path: string, read: (signal: AbortSignal) => Promise<string>) {
  const popup = window.open("about:blank", "_blank", "popup")
  if (!popup) return false
  popup.opener = null
  const doc = popup.document
  doc.documentElement.lang = document.documentElement.lang
  doc.title = (path || "新建文件") + " · Smith"
  const viewport = doc.createElement("meta")
  viewport.name = "viewport"
  viewport.content = "width=device-width, initial-scale=1"
  const style = doc.createElement("style")
  style.textContent = styles
  doc.head.append(viewport, style)
  const main = doc.createElement("main")
  main.textContent = "正在读取文件…"
  doc.body.append(main)
  const root = createRoot(main)
  const controller = new AbortController()
  popup.addEventListener("pagehide", event => {
    if (event.persisted) return
    controller.abort()
    root.unmount()
  })
  void read(controller.signal).then(text => {
    if (!controller.signal.aborted && !popup.closed) root.render(<FilePreview path={path} text={text}/>)
  }).catch(error => {
    if (!controller.signal.aborted && !popup.closed)
      root.render(<p role="alert">{error instanceof Error ? error.message : String(error)}</p>)
  })
  return true
}
