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
    await until(() => button(path) && elements(".sw-file-editor input")[0].disabled, "File was not saved: " + path)
  }
  const path = "docs/旅行笔记.md"
  const saved = "保存于工作区的正文"
  const edited = "第一行，Smith。\n第二行 🧭\n"
  const dock = elements(".sw-file-editor")[0].closest("aside")
  expect(dock && dock.getBoundingClientRect().left >= doc().querySelector("main").getBoundingClientRect().right - 1,
    "The desktop files panel did not occupy a separate right column")
  await makeFile(path, saved)
  setValue(editor(), edited)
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
  await click("关闭面板")
  await click("展开工作区")
  await until(() => editor()?.value === edited, "Closing and reopening the phone drawer discarded the file edit")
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
  await until(() => button(path) && !doc().querySelector("dialog:modal"), "Reload did not restore the desktop files panel")
  await click(path)
  await until(() => editor()?.value === saved, "Downloading an edit overwrote the workspace file")
}
