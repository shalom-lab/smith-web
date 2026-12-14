export async function verifySidebar({ frame, doc, button, click, reload, expect, until }) {
  function checkFooter() {
    const items = [...doc().querySelectorAll(".sidebar-foot > button")]
    expect(items.map(item => item.textContent).join("/") === "归档/工作区/设置", "Unexpected sidebar footer labels")
    const first = items[0].getBoundingClientRect()
    expect(first.width > 0 && items.every(item => {
      const rect = item.getBoundingClientRect()
      const icon = item.querySelector("svg").getBoundingClientRect()
      return rect.top === first.top && Math.abs(rect.width - first.width) < 1 &&
        Math.abs(icon.left + icon.width / 2 - rect.left - rect.width / 2) < 1
    }), "Sidebar footer must have three equal columns with centered icons")
  }
  checkFooter()
  const toggle = button("收起左侧栏")
  const navigation = doc().getElementById(toggle.getAttribute("aria-controls"))
  expect(navigation?.getBoundingClientRect().width > 0 && toggle.getAttribute("aria-expanded") === "true",
    "Desktop navigation did not start expanded")
  const files = await until(() => button("收起工作区"), "Wide screens did not start with the workspace open")
  expect(files.closest("main > header") && files.getAttribute("aria-controls") === "workspace-files" &&
    files.getAttribute("aria-expanded") === "true" && doc().querySelector("aside#workspace-files"),
    "The header control is not connected to a docked workspace")
  expect(!navigation.innerText.includes("工作区文件") &&
    !doc().querySelector('.composer [aria-controls="workspace-files"],.composer [aria-label="打开工作区文件"]'),
    "The legacy file entry is still visible in the sidebar or composer")
  const initialWidth = doc().querySelector("main").getBoundingClientRect().width
  await click("收起左侧栏")
  await until(() => doc().querySelector("main").getBoundingClientRect().width > initialWidth + 120,
    "The collapsed navigation still occupied the conversation width")
  await reload()
  await until(() => button("展开左侧栏")?.getAttribute("aria-expanded") === "false", "Reload lost the collapsed sidebar")
  await until(() => doc().querySelector("aside#workspace-files")?.getBoundingClientRect().width > 100, "Workspace did not finish opening")
  const conversationWidth = doc().querySelector("main").getBoundingClientRect().width
  await click("收起工作区")
  await until(() => doc().querySelector("main").getBoundingClientRect().width > conversationWidth + 100 &&
    !doc().getElementById("workspace-files")?.getClientRects().length && button("展开左侧栏"),
    "Closing the right sidebar failed to release its column independently of the navigation")
  await reload()
  await until(() => button("展开工作区")?.getAttribute("aria-expanded") === "false", "Reload lost the collapsed workspace")
  frame.style.width = "390px"
  await click("打开导航")
  await until(() => button("打开导航")?.getAttribute("aria-expanded") === "true", "Phone drawer did not open")
  checkFooter()
  await click("收起导航")
  await until(() => button("打开导航")?.getAttribute("aria-expanded") === "false", "Phone drawer did not close")
  await click("展开工作区")
  await until(() => doc().querySelector("dialog:modal#workspace-files"), "The mobile workspace did not open as a dialog")
  await click("关闭面板")
  await until(() => doc().activeElement === button("展开工作区"), "Dismissing the drawer did not restore focus to its trigger")
  await click("展开工作区")
  frame.style.width = ""
  await until(() => button("展开工作区")?.getAttribute("aria-expanded") === "false" && !doc().querySelector("dialog:modal"),
    "Opening the mobile drawer changed the desktop workspace preference")
  await click("展开左侧栏")
  await until(() => button("设置") && button("收起左侧栏"), "Desktop navigation could not be restored")
}

