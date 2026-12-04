import {
  BrowserOwnership, SessionManager, DiagnosticLogger, EventBus, IndexedDBStorage,
  PlanStore, ProjectManager, PromptManager, SessionHistoryReader, SessionNotes, Smith, StoredLogs, attachLogger,
  StoredProjects, StoredSessionDirectory, StoredSessions, registerDiagnosticsTool, registerSessionFileTools, registerHistoryTools, registerNoteTools,
  registerPlanTool, registerPromptPresetTools, registerStatusTool, failure, success,
  type WorkspaceMount, type ToolScope, type Grant, type ModelBinding, type InputRoute, type Project, type ProjectWorkspaceMode, type Result, type SmithOptions
} from "smith-agent-harness"
import { demoAdapter } from "./demo-adapter"
import { WebWorkspaces, type WebWorkspace } from "./workspaces"
import { ProjectWorkspaces } from "./project-workspaces"
import { BrowserModelSettings, modelProtocol, webAdapter, type ProviderConnectionInput, type WebProvider, type WebSettingsInput } from "./model-settings"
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
  const projects = new ProjectManager(new StoredProjects(store, owner), events)
  const directory = new StoredSessionDirectory(store, owner)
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
  const projectViews = new ProjectWorkspaces(workspaces)
  const runtimes = new Map<string, Smith>()
  const logs = new StoredLogs(store, owner)
  const detachLogger = attachLogger(events, new DiagnosticLogger(logs))
  try {
    unwrap(await models.initialize())
    const sessions = new StoredSessions(store, events, owner)
    const notes = new SessionNotes(store, owner, events)
    const plans = new PlanStore(store, owner)
    const presets = new PromptManager(store, owner, events, "user")
    const chats = new SessionManager(directory, sessions, undefined, [plans, notes], events, projects)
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
        { approvalScope: JSON.stringify([databaseName, "session", sessionId]) }))
      unwrap(registerHistoryTools(registry, new SessionHistoryReader(sessions)))
      unwrap(registerNoteTools(registry, notes, { approvalScope: JSON.stringify([databaseName, "session-notes"]) }))
      unwrap(registerPlanTool(registry, plans))
      unwrap(registerPromptPresetTools(registry, presets))
      unwrap(registerStatusTool(registry))
      unwrap(registerDiagnosticsTool(registry, logs))
      runtimes.set(sessionId, smith)
      return smith
    }
    const grants = new Map<string, Grant>()
    for (const name of ["list_mounts", "list_files", "read_file", "search_history", "read_message", "list_notes", "read_note", "plan",
      "list_prompt_presets", "read_prompt_preset", "report_status", "read_diagnostics"])
      grants.set(name, "discoverable")
    for (const name of ["write_file", "edit_file", "save_note"])
      grants.set(name, { visibility: "discoverable", permission: "ask" })

    function open(sessionId: string, requireExisting: boolean, expectedModel?: InputRoute) {
      const content = "用 list_mounts 查看本次任务可用的目录及权限。路径相对于所选目录，可用 mountId 指定目录。"
      return smithFor(sessionId).open({ sessionId, systemPrompt: prompt, contextSections: [{ kind: "workspace", content }],
        grants, requireExisting, expectedModel, captureToolScope: () => chats.workspaces.snapshot(sessionId) })
    }
    return {
      smith: { events, sessions }, chats, notes, plans, presets, projects, workspaces: workspaces.records,
      listWorkspaceRecords: () => workspaces.listRecords(),
      createWorkspace: (name: string) => name.trim() ? workspaces.ensureBrowserWorkspace(workspaces.newScratchId(), true, name.trim())
        : Promise.resolve(failure("请输入工作区名称", 400)),
      linkWorkspace: (workspaceId: string, target: "project" | "session", targetId: string, mode: ProjectWorkspaceMode) =>
        workspaces.withConnected(workspaceId, async ws => {
          const mount = { workspaceId, label: ws.name, mode }
          const result = target === "project" ? await projects.attach(targetId, mount) : await chats.workspaces.attach(targetId, mount)
          return result.ok ? success(undefined) : result
        }),
      canPickWorkspace: workspaces.canPick,
      pickWorkspace: (mode?: "read" | "readwrite") => workspaces.pick(mode),
      async restoreScratchId(saved?: string) {
        const assigned = saved && unwrap(await directory.read()).some(row => row.workspaces.some(m => m.workspaceId === saved))
        return workspaces.leaseScratch(assigned ? undefined : saved)
      },
      workspaceFor: (id: string) => workspaces.for(id),
      projectWorkspace: (project: Project, mountId?: string) => projectViews.for({ id: project.id, version: project.version }, project.workspaces.find(m => m.id === mountId) ?? project.workspaces[0], projects),
      sessionWorkspace: (scope: ToolScope, mount: WorkspaceMount) => projectViews.for(scope, mount, chats.workspaces),
      async listProjects() {
        const rows = await projects.list(true)
        if (rows.ok) await workspaces.load(rows.data.flatMap(p => p.archived ? [] : p.workspaces.map(r => r.workspaceId)))
        return rows
      },
      async createProject(name: string, primary?: WebWorkspace) {
        if (!primary) {
          const opened = await workspaces.ensureBrowserWorkspace(workspaces.newScratchId())
          if (!opened.ok) return opened
          primary = opened.data
        }
        return workspaces.withConnected(primary.id, ws => projects.create(name, { workspaceId: ws.id, label: ws.name }))
      },
      attachWorkspace(projectId: string, workspace: WebWorkspace, mode: ProjectWorkspaceMode) {
        return workspaces.withConnected(workspace.id, ws => projects.attach(projectId, { workspaceId: ws.id, label: ws.name, mode }))
      },
      listTools: (id?: string | null) => open(id ?? "draft-preview", false).listTools(),
      async listChats() {
        const rows = await chats.list()
        if (rows.ok) await workspaces.load(rows.data.flatMap(row => row.workspaces.map(m => m.workspaceId)))
        return rows
      },
      async createChat(title?: string, workspaceId?: string, projectId?: string) {
        if (!workspaceId) return chats.create({ title, projectId, systemPrompt: prompt })
        return workspaces.withConnected(workspaceId, ws => chats.create({ title, projectId, systemPrompt: prompt,
          workspaces: [{ workspaceId, label: ws.name, mode: "read-write" }] }))
      },
      open: (sessionId: string, expectedModel?: InputRoute) => open(sessionId, true, expectedModel),
      async previewContextUsage(sessionId: string | null, draft: string, expectedModel: InputRoute, signal: AbortSignal) {
        try {
          return await open(sessionId ?? "draft-preview", sessionId !== null, expectedModel).context.previewUsage(draft, signal)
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
