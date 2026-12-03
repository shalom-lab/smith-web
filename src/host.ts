import {
  BrowserOwnership, ChatSessionManager, DiagnosticLogger, EventBus, IndexedDBStorage,
  PlanStore, ProjectManager, PromptManager, SessionHistoryReader, SessionNotes, Smith, StoredLogs, attachLogger,
  StoredSessions, registerDiagnosticsTool, registerFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerProjectFileTools, registerPromptPresetTools, registerStatusTool, failure, success,
  type Grant, type ModelBinding, type ExpectedModel, type Project, type ProjectRootMode, type Result, type SmithOptions
} from "smith-agent-harness"
import { demoAdapter } from "./demo-adapter"
import { WebWorkspaces, type WebWorkspace } from "./workspaces"
import { ProjectWorkspaces } from "./project-workspaces"
import { BrowserModelSettings, modelProtocol, webAdapter, type ProviderConnectionInput, type WebProvider, type WebSettingsInput } from "./model-settings"
export type { WebProvider, WebSettings, WebSettingsInput } from "./model-settings"

const prompt = "你是 Smith，一个运行在浏览器工作区的助手。使用用户的语言作答。按需发现工具；只有工具返回成功后才报告操作完成。"
const selectedKey = "smith-web-selected-session"
const databaseName = "smith-web"
type ChatLocation = { workspaceId?: string; projectId?: string }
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

export const routeKey = (provider: WebProvider, model: string) => JSON.stringify([provider.endpoint, modelProtocol(provider, model)])

