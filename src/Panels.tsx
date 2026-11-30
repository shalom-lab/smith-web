import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { MAX_WORKSPACE_BYTES } from "smith-agent-harness"
import { Icon, type IconName } from "./Icons"
import type { WebHost } from "./host"
import "./Panels.css"

interface PanelProps { host: WebHost; onClose: () => void; onSaved?: () => void }

function Drawer({ title, icon, onClose, children }: {
  title: string; icon: IconName; onClose: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="sw-drawer" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target !== ref.current) return
      const rect = ref.current.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <header className="sw-panel-header"><span className="sw-panel-icon"><Icon name={icon} size={20}/></span>
      <h2 id={titleId}>{title}</h2><button type="button" className="sw-panel-close" aria-label="关闭面板" onClick={onClose}><Icon name="x"/></button>
    </header>
    {children}
  </dialog>
}

export function SettingsPanel({ host, onClose, onSaved }: PanelProps) {
  const [settings, setSettings] = useState(() => host.settings())
  const [endpoint, setEndpoint] = useState(settings.endpoint)
  const [modelName, setModelName] = useState(settings.modelName)
  const [apiKey, setKey] = useState("")
  const [error, setError] = useState("")
  const [forget, setForget] = useState(false)
  return <Drawer title="模型设置" icon="settings" onClose={onClose}>
    <form className="sw-panel-body" onSubmit={event => {
      event.preventDefault()
      const result = host.saveSettings({ endpoint, modelName, apiKey })
      if (!result.ok) { setError(result.msg); return }
      setKey(""); onSaved?.(); onClose()
    }}>
      <p className="sw-panel-intro">连接 OpenAI 或兼容 Chat Completions 的模型服务。</p>
      <label className="sw-field">API 根地址<input type="url" value={endpoint} required autoComplete="off" spellCheck={false}
        onChange={event => setEndpoint(event.target.value)} placeholder="https://api.openai.com/v1"/></label>
      <label className="sw-field">默认模型<input value={modelName} required autoComplete="off" spellCheck={false}
        onChange={event => setModelName(event.target.value)} placeholder="gpt-4.1-mini"/></label>
      <label className="sw-field">API Key<input type="password" autoComplete="off" spellCheck={false} value={apiKey}
        onChange={event => setKey(event.target.value)} placeholder={settings.hasKey && endpoint === settings.endpoint ? "已保存，留空沿用" : "输入此服务的密钥"}/></label>
      <small className="sw-help">密钥保存在此浏览器。更换服务会影响所有远程模型会话，下一次发送时，会话上下文将直接发往新地址。服务需允许来自本页面的跨域请求。</small>
      {error && <p className="sw-error" role="alert">{error}</p>}
      <button type="submit" className="sw-primary"><Icon name="check" size={16}/>保存连接设置</button>
      {settings.hasKey && (forget ? <div className="sw-confirm"><p>清除当前服务在此浏览器保存的密钥？</p>
        <button type="button" className="sw-secondary" onClick={() => setForget(false)}>取消</button>
        <button type="button" className="sw-danger" onClick={() => {
          const result = host.clearKey()
          if (!result.ok) { setError(result.msg); return }
          setSettings(host.settings()); setKey(""); setForget(false); setError(""); onSaved?.()
        }}>确认清除</button></div> :
        <button type="button" className="sw-link" onClick={() => setForget(true)}>清除已保存的密钥</button>)}
    </form>
  </Drawer>
}

interface Draft { path: string; text: string; savedText: string; revision: string | null }
const blankDraft: Draft = { path: "", text: "", savedText: "", revision: null }

