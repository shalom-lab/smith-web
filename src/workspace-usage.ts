import type { Project, SessionMeta } from "smith-agent-harness"

export function privateWorkspaceIds(projects: Project[], sessions: SessionMeta[]) {
  const ids = new Set<string>()
  for (const owner of [...projects, ...sessions]) for (const m of owner.workspaces)
    if (m.builtIn) ids.add(m.workspaceId)
  return ids
}
