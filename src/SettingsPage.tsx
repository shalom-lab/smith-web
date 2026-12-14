import { useEffect, useState, useSyncExternalStore } from "react"
import { toolPermissions, type Permission, type RoleProfile } from "smith-agent-harness"
import type { WebHost } from "./host"
import { ProviderSettings } from "./Panels"
import { LayoutSettings } from "./ColumnLayout"
import { Icon } from "./Icons"
import "./SettingsPage.css"

function currentSection({ agentSettings }: WebHost) {
  const name = location.hash.split("/")[1]
  if (name === "mcp" && agentSettings.mcp) return name
  if (name === "agents" && agentSettings.team) return name
  return name === "layout" || name === "tools" ? name : "models"
}

const permissionLabel = { allow: "允许", ask: "每次询问", deny: "禁用" }

function ToolSettings({ host }: { host: WebHost }) {
  const settings = host.agentSettings
  useSyncExternalStore(settings.subscribe, settings.snapshot)
  const [error, setError] = useState("")
  function change(name: string, permission: Permission | null) {
    try {
      settings.setPermission(name, permission)
      setError("")
    } catch (err) { setError(String(err)) }
  }
  return <section className="agent-settings">
    <h2>工具权限</h2>
    <p>对本浏览器的所有对话生效。允许写入后，工具可以在已授权目录内直接修改文件。</p>
    {error && <p role="alert">{error}</p>}
    {host.configurableTools().map(tool => {
      const grant = settings.grants.get(tool.name)!
      return <div className="agent-setting-row" key={tool.name}>
        <div><strong>{tool.name}</strong><small>{tool.description.split(/[。]/)[0]}</small></div>
        <select aria-label={tool.name + " 权限"} value={typeof grant === "string" ? "allow" : grant.permission}
          onChange={event => change(tool.name, event.target.value as Permission)}>
          {toolPermissions.map(value => <option key={value} value={value}>{permissionLabel[value]}</option>)}
        </select>
        <button className="text-action" onClick={() => change(tool.name, null)}>恢复默认</button>
      </div>
    })}
  </section>
}

export function SettingsPage({ host, settings }: { host: WebHost; settings: ReturnType<WebHost["settings"]> }) {
  const [section, setSection] = useState(() => currentSection(host))
  useEffect(() => {
    const navigate = () => setSection(currentSection(host))
    window.addEventListener("hashchange", navigate)
    return () => window.removeEventListener("hashchange", navigate)
  }, [host])
  return <section className="settings-page" aria-label="设置">
    <nav className="settings-nav" aria-label="设置分类">
      <a href="#settings/models" aria-current={section === "models" ? "page" : undefined}><Icon name="chip" size={16}/>模型连接</a>
      <a href="#settings/tools" aria-current={section === "tools" ? "page" : undefined}><Icon name="terminal" size={16}/>工具权限</a>
      {host.agentSettings.mcp && <a href="#settings/mcp" aria-current={section === "mcp" ? "page" : undefined}><Icon name="browser" size={16}/>MCP 服务</a>}
      {host.agentSettings.team && <a href="#settings/agents" aria-current={section === "agents" ? "page" : undefined}><Icon name="user" size={16}/>协作角色</a>}
      <a href="#settings/layout" aria-current={section === "layout" ? "page" : undefined}><Icon name="panelRight" size={16}/>界面布局</a>
    </nav>
    <div className="settings-content">
      {section === "models" && <ProviderSettings host={host} settings={settings}/>}
      {section === "tools" && <ToolSettings host={host}/>}
      {section === "mcp" && <McpSettings host={host}/>}
      {section === "agents" && <RoleSettings host={host}/>}
      {section === "layout" && <LayoutSettings/>}
    </div>
  </section>
}

function RemoveSetting({ label, name, onRemove }: { label: string; name: string; onRemove(): void }) {
  const [confirm, setConfirm] = useState(false)
  if (!confirm) return <button className="text-action remove-action" onClick={() => setConfirm(true)}>{label}</button>
  return <div className="confirm-setting" role="group" aria-label={label}>
    <span>确认{label}「{name}」？</span>
    <button className="text-action" onClick={() => setConfirm(false)}>取消</button>
    <button className="text-action remove-action" onClick={() => { setConfirm(false); onRemove() }}>确认{label}</button>
  </div>
}