export function FilesPanel({ host, onClose }: PanelProps) {
  const [paths, setPaths] = useState<string[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(true)
  const version = useRef(0)
  const scope = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const refresh = useCallback(async () => {
    const request = ++version.current
    const result = await host.listFiles()
    if (request !== version.current) return
    setLoading(false)
    if (result.ok) setPaths(result.data)
    else setError(result.msg)
  }, [host])
  useEffect(() => {
    const controller = new AbortController()
    scope.current = controller
    void refresh()
    const unsubscribe = host.smith.events.subscribe(event => {
      if (event.type === "tool_result" && event.code === 0) void refresh()
    })
    return () => { controller.abort(); ++version.current; unsubscribe() }
  }, [host, refresh])
  function mayLeave() {
    const dirty = draft && (draft.text !== draft.savedText || (draft.revision === null && Boolean(draft.path)))
    return !dirty || window.confirm("放弃尚未保存的文件修改？")
  }
  async function open(path: string) {
    if (busy || !mayLeave()) return
    setBusy(true); setError(""); setNotice("")
    const result = await host.files.readText(path, scope.current!.signal)
    setBusy(false)
    if (!result.ok) { setError(result.msg); return }
    setDraft({ path, ...result.data, savedText: result.data.text })
  }
  return <Drawer title="工作区文件" icon="folder" onClose={() => { if (!busy && mayLeave()) onClose() }}>
    <div className="sw-panel-body">
      <p className="sw-panel-intro">此浏览器里的会话共用这些文本文件。Smith 修改文件时会先请求你的批准。</p>
      <div className="sw-actions">
        <button type="button" className="sw-secondary" disabled={busy} onClick={() => {
          if (mayLeave()) { setDraft({ ...blankDraft }); setNotice(""); setError("") }
        }}><Icon name="plus" size={16}/>新建文件</button>
        <button type="button" className="sw-secondary" disabled={busy} onClick={() => input.current?.click()}><Icon name="clip" size={16}/>导入文本</button>
        <input hidden aria-label="选择文本文件" ref={input} type="file" onChange={async event => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (!file || !mayLeave()) return
          if (file.size > MAX_WORKSPACE_BYTES) { setError("请选择 1 MiB 以内的文本文件。"); return }
          setError(""); setNotice(""); setBusy(true)
          try {
            const body = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
            if (body.includes("\0")) throw new Error()
            setDraft({ ...blankDraft, path: file.name, text: body })
          } catch { setError("无法读取文件，请选择 UTF-8 文本。") }
          finally { setBusy(false) }
        }}/>
      </div>
      <div className="sw-file-list" aria-label="文件列表">
        {loading ? <p>正在读取文件…</p> : paths.length ? paths.map(path =>
          <button type="button" disabled={busy} key={path} aria-pressed={draft?.path === path} onClick={() => void open(path)}>
            <Icon name="file" size={16}/><span>{path}</span><Icon name="chevron" size={14}/>
          </button>) : <p>工作区里还没有文件。</p>}
      </div>
      {draft && <form className="sw-file-editor" onSubmit={async event => {
        event.preventDefault()
        if (busy) return
        setBusy(true); setError(""); setNotice("")
        const result = await host.files.writeText(draft.path, draft.text, draft.revision, scope.current!.signal)
        setBusy(false)
        if (!result.ok) {
          setError(result.code === 409 ? "同名文件已存在或已更新。当前草稿已保留，可从列表重新打开最新版本。" : result.msg)
          await refresh(); return
        }
        setDraft({ ...draft, revision: result.data.revision, savedText: draft.text })
        setNotice("文件已保存。"); await refresh()
      }}>
        <label className="sw-field">文件路径<input required disabled={busy || draft.revision !== null} value={draft.path}
          onChange={event => setDraft({ ...draft, path: event.target.value })} placeholder="docs/notes.md" spellCheck={false}/></label>
        <label className="sw-field">文件内容<textarea rows={10} disabled={busy} value={draft.text} spellCheck={false}
          onChange={event => { setNotice(""); setDraft({ ...draft, text: event.target.value }) }}/></label>
        <button type="submit" className="sw-primary" disabled={busy}><Icon name="check" size={16}/>保存文件</button>
      </form>}
      {error && <p className="sw-error" role="alert">{error}</p>}
      {notice && <p className="sw-notice" role="status">{notice}</p>}
    </div>
  </Drawer>
}
