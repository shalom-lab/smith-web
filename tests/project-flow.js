// Model traffic goes to the local fixture server. The UI, file handles and persisted approvals are real.
export async function verifyProjects({ createFile, frame, elements, button, click, openWorkspace, setValue, send, reload, contains, expect, until }) {
  const sessionId = () => frame.contentWindow.sessionStorage.getItem("smith-web-selected-session-v2")
  const rootSelect = () => elements('select[aria-label="项目目录"]')[0]
  const editor = () => elements(".sw-file-editor textarea")[0]
  function select(control, value) {
    control.value = value
    control.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }))
  }
  async function openMenu(label) {
    const row = await until(() => button(label), "Missing sidebar row: " + label)
    const bounds = row.getBoundingClientRect()
    row.dispatchEvent(new frame.contentWindow.MouseEvent("contextmenu", { bubbles: true, cancelable: true,
      clientX: bounds.left + 10, clientY: bounds.top + 8 }))
  }
  async function closeSettings() {
    const close = await until(() => elements('dialog[open] button[aria-label="关闭面板"]')[0], "Missing project close button")
    close.click()
    await until(() => !elements("dialog[open]").length, "Project settings did not close")
  }
  async function textReply(prompt) {
    await send(prompt)
    await until(() => contains(" / " + prompt) && !button("停止生成"), "Missing fixture response: " + prompt)
  }

  await textReply("independent browser chat")
  const sharedSession = sessionId()
  async function linkedRoot() {
    const rows = await readCatalog("smith:session-directory")
    return rows.find(row => row.id === sessionId()).workspaces[0].workspaceId
  }
  await openWorkspace()
  await until(() => contains("工作区里还没有文件"), "Unbound chat did not open a fresh private workspace")
  await createFile("replacement.md", "saved in OPFS")
  await reload()
  await openWorkspace()
  await click("replacement.md")
  if (!editor()) await click("编辑")
  await until(() => editor()?.value === "saved in OPFS", "Reopened chat lost its OPFS files")
  await click("新对话")
  await textReply("private chat one")
  const privateId = sessionId()
  await openWorkspace()
  await createFile("private.md", "first chat only")
  const firstRoot = await linkedRoot()
  await reload()
  await until(() => button("private.md"), "Reload failed to restore the explicitly linked workspace")
  await click("新对话")
  await textReply("private chat two")
  expect(sessionId() !== privateId && !button("private.md"), "Independent chats shared a workspace or session")
  await openWorkspace()
  const secondRoot = await linkedRoot()
  await createFile("keep.md", "second workspace")
  await click("private chat one")
  await click("private.md")
  if (!editor()) await click("编辑")
  await until(() => editor()?.value === "first chat only", "First chat lost its own draft workspace")
  async function deleteCurrent() {
    await click("管理当前对话")
    await click("删除对话")
    await click("确认删除")
    await until(() => !button("管理当前对话"), "Chat deletion did not complete")
  }
  await click("对话工作区")
  await click("转为独立工作区")
  await click("确认转换")
  await until(() => !elements("dialog[open]").length, "Chat conversion failed")
  await deleteCurrent()
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle("smith-web-workspaces")
  const gone = await parent.getDirectoryHandle(firstRoot).then(() => false, error => {
    if (error.name === "NotFoundError") return true
    throw error
  })
  expect(!gone, "Deleting the conversation removed its OPFS workspace")
  await click("工作区")
  const record = id => elements(".wd-list [data-workspace-id]").find(el => el.dataset.workspaceId === id)
  await until(() => record(firstRoot), "Unlinked directory should stay available")
  expect(!record(secondRoot), "Private chat appeared in shared directories")
  async function showAll() { select(await until(() => elements('select[aria-label="筛选工作区"]')[0], "Missing workspace filter"), "all") }
  await showAll()
  expect(!record(secondRoot), "Private workspace appeared under all records")
  expect(frame.contentWindow.location.hash === "#workspaces" && !button("管理当前对话"), "Management is not an independent page")
  frame.style.width = "390px"
  await until(() => button("打开导航"), "Mobile management layout did not activate")
  const list = elements(".wd-page")[0]
  expect(list.scrollWidth <= list.clientWidth + 1, "Workspace list overflows on mobile")
  frame.style.width = ""
  expect(record(firstRoot), "Deleting a conversation removed the workspace record")
  const search = elements('input[aria-label="搜索工作区"]')[0]
  setValue(search, firstRoot.slice(-8))
  await until(() => elements(".wd-row").length === 1 && record(firstRoot), "Workspace search could not distinguish the record")
  setValue(search, "")
  const filter = elements('select[aria-label="筛选工作区"]')[0]
  select(filter, "unused")
  await until(() => !record(secondRoot) && record(firstRoot), "Unlinked-workspace filter included a linked workspace")
  select(filter, "all")
  expect(!record(secondRoot) && record(firstRoot), "Workspace filter lost a converted record")
  await click("新建工作区")
  setValue(elements('input[aria-label="工作区名称"]')[0], "临时草稿")
  await click("创建")
  const fresh = await until(() => elements('.wd-row[aria-expanded="true"]').find(el => el.textContent.includes("临时草稿")), "New workspace missing")
  const tempId = fresh.parentElement.dataset.workspaceId
  await until(() => button("删除工作区") && !fresh.matches(":disabled"), "Workspace creation did not finish")
  const temp = await parent.getDirectoryHandle(tempId).catch(err => { throw new Error("Created directory absent: " + err) })
  await temp.getFileHandle("example.txt", { create: true })
  await click("删除工作区")
  await click("确认删除")
  await until(() => !record(tempId), "Deleted workspace remained in list")
  expect(await parent.getDirectoryHandle(tempId).then(() => false, err => err.name === "NotFoundError"), "OPFS files remained after deletion")
  await click("返回对话")
  // Restore an older session that already points at the owner's workspace.
  await textReply("private storage lifecycle")
  await openWorkspace()
  const disposable = await linkedRoot()
  await createFile("private-only.md", "private")
  await deleteCurrent()
  await until(() => !button("private storage lifecycle"), "Deleted chat stayed in the sidebar")
  expect(await parent.getDirectoryHandle(disposable).then(() => false, error => error.name === "NotFoundError"), "Private files survived deletion")
  // The history can be gone even when the browser fails to remove the private directory.
  await textReply("private cleanup failure")
  await openWorkspace()
  const leftover = await linkedRoot()
  const proto = frame.contentWindow.FileSystemDirectoryHandle.prototype
  const removeEntry = proto.removeEntry
  proto.removeEntry = async function(name, options) {
    if (name === leftover) throw new Error("fixture cleanup failure")
    return removeEntry.call(this, name, options)
  }
  try {
    await click("管理当前对话")
    await click("删除对话")
    await click("确认删除")
    await until(() => contains("fixture cleanup failure"), "Partial cleanup was not reported")
    expect(!button("private cleanup failure") && !button("确认删除") && !sessionId(), "Deleted session remained selected after cleanup failure")
  } finally { proto.removeEntry = removeEntry }
  await click("工作区")
  const stale = await until(() => record(leftover)?.querySelector(".wd-row"), "Failed cleanup is not recoverable")
  stale.click()
  await until(() => stale.getAttribute("aria-expanded") === "true" && elements(".wd-detail code")[0]?.title === leftover,
    "Cleanup retry selected a different directory")
  await click("删除工作区")
  await click("确认删除")
  await until(() => !record(leftover), "Retry did not clean up private files")
  await click("返回对话")
  await textReply("owner of shared files")
  await openWorkspace()
  const sharedRoot = await linkedRoot()
  await createFile("retained.md", "used by another session")
  await editCatalog("smith:session-directory", rows =>
    rows.map(row => row.id === sharedSession ? { ...row, workspaces: [{ id: "shared-notes", workspaceId: sharedRoot, label: "笔记", mode: "read-write" }] } : row))
  await deleteCurrent()
  await reload()
  await click("independent browser chat")
  await openWorkspace()
  await click("retained.md")
  if (!editor()) await click("编辑")
  await until(() => editor()?.value === "used by another session", "Deleting the owner broke a second session's existing binding")
  await click("收起工作区")

  const workspaceIds = () => new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web-directory-handles")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = db.transaction("directories").objectStore("directories").getAllKeys()
      read.onsuccess = () => { db.close(); resolve(read.result.sort()) }
      read.onerror = () => { db.close(); reject(read.error) }
    }
  })
  const folderNames = async () => {
    const names = []
    for await (const handle of parent.values()) names.push(handle.name)
    return names.sort()
  }
  const beforeRecords = await workspaceIds(), beforeFolders = await folderNames()
  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing failed project form"), "失败项目")
  const put = frame.contentWindow.IDBObjectStore.prototype.put
  frame.contentWindow.IDBObjectStore.prototype.put = function(value, key) {
    if (key === "smith:projects") throw new frame.contentWindow.DOMException("Injected project save failure", "QuotaExceededError")
    return put.call(this, value, key)
  }
  try {
    await click("创建项目")
    await until(() => elements('dialog [role="alert"]').some(el => el.textContent.includes("Injected project save failure")) && button("创建项目"),
      "Project storage failure was not reported")
    expect(JSON.stringify(await workspaceIds()) === JSON.stringify(beforeRecords), "Failed project left an orphan workspace record")
    expect(JSON.stringify(await folderNames()) === JSON.stringify(beforeFolders), "Failed project left an orphan OPFS folder")
  } finally { frame.contentWindow.IDBObjectStore.prototype.put = put }
  await closeSettings()

  await openWorkspace()
  const retainedText = "unsaved text survives access changes"
  setValue(await until(editor, "Missing editor before permission change"), retainedText)
  for (const mode of ["read-only", "read-write"]) {
    await click("工作区")
    await showAll()
    const permission = await until(() => elements('select[aria-label="对话权限 ' + sharedSession + '"]')[0],
      "Missing direct workspace permission")
    select(permission, mode)
    await new Promise(resolve => setTimeout(resolve, 0))
    await until(() => !permission.matches(":disabled") && permission.value === mode, "Workspace permission was not saved")
    await click("返回对话")
    await until(() => editor()?.value === retainedText && editor().readOnly === (mode === "read-only"),
      "Changing direct permissions lost the draft or did not apply the new access mode")
    expect(mode !== "read-only" || editor().readOnly && !button("保存文件") && button("复制文本") && button("下载文件"),
      "Revoked write access left an editable file or hid draft export")
  }
  setValue(editor(), "used by another session")
  await click("收起工作区")

  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing project name"), "手册")
  await click("创建项目")
  await until(() => button("手册") && !elements("dialog[open]").length, "Project was not created")
  const modePicker = () => elements('select[aria-label="任务模式"]')[0]
  select(modePicker(), "plan")
  await click("新对话")
  expect(modePicker().value === "execute", "Project draft mode leaked into an independent chat")
  await click("手册")
  await until(() => modePicker().value === "plan", "Project mode lost after switching draft owners")
  select(modePicker(), "execute")
  await openMenu("手册")
  const menu = await until(() => elements(".chat-actions-popup")[0], "Missing project actions")
  expect(["在项目中新建对话", "置顶项目", "重命名", "管理项目", "复制项目 ID", "归档项目", "删除项目"].every(label =>
    [...menu.querySelectorAll("button")].some(el => el.innerText.trim() === label)), "Incomplete project menu")
  const key = value => frame.contentDocument.activeElement.dispatchEvent(
    new frame.contentWindow.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }))
  key("End")
  expect(frame.contentDocument.activeElement === button("删除项目"), "End did not select last menu action")
  key("ArrowDown")
  expect(frame.contentDocument.activeElement === button("在项目中新建对话"), "Arrow navigation did not wrap")
  await click("重命名")
  setValue(await until(() => elements(".project-form input")[0], "No quick rename"), "编辑手册")
  await click("保存名称")
  await until(() => button("编辑手册") && !elements("dialog[open]").length, "Project was not renamed")
  await openMenu("编辑手册")
  await click("重命名")
  setValue(await until(() => elements(".project-form input")[0], "No rename input"), "手册")
  await click("保存名称")
  await until(() => button("手册") && !elements("dialog[open]").length, "Rename did not save")
  await click("independent browser chat")
  await until(() => sessionId() === sharedSession && !elements("dialog[open]").length, "Background project test lacks active chat")
  const projectId = (await readCatalog("smith:projects")).find(p => p.name === "手册").id
  const nav = frame.contentWindow.navigator
  let copied
  Object.defineProperty(nav, "clipboard", { configurable: true, value: { writeText: async text => { copied = text } } })
  try {
    frame.style.width = "390px"
    await click("打开导航")
    const mobileRow = await until(() => button("手册"), "Missing project in mobile navigation")
    mobileRow.dispatchEvent(new frame.contentWindow.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: 195, clientY: 300 }))
    const popup = await until(() => elements(".chat-actions-popup")[0], "Long press failed to open project actions")
    mobileRow.dispatchEvent(new frame.contentWindow.PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }))
    const rect = popup.getBoundingClientRect()
    expect(rect.left >= 0 && rect.right <= 390 && rect.bottom <= frame.contentWindow.innerHeight, "Clipped mobile project menu")
    await click("复制项目 ID")
    await until(() => !elements("dialog[open]").length, "Copy did not dismiss menu")
    expect(copied === projectId && sessionId() === sharedSession, "Copy targeted the wrong project or changed conversations")
  } finally { delete nav.clipboard; frame.style.width = "" }
  await until(() => !button("打开导航") && button("手册"), "Desktop sidebar did not return")
  // Move a background chat without changing the selected conversation or copying its history.
  for (const target of ["手册", "独立对话"]) {
    await openMenu("independent browser chat")
    await click("移动到项目")
    const chooser = await until(() => elements("dialog select")[0], "Missing project choices")
    select(chooser, [...chooser.options].find(option => option.text === target).value)
    await click("确认移动")
    await until(() => !elements("dialog[open]").length &&
      Boolean(button("independent browser chat")?.closest(".project-group")) === (target === "手册"), "Sidebar group did not follow membership")
  }
  // Restore the state of a project that already references the private workspace.
  await editCatalog("smith:projects", rows => [...rows, { id: "archived-shared", name: "旧项目", archived: true, version: 1,
    workspaces: [{ id: "archive-main", workspaceId: secondRoot, label: "目录", mode: "read-write", attachedAt: 1, writeGrantedAt: 1 }] }])
  await click("private chat two")
  await deleteCurrent()
  const shared = await parent.getDirectoryHandle(secondRoot).catch(err => { throw new Error("Archived link lost directory: " + err) })
  expect(await (await (await shared.getFileHandle("keep.md")).getFile()).text() === "second workspace",
    "Deleting a private session removed files referenced by an archived project")
  await openMenu("手册")
  await click("在项目中新建对话")
  await until(() => elements(".workspace-label")[0]?.textContent === "手册", "New chat was outside project")
  await send("write fixture")
  await click("批准执行")
  await until(() => contains("File saved.") && !button("停止生成"), "Project chat failed to write its primary root")
  const writer = sessionId()
  await click("在手册中新建对话")
  await send("read fixture")
  await until(() => contains("Read back: Hello from Smith") && !button("停止生成"), "A second project chat did not share the file")
  expect(sessionId() !== writer && !contains("File saved."), "Two project chats shared a transcript")

  const reading = sessionId()
  await openMenu("write fixture")
  await click("置顶对话")
  await until(() => button("write fixture")?.querySelector(".pin-mark") && !elements("dialog[open]").length, "Chat pin failed")
  expect(sessionId() === reading && elements(".project-group li .nav-item")[0] === button("write fixture"), "Chat pin switched session or escaped project")
  await openMenu("write fixture")
  await click("取消置顶")
  await until(() => elements(".project-group li .nav-item")[0] === button("read fixture"), "Unpin lost activity order")
  expect(elements(".workspace-label")[0].textContent === "手册", "Project breadcrumb used a folder name")
  await openMenu("手册")
  await click("管理项目")
  await click("转为独立工作区")
  await click("确认转换")
  await until(() => elements(".project-root").length === 1, "Project conversion did not keep its link")
  await closeSettings()
  await click("工作区")
  await showAll()
  await until(() => elements(".wd-detail").some(el => el.textContent.includes("继承自 手册") &&
    el.textContent.includes("write fixture") && el.textContent.includes("read fixture")), "Inherited sessions were not listed by project")
  await until(() => !button("删除工作区") && contains("请先解除上方关联") && !button("确认删除"), "Primary workspace removal was misleading")
  await click("添加关联")
  const target = await until(() => elements('select[aria-label="关联对象"]')[0], "Missing link editor")
  const linkMode = elements('select[aria-label="关联权限"]')[0]
  const otherTarget = [...target.options].find(option => option.value && option.value !== "session:" + sharedSession)
  expect(otherTarget, "Missing second link candidate")
  select(target, otherTarget.value)
  select(linkMode, "read-write")
  select(target, "session:" + sharedSession)
  expect(linkMode.value === "read-only", "A write grant followed a change of target")
  await click("关联")
  await until(() => elements(".wd-detail li").some(el => el.textContent.includes("independent browser chat") && el.textContent.includes("直接关联")), "Direct session link was not listed")
  const permission = elements('select[aria-label="对话权限 ' + sharedSession + '"]')[0]
  select(permission, "read-write")
  await until(() => elements(".wd-detail li").some(el => el.textContent.includes("independent browser chat") && el.textContent.includes("直接关联 · 可读写")), "Direct workspace permission did not update")
  await click("解除直接关联")
  await until(() => !elements(".wd-detail li").some(el => el.textContent.includes("independent browser chat")), "Unlinked session remained")
  await click("返回对话")
  await openWorkspace()
  await click("hello.txt")
  await until(() => editor()?.value === "Hello from Smith", "Original project file was unreadable")
  const observer = frame.contentWindow.open("/smith-web/", "_blank")
  expect(observer, "Could not open another view of the workspace")
  try {
    const otherEditor = () => observer.document.querySelector("#workspace-preview .sw-file-editor textarea")
    const otherButton = label => [...observer.document.querySelectorAll("button")]
      .find(el => el.getClientRects().length && !el.disabled && (el.getAttribute("aria-label") || el.innerText).trim() === label)
    const otherChat = await until(() => otherButton("write fixture"), "The peer could not select another project chat")
    otherChat.click()
    const otherFile = await until(() => otherButton("hello.txt"), "The peer could not see its project file")
    otherFile.click()
    await until(() => otherEditor()?.value === "Hello from Smith", "The peer did not open the original contents")
    await send("edit project fixture")
    await until(() => button("批准执行") && contains("the team"), "A scoped file edit was missing its approval preview")
    expect(otherEditor().value === "Hello from Smith", "A preview changed the shared file")
    await click("批准执行")
    await until(() => otherEditor()?.value === "Hello from the team" && editor()?.value === "Hello from the team" && !button("停止生成"),
      "An approved tool edit did not refresh both project chats")
    const textarea = otherEditor()
    Object.getOwnPropertyDescriptor(observer.HTMLTextAreaElement.prototype, "value").set.call(textarea, "Peer draft")
    textarea.dispatchEvent(new observer.Event("input", { bubbles: true }))
    setValue(editor(), "Manual update")
    await click("保存文件")
    await until(() => otherEditor()?.value === "Peer draft" && observer.document.querySelector(".sw-file-editor button[type=submit]")?.disabled,
      "A manual write in another tab overwrote a dirty draft or failed to signal a conflict")
  } finally { observer.close() }

  // The runner retains the directory handle while the app reloads and restores its pending operation.
  const storage = await navigator.storage.getDirectory()
  const folder = await storage.getDirectoryHandle("reference", { create: true })
  const file = await folder.getFileHandle("hello.txt", { create: true })
  const stream = await file.createWritable()
  await stream.write("reference copy")
  await stream.close()
  frame.contentWindow.showDirectoryPicker = async ({ mode }) => {
    expect(mode === "readwrite", "Picker mode did not match the requested root policy")
    return folder
  }
  await openMenu("手册")
  await click("管理项目")
  select(await until(() => elements('.project-attach select[aria-label="新增目录权限"]')[0], "Missing attached root mode"), "read-write")
  await click("添加本地目录")
  await until(() => elements(".project-root").length === 2 && button("归档项目"), "Native root was not attached")
  await closeSettings()
  await openWorkspace()
  await click("工作区")
  const attachedRow = await until(() => elements(".wd-row").find(el => el.textContent.includes("reference")), "Attached directory missing from management")
  attachedRow.click()
  await until(() => attachedRow.getAttribute("aria-expanded") === "true", "Attached directory not selected")
  await click("解除关联")
  await until(() => elements(".wd-references")[0]?.textContent.includes("暂无项目关联"), "Project attachment could not be removed from management")
  await click("返回对话")
  await openMenu("手册")
  await click("管理项目")
  const existing = await until(() => elements(".project-attach .sw-field select")[0], "Missing independent directories")
  select(existing, [...existing.options].find(option => option.text === "reference").value)
  const grant = await until(() => elements('.project-attach select[aria-label="新增目录权限"]')[0], "Missing root permissions")
  expect(grant.value === "read-only", "Re-linking a saved folder implicitly granted write access")
  select(grant, "read-write")
  await click("关联到项目")
  await until(() => elements(".project-root").length === 2, "Could not attach the retained directory again")
  await closeSettings()
  await openWorkspace()
  const selector = await until(() => rootSelect()?.options.length === 2 && rootSelect(), "File panel did not enumerate both roots")
  const header = selector.closest("#workspace-files header")
  const titleBounds = header.querySelector("h2").getBoundingClientRect()
  const controlBounds = selector.getBoundingClientRect()
  expect(controlBounds.left >= titleBounds.right && controlBounds.width >= 60 &&
    Math.abs(controlBounds.top + controlBounds.height / 2 - titleBounds.top - titleBounds.height / 2) < 2,
    "Project directory selector was not alongside the file tree title")
  const other = [...selector.options].find(item => item.text.includes("reference")).value
  select(selector, other)
  await until(() => rootSelect()?.value === other && button("hello.txt"), "File panel did not switch roots")
  await click("hello.txt")
  await until(() => editor()?.value === "reference copy", "Same-name file resolved in the wrong root")
  await send("project guarded write " + other)
  await until(() => button("批准执行") && contains("pending.txt"), "Missing attached-root write approval")
  await openMenu("手册")
  await click("管理项目")
  select(await until(() => elements(".project-root select")[1], "Missing attached root settings"), "read-only")
  await click("保存目录设置")
  await until(() => !button("保存目录设置") && button("归档项目"), "Root policy change was not committed")
  await closeSettings()
  await reload()
  await until(() => button("批准执行") && rootSelect()?.options.length === 2, "Refresh lost the pending project approval or roots")
  select(rootSelect(), other)
  await until(() => rootSelect()?.value === other && !button("添加文件或目录") && !button("编辑") && button("hello.txt"),
    "Read-only root exposed mutating editor actions")
  await click("批准执行")
  await until(() => contains("Project policy denied the stale approval.") && !button("停止生成"),
    "A restored approval ignored the latest root permission")
  const pendingExists = await folder.getFileHandle("pending.txt").then(() => true, err => {
    if (err.name === "NotFoundError") return false
    throw err
  })
  expect(!pendingExists, "A revoked write reached the local filesystem")
  await openMenu("手册")
  await click("管理项目")
  await click("归档项目")
  await click("确认归档")
  await until(() => contains("项目已归档") && !elements("dialog[open]").length, "Archived project history disappeared")
  expect(contains("Project policy denied the stale approval."), "Archiving discarded the active transcript")
  expect(elements('textarea[aria-label="消息"]')[0]?.disabled, "An archived project still accepted new messages")
  await click("工作区")
  await showAll()
  const archivedWorkspace = await until(() => elements(".wd-row").find(row => row.textContent.includes("手册文件") && row.textContent.includes("2 对话")), "Missing archived project workspace")
  if (archivedWorkspace.getAttribute("aria-expanded") !== "true") archivedWorkspace.click()
  await until(() => archivedWorkspace.getAttribute("aria-expanded") === "true", "Archived workspace was not selected")
  await until(() => !button("删除工作区") && contains("请先解除上方关联") && !button("确认删除"), "Archived project incorrectly offered removal")
  await click("返回对话")
  frame.contentWindow.showDirectoryPicker = async () => folder
  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing native project name"), "本地主目录")
  await click("创建项目")
  await until(() => button("本地主目录") && !elements("dialog[open]").length, "Native primary project was not created")
  const examples = () => elements(".starter strong").map(el => el.textContent)
  await until(() => examples().includes("创建文件"), "Missing write example for a writable project")
  await openMenu("本地主目录")
  await click("管理项目")
  const nativeMode = await until(() => elements('.project-attach select[aria-label="新增目录权限"]')[0], "Missing native mode")
  expect(nativeMode.value === "read-only", "New project link should start read-only")
  await click("添加本地目录")
  const primary = await until(() => elements('select[aria-label="默认工作区"]')[0], "Missing default choice")
  expect(primary.selectedOptions[0].text === "自带工作区", "Native directory took over the default")
  select(primary, [...primary.options].find(option => option.text === "reference").value)
  await until(() => !primary.matches(":disabled") && primary.selectedOptions[0].text === "reference", "Default was not saved")
  await closeSettings()
  await until(() => examples().includes("起草大纲") && !examples().includes("创建文件"),
    "Write example used another writable mount instead of respecting the read-only default")
  await openWorkspace()
  await until(() => rootSelect()?.selectedOptions[0]?.text.includes("reference · 默认目录") && button("hello.txt"),
    "A project with a native primary used a different filesystem")
  await click("hello.txt")
  await until(() => editor()?.value === "reference copy", "Archiving removed the original native file")
  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing empty project form"), "纯聊天项目")
  expect(!elements(".project-form select").length, "Project creation still requires a storage choice")
  const beforeProject = await workspaceIds()
  await click("创建项目")
  await until(() => button("纯聊天项目") && !elements("dialog[open]").length && !button("管理当前对话"), "Empty project creation did not finish")
  await openMenu("纯聊天项目")
  await click("置顶项目")
  await until(() => elements(".project-row .nav-item")[0] === button("纯聊天项目") && !elements("dialog[open]").length, "Project was not pinned")
  await reload()
  await until(() => button("纯聊天项目")?.querySelector(".pin-mark") && elements(".project-row .nav-item")[0] === button("纯聊天项目"), "Project pin lost on reload")
  await openWorkspace()
  const root = (await workspaceIds()).find(key => !beforeProject.includes(key))
  expect(root && (await folderNames()).includes(root), "No project workspace")
  await textReply("project lifecycle fixture")
  expect((await workspaceIds()).length === beforeProject.length + 1, "Inherited project chat duplicated storage")
  await openMenu("纯聊天项目")
  await click("管理项目")
  const off = await until(() => elements('input[aria-label="项目自带工作区"]')[0], "Missing project switch")
  off.click()
  await until(() => !off.checked && !off.matches(":disabled"), "Cannot turn off project storage")
  await closeSettings()
  await until(() => button("添加浏览器工作区"), "Disabled project directory still visible")
  expect(!elements("#workspace-files").length, "Empty project silently created a workspace")
  await click("对话工作区")
  const switchWorkspace = async () => {
    const toggle = await until(() => elements('input[aria-label="自带工作区"]')[0], "Missing chat storage switch")
    toggle.click()
    await until(() => !elements("dialog[open]").length, "Could not toggle chat storage")
  }
  const beforeChat = await workspaceIds()
  const beforeChatFolders = await folderNames()
  frame.contentWindow.IDBObjectStore.prototype.put = function(value, key) {
    if (key === "smith:session-directory") throw new frame.contentWindow.DOMException("Injected chat link failure", "QuotaExceededError")
    return put.call(this, value, key)
  }
  try {
    const toggle = await until(() => elements('input[aria-label="自带工作区"]')[0], "Missing switch")
    toggle.click()
    await until(() => contains("Injected chat link failure"), "Chat link failure was not reported")
    expect(JSON.stringify(await workspaceIds()) === JSON.stringify(beforeChat), "Chat link failure left an orphan record")
    expect(JSON.stringify(await folderNames()) === JSON.stringify(beforeChatFolders), "Chat link failure left files")
  } finally { frame.contentWindow.IDBObjectStore.prototype.put = put }
  await switchWorkspace()
  const createdChatRoots = await workspaceIds()
  expect(createdChatRoots.length === beforeChat.length + 1, "Chat did not create one workspace")
  await until(() => button("收起工作区"), "Project chat could not add storage after creation")
  await click("对话工作区")
  await until(() => elements(".mount-access").length, "Missing permission on a single private directory")
  expect(!elements(".chat-workspaces option").some(option => option.textContent.includes("自动选择")), "Single directory duplicated the automatic option")
  await switchWorkspace()
  await until(() => button("添加浏览器工作区"), "Disabled storage was still visible")
  await click("添加浏览器工作区")
  await until(() => button("收起工作区"), "Could not re-enable chat storage")
  expect(JSON.stringify(await workspaceIds()) === JSON.stringify(createdChatRoots), "Re-enabling duplicated storage")
  await click("管理当前对话")
  await click("归档对话")
  await until(() => contains("对话已归档") && button("恢复对话"), "Archived chat did not become read-only")
  await click("归档")
  await until(() => contains("已归档对话 · 1"), "Missing archive entry")
  await click("恢复对话")
  await until(() => !elements(".archive-page").length && button("纯聊天项目") && button("管理当前对话") && !contains("对话已归档"), "Chat was not restored")
  await openMenu("纯聊天项目")
  await click("归档项目")
  await until(() => button("确认归档") && frame.contentDocument.activeElement === button("取消"), "Quick archive did not confirm")
  await click("取消")
  await until(() => button("纯聊天项目") && !elements("dialog[open]").length, "Cancel archived the project")
  await openMenu("纯聊天项目")
  await click("归档项目")
  await click("确认归档")
  await until(() => !elements("dialog[open]").length && contains("项目已归档"), "Empty project did not archive")
  await click("归档")
  const archivedItem = await until(() => elements(".archive-page article").find(el => el.textContent.includes("纯聊天项目")), "Archived project absent")
  await openMenu("纯聊天项目")
  await until(() => button("恢复项目") && !button("在项目中新建对话"), "Archived project menu allowed editing")
  await click("恢复项目")
  await until(() => !elements("dialog[open]").length && button("纯聊天项目") && !archivedItem.isConnected && !contains("项目已归档"), "Archived project could not be restored")
  await click("返回对话")
  await until(() => button("管理当前对话"), "Did not return to the restored project")
  expect(button("纯聊天项目").querySelector(".pin-mark"), "Restoring lost the project pin")
  await openMenu("纯聊天项目")
  await click("取消置顶")
  await until(() => !button("纯聊天项目")?.querySelector(".pin-mark") && !elements("dialog[open]").length, "Project unpin failed")
  await openMenu("纯聊天项目")
  await click("管理项目")
  const doomed = sessionId()
  const doomedProject = (await readCatalog("smith:session-directory")).find(row => row.id === doomed).projectId
  const projectSwitch = await until(() => elements('input[aria-label="项目自带工作区"]')[0], "Missing project switch")
  projectSwitch.click()
  await until(() => projectSwitch.checked && !projectSwitch.matches(":disabled"), "Project directory not enabled")
  expect(root && (await folderNames()).includes(root), "Missing private project directory")
  await click("删除项目")
  await until(() => button("确认删除项目") && contains("全部 1 个对话") && contains("所有文件也将被删除"), "Missing deletion scope")
  expect(frame.contentDocument.activeElement === button("取消"), "Settings deletion did not focus cancel")
  await click("取消")
  expect((await readCatalog("smith:session-directory")).some(row => row.id === doomed) && (await folderNames()).includes(root), "Cancel destroyed project contents")
  expect(!elements(".nav-more").length, "Redundant menu button")
  await openMenu("纯聊天项目")
  await click("删除项目")
  await until(() => button("确认删除项目") && frame.contentDocument.activeElement === button("取消"), "Menu deletion did not focus cancel")
  await click("确认删除项目")
  await until(() => !button("纯聊天项目") && !elements("dialog[open]").length, "Project was not deleted")
  expect(!(await readCatalog("smith:session-directory")).some(row => row.id === doomed), "Project session survived")
  expect(!(await folderNames()).includes(root) && JSON.stringify(await workspaceIds()) === JSON.stringify(beforeProject), "Incorrect workspace cleanup")
  // A tab restored after another tab deleted its draft project must be usable.
  frame.contentWindow.sessionStorage.setItem("smith-web-draft-project-v2", doomedProject)
  await reload()
  await until(() => button("对话工作区") && !frame.contentWindow.sessionStorage.getItem("smith-web-draft-project-v2"),
    "Draft stayed locked to a deleted project")
  expect(!elements('textarea[aria-label="消息"]')[0].disabled, "Deleted project blocked independent drafts")
  await click("新对话")
  if (elements("#workspace-files").length) await click("收起工作区")
}

async function editCatalog(key, change) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite")
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error ?? new Error("Could not seed " + key))
      const kv = tx.objectStore("kv"), read = kv.get(key)
      read.onsuccess = () => kv.put(change(read.result), key)
    })
  } finally { db.close() }
}

async function readCatalog(key) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction("kv").objectStore("kv").get(key)
      get.onsuccess = () => { db.close(); resolve(get.result) }
      get.onerror = () => { db.close(); reject(get.error) }
    }
  })
}
