import { useEffect, useState, type ReactNode } from "react"
import type { WorkspaceEntry } from "smith-agent-harness"
import type { WebWorkspace } from "./workspaces"
import { Icon } from "./Icons"

interface Props {
  workspace: WebWorkspace
  directory?: string
  expanded: ReadonlySet<string>
  selected: string
  update: number
  busy: boolean
  actions: ReactNode
  onPick(entry: WorkspaceEntry): void
  onPreview(path: string): void
}

export function FileTree(props: Props) {
  const { workspace, directory = "", update } = props
  const [entries, setEntries] = useState<WorkspaceEntry[]>()
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    void workspace.files.listDirectory(directory, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setError(result.ok ? "" : result.msg)
      setEntries(result.ok ? [...result.data.filter(e => e.kind === "directory"), ...result.data.filter(e => e.kind === "file")] : [])
    })
    return () => controller.abort()
  }, [directory, workspace, update])
  if (error) return <p role="alert">{error}</p>
  if (!entries) return <p>正在读取文件…</p>
  if (!entries.length) return <p>{directory || workspace.kind === "directory" ? "此目录为空。" : "工作区里还没有文件。"}</p>
  return <ul>{entries.map(entry => {
    const folder = entry.kind === "directory"
    const open = folder && props.expanded.has(entry.path)
    const selected = props.selected === entry.path
    return <li key={entry.path}>
      <div className={"sw-tree-row" + (selected ? " selected" : "")}>
        <button className="sw-tree-label" title={entry.path} type="button" disabled={props.busy}
          aria-expanded={folder ? open : undefined} aria-pressed={selected} onClick={() => props.onPick(entry)}>
          {folder && <Icon name="chevron" size={11}/>}
          <Icon name={folder ? "folder" : "file"} size={15}/><span>{entry.path.split("/").at(-1)}</span>
        </button>
        {!folder && <button type="button" className="sw-tree-tool sw-preview-link" disabled={props.busy}
          aria-label={"在新窗口预览 " + entry.path} title="在新窗口预览" onClick={() => props.onPreview(entry.path)}>
          <Icon name="diagonal" size={14}/></button>}
        {selected && props.actions}
      </div>
      {open && <FileTree {...props} directory={entry.path}/>}
    </li>
  })}</ul>
}
