import { useLayoutEffect, useState } from "react"
import type { Result, WorkspaceText } from "smith-agent-harness"

export interface FileTab extends WorkspaceText {
  path: string
  savedText: string
  editing: boolean
  conflict?: "changed" | "missing"
}
export interface FileTabs { items: FileTab[]; active: string | null }
export const dirty = (tab: FileTab) => tab.text !== tab.savedText || tab.conflict === "missing"
export const inside = (path: string, base: string) => path === base || path.startsWith(base + "/")
export const basename = (path: string) => path.split("/").at(-1)!
export const parentOf = (path: string) => path.split("/").slice(0, -1).join("/")
export const join = (parent: string, name: string) => parent ? parent + "/" + name : name

export function reconcile(tab: FileTab, latest: Result<WorkspaceText>): FileTab {
  if (!latest.ok) return latest.code === 404 ? { ...tab, conflict: "missing" } : tab
  const { revision, text } = latest.data
  if (tab.savedText === text) return { ...tab, revision, conflict: undefined }
  if (!dirty(tab) || tab.text === text) return { ...tab, revision, text, savedText: text, conflict: undefined }
  return { ...tab, conflict: "changed" }
}

export function useFileTabs(cache: Map<string, FileTabs>, id: string) {
  const [state, set] = useState<FileTabs>(() => cache.get(id) ?? { items: [], active: null })
  useLayoutEffect(() => {
    if (state.items.length) cache.set(id, state)
    else cache.delete(id)
  }, [state, cache, id])
  function update(path: string, change: (tab: FileTab) => FileTab) {
    set(prev => ({ ...prev, items: prev.items.map(tab => tab.path === path ? change(tab) : tab) }))
  }
  function open(tab: FileTab) {
    set(prev => ({ active: tab.path, items: prev.items.some(t => t.path === tab.path)
      ? prev.items.map(t => t.path === tab.path ? tab : t) : [...prev.items, tab] }))
  }
  function close(paths: ReadonlySet<string>) {
    set(prev => {
      const items = prev.items.filter(t => !paths.has(t.path))
      const index = prev.items.findIndex(t => t.path === prev.active)
      return { items, active: prev.active && paths.has(prev.active)
        ? items[Math.min(index, items.length - 1)]?.path ?? null : prev.active }
    })
  }
  function move(source: string, destination: string) {
    const remap = (path: string) => inside(path, source) ? destination + path.slice(source.length) : path
    set(prev => ({ active: prev.active && remap(prev.active), items: prev.items.map(t => inside(t.path, source) ? { ...t, path: remap(t.path) } : t) }))
  }
  return { ...state, tab: state.items.find(t => t.path === state.active), update, open, close, move,
    activate: (path: string) => set(prev => ({ ...prev, active: path })) }
}
