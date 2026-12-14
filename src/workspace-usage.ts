import type { Project, SessionMeta } from "smith-agent-harness"

// Inherited access is part of the project. Only a separate direct link makes its directory shared.
export function privateWorkspaceIds(projects: Project[], sessions: SessionMeta[]) {
  const privateIds = new Set<string>()
  const linked = new Set<string>()
  for (const owner of [...projects, ...sessions]) for (const mount of owner.workspaces) {
    if (mount.builtIn) privateIds.add(mount.workspaceId)
    else linked.add(mount.workspaceId)
  }
  for (const id of linked) privateIds.delete(id)
  return privateIds
}
