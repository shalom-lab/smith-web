import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { OPENAI_COMPATIBLE_PRESETS, OPENAI_PROTOCOLS, type OpenAIProtocol, type Result } from "smith-agent-harness"
import { ColumnSeparator, useDockColumn } from "./ColumnLayout"
import { Icon, type IconName } from "./Icons"
import type { WebHost } from "./host"
import { ProviderModelPicker } from "./ProviderModelPicker"
import "./Panels.css"

export function Drawer({ title, icon, onClose, children, docked = false, open = true, id, actions, tabs, placement = "side", closeLabel = "关闭面板" }: {
  title: string; icon: IconName; onClose: () => void; children: ReactNode; docked?: boolean; open?: boolean; id?: string; actions?: ReactNode; tabs?: ReactNode; closeLabel?: string; placement?: "side" | "center"
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const column = useDockColumn(id, docked && open)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    dialog.showModal()
    // 隐藏的 dialog 无法接收焦点，打开后再聚焦指定控件。
    dialog.querySelector<HTMLElement>("[data-dialog-focus]")?.focus()
    return () => dialog.close()
  }, [docked, open])
  const header = <header className="sw-panel-header"><span className="sw-panel-icon"><Icon name={icon} size={20}/></span>
    <h2 id={titleId} className={tabs ? "sw-visually-hidden" : undefined}>{title}</h2>{tabs}{actions}{!docked && <button type="button" className="sw-panel-close" aria-label={closeLabel} title={closeLabel} onClick={onClose}><Icon name="x"/></button>}
  </header>
  if (docked) return <><ColumnSeparator id={id === "workspace-files" ? "files" : "preview"}/><aside id={id} className="sw-panel sw-file-dock" hidden={!open || column.hidden} style={column.style} tabIndex={-1} aria-labelledby={titleId}>{header}{children}</aside></>
  return <dialog id={id} ref={ref} className={"sw-panel " + (placement === "center" ? "sw-modal" : "sw-drawer")} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target !== ref.current) return
      const rect = ref.current.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    {header}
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
  protocol?: OpenAIProtocol
  modelProtocols?: Record<string, OpenAIProtocol>
  models: string[]
  textOnlyModels: string[]
  apiKey: string
  catalogVersion: number
}

