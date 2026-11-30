import {
  BrowserOwnership, ChatSessionManager, DiagnosticLogger, EventBus, IndexedDBStorage, OpenAICompatibleAdapter,
  PlanStore, PromptManager, SessionHistoryReader, SessionNotes, Smith, StorageWorkspaceFiles, StoredLogs,
  StoredSessions, failure, registerDiagnosticsTool, registerFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerPromptPresetTools, registerStatusTool, success,
  type Grant, type ModelBinding, type Result
} from "smith-agent-harness"
import { demoAdapter } from "./demo-adapter"
import { BrowserModelSettings, type WebSettingsInput } from "./model-settings"
export type { WebSettings, WebSettingsInput } from "./model-settings"

const prompt = "你是 Smith，一个运行在浏览器工作区的助手。使用用户的语言作答。按需发现工具；只有工具返回成功后才报告操作完成。"
const selectedKey = "smith-web-selected-session"
const databaseName = "smith-web"
const encoder = new TextEncoder()
// Conservative UTF-8 byte budget for compatible endpoints with different tokenizers.
const budget: ModelBinding["budget"] = {
  window: 32_768, reserve: 4_096, monotonic: true,
  count: request => encoder.encode(JSON.stringify(request)).length
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.msg)
  return result.data
}

function remoteModel(settings: BrowserModelSettings, requestedName?: string): ModelBinding {
  const { endpoint, modelName, hasKey } = settings.read()
  return {
    model: { providerId: "openai-compatible", modelName: requestedName ?? modelName },
    budget, supportsTools: true,
    adapter: hasKey ? new OpenAICompatibleAdapter({
      baseUrl: endpoint,
      getApiKey: () => {
        const key = settings.key(endpoint)
        if (!key) throw new Error("API Key 已清除")
        return key
      },
      fetch: (url, init) => fetch(url, { ...init, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" })
    }) : { async generate() { return failure("请先在模型设置中填写 API Key，或选择本地演示。", 401) } }
  }
}

const demoBinding: ModelBinding = {
  model: { providerId: "demo", modelName: "smith-local" }, adapter: demoAdapter, budget, supportsTools: true
}

export async function openWebHost() {
  if (!globalThis.navigator?.locks)
    throw new Error("当前环境无法锁定持久会话，请通过 HTTPS 或 localhost 打开工作区，并使用支持 Web Locks 的浏览器。")
  const store = unwrap(await IndexedDBStorage.open({ name: databaseName }))
  try {
    const models = new BrowserModelSettings(localStorage)
    const events = new EventBus()
    const owner = new BrowserOwnership(databaseName)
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
      currentModel: () => models.read().hasKey ? remoteModel(models) : demoBinding,
      sessionModels: {
        directory: chats,
        resolve({ providerId, modelName }) {
          if (providerId === "openai-compatible") return success(remoteModel(models, modelName))
          if (providerId === "demo" && modelName === "smith-local") return success(demoBinding)
          return failure("此浏览器宿主未配置会话选择的模型。")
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
      open: (sessionId: string) => smith.open({ sessionId, systemPrompt: prompt, grants }),
      listFiles: () => files.listPaths(new AbortController().signal),
      settings: () => models.read(),
      saveSettings(input: WebSettingsInput) {
        const saved = models.save(input)
        if (saved.ok) events.emit({ type: "default_model_changed", detail: "默认模型已更新" })
        return saved
      },
      clearKey() {
        const cleared = models.clearKey()
        if (cleared.ok) events.emit({ type: "providers_changed", detail: "模型凭据已清除" })
        return cleared
      },
      selectedSession: () => localStorage.getItem(selectedKey),
      selectSession(id: string | null) {
        if (id === null) localStorage.removeItem(selectedKey)
        else localStorage.setItem(selectedKey, id)
      },
      close() { smith.close(); store.close() }
    }
  } catch (error) {
    store.close()
    throw error
  }
}

export type WebHost = Awaited<ReturnType<typeof openWebHost>>
