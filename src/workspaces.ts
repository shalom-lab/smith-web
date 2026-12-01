import { BrowserDirectoryWorkspaceFiles, StorageWorkspaceFiles, emitSafely, failure, success, withWorkspaceEvents,
  type EventSink, type IStorage, type Result, type SessionOwnership, type WorkspaceEntry, type WorkspaceFiles } from "smith-agent-harness"

export const virtualWorkspaceId = "browser-workspace"

type DirectoryHandle = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>
}
type PickerWindow = Window & { showDirectoryPicker?(options: { mode: "read" | "readwrite"; id: string }): Promise<DirectoryHandle> }
type DirectoryStore = { id: string; handle: DirectoryHandle }

export interface WebWorkspace {
  readonly id: string
  readonly name: string
  readonly kind: "virtual" | "directory"
  readonly connected: boolean
  readonly files: WorkspaceFiles
  listDirectory(directory: string, signal: AbortSignal): Promise<Result<WorkspaceEntry[]>>
  listPaths(signal: AbortSignal): Promise<Result<string[]>>
  requestAccess(mode?: "read" | "readwrite"): Promise<Result<void>>
}

function unavailable() { return failure("原文件夹连接不可用。请重新选择文件夹开启新对话。", 410) }
function errorResult(error: unknown) {
  return failure(error instanceof Error ? error.message : String(error),
    error instanceof DOMException && ["SecurityError", "NotAllowedError"].includes(error.name) ? 403 : 1)
}

// Native handles use structured cloning. The ordinary Smith storage contract accepts only JSON.
function handlesDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore("directories", { keyPath: "id" })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

function transaction<T>(db: IDBDatabase, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("directories", mode)
    const request = operation(tx.objectStore("directories"))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error ?? request.error ?? new Error("工作区目录索引事务已中断"))
  })
}

export class WebWorkspaces {
  readonly canPick = typeof (window as PickerWindow).showDirectoryPicker === "function"
  private readonly known = new Map<string, WebWorkspace>()
  private db?: Promise<IDBDatabase>
  private closed = false
  private releaseScratch?: () => void
  private readonly changes?: BroadcastChannel

