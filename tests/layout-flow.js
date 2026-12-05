export async function verifySidebar({ frame, doc, button, click, reload, expect, until }) {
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
  await until(() => button("连接设置") && button("收起左侧栏"), "Desktop navigation could not be restored")
}

// Opened on the previously approved file. The Node runner also reads the actual
// files from this disposable browser's download directory to verify their exact bytes.
export async function verifyFiles({ frame, doc, elements, setValue, click, button, reload, expect, until }) {
  const editor = () => elements(".sw-file-editor textarea")[0]
  const makeFile = async (path, text) => {
    await click("新建文件")
    setValue(elements(".sw-file-editor input")[0], path)
    if (text) setValue(editor(), text)
    await click("保存文件")
    await until(() => button("docs") && elements(".sw-file-editor input")[0].disabled, "File was not saved: " + path)
  }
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
  await click("关闭文件预览")
  expect(tree.getClientRects().length && !doc().querySelector("#workspace-preview"), "Closing preview hid the file tree")
  await makeFile(path, saved)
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
  setValue(editor(), edited)
  // Capture the handles returned by real browser windows so the runner can inspect and close them.
  const hostWindow = frame.contentWindow
  const nativeOpen = hostWindow.open
  const popups = []
  hostWindow.open = (...args) => {
    const popup = nativeOpen.apply(hostWindow, args)
    if (popup) popups.push(popup)
    return popup
  }
  try {
    await click("在新窗口预览")
    await until(() => popups[0]?.document.querySelector(".formatted p")?.textContent.includes("第二行 🧭"), "Markdown preview lost the unsaved edit")
    await click("在新窗口预览 hello.txt")
    await until(() => popups[1]?.document.querySelector("main > pre")?.textContent === "Hello from Smith", "Tree preview did not read the other file")
    expect(popups.length === 2 && popups.every(popup => !popup.closed && popup.opener === null) && editor().value === edited,
      "Opening two independent previews replaced the editor or retained an opener")
    popups[1].close()
    expect(!popups[0].closed && popups[0].document.title.includes(path), "Closing one preview affected the other")
    hostWindow.open = () => null
    await click("在新窗口预览")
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
  await click("下载到本机")
  // Restoring the input to its saved text lets us leave without a confirmation dialog.
  // Reopening below checks that the download itself did not save the edited text.
  setValue(editor(), saved)
  await makeFile("docs/空白.txt", "")
  await click("下载到本机")
  await reload()
  await until(() => button("docs") && !doc().querySelector("dialog:modal"), "Reload did not restore the desktop files panel")
  await click("docs")
  await click("旅行笔记.md")
  await click("查看源码")
  await until(() => editor()?.value === saved, "Downloading an edit overwrote the workspace file")
  const command = async (name, value) => {
    await click(name)
    if (value !== undefined) setValue(await until(() => elements("form.sw-confirm input")[0], "Missing target input"), value)
    await click(name === "删除" ? "确认删除" : "确定")
    await until(() => !elements("form.sw-confirm").length, "File operation failed: " + name)
  }
  await command("复制")
  await until(() => button("旅行笔记 (1).md"), "Copy lost its extension")
  await command("新建目录", "archive")
  setValue(editor(), "未保存")
  await command("移动", "archive/notes.md")
  await until(() => button("notes.md") && editor()?.value === "未保存", "Move lost editor contents or tree path")
  await command("重命名", "renamed.md")
  await click("保存文件")
  await click("renamed.md")
  await until(() => elements(".sw-file-editor .formatted")[0]?.textContent === "未保存", "Rename lost the draft")
  await command("删除")
  await until(() => !button("renamed.md"), "Deleted file remained in tree")
  await makeFile("docs/page.html", "<h1>静态预览</h1><script>window.parent.postMessage('unsafe','*')</script>")
  await click("page.html")
  await until(() => {
    const preview = elements('iframe[title="HTML 预览"]')[0]
    return preview?.getAttribute("sandbox") === "" && preview.srcdoc.includes("静态预览") && !preview.srcdoc.includes("<script>")
  }, "HTML preview was missing or active")
  let report
  const openReport = frame.contentWindow.open
  frame.contentWindow.open = (...args) => (report = openReport.apply(frame.contentWindow, args))
  try {
    await click("在新窗口预览")
    await until(() => {
      const html = report?.document.querySelector('iframe[title="HTML 预览"]')
      return html?.getAttribute("sandbox") === "" && html.srcdoc.includes("静态预览") && !html.srcdoc.includes("<script>")
    }, "Detached HTML did not use the isolated preview")
  } finally { frame.contentWindow.open = openReport; report?.close() }
}
