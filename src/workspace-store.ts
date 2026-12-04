import { failure, success, type Result, type WorkspaceRecord, type WorkspaceStore } from "smith-agent-harness"

export type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>
  requestPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>
  values(): AsyncIterableIterator<FileSystemHandle>
}
export type Binding = DirectoryHandle | null
type Row = { id: string; name?: string; handle: Binding }

// Reuse the existing structured-clone database. Old directory records contain just id and handle.
function record(row: Row): WorkspaceRecord<Binding> {
  if (!row.id || (row.id.startsWith("directory-") ? row.handle?.kind !== "directory" : row.handle !== null))
    throw new Error("工作区登记信息无效")
  return { id: row.id, name: row.name ?? row.handle?.name ?? "浏览器工作区", binding: row.handle }
}

export class BrowserWorkspaceStore implements WorkspaceStore<Binding> {
  private db?: Promise<IDBDatabase>
  private closed = false
  constructor(private readonly dbName: string) {}

  private database() {
    if (this.closed) throw new Error("工作区已关闭")
    return this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.dbName + "-directory-handles", 1)
      request.onupgradeneeded = () => request.result.createObjectStore("directories", { keyPath: "id" })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch(error => { this.db = undefined; throw error })
  }

  private async access<T, U>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>,
    decode: (value: T) => U): Promise<Result<U>> {
    try {
      const db = await this.database()
      const value = await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("directories", mode)
        const request = run(tx.objectStore("directories"))
        tx.oncomplete = () => resolve(request.result)
        tx.onabort = () => reject(request.error ?? tx.error ?? new Error("工作区登记事务已中断"))
      })
      return success(decode(value))
    } catch (error) {
      if (error instanceof DOMException && error.name === "ConstraintError") return failure("工作区 ID 已登记", 409)
      return failure(error instanceof Error ? error.message : String(error))
    }
  }

  get(id: string) {
    return this.access("readonly", store => store.get(id), (row: Row | undefined) => row ? record(row) : null)
  }
  list() { return this.access("readonly", store => store.getAll(), (rows: Row[]) => rows.map(record)) }
  add({ id, name, binding }: WorkspaceRecord<Binding>) {
    if (id.startsWith("directory-") ? binding?.kind !== "directory" : binding !== null)
      return Promise.resolve(failure("工作区类型与绑定不匹配", 400))
    return this.access("readwrite", store => store.add({ id, name, handle: binding }), () => undefined)
  }

  private async change(id: string, edit: (cursor: IDBCursorWithValue) => void) {
    const found = await this.access("readwrite", store => {
      const request = store.openCursor(id)
      request.onsuccess = () => { if (request.result) edit(request.result) }
      return request
    }, cursor => cursor !== null)
    return found.ok && !found.data ? failure("工作区不存在", 404) : found.ok ? success(undefined) : found
  }
  update(id: string, { name }: { name: string }) {
    return this.change(id, cursor => cursor.update({ ...cursor.value, name }))
  }
  delete(id: string) { return this.change(id, cursor => cursor.delete()) }
  close() {
    this.closed = true
    void this.db?.then(db => db.close(), () => {})
  }
}
