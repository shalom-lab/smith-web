import { useEffect, useState, type MouseEvent, type ReactNode } from "react"
import type { WorkspaceEntry } from "smith-agent-harness"
import type { WebWorkspace } from "./workspaces"
import { SidebarRow, type MenuPoint } from "./SidebarRow"
import { Icon } from "./Icons"

interface Props {
  workspace: WebWorkspace
  directory?: string
  expanded: ReadonlySet<string>
  selected: ReadonlySet<string>
  update: number
  busy: boolean
  onPick(entry: WorkspaceEntry, event: MouseEvent<HTMLButtonElement>): void
  inline?: { parent: string; path?: string; form: ReactNode }
  onMenu(entry: WorkspaceEntry, point: MenuPoint): void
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
  const inline = props.inline?.parent === directory ? props.inline : undefined
  if (!entries.length && !inline) return <p>{directory || workspace.kind === "directory" ? "此目录为空。" : "工作区里还没有文件。"}</p>
  return <ul>{inline && !inline.path && <li>{inline.form}</li>}{entries.map(entry => {
    if (inline?.path === entry.path) return <li key={entry.path}>{inline.form}</li>
    const folder = entry.kind === "directory"
    const open = folder && props.expanded.has(entry.path)
    const selected = props.selected.has(entry.path)
    return <li key={entry.path}>
      <div className={"sw-tree-row" + (selected ? " selected" : "")}>
        <SidebarRow data-path={entry.path} data-kind={entry.kind} openMenu={(_, point) => props.onMenu(entry, point)} className="sw-tree-label" title={entry.path} type="button" disabled={props.busy}
          aria-expanded={folder ? open : undefined} aria-pressed={selected} onClick={event => props.onPick(entry, event)}>
          {folder && <Icon name="chevron" size={11}/>}
          <Icon name={folder ? "folder" : "file"} size={15}/><span>{entry.path.split("/").at(-1)}</span>
        </SidebarRow>
      </div>
      {open && <FileTree {...props} directory={entry.path}/>}
    </li>
  })}</ul>
}