  constructor(private readonly dbName: string, private readonly store: IStorage, private readonly owner: SessionOwnership,
    private readonly events: EventSink) {
    if (typeof BroadcastChannel === "function") {
      this.changes = new BroadcastChannel(dbName + "-workspace-files")
      this.changes.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (typeof data === "string" && this.known.get(data)?.connected)
          emitSafely(events, { type: "workspace_files_changed", workspaceId: data, detail: "工作区文件已更新" })
      }
    }
  }

  private observe(files: WorkspaceFiles, id: string) {
    return withWorkspaceEvents(files, id, { emit: event => {
      emitSafely(this.events, event)
      this.changes?.postMessage(id)
    } })
  }

  newScratchId() { return "virtual-" + crypto.randomUUID() }

  /** Duplicated tabs can copy sessionStorage. Keep one live editor for each unclaimed draft. */
  async leaseScratch(saved?: string): Promise<string> {
    this.releaseScratch?.()
    let id = saved && saved !== virtualWorkspaceId && this.isVirtual(saved) ? saved : this.newScratchId()
    while (!this.closed) {
      const candidate = id
      const available = await new Promise<boolean>((resolve, reject) => {
        void navigator.locks.request(JSON.stringify([this.dbName, "draft-workspace", candidate]), { ifAvailable: true }, lock => {
          if (!lock || this.closed) { resolve(false); return }
          return new Promise<void>(release => { this.releaseScratch = release; resolve(true) })
        }).catch(reject)
      })
      if (available) return candidate
      id = this.newScratchId()
    }
    throw new Error("工作区已关闭")
  }

  private isVirtual(id: string) {
    return id === virtualWorkspaceId || /^virtual-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  }

  private virtualWorkspace(id: string): WebWorkspace {
    const files = new StorageWorkspaceFiles(this.store, id, this.owner)
    return { id, name: id === virtualWorkspaceId ? "原浏览器工作区" : "浏览器工作区", kind: "virtual",
      connected: true, files: this.observe(files, id),
      listPaths: signal => files.listPaths(signal), listDirectory: (dir, signal) => files.listDirectory(dir, signal),
      requestAccess: async () => success(undefined) }
  }

  private database() {
    if (this.closed) throw new Error("工作区已关闭")
    return this.db ??= handlesDatabase(this.dbName + "-directory-handles").catch(error => {
      this.db = undefined
      throw error
    })
  }

  close() {
    this.closed = true
    this.releaseScratch?.()
    this.changes?.close()
    void this.db?.then(db => db.close(), () => {})
    this.known.clear()
  }

  private remember({ id, handle }: DirectoryStore): WebWorkspace {
    const existing = this.known.get(id)
    if (existing?.connected) return existing
    if (!id || this.isVirtual(id) || handle?.kind !== "directory" || typeof handle.getFileHandle !== "function")
      throw new Error("保存的目录句柄无效")
    const files = new BrowserDirectoryWorkspaceFiles(handle, id, this.owner)
    const mount: WebWorkspace = { id, name: handle.name, kind: "directory", connected: true, files: this.observe(files, id),
      listDirectory: (dir, signal) => files.listDirectory(dir, signal),
      listPaths: async () => failure("请按目录浏览本地文件夹", 400),
      async requestAccess(mode = "readwrite") {
        try {
          if (await handle.requestPermission({ mode }) === "granted") return success(undefined)
          return failure("尚未获得所需的目录权限", 403)
        } catch (error) { return errorResult(error) }
      } }
    this.known.set(id, mount)
    return mount
  }

  isBound(id: string) {
    return this.isVirtual(id) || this.known.get(id)?.connected === true
  }

  for(id = virtualWorkspaceId): WebWorkspace {
    const existing = this.known.get(id)
    if (existing) return existing
    if (this.isVirtual(id)) {
      const workspace = this.virtualWorkspace(id)
      this.known.set(id, workspace)
      return workspace
    }
    const files = { readText: async () => unavailable(), writeText: async () => unavailable(), listDirectory: async () => unavailable() }
    const disconnected: WebWorkspace = { id, kind: "directory", name: "未连接的本地文件夹", connected: false, files,
      listDirectory: files.listDirectory, listPaths: async () => unavailable(), requestAccess: async () => unavailable() }
    this.known.set(id, disconnected)
    return disconnected
  }

  async load(ids: readonly (string | undefined)[]) {
    const missing = [...new Set(ids)].filter((id): id is string => !!id && !this.isBound(id))
    if (!missing.length) return
    await Promise.all(missing.map(async id => {
      try {
        const record: DirectoryStore | undefined = await transaction(await this.database(), "readonly", store => store.get(id))
        if (record?.id === id) this.remember(record)
      } catch {
        // A directory handle may be missing or unreadable while the transcript and other workspaces are valid.
        // Its original binding stays unavailable and the next directory refresh may retry.
      }
      this.for(id)
    }))
  }

  async pick(mode: "read" | "readwrite" = "readwrite"): Promise<Result<WebWorkspace | null>> {
    const picker = (window as PickerWindow).showDirectoryPicker
    if (!picker) return failure("此浏览器不支持打开本地文件夹", 501)
    try {
      // Keep the picker in the originating button's user activation.
      const handle = await picker.call(window, { mode, id: "smith-project" })
      return await this.owner.runExclusive("smith:web:mount-directory", async () => {
        const db = await this.database()
        const entries: DirectoryStore[] = await transaction(db, "readonly", store => store.getAll())
        for (const entry of entries) {
          if (entry.handle?.kind !== "directory") continue
          let same: boolean
          try { same = await handle.isSameEntry(entry.handle) }
          catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError") continue
            throw error
          }
          if (same) return success(this.remember({ id: entry.id, handle }))
        }
        const entry = { id: "directory-" + crypto.randomUUID(), handle }
        await transaction(db, "readwrite", store => store.add(entry))
        return success(this.remember(entry))
      })
    } catch (error) {
      return error instanceof DOMException && error.name === "AbortError" ? success(null) : errorResult(error)
    }
  }
}
