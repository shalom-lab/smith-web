import {
  BrowserOwnership, FileWriteReceipts, SessionManager, DiagnosticLogger, EventBus, IndexedDBStorage,
  PlanStore, ProjectManager, PromptManager, SessionHistoryReader, SessionNotes, Smith, StoredLogs, attachLogger,
  StoredProjects, StoredSessionDirectory, StoredSessions, registerDiagnosticsTool, registerSessionFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerPromptPresetTools, registerStatusTool, failure, success,
  type AgentMode, type SessionMeta, type ModelBinding, type InputRoute, type Project, type ProjectDeletion, type ProjectWorkspaceMode, type Result, type SmithOptions
} from "smith-agent-harness"
import { AgentSettings, type WebHostOptions } from "./agent-settings"
import { demoAdapter } from "./demo-adapter"
import { WebWorkspaces, type WebWorkspace } from "./workspaces"
import { BrowserModelSettings, modelProtocol, webAdapter, type ProviderConnectionInput, type WebProvider, type WebSettingsInput } from "./model-settings"
export type { WebProvider, WebSettings, WebSettingsInput } from "./model-settings"

const prompt = "你是 Smith，一个运行在浏览器工作区的助手。使用用户的语言作答。按需发现工具；只有工具返回成功后才报告操作完成。"
const selectedKey = "smith-web-selected-session-v2"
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

