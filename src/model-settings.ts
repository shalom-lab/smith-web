import {
  createOpenAIAdapter, ProviderManager, failure, success, testModel, type DiscoveredModel, type EventBus, type IStorage,
  type OpenAIProtocol, type ProviderInfo, type ProviderSelection,
  type Result, type SessionOwnership
} from "smith-agent-harness"

export const DEFAULT_ENDPOINT = "https://api.openai.com/v1"
const legacyConfig = "openai-smith-web-config"
const legacyKey = "openai-smith-web-key"
const legacyId = "openai-compatible"
const catalogLock = "web-provider-settings"
const channelName = "smith-web-provider-settings"

export interface WebProvider {
  id: string; name: string; endpoint: string; protocol: OpenAIProtocol
  modelProtocols?: Record<string, OpenAIProtocol>
  models: readonly string[]; textOnlyModels: readonly string[]; hasKey: boolean
}
export interface WebSettings { providers: WebProvider[]; defaultModel: ProviderSelection | null }
export interface WebSettingsInput {
  id?: string; name: string; endpoint: string; protocol?: OpenAIProtocol
  modelProtocols?: Record<string, OpenAIProtocol>
  models: readonly string[]; textOnlyModels?: readonly string[]; apiKey?: string
}
export type ProviderConnectionInput = Pick<WebSettingsInput, "id" | "endpoint" | "apiKey" | "protocol" | "modelProtocols">

export function modelProtocol(provider: ProviderConnectionInput, model: string) {
  return provider.modelProtocols && Object.hasOwn(provider.modelProtocols, model)
    ? provider.modelProtocols[model] : provider.protocol
}

function normalizeEndpoint(input: string): Result<string> {
  try {
    const url = new URL(input.trim())
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
      return failure("模型服务地址需要使用 HTTPS。本机服务可以使用 HTTP。")
    if (url.username || url.password || url.href.includes("?") || url.href.includes("#"))
      return failure("请输入 API 根地址，移除用户名、密码、查询参数和片段。")
    return success(url.href.replace(/\/+$/, ""))
  } catch { return failure("请输入有效的 API 根地址。") }
}

function keySlot(id: string, endpoint: string) {
  if (id === legacyId) return endpoint === DEFAULT_ENDPOINT ? legacyKey : legacyKey + ":" + encodeURIComponent(endpoint)
  return id + "-smith-web-key-" + encodeURIComponent(endpoint)
}

export function webAdapter(baseUrl: string, protocol: OpenAIProtocol | undefined,
  getApiKey: (signal: AbortSignal) => string | Promise<string>, timeoutMs?: number) {
  return createOpenAIAdapter({ baseUrl, getApiKey, timeoutMs,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" })
  }, protocol)
}

async function probe(provider: ProviderInfo, key: string | undefined, signal: AbortSignal): Promise<Result<void>> {
  if (!key) return failure("请填写 API Key", 401)
  const catalog = await webAdapter(provider.baseUrl, provider.protocol, () => key, 15_000).listModels(signal)
  return catalog.ok ? success(undefined) : catalog
}

/** Smith owns the provider catalog; browser credentials are bound to one provider and its exact API root. */
export class BrowserModelSettings {
  private readonly manager: ProviderManager
  private snapshot: WebSettings = { providers: [], defaultModel: null }
  private readonly listeners = new Set<() => void>()
  private readonly channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(channelName) : undefined
  private readonly onExternalChange = () => { void this.refresh() }

  constructor(private readonly storage: Storage, private readonly store: IStorage, private readonly owner: SessionOwnership,
    private readonly events: EventBus) {
    this.manager = new ProviderManager(store, async (ref, id) => {
      const provider = await this.manager.get(id)
      if (!provider.ok || !provider.data || ref !== keySlot(id, provider.data.baseUrl)) return failure("提供方的密钥绑定已失效")
      const key = storage.getItem(ref)?.trim()
      return key ? success(key) : failure("此提供方尚未配置 API Key", 401)
    }, probe, owner)
  }

  async initialize(): Promise<Result<void>> {
    const ready = await this.owner.runExclusive(catalogLock, async () => {
      const migrated = await this.migrate()
      return migrated.ok ? this.updateSnapshot() : migrated
    })
    if (ready.ok) {
      this.channel?.addEventListener("message", this.onExternalChange)
      window.addEventListener("focus", this.onExternalChange)
    }
    return ready
  }

  close() {
    this.channel?.close()
    window.removeEventListener("focus", this.onExternalChange)
    this.listeners.clear()
  }

