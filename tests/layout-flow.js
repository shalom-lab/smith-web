export async function verifySidebar({ frame, doc, button, click, reload, expect, until }) {
  const toggle = button("收起左侧栏")
  const navigation = doc().getElementById(toggle.getAttribute("aria-controls"))
  expect(navigation?.getBoundingClientRect().width > 0 && toggle.getAttribute("aria-expanded") === "true",
    "Desktop navigation did not start expanded")
  const initialWidth = doc().querySelector("main").getBoundingClientRect().width
  await click("收起左侧栏")
  await until(() => doc().querySelector("main").getBoundingClientRect().width > initialWidth + 120,
    "The collapsed navigation still occupied the conversation width")
  await reload()
  await until(() => button("展开左侧栏")?.getAttribute("aria-expanded") === "false", "Reload lost the collapsed sidebar")
  frame.style.width = "390px"
  await click("打开导航")
  await until(() => button("打开导航")?.getAttribute("aria-expanded") === "true", "Phone drawer did not open")
  await click("收起导航")
  await until(() => button("打开导航")?.getAttribute("aria-expanded") === "false", "Phone drawer did not close")
  frame.style.width = ""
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
  frame.style.width = "390px"
  await until(() => doc().querySelector("dialog:modal .sw-file-editor textarea")?.value === edited,
    "Moving an open editor onto a small screen did not preserve it in a modal drawer")
  expect(doc().documentElement.scrollWidth <= 390, "Mobile files drawer overflowed horizontally")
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
