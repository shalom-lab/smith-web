import { BrowserDirectoryWorkspaceFiles, StorageWorkspaceFiles, failure, success,
  type IStorage, type Result, type SessionOwnership, type WorkspaceEntry, type WorkspaceFiles } from "smith-agent-harness"

export const virtualWorkspaceId = "browser-workspace"

type DirectoryHandle = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>
}
type PickerWindow = Window & { showDirectoryPicker?(options: { mode: "readwrite"; id: string }): Promise<DirectoryHandle> }
type DirectoryStore = { id: string; handle: DirectoryHandle }

export interface WebWorkspace {
  readonly id: string
  readonly name: string
  readonly kind: "virtual" | "directory"
  readonly files: WorkspaceFiles
  listDirectory(directory: string, signal: AbortSignal): Promise<Result<WorkspaceEntry[]>>
  listPaths(signal: AbortSignal): Promise<Result<string[]>>
  requestAccess(): Promise<Result<void>>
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
  private readonly virtual: WebWorkspace
  private db?: Promise<IDBDatabase>
  private closed = false

  constructor(private readonly dbName: string, store: IStorage, private readonly owner: SessionOwnership) {
    const files = new StorageWorkspaceFiles(store, virtualWorkspaceId, owner)
    this.virtual = { id: virtualWorkspaceId, name: "浏览器工作区", kind: "virtual", files,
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

  close() { this.closed = true; void this.db?.then(db => db.close(), () => {}); this.known.clear() }

  private remember({ id, handle }: DirectoryStore): WebWorkspace {
    const existing = this.known.get(id)
    if (existing?.files instanceof BrowserDirectoryWorkspaceFiles) return existing
    if (!id || id === virtualWorkspaceId || handle?.kind !== "directory" || typeof handle.getFileHandle !== "function")
      throw new Error("保存的目录句柄无效")
    const files = new BrowserDirectoryWorkspaceFiles(handle, id, this.owner)
    const mount: WebWorkspace = { id, name: handle.name, kind: "directory", files,
      listDirectory: (dir, signal) => files.listDirectory(dir, signal),
      listPaths: async () => failure("请按目录浏览本地文件夹", 400),
      async requestAccess() {
        try {
          if (await handle.requestPermission({ mode: "readwrite" }) === "granted") return success(undefined)
          return failure("尚未获得目录读写权限", 403)
        } catch (error) { return errorResult(error) }
      } }
    this.known.set(id, mount)
    return mount
  }

  isBound(id: string) {
    return id === virtualWorkspaceId || this.known.get(id)?.files instanceof BrowserDirectoryWorkspaceFiles
  }

  for(id = virtualWorkspaceId): WebWorkspace {
    if (id === virtualWorkspaceId) return this.virtual
    const existing = this.known.get(id)
    if (existing) return existing
    const files = { readText: async () => unavailable(), writeText: async () => unavailable(), listDirectory: async () => unavailable() }
    const disconnected: WebWorkspace = { id, kind: "directory", name: "未连接的本地文件夹", files,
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

  async pick(): Promise<Result<WebWorkspace | null>> {
    const picker = (window as PickerWindow).showDirectoryPicker
    if (!picker) return failure("此浏览器不支持打开本地文件夹", 501)
    try {
      // Keep the picker in the originating button's user activation.
      const handle = await picker.call(window, { mode: "readwrite", id: "smith-project" })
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