  read = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async migrate(): Promise<Result<void>> {
    const raw = this.storage.getItem(legacyConfig)
    if (!raw && !this.storage.getItem(legacyKey)?.trim()) return success(undefined)
    if (!raw) {
      const existing = await this.manager.get(legacyId)
      if (!existing.ok) return existing
      if (existing.data) return success(undefined)
    }
    let endpoint = DEFAULT_ENDPOINT, model = "gpt-4.1-mini"
    if (raw) {
      try {
        const config = JSON.parse(raw)
        if (typeof config?.endpoint !== "string" || typeof config.modelName !== "string" || !config.modelName.trim())
          return success(undefined)
        const valid = normalizeEndpoint(config.endpoint)
        if (!valid.ok) return success(undefined)
        endpoint = valid.data
        model = config.modelName.trim()
      } catch { return success(undefined) }
    }
    const imported = await this.manager.importExisting({ id: legacyId, name: endpoint === DEFAULT_ENDPOINT ? "OpenAI" : new URL(endpoint).host,
      models: [model], baseUrl: endpoint, credentialRef: keySlot(legacyId, endpoint) })
    if (!imported.ok && imported.code !== 409) return imported
    if (imported.ok && this.key(legacyId, endpoint)) {
      const selected = await this.manager.getDefault()
      if (!selected.ok) return selected
      if (!selected.data) {
        const chosen = await this.manager.setDefault(legacyId, model)
        if (!chosen.ok) return chosen
      }
    }
    if (raw) this.storage.removeItem(legacyConfig)
    return success(undefined)
  }

  private key(id: string, endpoint: string) { return this.storage.getItem(keySlot(id, endpoint))?.trim() || undefined }

  /** A saved secret can only be reused for the same saved provider and the same normalized endpoint. */
  private connectionKey(endpoint: string, typed: string | undefined, existing: ProviderInfo | null): Result<string> {
    const key = typed?.trim() || (existing?.baseUrl === endpoint ? this.key(existing.id, endpoint) : undefined)
    if (!key || !/^[\x21-\x7e]+$/.test(key)) return failure("请为此提供方的 API 根地址填写有效的 API Key。")
    return success(key)
  }

  private async draftAdapter(input: ProviderConnectionInput, signal: AbortSignal, timeoutMs: number) {
    const endpoint = normalizeEndpoint(input.endpoint)
    if (!endpoint.ok) return endpoint
    // Snapshot credentials under the same lock as save/remove, then release it before contacting the provider.
    const key = await this.owner.runExclusive(catalogLock, async () => {
      if (signal.aborted) return failure("请求已取消")
      const existing = input.id ? await this.manager.get(input.id) : success(null)
      if (!existing.ok) return existing
      if (input.id && !existing.data) return failure("此提供方已删除，请重新添加。", 404)
      return this.connectionKey(endpoint.data, input.apiKey, existing.data)
    })
    return key.ok ? success(webAdapter(endpoint.data, input.protocol, () => key.data, timeoutMs)) : key
  }

  async discover(input: ProviderConnectionInput, signal: AbortSignal): Promise<Result<DiscoveredModel[]>> {
    const adapter = await this.draftAdapter(input, signal, 15_000)
    return adapter.ok ? adapter.data.listModels(signal) : adapter
  }

  async test(input: ProviderConnectionInput, modelName: string, signal: AbortSignal): Promise<Result<void>> {
    const adapter = await this.draftAdapter({ ...input, protocol: modelProtocol(input, modelName) }, signal, 60_000)
    return adapter.ok ? testModel({ adapter: adapter.data, model: { providerId: input.id ?? "draft", modelName } }, signal) : adapter
  }

  credential(id: string, endpoint: string, signal: AbortSignal) {
    return this.manager.connect(id, async (config, key) =>
      config.baseUrl === endpoint && key ? success(key) : failure("模型服务或凭据已变更", 409), signal)
  }

  private view(info: ProviderInfo): WebProvider {
    return { id: info.id, name: info.name, models: info.models, textOnlyModels: info.textOnlyModels, endpoint: info.baseUrl, protocol: info.protocol, modelProtocols: info.modelProtocols,
      hasKey: Boolean(this.key(info.id, info.baseUrl)) }
  }

  private async updateSnapshot(): Promise<Result<void>> {
    const [items, selected] = await Promise.all([this.manager.list(), this.manager.getDefault()])
    if (!items.ok) return items
    if (!selected.ok) return selected
    const next = { providers: items.data.map(info => this.view(info)), defaultModel: selected.data }
    const previous = this.snapshot
    const providersChanged = JSON.stringify(previous.providers) !== JSON.stringify(next.providers)
    const defaultChanged = previous.defaultModel?.providerId !== next.defaultModel?.providerId ||
      previous.defaultModel?.modelName !== next.defaultModel?.modelName
    if (!providersChanged && !defaultChanged) return success(undefined)
    this.snapshot = next
    for (const listener of this.listeners) listener()
    if (providersChanged) this.events.emit({ type: "providers_changed", detail: "提供方已更新" })
    if (defaultChanged)
      this.events.emit({ type: "default_model_changed", detail: "默认模型已更新" })
    return success(undefined)
  }

