import { useEffect, useState } from "react"
import type { ProjectWorkspaceMode } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"

export function ConvertWorkspace({ convert }: { convert(): void }) {
  const [confirm, setConfirm] = useState(false)
  return confirm ? <div className="sw-confirm">
    <p>文件和当前关联会保留。转为独立工作区后，可在「工作区」中共享，删除原项目或对话时也会保留文件。</p>
    <button type="button" className="sw-secondary" onClick={() => setConfirm(false)}>取消</button>
    <button type="button" className="sw-primary" onClick={convert}>确认转换</button>
  </div> : <button type="button" className="sw-link" onClick={() => setConfirm(true)}>转为独立工作区</button>
}

export function LinkWorkspace({ host, target, excluded, link }: {
  host: WebHost
  target: "项目" | "对话"
  excluded: Set<string>
  link(mode: ProjectWorkspaceMode, existingId?: string): void
}) {
  const [rows, setRows] = useState<{ id: string; name: string }[]>([])
  const [selected, setSelected] = useState("")
  const [mode, setMode] = useState<ProjectWorkspaceMode>("read-only")
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    host.listWorkspaceRecords().then(result => {
      if (!active) return
      if (result.ok) setRows(result.data)
      else setError(result.msg)
    })
    return () => { active = false }
  }, [host])
  const choices = rows.filter(row => !excluded.has(row.id))
  const selectedId = choices.find(row => row.id === selected)?.id
  const isProject = target === "项目"
  if (!choices.length && !host.canPickWorkspace && !error) return null
  return <div className={isProject ? "project-attach" : "chat-attach"}>
    {choices.length > 0 && <label className="sw-field">关联已有工作区
      <select value={selectedId ?? ""} onChange={e => { setSelected(e.target.value); setMode("read-only") }}>
        <option value="">选择目录</option>
        {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>}
    <div className="sw-dialog-actions">
      {(selectedId || host.canPickWorkspace) && <label className="link-mode">关联权限
        <select aria-label="新增目录权限" value={mode} onChange={e => setMode(e.target.value as ProjectWorkspaceMode)}>
          <option value="read-only">只读</option><option value="read-write">可读写</option>
        </select></label>}
      {selectedId ? <button type="button" className="sw-primary" onClick={() => { link(mode, selectedId); setMode("read-only"); setSelected("") }}>关联到{target}</button>
        : host.canPickWorkspace && <button type="button" className="sw-secondary" onClick={() => { link(mode); setMode("read-only") }}>
          <Icon name="folderPlus" size={15}/>{isProject ? "添加本地目录" : "关联本地文件夹"}</button>}
    </div>
    {error && <p className="sw-error" role="alert">{error}</p>}
  </div>
}