export async function openWebHost(options: WebHostOptions = {}) {
  if (!globalThis.navigator?.locks)
    throw new Error("当前环境无法锁定持久会话，请通过 HTTPS 或 localhost 打开工作区，并使用支持 Web Locks 的浏览器。")
  const store = unwrap(await IndexedDBStorage.open({
    name: databaseName, version: 2,
    upgrade(records, oldVersion) {
      if (oldVersion !== 1) return
      records.delete("smith:session-directory")
      for (const prefix of ["smith:session:", "smith:session-activity:", "smith:inbox:", "smith:logs:v1:",
        '["smith:history",', '["smith:history-staging",', '["smith:plan",', '["smith:plan-index",', '["smith:notes:v1",']) {
        const upper = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)
        records.delete(IDBKeyRange.bound(prefix, upper, false, true))
      }
    }
  }))
  try {
    localStorage.removeItem("smith-web-selected-session")
    for (const key of ["smith-web-selected-session", "smith-web-new-chat-workspace", "smith-web-tab-drafts-v1", "smith-web-draft-project"])
      sessionStorage.removeItem(key)
  } catch { /* Tab storage is optional. */ }
  const events = new EventBus()
  const owner = new BrowserOwnership(databaseName)
  const models = new BrowserModelSettings(localStorage, store, owner, events)
  const directory = new StoredSessionDirectory(store, owner)
  const projects = new ProjectManager(new StoredProjects(store, owner), events, directory)
  const workspaces = new WebWorkspaces(databaseName, owner, events, async id => {
    const sessions = await directory.read()
    if (!sessions.ok) return sessions
    if (sessions.data.some(row => row.workspaces.some(mount => mount.workspaceId === id)))
      return failure("工作区仍被对话使用", 409)
    const all = await projects.list(true)
    if (!all.ok) return all
    const project = all.data.find(p => p.workspaces.some(m => m.workspaceId === id))
    return project ? failure("工作区仍被项目「" + project.name + "」使用", 409) : success(undefined)
  })
  const agentSettings = new AgentSettings(options)
  const runtimes = new Map<string, Smith>()
  function releaseSession(id: string) {
    const instance = runtimes.get(id)
    if (instance) agentSettings.mcp?.detach(instance.registry)
    instance?.close()
    runtimes.delete(id)
  }
  const detachSessionCleanup = events.subscribe(event => {
    if (event.type === "session_deleted") releaseSession(event.sessionId)
  })
  const logs = new StoredLogs(store, owner)
  const detachLogger = attachLogger(events, new DiagnosticLogger(logs))
  function closeHost() {
    agentSettings.close()
    detachSessionCleanup()
    detachLogger()
    workspaces.close()
    models.close()
    for (const instance of runtimes.values()) instance.close()
    runtimes.clear()
    store.close()
  }
  try {
    unwrap(await models.initialize())
    const sessions = new StoredSessions(store, events, owner)
    const notes = new SessionNotes(store, owner, events)
    const plans = new PlanStore(store, owner)
    const presets = new PromptManager(store, owner, events, "user")
    const receipts = new FileWriteReceipts(store)
    const chats = new SessionManager(directory, sessions, undefined, [plans, notes, receipts], events, projects)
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
    function smithFor(sessionId: string) {
      const existing = runtimes.get(sessionId)
      if (existing) return existing
      const smith = new Smith(common)
      const { registry } = smith
      unwrap(registerSessionFileTools(registry, chats.workspaces, sessionId, id => workspaces.filesFor(id),
        { receipts, approvalScope: JSON.stringify([databaseName, "session", sessionId]) }))
      unwrap(registerHistoryTools(registry, new SessionHistoryReader(sessions)))
      unwrap(registerNoteTools(registry, notes, { approvalScope: JSON.stringify([databaseName, "session-notes"]) }))
      unwrap(registerPlanTool(registry, plans))
      unwrap(registerPromptPresetTools(registry, presets))
      unwrap(registerStatusTool(registry))
      unwrap(registerDiagnosticsTool(registry, logs))
      if (agentSettings.mcp) unwrap(agentSettings.mcp.attach(registry))
      runtimes.set(sessionId, smith)
      return smith
    }
    function open(sessionId: string, requireExisting: boolean, expectedModel?: InputRoute, mode: AgentMode = "execute") {
      const content = "用 list_mounts 查看本次任务可用的目录及权限。路径相对于所选目录，可用 mountId 指定目录。"
      const smith = smithFor(sessionId)
      const grants = agentSettings.mcp?.grantsFor(smith.registry, agentSettings.grants) ?? agentSettings.grants
      return smith.open({ sessionId, mode, systemPrompt: prompt, contextSections: [{ kind: "workspace", content }],
        delegation: mode === "plan" ? undefined : agentSettings.team?.delegation(smith, sessionId, grants, expectedModel),
        grants, requireExisting, expectedModel, captureToolScope: () => chats.workspaces.snapshot(sessionId) })
    }
    return {
      agentSettings,
      configurableTools: () => smithFor("draft-preview").registry.list().filter(tool => agentSettings.grants.get(tool.name)),
      smith: { events, sessions }, chats, notes, plans, presets, projects, workspaces: workspaces.records,
      listWorkspaceRecords: () => workspaces.listRecords(),
      createWorkspace: (name: string) => name.trim() ? workspaces.create(name.trim())
        : Promise.resolve(failure("请输入工作区名称", 400)),
      linkWorkspace: (workspaceId: string, target: "project" | "session", targetId: string, mode: ProjectWorkspaceMode) =>
        workspaces.withConnected(workspaceId, async ws => {
          const mount = { workspaceId, label: ws.name, mode }
          const result = target === "project" ? await projects.attach(targetId, mount) : await chats.workspaces.attach(targetId, mount)
          return result.ok ? success(undefined) : result
        }),
      canPickWorkspace: workspaces.canPick,
      pickWorkspace: (mode?: "read" | "readwrite") => workspaces.pick(mode),
      openWorkspace: (id: string) => workspaces.open(id),
      listProjects: () => projects.list(true),
      deleteProject: (preview: ProjectDeletion) => projects.deleteWithContents(preview, chats,
        id => id.startsWith("opfs-") ? workspaces.records.delete(id) : Promise.resolve(success(undefined))),
      async createProject(name: string, primary?: WebWorkspace, createDirectory = false) {
        if (primary) return workspaces.withConnected(primary.id, ws =>
          projects.create(name, { workspaceId: ws.id, label: ws.name }))
        if (!createDirectory || !name.trim()) return projects.create(name)
        return workspaces.records.createLinked(() => workspaces.create(name.trim() + "文件"), ws =>
          workspaces.withConnected(ws.id, () => projects.create(name, { workspaceId: ws.id, label: ws.name, builtIn: "enabled" })))
      },
      addProjectWorkspace(project: Project) {
        return workspaces.records.createLinked(() => workspaces.create(project.name + "文件"), ws =>
          workspaces.withConnected(ws.id, () => projects.attach(project.id,
            { workspaceId: ws.id, label: ws.name, mode: "read-write", builtIn: "enabled" })))
      },
      addChatWorkspace(sessionId: string | null, title?: string, projectId?: string, existingId?: string, mode: ProjectWorkspaceMode = "read-only") {
        const attach = (workspaceId: string) => workspaces.withConnected<SessionMeta | null>(workspaceId, async ws => {
          const mount = { workspaceId, label: ws.name, mode: existingId ? mode : "read-write" as const,
            ...(!existingId && { builtIn: "enabled" as const }) }
          if (!sessionId) return chats.create({ projectId, systemPrompt: prompt, workspaces: [mount] })
          const result = await chats.workspaces.attach(sessionId, mount)
          return result.ok ? success(null) : result
        })
        return existingId ? attach(existingId) : workspaces.records.createLinked(
          () => workspaces.create(title ? title + "文件" : "浏览器工作区"), ws => attach(ws.id))
      },
      attachWorkspace(projectId: string, workspace: WebWorkspace, mode: ProjectWorkspaceMode) {
        return workspaces.withConnected(workspace.id, ws => projects.attach(projectId, { workspaceId: ws.id, label: ws.name, mode }))
      },
      listTools: (id?: string | null, mode?: AgentMode) => open(id ?? "draft-preview", false, undefined, mode).listTools(),
      listChats: () => chats.list(),
      retainSessions(ids: ReadonlySet<string>) {
        for (const id of runtimes.keys()) {
          if (id !== "draft-preview" && !ids.has(id)) releaseSession(id)
        }
      },
      async createChat(title?: string, workspaceId?: string, projectId?: string) {
        if (!workspaceId) return chats.create({ title, projectId, systemPrompt: prompt })
        return workspaces.withConnected(workspaceId, ws => chats.create({ title, projectId, systemPrompt: prompt,
          workspaces: [{ workspaceId, label: ws.name, mode: "read-write" }] }))
      },
      open: (sessionId: string, expectedModel?: InputRoute, mode?: AgentMode) => open(sessionId, true, expectedModel, mode),
      async previewContextUsage(sessionId: string | null, draft: string, expectedModel: InputRoute, signal: AbortSignal, mode?: AgentMode) {
        try {
          return await open(sessionId ?? "draft-preview", sessionId !== null, expectedModel, mode).context.previewUsage(draft, signal)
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
      close: closeHost
    }
  } catch (error) {
    closeHost()
    throw error
  }
}

export type WebHost = Awaited<ReturnType<typeof openWebHost>>
