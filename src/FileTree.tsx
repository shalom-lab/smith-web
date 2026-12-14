import { useEffect, useRef, useState, useId, type MouseEvent, type ReactNode } from "react"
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

export function TreeEntryInput({ kind, rename = false, value, change, save, cancel, busy, error }: {
  kind: WorkspaceEntry["kind"]; rename?: boolean; value: string; busy: boolean; error: string
  change(name: string): void; save(): void; cancel(): void
}) {
  const field = useRef<HTMLInputElement>(null)
  const errorId = useId()
  useEffect(() => {
    const input = field.current!
    input.focus()
    const dot = input.value.lastIndexOf(".")
    input.setSelectionRange(0, rename && kind === "file" && dot > 0 ? dot : input.value.length)
  }, [kind, rename])
  return <form className="sw-entry-input" aria-label={rename ? "重命名" : kind === "file" ? "新建文件" : "新建目录"} onSubmit={e => { e.preventDefault(); if (!busy) save() }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
        if (e.key === "Enter") e.preventDefault()
        e.stopPropagation()
      } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!busy) cancel() }
    }}>
    <div className="sw-entry-row"><Icon name={kind === "directory" ? "folder" : "file"} size={15}/>
      <input ref={field} aria-label={rename ? "新名称" : kind === "file" ? "文件名称" : "目录名称"} placeholder={rename ? undefined : kind === "file" ? "文件名称" : "目录名称"} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        autoComplete="off" spellCheck={false} value={value} readOnly={busy} onChange={e => change(e.target.value)}/>
      <button type="submit" aria-label={rename ? "确认重命名" : "确认创建"} title="确认（Enter）" disabled={busy || !value.trim()}><Icon name="check" size={14}/></button>
      <button type="button" aria-label={rename ? "取消重命名" : "取消创建"} title="取消（Esc）" disabled={busy} onClick={cancel}><Icon name="x" size={14}/></button>
    </div>
    {error && <small id={errorId} role="alert">{error}</small>}
  </form>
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
  if (!entries.length && !inline) return directory ? <p>此目录为空。</p> :
    <div className="empty-file-tree"><Icon name="folder" size={30}/><p>{workspace.kind === "directory" ? "此目录为空。" : "工作区里还没有文件。"}</p></div>
  return <ul>{inline && !inline.path && <li>{inline.form}</li>}{entries.map(entry => {
    const folder = entry.kind === "directory"
    const open = folder && props.expanded.has(entry.path)
    const selected = props.selected.has(entry.path)
    return <li key={entry.path}>
      {inline?.path === entry.path ? inline.form : <div className={"sw-tree-row" + (selected ? " selected" : "")}>
        <SidebarRow data-path={entry.path} data-kind={entry.kind} openMenu={(_, point) => props.onMenu(entry, point)} className="sw-tree-label" title={entry.path} type="button" disabled={props.busy}
          aria-expanded={folder ? open : undefined} aria-pressed={selected} onClick={event => props.onPick(entry, event)}>
          {folder && <Icon name="chevron" size={11}/>}
          <Icon name={folder ? "folder" : "file"} size={15}/><span>{entry.path.split("/").at(-1)}</span>
        </SidebarRow>
      </div>}
      {open && <FileTree {...props} directory={entry.path}/>}
    </li>
  })}</ul>
}