function remoteModel(settings: BrowserModelSettings, provider: WebProvider, modelName: string): ModelBinding {
  return {
    model: { providerId: provider.id, modelName },
    budget, supportsTools: !provider.textOnlyModels.includes(modelName), routeKey: routeKey(provider, modelName),
    adapter: webAdapter(provider.endpoint, modelProtocol(provider, modelName),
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
  const workspaces = new WebWorkspaces(databaseName, owner, events)
  const projects = new ProjectManager(store, owner, events)
  const projectViews = new ProjectWorkspaces(projects, workspaces)
  const runtimes = new Map<string | WebWorkspace, Smith>()
  const logs = new StoredLogs(store, owner)
  const detachLogger = attachLogger(events, new DiagnosticLogger(logs))
  try {
    unwrap(await models.initialize())
    const sessions = new StoredSessions(store, events, owner)
    const notes = new SessionNotes(store, owner, events)
    const plans = new PlanStore(store, owner)
    const presets = new PromptManager(store, owner, events, "user")
    const chats = new ChatSessionManager(store, sessions, undefined, [plans, notes], events, projects)
    const sessionLocations = new Map<string, ChatLocation>()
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
    function smithFor(location: ChatLocation) {
      const { projectId } = location
      if (!projectId && !location.workspaceId) throw new Error("尚未选择工作区")
      const key = projectId ?? workspaces.for(location.workspaceId!)
      const existing = runtimes.get(key)
      if (existing) return existing
      const smith = new Smith(common)
      const { registry } = smith
      if (typeof key === "string") {
        unwrap(registerProjectFileTools(registry, projects, key, id => workspaces.for(id).files,
          { approvalScope: JSON.stringify([databaseName, "project", key]) }))
      } else {
        unwrap(registerFileTools(registry, key.files, { approvalScope: JSON.stringify([databaseName, key.id]) }))
      }
      unwrap(registerHistoryTools(registry, new SessionHistoryReader(sessions)))
      unwrap(registerNoteTools(registry, notes, { approvalScope: JSON.stringify([databaseName, "session-notes"]) }))
      unwrap(registerPlanTool(registry, plans))
      unwrap(registerPromptPresetTools(registry, presets))
      unwrap(registerStatusTool(registry))
      unwrap(registerDiagnosticsTool(registry, logs))
      runtimes.set(key, smith)
      return smith
    }
    const grants = new Map<string, Grant>()
    for (const name of ["list_roots", "list_files", "read_file", "search_history", "read_message", "list_notes", "read_note", "plan",
      "list_prompt_presets", "read_prompt_preset", "report_status", "read_diagnostics"])
      grants.set(name, "discoverable")
    for (const name of ["write_file", "edit_file", "save_note"])
      grants.set(name, { visibility: "discoverable", permission: "ask" })

    function open(location: ChatLocation, sessionId: string, requireExisting: boolean, expectedModel?: ExpectedModel) {
      const { projectId } = location
      const content = projectId
        ? "此对话属于一个项目。文件路径默认相对于主目录；用 list_roots 查看当前任务可用的目录，访问附加目录时传入 rootId。项目对话共享文件，会话历史和笔记各自独立。"
        : "文件路径相对于此对话绑定的工作区。可直接用工作区工具列出目录、读写文件。"
      return smithFor(location).open({ sessionId, systemPrompt: prompt, contextSections: [{ kind: "workspace", content }],
        grants, requireExisting, expectedModel, ...(projectId && { captureToolScope: async () => {
          const scope = await projects.snapshot(projectId)
          if (!scope.ok) return scope
          const roots = await projects.listRoots(scope.data)
          if (!roots.ok) return roots
          await workspaces.load(roots.data.map(root => root.workspaceId))
          return scope
        } }) })
    }
    function forSession(id: string) {
      const location = sessionLocations.get(id)
      if (!location) throw new Error("未找到此对话的工作区绑定，请重新打开对话")
      return location
    }
    return {
      smith: { events, sessions }, chats, notes, plans, presets, projects,
      canPickWorkspace: workspaces.canPick,
      pickWorkspace: (mode?: "read" | "readwrite") => workspaces.pick(mode),
      async restoreScratchId(saved?: string) {
        const assigned = saved && unwrap(await chats.isWorkspaceAssigned(saved))
        return workspaces.leaseScratch(assigned ? undefined : saved)
      },
      workspaceFor: (id: string) => workspaces.for(id),
      projectWorkspace: (project: Project, rootId?: string) => projectViews.for(project, rootId),
      async listProjects() {
        const rows = await projects.list(true)
        if (rows.ok) await workspaces.load(rows.data.flatMap(p => p.archived ? [] : p.roots.map(r => r.workspaceId)))
        return rows
      },
      createProject(name: string, primary = workspaces.for(workspaces.newScratchId())) {
        if (!workspaces.isBound(primary.id)) return Promise.resolve(failure("主目录尚未连接", 410))
        return projects.create(name, { workspaceId: primary.id, label: primary.name })
      },
      attachRoot(projectId: string, workspace: WebWorkspace, mode: ProjectRootMode) {
        if (!workspaces.isBound(workspace.id)) return Promise.resolve(failure("目录尚未连接", 410))
        return projects.attach(projectId, { workspaceId: workspace.id, label: workspace.name, mode })
      },
      listTools: (workspaceId?: string, projectId?: string) => open({ workspaceId, projectId }, "tool-catalog-preview", false).listTools(),
      async listChats() {
        const rows = await chats.list()
        if (!rows.ok) return rows
        const boundRows = rows.data.map(row => row.projectId || row.workspaceId ? row : { ...row, workspaceId: "opfs-" + row.id })
        await workspaces.load(boundRows.map(row => row.workspaceId))
        for (const row of boundRows) sessionLocations.set(row.id, row.projectId
          ? { projectId: row.projectId } : { workspaceId: row.workspaceId })
        return success(boundRows)
      },
      async createChat(title?: string, workspaceId?: string, projectId?: string) {
        if (workspaceId && projectId) return failure("请指定项目或独立工作区", 400)
        const location: ChatLocation = projectId ? { projectId } : { workspaceId: workspaceId ?? workspaces.newScratchId() }
        if (location.workspaceId && !workspaces.isBound(location.workspaceId)) return failure("新对话需要一个已连接的工作区", 410)
        const created = await chats.create({ title, ...location, systemPrompt: prompt,
          ...(location.workspaceId && workspaces.isPrivateDraft(location.workspaceId) && { privateWorkspace: true }) })
        if (created.ok) sessionLocations.set(created.data.id, location)
        return created
      },
      open: (sessionId: string, expectedModel?: ExpectedModel) => open(forSession(sessionId), sessionId, true, expectedModel),
      async previewContextUsage(sessionId: string | null, draft: string, expectedModel: ExpectedModel, signal: AbortSignal, draftLocation: ChatLocation = {}) {
        try {
          const workspace = sessionId === null ? draftLocation : forSession(sessionId)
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
      close() { detachLogger(); workspaces.close(); models.close(); for (const instance of runtimes.values()) instance.close(); store.close() }
    }
  } catch (error) {
    detachLogger(); workspaces.close(); models.close(); for (const instance of runtimes.values()) instance.close(); store.close()
    throw error
  }
}

export type WebHost = Awaited<ReturnType<typeof openWebHost>>
