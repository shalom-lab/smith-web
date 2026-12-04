// Model traffic goes to the local fixture server. The UI, file handles and persisted approvals are real.
export async function verifyProjects({ frame, elements, button, click, openWorkspace, setValue, send, reload, contains, expect, until }) {
  const sessionId = () => frame.contentWindow.sessionStorage.getItem("smith-web-selected-session")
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
  async function createFile(path, text) {
    await click("新建文件")
    setValue(elements(".sw-file-editor input")[0], path)
    setValue(editor(), text)
    await click("保存文件")
    await until(() => button(path) && elements(".sw-file-editor input")[0]?.disabled, "File was not saved: " + path)
  }
  async function textReply(prompt) {
    await send(prompt)
    await until(() => contains(" / " + prompt) && !button("停止生成"), "Missing fixture response: " + prompt)
  }

  // These old records predate optional project and workspace IDs. Reopen them after a full reload.
  await textReply("legacy browser chat")
  const legacySession = sessionId()
  await seedLegacyWorkspace(legacySession)
  await reload()
  await openWorkspace()
  await until(() => contains("工作区里还没有文件"), "Unbound chat did not open a fresh private workspace")
  await createFile("replacement.md", "saved in OPFS")
  await reload()
  await openWorkspace()
  await click("replacement.md")
  await click("查看源码")
  await until(() => editor()?.value === "saved in OPFS", "Reopened chat lost its OPFS files")
  await click("新建独立对话")
  await until(() => !button("管理当前对话") && contains("工作区里还没有文件"), "Fresh independent chat inherited legacy files")
  await createFile("private.md", "first chat only")
  const peer = frame.contentWindow.open("/smith-web/", "_blank")
  expect(peer, "Unable to duplicate the draft tab")
  try {
    await until(() => peer.document.querySelector("#workspace-files .sw-file-list")?.textContent.includes("工作区里还没有文件"),
      "A second live tab inherited unclaimed scratch files")
  } finally { peer.close() }
  await reload()
  await until(() => !button("管理当前对话") && button("private.md"), "Reload failed to restore the original draft workspace")
  const scratchId = () => frame.contentWindow.sessionStorage.getItem("smith-web-new-chat-workspace")
  const firstRoot = scratchId()
  await textReply("private chat one")
  const privateId = sessionId()
  await click("新建独立对话")
  await until(() => contains("工作区里还没有文件") && !button("private.md"), "Independent chats shared a scratch directory")
  const secondRoot = scratchId()
  await createFile("keep.md", "second workspace")
  await textReply("private chat two")
  expect(sessionId() !== privateId, "Independent chat reused its predecessor's session")
  await click("private chat one")
  await click("private.md")
  await click("查看源码")
  await until(() => editor()?.value === "first chat only", "First chat lost its own draft workspace")
  async function deleteCurrent() {
    await click("管理当前对话")
    await click("删除对话")
    await click("确认删除")
    await until(() => !button("管理当前对话"), "Chat deletion did not complete")
  }
  await deleteCurrent()
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle("smith-web-workspaces")
  const gone = await parent.getDirectoryHandle(firstRoot).then(() => false, error => {
    if (error.name === "NotFoundError") return true
    throw error
  })
  expect(!gone, "Deleting the conversation removed its OPFS workspace")
  await click("工作区管理")
  const record = id => elements(".wd-list [data-workspace-id]").find(el => el.dataset.workspaceId === id)
  await until(() => record(secondRoot), "Workspace list did not load")
  expect(frame.contentWindow.location.hash === "#workspaces" && !button("管理当前对话"), "Management is not an independent page")
  frame.style.width = "390px"
  await until(() => button("打开导航"), "Mobile management layout did not activate")
  const list = elements(".wd-page")[0]
  expect(list.scrollWidth <= list.clientWidth + 1, "Workspace list overflows on mobile")
  frame.style.width = ""
  expect(record(firstRoot), "Deleting a conversation removed the workspace record")
  await click("新建工作区")
  setValue(elements('input[aria-label="工作区名称"]')[0], "临时草稿")
  await click("创建")
  const fresh = await until(() => elements('.wd-row[aria-expanded="true"]').find(el => el.textContent.includes("临时草稿")), "New workspace missing")
  const tempId = fresh.parentElement.dataset.workspaceId
  const temp = await parent.getDirectoryHandle(tempId)
  await temp.getFileHandle("example.txt", { create: true })
  await click("删除工作区")
  await click("确认删除")
  await until(() => !record(tempId), "Deleted workspace remained in list")
  expect(await parent.getDirectoryHandle(tempId).then(() => false, err => err.name === "NotFoundError"), "OPFS files remained after deletion")
  await click("返回对话")
  // Restore an older session that already points at the owner's workspace.
  const sharedRoot = scratchId()
  await createFile("retained.md", "used by another session")
  await textReply("private owner of shared files")
  await editCatalog("smith:session-directory", rows =>
    rows.map(row => row.id === legacySession ? { ...row, workspaces: [{ id: "shared-notes", workspaceId: sharedRoot, label: "笔记", mode: "read-write" }] } : row))
  await deleteCurrent()
  await reload()
  await click("legacy browser chat")
  await openWorkspace()
  await click("retained.md")
  await click("查看源码")
  await until(() => editor()?.value === "used by another session", "Deleting the owner broke a second session's existing binding")
  await click("收起工作区")

  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing project name"), "手册")
  await click("创建项目")
  await until(() => button("手册") && !elements("dialog[open]").length, "Project was not created")
  // Move a background chat without changing the selected conversation or copying its history.
  for (const target of ["手册", "独立对话"]) {
    await openMenu("legacy browser chat")
    await click("移动到项目")
    const chooser = await until(() => elements("dialog select")[0], "Missing project choices")
    select(chooser, [...chooser.options].find(option => option.text === target).value)
    await click("确认移动")
    await until(() => !elements("dialog[open]").length &&
      Boolean(button("legacy browser chat")?.closest(".project-group")) === (target === "手册"), "Sidebar group did not follow membership")
  }
  // Restore the state of a project that already references the private workspace.
  await editCatalog("smith:projects", rows => [...rows, { id: "archived-shared", name: "旧项目", archived: true, version: 1,
    workspaces: [{ id: "archive-main", workspaceId: secondRoot, label: "目录", mode: "read-write", attachedAt: 1, writeGrantedAt: 1 }] }])
  await click("private chat two")
  await deleteCurrent()
  const shared = await parent.getDirectoryHandle(secondRoot)
  expect(await (await (await shared.getFileHandle("keep.md")).getFile()).text() === "second workspace",
    "Deleting a private session removed files referenced by an archived project")
  await click("手册")
  await send("write fixture")
  await click("批准执行")
  await until(() => contains("File saved.") && !button("停止生成"), "Project chat failed to write its primary root")
  const writer = sessionId()
  await click("新对话")
  await send("read fixture")
  await until(() => contains("Read back: Hello from Smith") && !button("停止生成"), "A second project chat did not share the file")
  expect(sessionId() !== writer && !contains("File saved."), "Two project chats shared a transcript")

  expect(elements(".workspace-label")[0].textContent === "手册", "Project breadcrumb used a folder name")
  await click("工作区管理")
  await until(() => elements(".wd-detail").some(el => el.textContent.includes("继承自 手册") &&
    el.textContent.includes("write fixture") && el.textContent.includes("read fixture")), "Inherited sessions were not listed by project")
  await click("添加关联")
  const target = await until(() => elements('select[aria-label="关联对象"]')[0], "Missing link editor")
  select(target, "session:" + legacySession)
  await click("关联")
  await until(() => elements(".wd-detail li").some(el => el.textContent.includes("legacy browser chat") && el.textContent.includes("直接关联")), "Direct session link was not listed")
  await click("解除直接关联")
  await until(() => !elements(".wd-detail li").some(el => el.textContent.includes("legacy browser chat")), "Unlinked session remained")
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
  select(await until(() => elements(".project-attach select")[0], "Missing attached root mode"), "read-write")
  await click("添加本地目录")
  await until(() => elements(".project-root").length === 2 && button("归档项目"), "Native root was not attached")
  await closeSettings()
  await openWorkspace()
  const selector = await until(() => rootSelect()?.options.length === 2 && rootSelect(), "File panel did not enumerate both roots")
  const other = [...selector.options].find(item => item.text.includes("reference")).value
  select(selector, other)
  await until(() => rootSelect()?.value === other && button("hello.txt"), "File panel did not switch roots")
  await click("hello.txt")
  await until(() => editor()?.value === "reference copy", "Same-name file resolved in the wrong root")
  await send("project guarded write " + other)
  await until(() => button("批准执行") && contains("pending.txt"), "Missing attached-root write approval")
  await openMenu("手册")
  await click("管理项目")
  select(await until(() => elements(".project-root select")[0], "Missing attached root settings"), "read-only")
  await click("保存目录设置")
  await until(() => !button("保存目录设置") && button("归档项目"), "Root policy change was not committed")
  await closeSettings()
  await reload()
  await until(() => button("批准执行") && rootSelect()?.options.length === 2, "Refresh lost the pending project approval or roots")
  select(rootSelect(), other)
  await until(() => rootSelect()?.value === other && !button("新建文件") && !button("导入文本") && button("hello.txt"),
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
  frame.contentWindow.showDirectoryPicker = async () => folder
  await click("新建项目")
  setValue(await until(() => elements(".project-form input")[0], "Missing native project name"), "本地主目录")
  select(elements(".project-form select")[0], "directory")
  await click("选择文件夹并创建")
  await until(() => button("本地主目录") && !elements("dialog[open]").length, "Native primary project was not created")
  await openWorkspace()
  await until(() => rootSelect()?.selectedOptions[0]?.text.includes("reference · 主目录") && button("hello.txt"),
    "A project with a native primary used a different filesystem")
  await click("hello.txt")
  await until(() => editor()?.value === "reference copy", "Archiving removed the original native file")
  await click("新建独立对话")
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

async function seedLegacyWorkspace(id) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite")
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error ?? new Error("Legacy fixture migration failed"))
      const store = tx.objectStore("kv")
      const key = "smith:session-directory"
      const read = store.get(key)
      read.onsuccess = () => {
        const rows = read.result
        const row = rows.find(item => item.id === id)
        if (!row) { tx.abort(); return }
        row.workspaceId = row.workspaces[0].workspaceId
        delete row.workspaces
        delete row.privateWorkspace
        store.put(rows, key)
        store.put({ revision: "legacy-version", text: "shared legacy content" },
          JSON.stringify(["smith:workspace-file:v1", "browser-workspace", "legacy.md"]))
      }
    })
  } finally { db.close() }
}