  private refresh() { return this.owner.runExclusive(catalogLock, () => this.updateSnapshot()) }

  private mutate<T>(action: () => Promise<Result<T>>): Promise<Result<T>> {
    return this.owner.runExclusive(catalogLock, async () => {
      const previous = this.snapshot
      const result = await action()
      const refreshed = await this.updateSnapshot()
      if (this.snapshot !== previous) this.channel?.postMessage("refresh")
      return refreshed.ok ? result : refreshed
    })
  }

  async save(input: WebSettingsInput): Promise<Result<WebProvider>> {
    const endpoint = normalizeEndpoint(input.endpoint)
    if (!endpoint.ok) return endpoint
    const name = input.name.trim()
    const models = input.models.map(model => model.trim())
    if (!name || !models.length || models.some(model => !model) || new Set(models).size !== models.length)
      return failure("请填写提供方名称和不重复的模型名称。")
    const id = input.id ?? crypto.randomUUID()
    return this.mutate(async () => {
      const existing = await this.manager.get(id)
      if (!existing.ok) return existing
      if (input.id && !existing.data) return failure("此提供方已删除，请重新添加。", 404)
      const previous = existing.data
      const slot = keySlot(id, endpoint.data)
      const credential = this.connectionKey(endpoint.data, input.apiKey, previous)
      if (!credential.ok) return credential
      const key = credential.data
      const before = await this.manager.list()
      if (!before.ok) return before
      if (before.data.some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase()))
        return failure("此提供方名称已使用，请为不同连接填写不同名称。", 409)
      const oldKey = this.storage.getItem(slot)
      // Only the validation instance sees the candidate. Existing chats retain their published credential
      // during the probe. The catalog lock covers publication and rollback across all browser tabs.
      let catalogFailure: Extract<Result<void>, { ok: false }> | undefined
      const writer = new ProviderManager(this.store, async () => success(key), async (config, secret, signal) => {
        const tested = await probe(config, secret, signal)
        if (tested.ok) {
          signal.throwIfAborted()
          this.storage.setItem(slot, key)
        } else catalogFailure = tested
        return tested
      }, this.owner)
      const saved = await writer.saveAfterTest({ id, name, baseUrl: endpoint.data, protocol: input.protocol, models,
        modelProtocols: input.modelProtocols, textOnlyModels: input.textOnlyModels, credentialRef: slot },
        AbortSignal.timeout(15_000))
      if (!saved.ok) {
        if (oldKey === null) this.storage.removeItem(slot)
        else this.storage.setItem(slot, oldKey)
        return catalogFailure ?? saved
      }
      if (previous && previous.baseUrl !== endpoint.data) this.storage.removeItem(keySlot(id, previous.baseUrl))
      if (before.data.length === 0) {
        const chosen = await this.manager.setDefault(id, models[0])
        if (!chosen.ok) return chosen
      }
      return success(this.view(saved.data))
    })
  }

  setDefault(id: string, model: string) {
    return this.mutate(() => this.manager.setDefault(id, model))
  }

  clearKey(id: string) {
    return this.mutate(async () => {
      const current = await this.manager.get(id)
      if (!current.ok) return current
      if (!current.data) return failure("此提供方已删除。", 404)
      this.storage.removeItem(keySlot(id, current.data.baseUrl))
      return success(undefined)
    })
  }

  remove(id: string) {
    return this.mutate(async () => {
      const current = await this.manager.get(id)
      if (!current.ok) return current
      const removed = await this.manager.remove(id)
      if (removed.ok && current.data) this.storage.removeItem(keySlot(id, current.data.baseUrl))
      return removed
    })
  }

  getDefault() { return this.manager.getDefault() }

  resolve<T>(selection: ProviderSelection, bind: (provider: WebProvider) => T, signal: AbortSignal): Promise<Result<T>> {
    return this.owner.runExclusive(catalogLock, async () => {
      const current = await this.manager.get(selection.providerId)
      if (!current.ok) return current
      if (!current.data) return failure("此会话的提供方已删除，请切换模型。", 404)
      const info = this.view(current.data)
      if (!info.hasKey) return failure("此提供方缺少 API Key，请打开设置 → 模型连接。", 401)
      if (info.id !== legacyId && !info.models.includes(selection.modelName))
        return failure("此提供方已移除会话指定的模型，请切换模型。", 404)
      signal.throwIfAborted()
      return success(bind(info))
    })
  }
}
