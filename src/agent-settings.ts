import { AgentTeam, roleProfileSchema, type RoleProfile, McpConnections, openMcpHttp, ToolPermissions, standardToolGrants, type Permission } from "smith-agent-harness"

const roleKey = "smith:agent-role:"
const serviceKey = "smith:mcp:"
const permissionKey = "smith:tool-permission:"

export interface WebHostOptions {
  mcp?: boolean
  multiAgent?: boolean
}

export class AgentSettings {
  readonly team?: AgentTeam
  readonly mcp?: McpConnections
  private readonly activeEndpoints = new Map<string, string>()
  private readonly defaults = standardToolGrants()
  readonly grants = new ToolPermissions(this.defaults)
  private revision = 0
  private readonly listeners = new Set<() => void>()
  snapshot = () => this.revision
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private notify() {
    this.revision++
    for (const listener of this.listeners) listener()
  }

  constructor({ mcp, multiAgent }: WebHostOptions = {}) {
    if (mcp) this.mcp = new McpConnections()
    if (multiAgent) this.team = new AgentTeam()
    this.restore()
    this.restoreRoles()
    window.addEventListener("storage", this.onStorage)
  }

  private restore() {
    this.grants.reset()
    for (const name of this.defaults.keys()) {
      const value = localStorage.getItem(permissionKey + name) as Permission | null
      if (!this.grants.set(name, value).ok) this.grants.set(name, "deny")
    }
  }

  private onStorage = (event: StorageEvent) => {
    if (this.team && (event.key === null || event.key.startsWith(roleKey))) {
      this.restoreRoles()
      this.notify()
    }
    if (this.mcp && (event.key === null || event.key.startsWith(serviceKey))) {
      for (const [name, endpoint] of this.activeEndpoints) {
        if (event.key !== null && event.key !== serviceKey + name) continue
        if (localStorage.getItem(serviceKey + name) !== endpoint) {
          this.activeEndpoints.delete(name)
          void this.mcp.disconnect(name)
        }
      }
      this.notify()
    }
    if (event.key === null || event.key.startsWith(permissionKey)) {
      this.restore()
      this.notify()
    }
  }

  setPermission(name: string, permission: Permission | null) {
    const result = this.grants.set(name, permission)
    if (!result.ok) throw new Error(result.msg)
    try {
      if (permission === null) localStorage.removeItem(permissionKey + name)
      else localStorage.setItem(permissionKey + name, permission)
    } catch (error) {
      this.restore()
      throw error
    }
    this.notify()
  }

  private restoreRoles() {
    if (!this.team) return
    const entries = new Map(this.team.list().map(profile => [profile.name, profile]))
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(roleKey))) {
      try {
        const parsed = roleProfileSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? "null"))
        if (!parsed.success || key !== roleKey + parsed.data.name) continue
        const role = parsed.data
        if (JSON.stringify(entries.get(role.name)) !== JSON.stringify(role)) this.team.save(role)
        entries.delete(role.name)
      } catch { /* Ignore malformed settings. */ }
    }
    for (const name of entries.keys()) this.team.remove(name)
  }

  saveRole(profile: RoleProfile) {
    if (!this.team) throw new Error("未启用协作角色")
    const parsed = roleProfileSchema.safeParse(profile)
    if (!parsed.success) throw new Error("请填写角色名和指令，角色名支持文字、数字、短横线和下划线。")
    localStorage.setItem(roleKey + parsed.data.name, JSON.stringify(parsed.data))
    this.team.save(parsed.data)
    this.notify()
  }

  removeRole(name: string) {
    if (!this.team) throw new Error("未启用协作角色")
    localStorage.removeItem(roleKey + name)
    this.team.remove(name)
    this.notify()
  }

  services() {
    if (!this.mcp) return []
    const names = new Set(Object.keys(localStorage).filter(k => k.startsWith(serviceKey)).map(k => k.slice(serviceKey.length)))
    const live = this.mcp.list()
    for (const item of live) names.add(item.namespace)
    return [...names].map(namespace => ({
      namespace, url: this.activeEndpoints.get(namespace) ?? localStorage.getItem(serviceKey + namespace) ?? "",
      connection: live.find(item => item.namespace === namespace)
    }))
  }

  async connect(namespace: string, endpoint: string, token: string) {
    if (!this.mcp) throw new Error("未启用 MCP")
    const url = new URL(endpoint)
    if (url.search || url.username || url.password || url.hash) throw new Error("服务地址请勿包含凭据、查询参数或片段")
    if (this.activeEndpoints.has(namespace)) throw new Error("此服务已连接或正在连接")
    this.activeEndpoints.set(namespace, url.href)
    const pending = this.mcp.connect(namespace, signal => openMcpHttp(url.href, signal, { token }))
    const connection = this.mcp.permissions(namespace)
    this.notify()
    try {
      const result = await pending
      if (!result.ok) throw new Error(result.msg)
      if (this.mcp.permissions(namespace) !== connection) throw new Error("连接已取消")
      localStorage.setItem(serviceKey + namespace, url.href)
    } catch (error) {
      if (this.mcp.permissions(namespace) === connection || !this.mcp.permissions(namespace)) {
        this.activeEndpoints.delete(namespace)
        await this.mcp.disconnect(namespace)
      }
      throw error
    } finally { this.notify() }
  }

  async disconnect(namespace: string, forget = false) {
    if (!this.mcp) throw new Error("未启用 MCP")
    this.activeEndpoints.delete(namespace)
    const pending = this.mcp.disconnect(namespace)
    try {
      if (forget) localStorage.removeItem(serviceKey + namespace)
    } finally { this.notify() }
    const result = await pending
    if (!result.ok) throw new Error(result.msg)
  }

  setRemotePermission(namespace: string, name: string, permission: Permission) {
    if (!this.mcp) throw new Error("未启用 MCP")
    const result = this.mcp.permissions(namespace)?.set(name, permission)
    if (!result?.ok) throw new Error(result?.msg ?? "连接已断开")
    this.notify()
  }

  close() {
    window.removeEventListener("storage", this.onStorage)
    void this.mcp?.close()
  }
}
