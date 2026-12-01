import {
  BrowserOwnership, ChatSessionManager, DiagnosticLogger, EventBus, IndexedDBStorage,
  PlanStore, PromptManager, SessionHistoryReader, SessionNotes, Smith, StoredLogs,
  StoredSessions, registerDiagnosticsTool, registerFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerPromptPresetTools, registerStatusTool, failure, success,
  type Grant, type ModelBinding, type ExpectedModel, type Result, type SmithOptions
} from "smith-agent-harness"
import { demoAdapter } from "./demo-adapter"
import { WebWorkspaces, virtualWorkspaceId, type WebWorkspace } from "./workspaces"
import { BrowserModelSettings, webAdapter, type ProviderConnectionInput, type WebProvider, type WebSettingsInput } from "./model-settings"
export type { WebProvider, WebSettings, WebSettingsInput } from "./model-settings"

const prompt = "你是 Smith，一个运行在浏览器工作区的助手。使用用户的语言作答。按需发现工具；只有工具返回成功后才报告操作完成。"
const selectedKey = "smith-web-selected-session"
const databaseName = "smith-web"
const encoder = new TextEncoder()
// Conservative UTF-8 byte budget for compatible endpoints with different tokenizers.
const budget: ModelBinding["budget"] = {
  window: 32_768, reserve: 4_096, unit: "bytes", monotonic: true,
  count: request => encoder.encode(JSON.stringify(request)).length
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.msg)
  return result.data
}

export const routeKey = (provider: WebProvider) => JSON.stringify([provider.endpoint, provider.protocol])

function remoteModel(settings: BrowserModelSettings, provider: WebProvider, modelName: string): ModelBinding {
  return {
    model: { providerId: provider.id, modelName },
    budget, supportsTools: !provider.textOnlyModels.includes(modelName), routeKey: routeKey(provider),
    adapter: webAdapter(provider.endpoint, provider.protocol,
      async signal => unwrap(await settings.credential(provider.id, provider.endpoint, signal)))
  }
}

const demoBinding: ModelBinding = {
  model: { providerId: "demo", modelName: "smith-local" }, adapter: demoAdapter, budget, supportsTools: true
}

