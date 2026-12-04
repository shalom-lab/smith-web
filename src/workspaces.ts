import { applyFileAction, type FileAction } from "./file-actions"
import { BrowserDirectoryWorkspaceFiles, WorkspaceManager, emitSafely, failure, success, withWorkspaceEvents,
  type EventSink, type Result, type SessionOwnership, type Workspace, type WorkspaceDirectoryListing, type WorkspaceFiles, type WorkspaceRecord } from "smith-agent-harness"

import { BrowserWorkspaceStore, type DirectoryHandle, type Binding } from "./workspace-store"
type PickerWindow = Window & { showDirectoryPicker?(options: { mode: "read" | "readwrite"; id: string }): Promise<DirectoryHandle> }


export interface WebWorkspace extends Workspace {
  name: string
  readonly kind: "opfs" | "directory"
  readonly files: WorkspaceFiles & WorkspaceDirectoryListing
  manage(action: FileAction): Promise<Result<void>>
  requestAccess(mode?: "read" | "readwrite"): Promise<Result<void>>
}

function unavailable() { return failure("原文件夹连接不可用。请重新选择文件夹开启新对话。", 410) }
function errorResult(error: unknown) {
  return failure(error instanceof Error ? error.message : String(error),
    error instanceof DOMException && ["SecurityError", "NotAllowedError"].includes(error.name) ? 403 : 1)
}

class BrowserWorkspaceManager extends WorkspaceManager<Binding> {
  constructor(store: BrowserWorkspaceStore, private readonly dbName: string, private readonly owner: SessionOwnership,
    private readonly checkUnused: (id: string) => Promise<Result<void>>,
    private readonly changed: (id: string, name: string | null) => void) { super(store) }

  override async add(record: WorkspaceRecord<Binding>) {
    const result = await super.add(record)
    if (result.ok) this.changed(record.id, record.name.trim())
    return result
  }

  override async update(id: string, patch: { name: string }) {
    const result = await super.update(id, patch)
    if (result.ok) this.changed(id, patch.name.trim())
    return result
  }

  override delete(id: string) {
    return this.owner.runExclusive<void>("workspace-binding:" + id, async () =>
      await navigator.locks.request(JSON.stringify([this.dbName, "draft-workspace", id]), { ifAvailable: true }, async lock => {
        if (!lock) return failure("工作区正在用于草稿", 409)
        const unused = await this.checkUnused(id)
        if (!unused.ok) return unused
        const record = await this.get(id)
        if (!record.ok) return record
        if (!record.data) return failure("工作区不存在", 404)
        if (record.data.binding === null) {
          const removed = await this.owner.runExclusive(JSON.stringify(["directory", id]), async () => {
            try {
              const origin = await navigator.storage.getDirectory()
              const parent = await origin.getDirectoryHandle(this.dbName + "-workspaces")
              await parent.removeEntry(id, { recursive: true })
            } catch (error) {
              if (!(error instanceof DOMException && error.name === "NotFoundError")) return errorResult(error)
            }
            return success(undefined)
          })
          if (!removed.ok) return removed
        }
        const result = await super.delete(id)
        if (result.ok) this.changed(id, null)
        return result
      }))
  }
}

export class WebWorkspaces {
  readonly canPick = typeof (window as PickerWindow).showDirectoryPicker === "function"
  private readonly workspaces = new Map<string, WebWorkspace>()
  private readonly database: BrowserWorkspaceStore
  private readonly manager: BrowserWorkspaceManager
  get records(): WorkspaceManager<Binding> { return this.manager }

  private closed = false
  private releaseScratch?: () => void
  private readonly changes?: BroadcastChannel

