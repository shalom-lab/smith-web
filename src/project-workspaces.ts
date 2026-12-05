import { type ToolScope, type WorkspaceMount, type Result } from "smith-agent-harness"
import type { ProjectManager } from "smith-agent-harness/interfaces"
import type { WebWorkspace } from "./workspaces"

/** The editor and the Agent both authorize IO against the same persisted project. */
export function scopedWorkspace(scope: ToolScope, mount: WorkspaceMount, physical: WebWorkspace,
  accessManager: Pick<ProjectManager, "withMount">): WebWorkspace {
  const mountId = mount.id
  // 草稿归属会话和物理工作区；权限凭证变更不应丢失标签页。
  const id = JSON.stringify([scope.id, mount.workspaceId])
  const guarded = <T>(access: "read" | "write", work: (bound: WebWorkspace) => Promise<Result<T>>) =>
    accessManager.withMount(scope, mountId, access, () => work(physical))
  return {
    id, kind: physical.kind, get connected() { return physical.connected }, name: mount.label,
    files: {
      listDirectory: (dir, signal) => guarded("read", bound => bound.files.listDirectory(dir, signal)),
      readText: (path, signal) => guarded("read", bound => bound.files.readText(path, signal)),
      writeText: (path, text, revision, signal) => guarded("write", bound => bound.files.writeText(path, text, revision, signal))
    },
    readFile: path => guarded("read", bound => bound.readFile(path)),
    manage: action => guarded("write", bound => bound.manage(action)),
    requestAccess: () => physical.requestAccess(mount.mode === "read-only" ? "read" : "readwrite")
  }
}