function McpSettings({ host }: { host: WebHost }) {
  const settings = host.agentSettings
  useSyncExternalStore(settings.subscribe, settings.snapshot)
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const [error, setError] = useState("")
  async function run(work: () => Promise<void>) {
    setError("")
    try { await work() } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }
  return <section className="agent-settings">
    <h2>MCP 服务</h2>
    <p>连接支持 Streamable HTTP 和浏览器跨域访问的服务。地址保存在本机，令牌和工具权限仅用于本次连接。</p>
    <form onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        const credential = token.trim()
        setToken("")
        await settings.connect(name.trim(), url.trim(), credential)
        setName("")
        setUrl("")
      })
    }}>
      <label>服务名<input required pattern="[a-zA-Z0-9_\-]{1,48}" value={name} placeholder="docs"
        onChange={event => setName(event.target.value)}/></label>
      <label>服务地址<input type="url" required value={url} placeholder="https://example.com/mcp"
        onChange={event => setUrl(event.target.value)}/></label>
      <label>Bearer 令牌（可选）<input type="password" autoComplete="off" value={token}
        onChange={event => setToken(event.target.value)}/></label>
      <button className="primary" disabled={settings.mcp?.list().some(item => item.namespace === name.trim())}>连接服务</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {settings.services().map(({ namespace, url, connection }) => <section key={namespace}>
      <div className="agent-setting-row">
        <div><strong>{namespace}</strong><small>{url} · {connection ? connection.connected ? "已连接" : "连接中" : "未连接"}</small></div>
        {connection ? <button className="text-action" onClick={() => void run(() => settings.disconnect(namespace))}>
          {connection.connected ? "断开连接" : "取消连接"}</button> :
          <button className="text-action" onClick={() => { setName(namespace); setUrl(url); setToken("") }}>填入地址</button>}
        <RemoveSetting label="移除服务" name={namespace} onRemove={() => void run(() => settings.disconnect(namespace, true))}/>
      </div>
      {connection?.connected && !connection.tools.length && <p>服务未提供工具。</p>}
      {connection?.tools.map(tool => {
        const grant = settings.mcp?.permissions(namespace)?.get(tool)
        return <div className="agent-setting-row" key={tool}>
          <div>{tool}</div>
          <select aria-label={tool + " 权限"} value={typeof grant === "object" ? grant.permission : "ask"}
            onChange={event => {
              const value = event.target.value as Permission
              void run(async () => settings.setRemotePermission(namespace, tool, value))
            }}>
            {toolPermissions.map(value => <option key={value} value={value}>{permissionLabel[value]}</option>)}
          </select>
        </div>
      })}
    </section>)}
  </section>
}

const blankRole: RoleProfile = { name: "", systemPrompt: "", maxModelRequests: 4, readWorkspace: false }

function RoleSettings({ host }: { host: WebHost }) {
  const settings = host.agentSettings
  useSyncExternalStore(settings.subscribe, settings.snapshot)
  const [draft, setDraft] = useState(blankRole)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState("")
  function reset() { setDraft(blankRole); setEditing(false); setError("") }
  return <section className="agent-settings">
    <h2>协作角色</h2>
    <p>主 Agent 可将任务交给已保存的角色。子 Agent 使用当前对话的模型，独立执行并交回报告。可在对话中输入「委派 角色名 任务内容」。</p>
    <form onSubmit={event => {
      event.preventDefault()
      try {
        if (!editing && settings.team?.list().some(role => role.name === draft.name.trim())) throw new Error("角色名已存在，请选择编辑")
        settings.saveRole(draft)
        reset()
      } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    }}>
      <label>角色名<input required maxLength={48} disabled={editing} placeholder="评审员" value={draft.name}
        onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
      <label>角色指令<textarea required maxLength={8000} value={draft.systemPrompt} placeholder="检查方案中的遗漏，并说明理由。"
        onChange={event => setDraft({ ...draft, systemPrompt: event.target.value })}/></label>
      <label>每次任务的模型请求上限<input type="number" min={1} max={32} required value={draft.maxModelRequests || ""}
        onChange={event => setDraft({ ...draft, maxModelRequests: Number(event.target.value) })}/></label>
      <label className="agent-check"><input type="checkbox" checked={draft.readWorkspace}
        onChange={event => setDraft({ ...draft, readWorkspace: event.target.checked })}/>允许读取父任务已获直接访问权限的工作区文件</label>
      <div><button className="primary">{editing ? "保存修改" : "添加角色"}</button>
        {editing && <button type="button" className="text-action" onClick={reset}>取消</button>}</div>
    </form>
    {error && <p role="alert">{error}</p>}
    {settings.team?.list().map(role => <div className="agent-setting-row" key={role.name}>
      <div><strong>{role.name}</strong><small>{role.readWorkspace ? "工作区只读" : "仅任务内容"} · 最多 {role.maxModelRequests} 次请求</small></div>
      <button className="text-action" onClick={() => { setDraft(role); setEditing(true); setError("") }}>编辑角色</button>
      <RemoveSetting label="删除角色" name={role.name} onRemove={() => {
        try { settings.removeRole(role.name); if (draft.name === role.name) reset() }
        catch (err) { setError(String(err)) }
      }}/>
    </div>)}
  </section>
}
