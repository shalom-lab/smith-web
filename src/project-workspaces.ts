import { type ToolScope, type WorkspaceMount, type Result } from "smith-agent-harness"
import type { ProjectManager } from "smith-agent-harness/interfaces"
import type { WebWorkspace, WebWorkspaces } from "./workspaces"

/** The editor and the Agent both authorize IO against the same persisted project. */
export class ProjectWorkspaces {
  private readonly views = new Map<string, { workspace: WebWorkspace; physical: WebWorkspace; signature: string }>()

  constructor(private readonly workspaces: WebWorkspaces) {}

  for(scope: ToolScope, mount: WorkspaceMount, accessManager: Pick<ProjectManager, "withMount">): WebWorkspace {
    const mountId = mount.id
    const physical = this.workspaces.for(mount.workspaceId)
    const id = JSON.stringify([scope.id, mountId])
    const signature = JSON.stringify([scope, mount.label, mount.mode])
    const previous = this.views.get(id)
    if (previous?.signature === signature && previous.physical === physical) return previous.workspace
    const guarded = <T>(access: "read" | "write", work: (bound: WebWorkspace) => Promise<Result<T>>) =>
      accessManager.withMount(scope, mountId, access, current => work(this.workspaces.for(current.workspaceId)))
    const workspace: WebWorkspace = {
      id, kind: physical.kind, get connected() { return physical.connected }, name: mount.label,
      files: {
        listDirectory: (dir, signal) => guarded("read", bound => bound.files.listDirectory(dir, signal)),
        readText: (path, signal) => guarded("read", bound => bound.files.readText(path, signal)),
        writeText: (path, text, revision, signal) => guarded("write", bound => bound.files.writeText(path, text, revision, signal))
      },
      manage: action => guarded("write", bound => bound.manage(action)),
      requestAccess: () => physical.requestAccess(mount.mode === "read-only" ? "read" : "readwrite")
    }
    this.views.set(id, { workspace, physical, signature })
    return workspace
  }
}