  constructor(private readonly dbName: string, private readonly owner: SessionOwnership,
    private readonly events: EventSink, checkUnused: (id: string) => Promise<Result<void>>) {
    this.database = new BrowserWorkspaceStore(dbName)
    this.manager = new BrowserWorkspaceManager(this.database, dbName, owner, checkUnused, (id, name) => {
      this.recordChanged(id, name)
      this.changes?.postMessage({ workspaceId: id, name })
    })
    if (typeof BroadcastChannel === "function") {
      this.changes = new BroadcastChannel(dbName + "-workspace-files")
      this.changes.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (data && typeof data === "object" && "workspaceId" in data && typeof data.workspaceId === "string"
          && "name" in data && (data.name === null || typeof data.name === "string"))
          this.recordChanged(data.workspaceId, data.name)
        if (typeof data === "string" && this.workspaces.get(data)?.connected)
          emitSafely(events, { type: "workspace_files_changed", workspaceId: data, detail: "工作区文件已更新" })
      }
    }
  }

  private recordChanged(id: string, name: string | null) {
    const cached = this.workspaces.get(id)
    if (name === null) this.workspaces.delete(id)
    else if (cached) cached.name = name
    emitSafely(this.events, { type: "workspaces_changed", workspaceId: id, detail: "工作区记录已更新" })
  }

  private async openDirectory(id: string): Promise<Result<WebWorkspace>> {
    const record = await this.records.get(id)
    if (!record.ok) return record
    if (!record.data) return failure("工作区不存在", 404)
    const { name, binding } = record.data
    try {
      const workspace = binding ? await this.directoryWorkspace(id, name, binding)
        : this.opfsWorkspace(id, name, await this.browserRoot(id, false))
      this.workspaces.set(id, workspace)
      return success(workspace)
    } catch (error) { return errorResult(error) }
  }

  /** Binding a new chat/project and deleting that same workspace must be serialized across tabs. */
  withConnected<T>(id: string, attach: (workspace: WebWorkspace) => Promise<Result<T>>) {
    return this.owner.runExclusive("workspace-binding:" + id, async () => {
      const workspace = await this.openDirectory(id)
      if (!workspace.ok) return workspace
      return workspace.data.connected ? attach(workspace.data) : unavailable()
    })
  }

  private observe(files: WebWorkspace["files"], id: string) {
    return withWorkspaceEvents(files, id, { emit: event => {
      emitSafely(this.events, event)
      this.changes?.postMessage(id)
    } })
  }

  private async manage(root: FileSystemDirectoryHandle, id: string, action: FileAction): Promise<Result<void>> {
    try {
      return await this.owner.runExclusive(JSON.stringify(["directory", id]), async () => {
        try { await applyFileAction(root, action, !id.startsWith("directory-")); return success(undefined) }
        finally {
          emitSafely(this.events, { type: "workspace_files_changed", workspaceId: id, detail: "工作区文件已更新" })
          this.changes?.postMessage(id)
        }
      })
    } catch (error) { return errorResult(error) }
  }

  async listRecords() {
    const records = await this.database.list()
    return records.ok ? success(records.data.map(({ id, name, binding }) =>
      ({ id, name, kind: binding ? "directory" as const : "opfs" as const }))) : records
  }

  newScratchId() { return "opfs-" + crypto.randomUUID() }

  /** Duplicated tabs can copy sessionStorage. Keep one live editor for each unclaimed draft. */
  async leaseScratch(saved?: string): Promise<string> {
    this.releaseScratch?.()
    let id = saved && this.isScratchId(saved) ? saved : this.newScratchId()
    while (!this.closed) {
      const candidate = id
      const available = await new Promise<boolean>((resolve, reject) => {
        void navigator.locks.request(JSON.stringify([this.dbName, "draft-workspace", candidate]), { ifAvailable: true }, lock => {
          if (!lock || this.closed) { resolve(false); return }
          return new Promise<void>(release => { this.releaseScratch = release; resolve(true) })
        }).catch(reject)
      })
      if (available) {
        // Check after acquiring the lease so reopening a stale tab cannot revive a deleted workspace.
        if (candidate === saved) {
          const current = await this.records.get(candidate)
          if (!current.ok) throw new Error(current.msg)
          if (!current.data) { this.releaseScratch?.(); id = this.newScratchId(); continue }
        }
        const opened = await this.ensureBrowserWorkspace(candidate)
        if (!opened.ok) throw new Error(opened.msg)
        return candidate
      }
      id = this.newScratchId()
    }
    throw new Error("工作区已关闭")
  }

  private isScratchId(id: string) {
    return /^opfs-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  }

  private async browserRoot(id: string, create: boolean) {
    if (!navigator.storage?.getDirectory) throw new Error("此浏览器无法使用 OPFS 私有工作区")
    const origin = await navigator.storage.getDirectory()
    const workspaces = await origin.getDirectoryHandle(this.dbName + "-workspaces", { create })
    return workspaces.getDirectoryHandle(id, { create })
  }

  private opfsWorkspace(id: string, name: string, root: FileSystemDirectoryHandle): WebWorkspace {
    const mount = { root, files: new BrowserDirectoryWorkspaceFiles(root, id, this.owner) }
    async function use<T>(work: (opened: typeof mount) => Promise<Result<T>>): Promise<Result<T>> {
      try { return await work(mount) } catch (error) { return errorResult(error) }
    }
    const files = this.observe({
      listDirectory: (dir, signal) => use(m => m.files.listDirectory(dir, signal)),
      readText: (path, signal) => use(m => m.files.readText(path, signal)),
      writeText: (path, text, revision, signal) => use(async ({ root, files }) => {
        if (typeof globalThis.FileSystemFileHandle?.prototype.createWritable !== "function")
          return failure("此浏览器不支持保存工作区文件，请更新浏览器", 501)
        const result = await files.writeText(path, text, revision, signal)
        if (result.code !== 422 || revision !== null) return result
        // The directory driver validated the path and text, but the parent is missing.
        let dir = root
        for (const part of path.split("/").slice(0, -1)) {
          signal.throwIfAborted()
          dir = await dir.getDirectoryHandle(part, { create: true })
        }
        return files.writeText(path, text, revision, signal)
      })
    }, id)
    return { id, name, kind: "opfs", connected: true, files,
      manage: action => use(m => this.manage(m.root, id, action)),
      requestAccess: () => use(async () => success(undefined)) }
  }

  close() {
    this.closed = true
    this.releaseScratch?.()
    this.changes?.close()
    this.database.close()
    this.workspaces.clear()
  }

  private async directoryWorkspace(id: string, name: string, handle: DirectoryHandle): Promise<WebWorkspace> {
    async function readable() {
      try {
        if (await handle.queryPermission({ mode: "read" }) !== "granted") return false
        // Check the directory still exists, without enumerating the whole tree.
        const entries = handle.values()
        try { await entries.next(); return true }
        finally { await entries.return?.() }
      } catch { return false }
    }
    let connected = await readable()
    const files = new BrowserDirectoryWorkspaceFiles(handle, id, this.owner)
    const mount: WebWorkspace = { id, name, kind: "directory", get connected() { return connected }, files: this.observe(files, id),
      manage: action => this.manage(handle, id, action),
      async requestAccess(mode = "readwrite") {
        try {
          const permission = await handle.requestPermission({ mode })
          connected = await readable()
          if (permission === "granted") return connected ? success(undefined) : unavailable()
          return failure("尚未获得所需的目录权限", 403)
        } catch (error) { return errorResult(error) }
      } }
    return mount
  }

  for(id: string): WebWorkspace {
    const existing = this.workspaces.get(id)
    if (existing) return existing
    const native = id.startsWith("directory-")
    const files = { readText: async () => unavailable(), writeText: async () => unavailable(), listDirectory: async () => unavailable() }
    const disconnected: WebWorkspace = { id, kind: native ? "directory" : "opfs", name: native ? "未连接的本地文件夹" : "浏览器工作区不可用", connected: false, files,
      manage: async () => unavailable(), requestAccess: async () => unavailable() }
    this.workspaces.set(id, disconnected)
    return disconnected
  }

  filesFor(id: string): WebWorkspace["files"] {
    const use = async <T>(run: (ws: WebWorkspace) => Promise<Result<T>>) => {
      const cached = this.workspaces.get(id)
      if (cached?.connected) return run(cached)
      const result = await this.openDirectory(id)
      return result.ok ? run(result.data) : result
    }
    return {
      listDirectory: (dir, signal) => use(ws => ws.files.listDirectory(dir, signal)),
      readText: (path, signal) => use(ws => ws.files.readText(path, signal)),
      writeText: (path, text, revision, signal) => use(ws => ws.files.writeText(path, text, revision, signal))
    }
  }

  /** Reopen a known session/project binding. Older OPFS workspaces predate the registry. */
  async ensureBrowserWorkspace(id: string, create = true, name = "浏览器工作区"): Promise<Result<WebWorkspace>> {
    const result = await this.openDirectory(id)
    if (result.ok || result.code !== 404 || id.startsWith("directory-")) return result
    try { await this.browserRoot(id, create) } catch (error) { return errorResult(error) }
    const registered = await this.records.add({ id, name, binding: null })
    if (!registered.ok && registered.code !== 409) return registered
    return this.openDirectory(id)
  }

  async load(ids: readonly (string | undefined)[], legacySessionRoots?: ReadonlySet<string>) {
    const missing = [...new Set(ids)].filter((id): id is string => !!id && !this.workspaces.get(id)?.connected)
    await Promise.all(missing.map(async id => {
      // Only callers restoring durable session/project references may adopt a pre-registry OPFS directory.
      await this.owner.runExclusive("workspace-binding:" + id,
        () => this.ensureBrowserWorkspace(id, legacySessionRoots?.has(id) === true))
    }))
  }

  async pick(mode: "read" | "readwrite" = "readwrite"): Promise<Result<WebWorkspace | null>> {
    const picker = (window as PickerWindow).showDirectoryPicker
    if (!picker) return failure("此浏览器不支持打开本地文件夹", 501)
    try {
      // Keep the picker in the originating button's user activation.
      const handle = await picker.call(window, { mode, id: "smith-project" })
      return await this.owner.runExclusive("smith:web:mount-directory", async () => {
        const entries = await this.database.list()
        if (!entries.ok) return entries
        for (const entry of entries.data) {
          if (!entry.binding) continue
          let same: boolean
          try { same = await handle.isSameEntry(entry.binding) }
          catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError") continue
            throw error
          }
          if (same) return this.openDirectory(entry.id)
        }
        const id = "directory-" + crypto.randomUUID()
        const added = await this.records.add({ id, name: handle.name, binding: handle })
        return added.ok ? this.openDirectory(id) : added
      })
    } catch (error) {
      return error instanceof DOMException && error.name === "AbortError" ? success(null) : errorResult(error)
    }
  }
}
