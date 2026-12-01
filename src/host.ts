import {
  BrowserOwnership, ChatSessionManager, DiagnosticLogger, EventBus, IndexedDBStorage,
  PlanStore, PromptManager, SessionHistoryReader, SessionNotes, Smith, StorageWorkspaceFiles, StoredLogs,
  StoredSessions, registerDiagnosticsTool, registerFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerPromptPresetTools, registerStatusTool, success,
  type Grant, type ModelBinding, type ExpectedModel, type Result
} from "smith-agent-harness"
import { demoAdapter } from "./demo-adapter"
import { BrowserModelSettings, webAdapter, type ProviderConnectionInput, type WebProvider, type WebSettingsInput } from "./model-settings"
export type { WebProvider, WebSettings, WebSettingsInput } from "./model-settings"

const prompt = "你是 Smith，一个运行在浏览器工作区的助手。使用用户的语言作答。按需发现工具；只有工具返回成功后才报告操作完成。"
const contextSections = [{ kind: "workspace", content: "文件路径相对于本浏览器工作区。不同对话共用工作区文件，会话历史和笔记按对话隔离。" }] as const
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
  try {
    unwrap(await models.initialize())
    const sessions = new StoredSessions(store, events, owner)
    const notes = new SessionNotes(store, owner, events)
    const plans = new PlanStore(store, owner)
    const presets = new PromptManager(store, owner, events, "user")
    const chats = new ChatSessionManager(store, sessions, undefined, [plans, notes], events)
    const workspaceId = "browser-workspace"
    const files = new StorageWorkspaceFiles(store, workspaceId, owner)
    const logs = new StoredLogs(store, owner)
    const smith = new Smith({
      events, sessions, logger: new DiagnosticLogger(logs),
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
    })
    const { registry } = smith
    unwrap(registerFileTools(registry, files, { approvalScope: JSON.stringify([databaseName, workspaceId]) }))
    unwrap(registerHistoryTools(registry, new SessionHistoryReader(sessions)))
    unwrap(registerNoteTools(registry, notes, { approvalScope: JSON.stringify([databaseName, "session-notes"]) }))
    unwrap(registerPlanTool(registry, plans))
    unwrap(registerPromptPresetTools(registry, presets))
    unwrap(registerStatusTool(registry))
    unwrap(registerDiagnosticsTool(registry, logs))
    const grants = new Map<string, Grant>()
    for (const name of ["read_file", "search_history", "read_message", "list_notes", "read_note", "plan",
      "list_prompt_presets", "read_prompt_preset", "report_status", "read_diagnostics"])
      grants.set(name, "discoverable")
    for (const name of ["write_file", "save_note"])
      grants.set(name, { visibility: "discoverable", permission: "ask" })

    return {
      smith, chats, notes, plans, presets, files,
      createChat: (title?: string) => chats.create({ title, systemPrompt: prompt }),
      open: (sessionId: string, expectedModel?: ExpectedModel) =>
        smith.open({ sessionId, systemPrompt: prompt, contextSections, grants, requireExisting: true, expectedModel }),
      previewContextUsage: (sessionId: string | null, draft: string, expectedModel: ExpectedModel, signal: AbortSignal) =>
        smith.open({ sessionId: sessionId ?? crypto.randomUUID(), systemPrompt: prompt, contextSections, grants,
          requireExisting: sessionId !== null, expectedModel }).previewContextUsage(draft, signal),
      listFiles: () => files.listPaths(new AbortController().signal),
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
      close() { models.close(); smith.close(); store.close() }
    }
  } catch (error) {
    models.close(); store.close()
    throw error
  }
}

export type WebHost = Awaited<ReturnType<typeof openWebHost>>