// Opened on the previously approved file. The Node runner also reads the actual
// files from this disposable browser's download directory to verify their exact bytes.
export async function verifyFiles({ createFile, fileAction, frame, doc, elements, setValue, click, button, reload, expect, until }) {
  const editor = () => elements(".sw-file-editor textarea")[0]
  expect(elements('.sw-renderer-toolbar button[aria-label="编辑"],.sw-renderer-toolbar button[aria-label="预览"]').length === 0 &&
    editor()?.value === "Hello from Smith", "Plain text should use a single editor mode")
  const path = "docs/旅行笔记.md"
  const saved = "保存于工作区的正文"
  const edited = "第一行，Smith。\n第二行 🧭\n"
  const tree = doc().querySelector("aside#workspace-files")
  const preview = elements(".sw-file-editor")[0].closest("aside#workspace-preview")
  expect(tree && preview && !tree.querySelector(".sw-file-editor") &&
    tree.getBoundingClientRect().left >= doc().querySelector("main").getBoundingClientRect().right - 1 &&
    preview.getBoundingClientRect().left >= tree.getBoundingClientRect().right - 1,
    "Desktop file preview and tree must occupy separate columns to the right of chat")
  const headers = [doc().querySelector("main > header"), tree.querySelector("header"), preview.querySelector("header")]
  const bounds = headers.map(header => header.getBoundingClientRect())
  expect(bounds.every(rect => Math.abs(rect.top - bounds[0].top) < 1 && Math.abs(rect.bottom - bounds[0].bottom) < 1),
    "Desktop header dividers do not align across chat, files and preview")
  expect(button("打开本地文件夹")?.closest("header") === headers[1] && !tree.querySelector(".sw-panel-body .sw-workspace-source"),
    "Workspace location controls must stay in the header above the tree")
  const heading = headers[1].querySelector("h2").getBoundingClientRect()
  const source = headers[1].querySelector(".sw-workspace-source").getBoundingClientRect()
  expect(source.left >= heading.right && Math.abs(source.top + source.height / 2 - heading.top - heading.height / 2) < 2 &&
    !headers[1].querySelector('.sw-panel-close,[aria-label="添加文件或目录"]'), "Workspace controls must occupy one header row")
  let separator = await until(() => elements('[role="separator"]').find(el => el.getAttribute("aria-label").includes("对话与文件树")), "Missing column separator")
  expect(separator.getBoundingClientRect().width <= 2, "The separator is visually too wide")
  await click("交换对话与文件树")
  await until(() => tree.getBoundingClientRect().left < doc().querySelector("main").getBoundingClientRect().left, "First top control did not swap its columns")
  await click("交换文件树与对话")
  await until(() => tree.getBoundingClientRect().left > doc().querySelector("main").getBoundingClientRect().left, "First swap could not be reversed")
  await click("交换文件树与文件预览")
  await until(() => preview.getBoundingClientRect().left < tree.getBoundingClientRect().left, "Second top control did not swap its columns")
  await click("交换文件预览与文件树")
  await until(() => preview.getBoundingClientRect().left > tree.getBoundingClientRect().left, "Second swap could not be reversed")
  separator = elements('[role="separator"]').find(el => el.getAttribute("aria-label").includes("对话与文件树"))
  const initialTreeWidth = tree.getBoundingClientRect().width
  separator.focus()
  separator.dispatchEvent(new frame.contentWindow.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true }))
  await until(() => tree.getBoundingClientRect().width < initialTreeWidth - 25, "Column resize did not redistribute width")
  const draggedWidth = tree.getBoundingClientRect().width
  const capture = separator.setPointerCapture
  separator.setPointerCapture = () => {}
  try {
    const pointer = (type, clientX) => separator.dispatchEvent(new frame.contentWindow.PointerEvent(type,
      { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX }))
    pointer("pointerdown", 700)
    pointer("pointermove", 670)
    await until(() => tree.getBoundingClientRect().width > draggedWidth + 20, "Dragging the separator did not change width")
    pointer("pointerup", 670)
  } finally { separator.setPointerCapture = capture }
  const layoutSaved = JSON.parse(frame.contentWindow.localStorage.getItem("smith-web-column-layout"))
  expect(layoutSaved.widths.chat > 10 && layoutSaved.widths.files > 10, "Column widths were not saved")
  const openLayout = async () => {
    await click(button("设置") ? "设置" : "打开设置")
    const link = await until(() => elements('.settings-nav a[href="#settings/layout"]')[0], "Missing layout settings category")
    link.click()
    await until(() => elements('input[aria-label="显示对话"]')[0], "Missing layout preferences")
    expect(!doc().querySelector("dialog:modal") && elements(".settings-page").length &&
      !button("调整分栏布局"), "Settings must occupy the main page without the old layout popup")
  }
  const togglePane = label => elements('input[aria-label="显示' + label + '"]')[0].click()
  await openLayout()
  togglePane("对话")
  await click("返回对话")
  await until(() => !doc().querySelector("main").getClientRects().length && tree.getClientRects().length, "Hiding the chat hid the file tree")
  await openLayout()
  togglePane("文件树")
  await click("返回对话")
  await until(() => !tree.getClientRects().length && preview.getClientRects().length, "Column visibility was coupled")
  await openLayout()
  expect(elements('input[aria-label="显示文件预览"]')[0].disabled, "The last visible column could be hidden")
  await click("收起左侧栏")
  await click("返回对话")
  await openLayout()
  await click("恢复默认布局")
  await click("返回对话")
  await until(() => tree.getClientRects().length && preview.getBoundingClientRect().left > tree.getBoundingClientRect().left &&
    doc().querySelector("main").getClientRects().length && editor()?.value === "Hello from Smith",
    "Restoring layout or returning from settings lost the open editor")
  await click("展开左侧栏")
  await click("关闭 hello.txt")
  expect(tree.getClientRects().length && !doc().querySelector("#workspace-preview"), "Closing preview hid the file tree")
  await createFile(path, saved)
  await until(() => button("docs")?.getAttribute("aria-expanded") === "true" &&
    button("旅行笔记.md")?.getAttribute("aria-pressed") === "true", "Saving a nested file left it hidden in the tree")
  const origin = await navigator.storage.getDirectory()
  const privateRoot = await origin.getDirectoryHandle("smith-web-workspaces")
  const copies = []
  for await (const dir of privateRoot.values()) {
    try {
      const docs = await dir.getDirectoryHandle("docs")
      const file = await docs.getFileHandle("旅行笔记.md")
      copies.push(await (await file.getFile()).text())
    } catch (error) { if (error.name !== "NotFoundError") throw error }
  }
  expect(copies.length === 1 && copies[0] === saved, "Private file was not written to its own OPFS workspace")
  const toolbar = elements(".sw-renderer-toolbar")[0]
  expect(toolbar && !toolbar.closest("header") && !preview.querySelector("header [aria-label=编辑]") &&
    elements('.sw-renderer-toolbar [aria-pressed=true]')[0]?.getAttribute("aria-label") === "编辑",
    "File mode controls must be inside the renderer")
  const modes = toolbar.querySelector(".sw-renderer-modes")
  expect(modes && toolbar.getBoundingClientRect().right - modes.getBoundingClientRect().right < 20 &&
    !toolbar.querySelector('[aria-label="在新窗口预览"]') && editor().parentElement === toolbar.parentElement &&
    editor().getBoundingClientRect().bottom > preview.getBoundingClientRect().bottom - 4,
    "Editor must fill the region below the toolbar with mode controls on the right")
  setValue(editor(), edited)
  await until(() => toolbar.querySelector('[aria-label="保存文件"]'), "Missing toolbar save action")
  // Capture the handles returned by real browser windows so the runner can inspect and close them.
  const hostWindow = frame.contentWindow
  const clipboard = hostWindow.navigator.clipboard
  const nativeWrite = clipboard.writeText
  let copiedText
  clipboard.writeText = async value => { copiedText = value }
  try {
    await click("复制文本")
    await until(() => copiedText === edited && button("复制文本")?.title === "已复制", "Copy did not include the current draft")
    await click("预览")
    await until(() => elements(".formatted").length, "Draft preview did not open")
    copiedText = undefined
    await click("复制文本")
    await until(() => copiedText === edited, "Preview copy did not use the same document text")
    await openLayout()
    togglePane("文件树")
    await click("返回对话")
    await until(() => !tree.getClientRects().length, "File tree did not hide before copying")
    clipboard.writeText = async () => { throw new hostWindow.DOMException("Denied", "NotAllowedError") }
    await click("复制文本")
    await until(() => doc().querySelector('#workspace-preview [role="alert"]')?.textContent.includes("复制失败"), "Clipboard denial was not explained in the active file")
    expect(!doc().querySelector('#workspace-files [role="alert"]')?.textContent.includes("复制失败"),
      "Copy failure was duplicated in the file tree")
    clipboard.writeText = async value => { copiedText = value }
    await click("复制文本")
    await until(() => !doc().querySelector('#workspace-preview [role="alert"]'), "Successful retry left a stale clipboard error")
    await openLayout()
    togglePane("文件树")
    await click("返回对话")
    await click("编辑")
    expect(editor()?.value === edited && button("保存文件"), "Copying or clipboard denial changed the draft")
  } finally { clipboard.writeText = nativeWrite }
  const nativeOpen = hostWindow.open
  const popups = []
  hostWindow.open = (...args) => {
    const popup = nativeOpen.apply(hostWindow, args)
    if (popup) popups.push(popup)
    return popup
  }
  try {
    await fileAction("在新窗口预览", path)
    await until(() => popups[0]?.document.querySelector(".formatted p")?.textContent.includes("第二行 🧭"), "Markdown preview lost the unsaved edit")
    await fileAction("在新窗口预览", "hello.txt")
    await until(() => popups[1]?.document.querySelector("main > pre")?.textContent === "Hello from Smith", "Tree preview did not read the other file")
    expect(popups.length === 2 && popups.every(popup => !popup.closed && popup.opener === null) && editor().value === edited,
      "Opening two independent previews replaced the editor or retained an opener")
    popups[1].close()
    expect(!popups[0].closed && popups[0].document.title.includes(path), "Closing one preview affected the other")
    hostWindow.open = () => null
    await fileAction("在新窗口预览", path)
    await until(() => doc().querySelector('#workspace-files [role="alert"]')?.textContent.includes("拦截") && editor().value === edited,
      "Blocked popup did not preserve the editor and explain the failure")
  } finally {
    hostWindow.open = nativeOpen
    for (const popup of popups) popup.close()
  }
  await click("收起工作区")
  await click("展开工作区")
  await until(() => editor()?.value === edited, "Collapsing the desktop workspace discarded a file edit")
  frame.style.width = "390px"
  await until(() => button("展开工作区")?.getAttribute("aria-expanded") === "false" && !doc().querySelector("dialog:modal"),
    "The desktop dock opened a modal over the conversation on a small screen")
  await click("展开工作区")
  await until(() => doc().querySelector("dialog:modal .sw-file-editor textarea")?.value === edited,
    "Opening the mobile workspace lost the desktop edit")
  expect(doc().documentElement.scrollWidth <= 390, "Mobile files drawer overflowed horizontally")
  await click("返回文件树")
  await until(() => doc().querySelector("dialog:modal#workspace-files") && !editor(), "Returning did not show the standalone tree")
  await click("旅行笔记.md")
  await until(() => editor()?.value === edited, "Returning from the tree discarded a mobile edit")
  frame.style.width = ""
  await until(() => !doc().querySelector("dialog:modal") && editor()?.value === edited,
    "Returning to the desktop lost the open editor")
  await click("下载文件")
  // Restoring the input to its saved text lets us leave without a confirmation dialog.
  // Reopening below checks that the download itself did not save the edited text.
  setValue(editor(), saved)
  await createFile("docs/空白.txt", "")
  await click("下载文件")
  await until(() => button("空白.txt") && !doc().querySelector("#workspace-files [role=alert]"), "Single-file download did not complete")
  await reload()
  await until(() => button("docs") && !doc().querySelector("dialog:modal"), "Reload did not restore the desktop files panel")
  await click("docs")
  await click("旅行笔记.md")
  await click("编辑")
  await until(() => editor()?.value === saved, "Downloading an edit overwrote the workspace file")
  const command = async (name, value) => {
    await fileAction(name, name === "新建目录" ? null : undefined)
    if (value !== undefined) setValue(await until(() => elements(".sw-entry-input input,form.sw-confirm input")[0], "Missing target input"), value)
    await click(name === "删除" ? "确认删除" : name === "新建目录" ? "确认创建" : "确定")
    await until(() => !elements("form.sw-confirm").length, "File operation failed: " + name)
  }
  await fileAction("新建文件", null)
  const create = await until(() => elements('input[aria-label="文件名称"]')[0], "Missing inline file creation")
  expect(create.closest("form").getBoundingClientRect().height <= 36, "New file expanded into a card")
  setValue(create, "hello.txt")
  await click("确认创建")
  await until(() => elements(".sw-entry-input [role=alert]").length, "Duplicate file did not report its error inline")
  await click("取消创建")
  expect(button("hello.txt"), "Cancelling duplicate creation removed the file")
  await click("旅行笔记.md")
  await command("复制")
  await until(() => button("旅行笔记 (1).md"), "Copy lost its extension")
  await command("新建目录", "archive")
  setValue(editor(), "未保存")
  await click("旅行笔记.md")
  await command("移动", "archive/notes.md")
  await until(() => button("notes.md") && editor()?.value === "未保存", "Move lost editor contents or tree path")
  await fileAction("重命名", "archive/notes.md")
  const renameField = () => elements('input[aria-label="新名称"]')[0]
  const rename = await until(renameField, "Missing inline rename")
  expect(rename.closest("form").getBoundingClientRect().height <= 36, "Rename expanded into a separate form card")
  expect(rename.closest("li") && rename.value.slice(rename.selectionStart, rename.selectionEnd) === "notes", "Rename did not select the file stem")
  setValue(rename, "cancelled.md")
  rename.dispatchEvent(new frame.contentWindow.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
  await until(() => !renameField() && button("notes.md"), "Escape did not cancel rename")
  await fileAction("重命名", "archive/notes.md")
  setValue(await until(renameField, "Missing rename input"), "renamed.md")
  await click("确认重命名")
  await until(() => !renameField() && button("renamed.md"), "Rename did not update the file tree")
  await click("保存文件")
  await click("预览")
  await until(() => elements(".sw-file-editor .formatted")[0]?.textContent === "未保存", "Rename lost the draft")
  await click("编辑")
  setValue(editor(), "discard on delete")
  await fileAction("删除", "archive/renamed.md")
  await click("确认删除")
  await until(() => elements('dialog.sw-modal [aria-label="未保存的文件"]')[0]?.textContent.includes("archive/renamed.md"),
    "Deleting a dirty file did not warn about its unsaved text")
  await click("确认放弃")
  await until(() => !button("renamed.md") && !elements("form.sw-file-operation").length, "Confirmed deletion did not finish removing the dirty file")
  await createFile("docs/page.html", "<h1>静态预览</h1><script>window.parent.postMessage('unsafe','*')</script>")
  await click("预览")
  await until(() => {
    const preview = elements('iframe[title="HTML 预览"]')[0]
    return preview?.getAttribute("sandbox") === "" && preview.srcdoc.includes("静态预览") && !preview.srcdoc.includes("<script>")
  }, "HTML preview was missing or active")
  let report
  const openReport = frame.contentWindow.open
  frame.contentWindow.open = (...args) => (report = openReport.apply(frame.contentWindow, args))
  try {
    await fileAction("在新窗口预览", "docs/page.html")
    await until(() => {
      const html = report?.document.querySelector('iframe[title="HTML 预览"]')
      return html?.getAttribute("sandbox") === "" && html.srcdoc.includes("静态预览") && !html.srcdoc.includes("<script>")
    }, "Detached HTML did not use the isolated preview")
  } finally { frame.contentWindow.open = openReport; report?.close() }
  await click("hello.txt")
  setValue(await until(editor, "Plain text editor did not open"), "keep this draft")
  await click("page.html")
  expect(elements('[role="tab"]').length === 2 && elements('iframe[title="HTML 预览"]').length, "Switching lost tabs or preview mode")
  const discardDialog = () => elements('dialog.sw-modal').find(el => el.querySelector('[aria-label="未保存的文件"]'))
  const discardAction = async label => {
    const control = await until(() => [...(discardDialog()?.querySelectorAll("button") ?? [])].find(el => el.textContent === label),
      "Missing discard action: " + label)
    control.click()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  await fileAction("关闭全部标签页", "docs/page.html", true)
  const warning = await until(discardDialog, "Missing in-app discard confirmation")
  expect(warning.textContent.includes("hello.txt"), "Discard confirmation omitted the dirty file")
  await until(() => warning.open && warning.contains(doc().activeElement) && doc().activeElement?.textContent === "取消",
    "Discard confirmation did not focus the safe action")
  await discardAction("取消")
  expect(!discardDialog() && elements('[role="tab"]').length === 2, "Cancelling bulk close discarded tabs")
  await click("关闭 hello.txt")
  const singleWarning = await until(discardDialog, "Dirty tab closed without confirmation")
  singleWarning.dispatchEvent(new hostWindow.Event("cancel", { cancelable: true }))
  await until(() => !discardDialog(), "Escape did not dismiss the discard confirmation")
  await click("hello.txt")
  expect(editor()?.value === "keep this draft", "Cancelling lost a dirty tab's contents")
  await click("放弃修改")
  await until(discardDialog, "Reverting did not request confirmation")
  await discardAction("取消")
  expect(editor()?.value === "keep this draft", "Cancelling revert discarded the draft")
  await click("放弃修改")
  await until(discardDialog, "Missing revert confirmation")
  await discardAction("确认放弃")
  await until(() => editor()?.value === "Hello from Smith" && !button("保存文件"), "Confirmed revert did not reload the saved text")
  setValue(editor(), "keep this draft")
  await fileAction("删除", "hello.txt")
  await click("确认删除")
  await until(discardDialog, "Deleting a dirty file skipped confirmation")
  await discardAction("取消")
  expect(button("hello.txt") && editor()?.value === "keep this draft", "Cancelling deletion removed the file or draft")
  await click("取消操作")
  await click("page.html")
  await fileAction("关闭其他标签页", "hello.txt", true)
  expect(!discardDialog() && editor()?.value === "keep this draft" && elements('[role="tab"]').length === 1,
    "Closing clean tabs prompted unnecessarily or used the active tab instead of the target")
  await click("page.html")
  await fileAction("关闭右侧标签页", "hello.txt", true)
  expect(!discardDialog() && elements('[role="tab"]').length === 1 && editor()?.value === "keep this draft", "Close right lost the first tab")
  await fileAction("关闭全部标签页", "hello.txt", true)
  await until(discardDialog, "Bulk close skipped dirty confirmation")
  await discardAction("确认放弃")
  await until(() => !doc().querySelector("#workspace-preview") && button("hello.txt") && !discardDialog(), "Confirmed close left tabs behind or affected the tree")

  const picker = doc().querySelector('input[aria-label="选择上传文件"]')
  picker.click = () => {}
  await fileAction("上传文件", "docs")
  const transfer = new hostWindow.DataTransfer()
  transfer.items.add(new hostWindow.File([new Uint8Array([0, 255, 19])], "upload-a.bin"))
  transfer.items.add(new hostWindow.File(["second upload"], "upload-b.txt"))
  picker.files = transfer.files
  picker.dispatchEvent(new hostWindow.Event("change", { bubbles: true }))
  const uploaded = await until(() => button("upload-a.bin") && button("upload-b.txt"), "Multiple uploads did not reach the selected folder")
  const modifier = (el, options) => el.dispatchEvent(new hostWindow.MouseEvent("click", { bubbles: true, ...options }))
  modifier(button("upload-a.bin"), { ctrlKey: true })
  modifier(uploaded, { shiftKey: true })
  expect(!doc().querySelector("#workspace-preview"), "Range selection opened a tab")
  const downloadClick = hostWindow.HTMLAnchorElement.prototype.click
  let zipStarted = false
  hostWindow.HTMLAnchorElement.prototype.click = function() {
    if (this.download.endsWith(".zip")) zipStarted = true
    return downloadClick.call(this)
  }
  try {
    await fileAction("下载 2 项", "docs/upload-a.bin")
    await until(() => {
      const error = doc().querySelector("#workspace-files [role=alert]")
      if (error) throw new Error(error.textContent)
      return zipStarted
    }, "ZIP export did not finish")
  } finally { hostWindow.HTMLAnchorElement.prototype.click = downloadClick }
  await fileAction("移动 2 项", "docs/upload-b.txt")
  setValue(elements("form.sw-confirm input")[0], "archive")
  await click("确定")
  await until(() => button("upload-b.txt")?.dataset.path === "archive/upload-b.txt", "Batch move lost the selection")
  await fileAction("删除 2 项", "archive/upload-a.bin")
  await click("确认删除")
  await until(() => !button("upload-b.txt") && !button("upload-a.bin"), "Batch delete left files behind")

}
