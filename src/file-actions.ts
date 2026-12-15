import { validateNativeWorkspacePath } from "../vendor/smith/dist/src/workspace/native-policy.js"

export type FileAction =
  | { type: "upload"; path: string; file: File }
  | { type: "mkdir"; path: string }
  | { type: "delete"; path: string }
  | { type: "copy" | "move"; path: string; destination: string }

type Directory = FileSystemDirectoryHandle & { values(): AsyncIterableIterator<FileSystemFileHandle | Directory> }
type Entry = Directory | FileSystemFileHandle

function checkPath(path: string) {
  const valid = validateNativeWorkspacePath(path)
  if (!valid.ok) throw new Error(valid.msg)
}

async function locate(root: Directory, path: string) {
  checkPath(path)
  const parts = path.split("/")
  const name = parts.pop()!
  let parent: FileSystemDirectoryHandle = root
  for (const part of parts) parent = await parent.getDirectoryHandle(part)
  return { parent: parent as Directory, name }
}

export async function readWorkspaceFile(root: FileSystemDirectoryHandle, path: string) {
  const { parent, name } = await locate(root as Directory, path)
  return (await parent.getFileHandle(name)).getFile()
}

function errorName(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error ? error.name : undefined
}

async function lookup(parent: Directory, name: string): Promise<Entry | undefined> {
  try { return await parent.getFileHandle(name) }
  catch (error) {
    if (errorName(error) === "NotFoundError") return undefined
    if (errorName(error) !== "TypeMismatchError") throw error
    return await parent.getDirectoryHandle(name) as Directory
  }
}

// Retain handles and file metadata, never the file bodies. Verify identity and
// membership again before removing a copied source. Non-recursive removal
// preserves children added by another application during a move.
interface Snapshot {
  path: string
  entry: Entry
  file?: File
  children?: Snapshot[]
}

async function snapshot(entry: Entry, path: string): Promise<Snapshot> {
  checkPath(path)
  if (entry.kind === "file") return { entry, path, file: await entry.getFile() }
  const children: Snapshot[] = []
  for await (const child of entry.values()) children.push(await snapshot(child, path + "/" + child.name))
  return { entry, path, children }
}

// Both uploads and copies reserve the name before streaming. Undo only our own empty placeholder.
async function writeNewFile(parent: Directory, name: string, file: File) {
  const handle = await parent.getFileHandle(name, { create: true })
  try { await file.stream().pipeTo(await handle.createWritable()) }
  catch (error) {
    const current = await lookup(parent, name)
    if (current?.kind === "file" && await current.isSameEntry(handle) && (await current.getFile()).size === 0)
      await parent.removeEntry(name)
    throw error
  }
}

async function copy(node: Snapshot, parent: Directory, name: string, path: string) {
  checkPath(path)
  if (await lookup(parent, name)) throw new Error("目标位置已有同名文件或目录")
  if (node.file) {
    await writeNewFile(parent, name, node.file)
  } else {
    const target = await parent.getDirectoryHandle(name, { create: true }) as Directory
    for (const child of node.children!) await copy(child, target, child.entry.name, path + "/" + child.entry.name)
  }
}

async function verify(node: Snapshot, parent: Directory) {
  const current = await lookup(parent, node.entry.name)
  if (current && await current.isSameEntry(node.entry)) {
    if (current.kind === "file" && node.file) {
      const file = await current.getFile()
      if (file.size === node.file.size && file.lastModified === node.file.lastModified) return
    } else if (current.kind === "directory" && node.children) {
      let count = 0
      for await (const _ of current.values()) count++
      if (count === node.children.length) {
        for (const child of node.children) await verify(child, current)
        return
      }
    }
  }
  throw new Error("源条目已在其他位置更改，请刷新后重试")
}

async function remove(node: Snapshot, parent: Directory) {
  if (node.entry.kind === "directory") {
    for (const child of node.children!) await remove(child, node.entry)
  } else await verify(node, parent)
  const current = await lookup(parent, node.entry.name)
  if (!current || !await current.isSameEntry(node.entry)) throw new Error("源条目已变化")
  await parent.removeEntry(node.entry.name)
}

export async function applyFileAction(directory: FileSystemDirectoryHandle, action: FileAction, useNativeMove: boolean) {
  const root = directory as Directory
  const { parent, name } = await locate(root, action.path)
  const entry = await lookup(parent, name)
  if (action.type === "upload") {
    if (entry) throw new Error("目标位置已有同名文件或目录")
    return writeNewFile(parent, name, action.file)
  }
  if (action.type === "mkdir") {
    if (entry) throw new Error("目标位置已有同名文件或目录")
    await parent.getDirectoryHandle(name, { create: true })
    return
  }
  if (!entry) throw new Error("源条目不存在")
  if (action.type === "delete") {
    const source = await snapshot(entry, action.path)
    await remove(source, parent)
    return
  }
  const target = await locate(root, action.destination)
  if (await lookup(target.parent, target.name)) throw new Error("目标位置已有同名文件或目录")
  if (entry.kind === "directory" && await entry.resolve(target.parent) !== null)
    throw new Error("不能把目录复制或移动到自身或其子目录")
  const movable = entry as Entry & { move?(target: Directory, name: string): Promise<void> }
  if (action.type === "move" && useNativeMove && entry.kind === "file" && movable.move) {
    try { await movable.move(target.parent, target.name); return }
    catch (error) { if (errorName(error) !== "NotSupportedError") throw error }
  }
  const source = await snapshot(entry, action.path)
  try {
    await copy(source, target.parent, target.name, action.destination)
    if (action.type === "move") {
      await verify(source, parent)
      await remove(source, parent)
    }
  } catch (error) {
    throw new Error("操作未完成，请检查源和目标后重试。" + (error instanceof Error ? error.message : String(error)))
  }
}
