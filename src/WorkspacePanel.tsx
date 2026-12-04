import { useEffect, useState } from "react"
import { Drawer } from "./Panels"
import type { WebHost } from "./host"

export function WorkspacePanel({ host, selected, onClose }: { host: WebHost; selected?: string; onClose: () => void }) {
  const [rows, setRows] = useState<{ id: string; name: string }[]>([])
  const [id, setId] = useState(selected ?? "")
  const [edited, setEdited] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    let revision = 0
    async function refresh() {
      const request = ++revision
      const result = await host.workspaces.list()
      if (request !== revision) return
      if (result.ok) setRows(result.data)
      else setError(result.msg)
    }
    void refresh()
    const unsubscribe = host.smith.events.subscribe(event => {
      if (event.type === "workspaces_changed") void refresh()
    })
    return () => { revision++; unsubscribe() }
  }, [host])
  const row = rows.find(item => item.id === id)
  async function save(remove: boolean) {
    if (!row || busy) return
    setBusy(true)
    try {
      const result = remove ? await host.workspaces.delete(row.id)
        : await host.workspaces.update(row.id, { name: edited ?? row.name })
      setError(result.ok ? "" : result.msg)
      if (result.ok) { setEdited(undefined); if (remove) setId("") }
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setConfirm(false); setBusy(false) }
  }
  return <Drawer title="管理工作区" icon="folder" onClose={onClose}>
    <fieldset className="sw-panel-body project-form" disabled={busy}>
      <label className="sw-field">工作区<select value={row?.id ?? ""} onChange={event => {
        setId(event.target.value); setEdited(undefined); setConfirm(false); setError("")
      }}>
        <option value="">选择工作区</option>
        {rows.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id.slice(-8)}</option>)}
      </select></label>
      {row && <>
        <label className="sw-field">工作区名称<input aria-label="工作区名称" value={edited ?? row.name} onChange={e => setEdited(e.target.value)}/></label>
        <button className="sw-primary" disabled={!edited?.trim() || edited.trim() === row.name} onClick={() => void save(false)}>保存工作区名称</button>
        {confirm ? <div className="sw-confirm"><p>移除「{row.name}」的记录？目录中的文件会保留。</p>
          <button className="sw-secondary" onClick={() => setConfirm(false)}>取消</button>
          <button className="sw-danger" onClick={() => void save(true)}>确认移除工作区</button></div>
          : <button className="sw-link" onClick={() => setConfirm(true)}>移除工作区</button>}
      </>}
      {error && <p className="sw-error" role="alert">{error}</p>}
    </fieldset>
  </Drawer>
}
