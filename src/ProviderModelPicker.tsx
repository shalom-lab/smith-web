import { useEffect, useRef, useState } from "react"
import type { DiscoveredModel } from "smith-agent-harness"
import { Icon } from "./Icons"
import type { WebHost } from "./host"
import type { ProviderConnectionInput } from "./model-settings"

interface Props {
  host: WebHost
  connection: ProviderConnectionInput
  canDiscover: boolean
  selected: string[]
  onSelect: (models: string[]) => void
  disabled: boolean
}

export function ProviderModelPicker({ host, connection, canDiscover, selected, onSelect, disabled }: Props) {
  const [catalog, setCatalog] = useState<DiscoveredModel[] | null>(null)
  const [query, setQuery] = useState("")
  const [manual, setManual] = useState(false)
  const [modelId, setModelId] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => { active.current?.abort() }, [])

  async function discover() {
    active.current?.abort()
    const request = new AbortController()
    active.current = request
    setPending(true); setError(""); setCatalog(null); setQuery("")
    try {
      const result = await host.discoverModels(connection, request.signal)
      if (request.signal.aborted) return
      if (result.ok) setCatalog(result.data)
      else setError(result.msg)
    } catch { if (!request.signal.aborted) setError("无法获取模型目录，请检查提供方地址和密钥。") }
    finally { if (!request.signal.aborted) setPending(false) }
  }
  function addModel() {
    const id = modelId.trim()
    if (!id) return
    if (!selected.includes(id)) onSelect([...selected, id])
    setModelId("")
  }
  const term = query.trim().toLowerCase()
  const matches = catalog?.filter(item => item.id.toLowerCase().includes(term) || item.displayName?.toLowerCase().includes(term))
  return <fieldset className="sw-picker" disabled={disabled}>
    <legend>聊天中可选的模型</legend>
    {!selected.length && <p className="sw-picker-hint">获取目录并勾选，或手动添加至少一个模型。</p>}
    {selected.length > 0 && <ul className="sw-model-chips" aria-label="已选模型">{selected.map(id =>
      <li key={id}><button type="button" aria-label={"移除 " + id} onClick={() => onSelect(selected.filter(item => item !== id))}>
        <span>{id}</span><Icon name="x" size={13}/></button></li>)}</ul>}
    <button type="button" className="sw-secondary" disabled={pending || !canDiscover} onClick={() => void discover()}>
      {pending ? "正在获取模型…" : "获取模型"}</button>
    {error && <p role="alert" className="sw-error">{error}</p>}
    {catalog && (catalog.length ? <>
      <label className="sw-field">搜索模型<input type="search" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault() }}
        placeholder="搜索名称或模型 ID" autoComplete="off"/></label>
      <div className="sw-catalog" role="group" aria-label="可用模型">{matches?.length ? matches.map(item =>
        <label key={item.id}>
          <input type="checkbox" aria-label={item.id} checked={selected.includes(item.id)} onChange={event =>
            onSelect(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}/>
          <span>{item.displayName || item.id}{item.displayName && item.displayName !== item.id && <small>{item.id}</small>}</span>
        </label>) : <p>没有匹配的模型。</p>}</div>
    </> : <p className="sw-picker-hint" role="status">服务返回了空目录，可以手动添加模型 ID。</p>)}
    <button className="sw-picker-toggle" type="button" aria-expanded={manual} onClick={() => setManual(!manual)}>
      <Icon name="plus" size={13}/>手动添加模型</button>
    {manual && <div className="sw-manual-model"><label className="sw-field">模型 ID<input value={modelId}
      placeholder="模型 ID 或部署别名" autoComplete="off" spellCheck={false}
      onChange={event => setModelId(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addModel() }
      }}/></label><button type="button" disabled={!modelId.trim()} className="sw-secondary" onClick={addModel}>添加模型</button></div>}
  </fieldset>
}
