import { useCallback, useRef, useState } from "react"
import { z } from "zod"

const storageKey = "smith-web-tab-drafts-v2"
const schema = z.record(z.string(), z.object({
  text: z.string(),
  // Keep a submitted draft until its user message appears after the recorded history boundary.
  afterMessage: z.string().nullable().optional()
}))
type Drafts = z.infer<typeof schema>

function readDrafts(): Drafts {
  try { return schema.parse(JSON.parse(sessionStorage.getItem(storageKey) ?? "{}")) }
  catch { return {} }
}

export function useTabDrafts() {
  const [drafts, render] = useState(readDrafts)
  const current = useRef(drafts)
  const update = useCallback((change: (before: Drafts) => Drafts) => {
    const next = change(current.current)
    if (next === current.current) return
    current.current = next
    render(next)
    try {
      if (Object.keys(next).length) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch { /* The in-memory drafts remain usable when storage is unavailable. */ }
  }, [])
  return [drafts, update] as const
}
