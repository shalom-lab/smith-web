import type { WorkspaceEntry } from "smith-agent-harness"
import type { WebWorkspace } from "./workspaces"
import { basename } from "./file-tabs"
import { unwrap } from "./useChat"

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  try { link.click() } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

export async function downloadEntries(workspace: WebWorkspace, entries: WorkspaceEntry[], signal: AbortSignal) {
  if (entries.length === 1 && entries[0].kind === "file") {
    const file = unwrap(await workspace.readFile(entries[0].path))
    signal.throwIfAborted()
    downloadBlob(file, file.name)
    return
  }
  async function* walk(rows: WorkspaceEntry[]): AsyncGenerator<{ name: string; input: File } | { name: string; input?: never }> {
    for (const entry of rows) {
      signal.throwIfAborted()
      if (entry.kind === "file") yield { name: entry.path, input: unwrap(await workspace.readFile(entry.path)) }
      else {
        yield { name: entry.path + "/" }
        yield* walk(unwrap(await workspace.files.listDirectory(entry.path, signal)))
      }
    }
  }
  const { downloadZip } = await import("client-zip")
  const archive = await downloadZip(walk(entries)).blob()
  signal.throwIfAborted()
  downloadBlob(archive, (entries.length === 1 ? basename(entries[0].path) : workspace.name) + ".zip")
}
