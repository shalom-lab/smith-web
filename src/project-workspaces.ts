import { failure, type Project, type ProjectManager, type Result } from "smith-agent-harness"
import type { WebWorkspace, WebWorkspaces } from "./workspaces"

/** The editor and the Agent both authorize IO against the same persisted project. */
export class ProjectWorkspaces {
  private readonly views = new Map<string, { workspace: WebWorkspace; mount: WebWorkspace; signature: string }>()

  constructor(private readonly projects: ProjectManager, private readonly workspaces: WebWorkspaces) {}

  for(project: Project, rootId = project.primaryRootId): WebWorkspace {
    const root = project.roots.find(item => item.id === rootId)
    if (!root) throw new Error("项目中找不到这个目录")
    const mount = this.workspaces.for(root.workspaceId)
    const id = JSON.stringify([project.id, rootId])
    const signature = JSON.stringify([project.version, root.label, project.archived])
    const previous = this.views.get(id)
    if (previous?.signature === signature && previous.mount === mount) return previous.workspace
    const scope = { id: project.id, version: project.version }
    const guarded = <T>(access: "read" | "write", work: (bound: WebWorkspace) => Promise<Result<T>>) =>
      this.projects.withRoot(scope, rootId, access, current => work(this.workspaces.for(current.workspaceId)))
    const listDirectory: WebWorkspace["listDirectory"] = (dir, signal) =>
      guarded("read", bound => bound.listDirectory(dir, signal))
    const workspace: WebWorkspace = {
      id, kind: mount.kind, connected: mount.connected, name: root.label, listDirectory,
      files: {
        listDirectory,
        readText: (path, signal) => guarded("read", bound => bound.files.readText(path, signal)),
        writeText: (path, text, revision, signal) => guarded("write", bound => bound.files.writeText(path, text, revision, signal))
      },
      listPaths: signal => guarded("read", bound => bound.listPaths(signal)),
      requestAccess: () => project.archived ? Promise.resolve(failure("项目已归档", 403))
        : mount.requestAccess(root.mode === "read-only" ? "read" : "readwrite")
    }
    this.views.set(id, { workspace, mount, signature })
    return workspace
  }
}