export async function openWebHost() {
  if (!globalThis.navigator?.locks)
    throw new Error("当前环境无法锁定持久会话，请通过 HTTPS 或 localhost 打开工作区，并使用支持 Web Locks 的浏览器。")
  const store = unwrap(await IndexedDBStorage.open({ name: databaseName }))
  const events = new EventBus()
  const owner = new BrowserOwnership(databaseName)
  const models = new BrowserModelSettings(localStorage, store, owner, events)
  const workspaces = new WebWorkspaces(databaseName, store, owner)
  const runtimes = new Map<WebWorkspace, Smith>()
  try {
    unwrap(await models.initialize())
    const sessions = new StoredSessions(store, events, owner)
    const notes = new SessionNotes(store, owner, events)
    const plans = new PlanStore(store, owner)
    const presets = new PromptManager(store, owner, events, "user")
    const chats = new ChatSessionManager(store, sessions, undefined, [plans, notes], events)
    const sessionWorkspaces = new Map<string, string>()
    const logs = new StoredLogs(store, owner)
    const common: SmithOptions = {
      events, sessions,
      currentModel: () => {
        const { providers, defaultModel } = models.read()
        const provider = providers.find(item => item.id === defaultModel?.providerId)
        return provider && defaultModel ? remoteModel(models, provider, defaultModel.modelName) : demoBinding
      },
      sessionModels: {
        directory: {
          async getModel(sessionId) {
            const pinned = await chats.getModel(sessionId)
            if (!pinned.ok || pinned.data) return pinned
            const selected = await models.getDefault()
            if (!selected.ok || selected.data) return selected
            return success(demoBinding.model)
          }
        },
        resolve({ providerId, modelName }, signal) {
          if (providerId === "demo" && modelName === "smith-local") return success(demoBinding)
          return models.resolve({ providerId, modelName }, provider => remoteModel(models, provider, modelName), signal)
        }
      }
    }
    function smithFor(workspace: WebWorkspace) {
      const existing = runtimes.get(workspace)
      if (existing) return existing
      // One subscription logs the shared bus across all registries.
      const smith = new Smith(workspace.kind === "virtual" ? { ...common, logger: new DiagnosticLogger(logs) } : common)
      const { registry } = smith
      unwrap(registerFileTools(registry, workspace.files, { approvalScope: JSON.stringify([databaseName, workspace.id]) }))
      unwrap(registerHistoryTools(registry, new SessionHistoryReader(sessions)))
      unwrap(registerNoteTools(registry, notes, { approvalScope: JSON.stringify([databaseName, "session-notes"]) }))
      unwrap(registerPlanTool(registry, plans))
      unwrap(registerPromptPresetTools(registry, presets))
      unwrap(registerStatusTool(registry))
      unwrap(registerDiagnosticsTool(registry, logs))
      runtimes.set(workspace, smith)
      return smith
    }
    smithFor(workspaces.for())
    const grants = new Map<string, Grant>()
    for (const name of ["list_files", "read_file", "search_history", "read_message", "list_notes", "read_note", "plan",
      "list_prompt_presets", "read_prompt_preset", "report_status", "read_diagnostics"])
      grants.set(name, "discoverable")
    for (const name of ["write_file", "save_note"])
      grants.set(name, { visibility: "discoverable", permission: "ask" })

    function open(workspace: WebWorkspace, sessionId: string, requireExisting: boolean, expectedModel?: ExpectedModel) {
      const location = workspace.kind === "virtual" ? "浏览器虚拟工作区" : "此对话绑定的本地文件夹"
      const contextSections = [{ kind: "workspace", content: "文件路径相对于" + location + "。同一工作区的对话共享文件，会话历史和笔记按对话隔离。" }] as const
      return smithFor(workspace).open({ sessionId, systemPrompt: prompt, contextSections, grants, requireExisting, expectedModel })
    }
    function forSession(id: string) {
      const workspaceId = sessionWorkspaces.get(id)
      if (!workspaceId) throw new Error("未找到此对话的工作区绑定，请重新打开对话")
      return workspaces.for(workspaceId)
    }
    return {
      smith: { events, sessions }, chats, notes, plans, presets,
      canPickWorkspace: workspaces.canPick,
      pickWorkspace: () => workspaces.pick(),
      workspaceFor: (id?: string) => workspaces.for(id),
      listTools: (workspaceId?: string) => open(workspaces.for(workspaceId), "tool-catalog-preview", false).listTools(),
      async listChats() {
        const rows = await chats.list()
        if (!rows.ok) return rows
        await workspaces.load(rows.data.map(row => row.workspaceId))
        for (const row of rows.data) sessionWorkspaces.set(row.id, row.workspaceId ?? virtualWorkspaceId)
        return rows
      },
      async createChat(title?: string, workspaceId = virtualWorkspaceId) {
        if (!workspaces.isBound(workspaceId)) return failure("新对话需要一个已连接的工作区", 410)
        const created = await chats.create({ title, workspaceId, systemPrompt: prompt })
        if (created.ok) sessionWorkspaces.set(created.data.id, workspaceId)
        return created
      },
      open: (sessionId: string, expectedModel?: ExpectedModel) => open(forSession(sessionId), sessionId, true, expectedModel),
      async previewContextUsage(sessionId: string | null, draft: string, expectedModel: ExpectedModel, signal: AbortSignal) {
        try {
          const workspace = sessionId === null ? workspaces.for() : forSession(sessionId)
          return await open(workspace, sessionId ?? crypto.randomUUID(), sessionId !== null, expectedModel).previewContextUsage(draft, signal)
        } catch (error) { return failure(error instanceof Error ? error.message : String(error)) }
      },
      settings: models.read,
      subscribeSettings: models.subscribe,
      discoverModels: (input: ProviderConnectionInput, signal: AbortSignal) => models.discover(input, signal),
      testModel: (input: ProviderConnectionInput, modelName: string, signal: AbortSignal) => models.test(input, modelName, signal),
      saveProvider: (input: WebSettingsInput) => models.save(input),
      setDefaultModel: (id: string, model: string) => models.setDefault(id, model),
      clearKey: (id: string) => models.clearKey(id),
      removeProvider: (id: string) => models.remove(id),
      selectedSession() {
        try {
          const tab = sessionStorage.getItem(selectedKey)
          if (tab !== null) return tab || null
        } catch { /* Fall back to the browser's last selection. */ }
        return localStorage.getItem(selectedKey) || null
      },
      selectSession(id: string | null) {
        try { sessionStorage.setItem(selectedKey, id ?? "") }
        catch { /* Selection still works when tab storage is unavailable. */ }
        if (id === null) localStorage.removeItem(selectedKey)
        else localStorage.setItem(selectedKey, id)
      },
      close() { workspaces.close(); models.close(); for (const instance of runtimes.values()) instance.close(); store.close() }
    }
  } catch (error) {
    workspaces.close(); models.close(); for (const instance of runtimes.values()) instance.close(); store.close()
    throw error
  }
}

export type WebHost = Awaited<ReturnType<typeof openWebHost>>