export function ProviderSettings({ host, settings }: { host: WebHost; settings: ModelSettings }) {
  const [draft, setDraft] = useState<ProviderDraft | null>(null)
  const [confirm, setConfirm] = useState<"clear" | "remove" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [target, setTarget] = useState("")
  const testRequest = useRef<AbortController | null>(null)
  useEffect(() => () => testRequest.current?.abort(), [])
  const existing = settings.providers.find(item => item.id === draft?.id)
  const selected = settings.defaultModel
  const model = draft?.models.includes(target) ? target : draft?.models[0]
  const canConnect = !!draft?.endpoint.trim() && (!!draft.apiKey.trim() || (!!existing?.hasKey && existing.endpoint === draft.endpoint.trim()))

  function edit(provider?: Provider) {
    const preset = provider ? OPENAI_COMPATIBLE_PRESETS.find(item => item.baseUrl === provider.endpoint) : OPENAI_COMPATIBLE_PRESETS[0]
    setDraft({
      id: provider?.id, preset: preset?.id ?? "custom", name: provider?.name ?? preset?.name ?? "",
      endpoint: provider?.endpoint ?? preset?.baseUrl ?? "", protocol: provider?.protocol ?? preset?.protocol,
      modelProtocols: provider?.modelProtocols, models: [...(provider?.models ?? [])], textOnlyModels: [...(provider?.textOnlyModels ?? [])], apiKey: "", catalogVersion: 0
    })
    setTarget(""); setConfirm(null); setError(""); setNotice("")
  }
  function back() { setDraft(null); setConfirm(null); setError(""); setNotice("") }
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
      protocol: preset?.protocol, apiKey: "", models: [], modelProtocols: undefined, textOnlyModels: [], catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice(""); setConfirm(null)
  }
  function changeEndpoint(endpoint: string) {
    setDraft(current => current && { ...current, endpoint, apiKey: "", models: [], modelProtocols: undefined, textOnlyModels: [], catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice("")
  }
  function changeKey(apiKey: string) {
    setDraft(current => current && { ...current, apiKey, catalogVersion: current.catalogVersion + 1 })
    setError(""); setNotice("")
  }
  async function testSelectedModel() {
    if (!draft || !model || busy) return
    const controller = new AbortController()
    testRequest.current = controller
    try {
      await apply(() => host.testModel(draft, model, controller.signal), "「" + model + "」已通过文本生成测试。")
    } finally { testRequest.current = null }
  }

  return <section className="sw-panel settings-models" aria-label="模型连接"><h2>{draft ? draft.id ? "编辑提供方" : "添加提供方" : "模型连接"}</h2>
    <div className="sw-panel-body">
      {draft ? <form className="sw-provider-form" onSubmit={event => {
        event.preventDefault()
        if (busy) return
        if (!draft.models.length) return
        void apply(() => host.saveProvider(draft), "模型目录验证通过，提供方已保存。", back)
      }}>
        <label className="sw-field">提供方预设<select autoFocus aria-label="提供方预设" disabled={busy} value={draft.preset}
          onChange={event => choosePreset(event.target.value)}>
          {OPENAI_COMPATIBLE_PRESETS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="custom">自定义兼容服务</option></select></label>
        <label className="sw-field">提供方名称<input required value={draft.name} disabled={busy} autoComplete="off"
          placeholder="例如 工作账号" onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
        <label className="sw-field">API 根地址<input type="url" required value={draft.endpoint} disabled={busy} readOnly={draft.preset !== "custom"}
          autoComplete="off" spellCheck={false} placeholder="https://example.com/v1" onChange={event => changeEndpoint(event.target.value)}/></label>
        <label className="sw-field">对话协议<select aria-label="对话协议" value={draft.protocol ?? ""} disabled={busy}
          onChange={event => {
            setDraft({ ...draft, protocol: OPENAI_PROTOCOLS.find(value => value === event.target.value) })
            setError(""); setNotice("")
          }}>
          <option value="">按服务地址自动选择</option><option value="responses">Responses</option>
          <option value="chat-completions">Chat Completions</option></select></label>
        {existing && existing.endpoint !== draft.endpoint.trim() && <small className="sw-help">
          更换地址后，使用「{existing.name}」的会话将连接到新地址。请填写该地址的密钥。</small>}
        <label className="sw-field">API Key<input type="password" value={draft.apiKey} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder={existing?.hasKey && existing.endpoint === draft.endpoint.trim() ? "已保存，留空沿用" : "输入此服务的密钥"}
          onChange={event => changeKey(event.target.value)}/></label>
        <small className="sw-help">密钥保存在此浏览器。获取模型或保存时会请求此服务的模型目录。</small>
        <ProviderModelPicker key={draft.catalogVersion} host={host} connection={draft}
          selected={draft.models} onSelect={models => {
            setDraft({ ...draft, models, modelProtocols: Object.fromEntries(Object.entries(draft.modelProtocols ?? {}).filter(([id]) => models.includes(id))), textOnlyModels: draft.textOnlyModels.filter(id => models.includes(id)) })
            setError(""); setNotice("")
          }} disabled={busy} canDiscover={canConnect}/>
        {model && <fieldset className="sw-picker" disabled={busy}><legend>模型选项</legend>
          <label className="sw-field">选择模型<select aria-label="选择模型" value={model}
            onChange={event => { setTarget(event.target.value); setError(""); setNotice("") }}>
            {draft.models.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
          <label className="sw-field">此模型的协议<select aria-label="此模型的协议" value={Object.hasOwn(draft.modelProtocols ?? {}, model) ? draft.modelProtocols![model] : ""}
            onChange={event => {
              const value = OPENAI_PROTOCOLS.find(item => item === event.target.value)
              const overrides = { ...draft.modelProtocols, ...(value && { [model]: value }) }
              if (!value) delete overrides[model]
              setDraft({ ...draft, modelProtocols: overrides })
              setNotice(""); setError("")
            }}>
            <option value="">跟随提供方</option><option value="responses">Responses</option>
            <option value="chat-completions">Chat Completions</option></select></label>
          <label><input type="checkbox" checked={draft.textOnlyModels.includes(model)} onChange={event =>
            setDraft({ ...draft, textOnlyModels: event.target.checked ? [...draft.textOnlyModels, model] : draft.textOnlyModels.filter(id => id !== model) })}/>
            仅文本（关闭工具）</label>
          <small className="sw-help">测试会发送一次独立的文本生成请求，可能产生费用。</small>
          <button type="button" className="sw-secondary" disabled={!canConnect || !!confirm} onClick={() => void testSelectedModel()}>测试文本生成</button>
        </fieldset>}
        {busy && testRequest.current && <button type="button" className="sw-link" onClick={() => testRequest.current?.abort()}>取消测试</button>}
        <div className="sw-provider-buttons"><button type="submit" className="sw-primary" disabled={busy || !!confirm || !draft.models.length}>
          <Icon name="check" size={16}/>{busy ? "正在处理…" : "验证目录并保存"}</button>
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
        <p className="sw-panel-intro">添加提供方后，可从对话输入框选择服务和模型。</p>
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
  </section>
}
