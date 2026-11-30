import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { MAX_WORKSPACE_BYTES, OPENAI_COMPATIBLE_PRESETS, type Result } from "smith-agent-harness"
import { Icon, type IconName } from "./Icons"
import type { WebHost } from "./host"
import { ProviderModelPicker } from "./ProviderModelPicker"
import "./Panels.css"

interface PanelProps { host: WebHost; onClose: () => void }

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

type ModelSettings = ReturnType<WebHost["settings"]>
type Provider = ModelSettings["providers"][number]

interface ProviderDraft {
  id?: string
  preset: string
  name: string
  endpoint: string
  models: string[]
  apiKey: string
  catalogVersion: number
}

export function SettingsPanel({ host, settings, onClose }: PanelProps & { settings: ModelSettings }) {
  const [draft, setDraft] = useState<ProviderDraft | null>(null)
  const [confirm, setConfirm] = useState<"clear" | "remove" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const existing = settings.providers.find(item => item.id === draft?.id)
  const selected = settings.defaultModel

  function edit(provider?: Provider) {
    const preset = provider ? OPENAI_COMPATIBLE_PRESETS.find(item => item.baseUrl === provider.endpoint) : OPENAI_COMPATIBLE_PRESETS[0]
    setDraft({
      id: provider?.id, preset: preset?.id ?? "custom", name: provider?.name ?? preset?.name ?? "",
      endpoint: provider?.endpoint ?? preset?.baseUrl ?? "", models: [...(provider?.models ?? [])], apiKey: "", catalogVersion: 0
    })
    setConfirm(null); setError(""); setNotice("")
  }
  function back() { setDraft(null); setConfirm(null); setError("") }
  async function apply(action: () => Promise<Result<unknown>>, message: string, done?: () => void) {
    setBusy(true); setError(""); setNotice("")
    try {
      const result = await action()
      if (!result.ok) { setError(result.msg); return }
      done?.()
      setNotice(message)
    } catch { setError("更新提供方设置失败，请重试。") }
    finally { setBusy(false) }
  }
  function choosePreset(id: string) {
    const preset = OPENAI_COMPATIBLE_PRESETS.find(item => item.id === id)
    setDraft(current => current && { ...current, preset: id, name: preset?.name ?? "", endpoint: preset?.baseUrl ?? "",
      apiKey: "", models: [], catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice(""); setConfirm(null)
  }
  function changeEndpoint(endpoint: string) {
    setDraft(current => current && { ...current, endpoint, apiKey: "", models: [], catalogVersion: current.catalogVersion + 1 })
    setError("")
  }
  function changeKey(apiKey: string) {
    setDraft(current => current && { ...current, apiKey, catalogVersion: current.catalogVersion + 1 })
    setError("")
  }

  return <Drawer title={draft ? (draft.id ? "编辑提供方" : "添加提供方") : "模型提供方"} icon="settings" onClose={() => { if (!busy) onClose() }}>
    <div className="sw-panel-body">
      {draft ? <form className="sw-provider-form" onSubmit={event => {
        event.preventDefault()
        if (busy) return
        if (!draft.models.length) return
        void apply(() => host.saveProvider({ id: draft.id, name: draft.name, endpoint: draft.endpoint, models: draft.models, apiKey: draft.apiKey }),
          "提供方已保存。", back)
      }}>
        <label className="sw-field">提供方预设<select autoFocus aria-label="提供方预设" disabled={busy} value={draft.preset}
          onChange={event => choosePreset(event.target.value)}>
          {OPENAI_COMPATIBLE_PRESETS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="custom">自定义兼容服务</option></select></label>
        <label className="sw-field">提供方名称<input required value={draft.name} disabled={busy} autoComplete="off"
          placeholder="例如 工作账号" onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
        <label className="sw-field">API 根地址<input type="url" required value={draft.endpoint} disabled={busy} readOnly={draft.preset !== "custom"}
          autoComplete="off" spellCheck={false} placeholder="https://example.com/v1" onChange={event => changeEndpoint(event.target.value)}/></label>
        {existing && existing.endpoint !== draft.endpoint.trim() && <small className="sw-help">
          更换地址后，使用「{existing.name}」的会话将连接到新地址。请填写该地址的密钥。</small>}
        <label className="sw-field">API Key<input type="password" value={draft.apiKey} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder={existing?.hasKey && existing.endpoint === draft.endpoint.trim() ? "已保存，留空沿用" : "输入此服务的密钥"}
          onChange={event => changeKey(event.target.value)}/></label>
        <small className="sw-help">密钥保存在此浏览器。获取模型或保存时会请求此服务的模型目录。</small>
        <ProviderModelPicker key={draft.catalogVersion} host={host} connection={{ id: draft.id, endpoint: draft.endpoint, apiKey: draft.apiKey }}
          selected={draft.models} onSelect={models => setDraft(current => current && { ...current, models })}
          disabled={busy} canDiscover={!!draft.endpoint.trim() && (!!draft.apiKey.trim() || (!!existing?.hasKey && existing.endpoint === draft.endpoint.trim()))}/>
        <div className="sw-provider-buttons"><button type="submit" className="sw-primary" disabled={busy || !!confirm || !draft.models.length}>
          <Icon name="check" size={16}/>{busy ? "正在处理…" : "验证并保存"}</button>
          <button type="button" className="sw-secondary" disabled={busy} onClick={back}>返回列表</button></div>
        {existing && (confirm ? <div className="sw-confirm">
          <p>{confirm === "remove" ? "删除「" + existing.name + "」及其密钥？固定使用它的会话需要重新选择提供方。"
            : "清除「" + existing.name + "」在此浏览器保存的密钥？"}</p>
          <button type="button" className="sw-secondary" disabled={busy} onClick={() => setConfirm(null)}>取消</button>
          <button type="button" className="sw-danger" disabled={busy} onClick={() => {
            if (confirm === "remove") void apply(() => host.removeProvider(existing.id), "提供方已删除。", back)
            else void apply(() => host.clearKey(existing.id), "密钥已清除。", () => { changeKey(""); setConfirm(null) })
          }}>{confirm === "remove" ? "确认删除" : "确认清除"}</button></div> :
          <div className="sw-provider-management">
            {existing.hasKey && <button type="button" className="sw-link" disabled={busy}
              onClick={() => setConfirm("clear")}>清除已保存的密钥</button>}
            <button type="button" className="sw-link" disabled={busy} onClick={() => setConfirm("remove")}>删除提供方</button>
          </div>)}
      </form> : <>
        <p className="sw-panel-intro">添加兼容 OpenAI Chat Completions 的服务，再从对话输入框选择提供方和模型。</p>
        {settings.providers.length > 0 && <label className="sw-field">默认模型<select aria-label="默认模型" disabled={busy}
          value={selected ? JSON.stringify([selected.providerId, selected.modelName]) : ""} onChange={event => {
            const [id, model] = JSON.parse(event.target.value) as [string, string]
            void apply(() => host.setDefaultModel(id, model), "默认模型已更新。")
          }}>
          {!selected && <option value="" disabled>当前使用本地演示</option>}
          {settings.providers.map(provider => <optgroup key={provider.id} label={provider.name}>
            {provider.models.map(model => <option key={model} value={JSON.stringify([provider.id, model])}>
              {provider.name} · {model}</option>)}
          </optgroup>)}
        </select></label>}
        <div className="sw-providers">{settings.providers.map(provider =>
          <button type="button" key={provider.id} className="sw-provider-card" disabled={busy} aria-label={"编辑 " + provider.name}
            onClick={() => edit(provider)}>
            <span><strong>{provider.name}</strong><small>{provider.endpoint}</small>
              <small>{provider.models.length} 个模型 · {provider.hasKey ? "已保存密钥" : "未设置密钥"}</small></span>
            <Icon name="pen" size={16}/>
          </button>)}</div>
        <button type="button" className="sw-primary" disabled={busy} onClick={() => edit()}><Icon name="plus" size={16}/>添加提供方</button>
      </>}
      {error && <p className="sw-error" role="alert">{error}</p>}
      {notice && <p className="sw-notice" role="status">{notice}</p>}
    </div>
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
