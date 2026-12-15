// The browser supplies real directory handles, streams, IndexedDB cloning and permission checks.
// Replacing just the native picker lets the fixture run unattended in a disposable Chrome profile.
async function seedText(directory, path, text) {
  const handle = await directory.getFileHandle(path, { create: true })
  const stream = await handle.createWritable()
  await stream.write(text)
  await stream.close()
}

async function readText(directory, path) {
  const handle = await directory.getFileHandle(path)
  return (await handle.getFile()).text()
}

export async function verifyDirectoryWorkspace({ fileAction, frame, elements, button, click, openWorkspace, send, reload, contains, expect, until, setValue }) {
  const currentId = () => frame.contentWindow.sessionStorage.getItem("smith-web-selected-session-v2")
  // The runner owns the verification handles so that reloading the application keeps their realm alive.
  const root = await navigator.storage.getDirectory()
  const a = await (await root.getDirectoryHandle("tree-a", { create: true })).getDirectoryHandle("Project", { create: true })
  const b = await (await root.getDirectoryHandle("tree-b", { create: true })).getDirectoryHandle("Project", { create: true })
  const child = await a.getDirectoryHandle("chapters", { create: true })
  await seedText(child, "one.md", "under chapters")
  await seedText(b, "draft.md", "original B")
  const media = await a.getDirectoryHandle("media", { create: true })
  await media.getDirectoryHandle("empty", { create: true })
  const binary = await media.getFileHandle("sample.bin", { create: true })
  const stream = await binary.createWritable()
  await stream.write(new Uint8Array([0, 255, 17]))
  await stream.close()

  const picks = [a, b]
  frame.contentWindow.showDirectoryPicker = async options => {
    expect(options.mode === "readwrite" && picks.length, "Unexpected directory selection")
    return picks.shift()
  }
  await openWorkspace()
  await click("打开本地文件夹")
  await until(() => button("chapters") && currentId(), "Project A was not bound")
  const idA = currentId()
  expect(!button("one.md") && !button("draft.md"), "Native listing escaped its current directory")
  await click("media")
  await fileAction("复制")
  const target = () => elements("form.sw-confirm input")[0]
  setValue(await until(target, "Copy target missing"), "media/child")
  await click("确定")
  await until(() => contains("子目录"), "A folder could be copied inside itself")
  setValue(target(), "chapters")
  await click("确定")
  await until(() => contains("同名"), "Copy accepted an existing directory")
  setValue(target(), "archive")
  await click("确定")
  await until(() => button("archive") && !target(), "Could not copy a folder")
  const archive = await a.getDirectoryHandle("archive")
  await archive.getDirectoryHandle("empty")
  const copy = await archive.getFileHandle("sample.bin")
  expect(String(new Uint8Array(await (await copy.getFile()).arrayBuffer())) === "0,255,17", "Binary copy changed bytes")
  await click("archive")
  await fileAction("移动")
  setValue(await until(target, "Move target missing"), "chapters/archive")
  await click("确定")
  await until(() => !target() && button("one.md"), "Move did not expand the destination")
  const moved = await child.getDirectoryHandle("archive")
  await moved.getDirectoryHandle("empty")
  expect(await readText(child, "one.md") === "under chapters", "Folder move changed a sibling")
  await fileAction("删除")
  await click("确认删除")
  await until(() => button("one.md") && !button("archive"), "Directory delete left stale entries")
  const filePrototype = frame.contentWindow.FileSystemFileHandle.prototype
  const originalWrite = filePrototype.createWritable
  filePrototype.createWritable = function(...args) {
    if (this.name === "retry.md") throw new Error("copy fixture full")
    return originalWrite.apply(this, args)
  }
  try {
    await fileAction("复制", "chapters/one.md")
    setValue(await until(target, "Copy target missing"), "retry.md")
    await click("确定")
    await until(() => contains("copy fixture full"), "Copy failure not reported")
    expect(await a.getFileHandle("retry.md").then(() => false, err => err.name === "NotFoundError"),
      "Failed copy left a zero-byte target that blocks retry")
  } finally { filePrototype.createWritable = originalWrite }
  await click("确定")
  await until(() => !target() && button("retry.md"), "Retry did not succeed")
  expect(await readText(a, "retry.md") === "under chapters", "Retry changed contents")
  await click("one.md")
  await until(() => elements(".sw-file-editor .formatted p")[0]?.textContent === "under chapters", "Markdown preview missing")
  await click("编辑")
  await until(() => elements(".sw-file-editor textarea")[0]?.value === "under chapters", "Directory editor read the wrong file")
  const editor = () => elements(".sw-file-editor textarea")[0]
  setValue(editor(), "my unsaved edit")
  await seedText(child, "one.md", "edited outside Smith")
  await click("保存文件")
  await until(() => button("另存为新文件") && !button("保存文件") && editor().value === "my unsaved edit",
    "An external edit did not preserve the draft and offer conflict recovery")
  await click("另存为新文件")
  setValue(elements("form.sw-confirm input")[0], "chapters/recovered.md")
  await click("确定")
  await until(() => button("recovered.md") && !elements("form.sw-confirm input").length, "The draft copy was not committed")
  expect(await readText(child, "recovered.md") === "my unsaved edit", "Saving a copy discarded the draft")
  expect(await readText(child, "one.md") === "edited outside Smith", "Conflict recovery overwrote the external edit")
  await child.removeEntry("recovered.md")
  frame.contentWindow.dispatchEvent(new frame.contentWindow.Event("focus"))
  await until(() => contains("原文件已移除") && !button("recovered.md") && button("下载文件") && editor().value === "my unsaved edit",
    "Refreshing a deleted file left stale content presented as saved")
  await click("另存为新文件")
  await click("确定")
  await until(() => button("recovered.md") && !button("另存为新文件"), "Could not restore a removed file from its retained contents")
  await click("chapters")
  await until(() => button("chapters") && !button("one.md"), "Parent directory listing did not recover")
  await send("写入 draft.md\nOnly project A")
  await until(() => button("批准执行") && contains("Only project A"), "Missing project A write preview")

  await click("打开本地文件夹")
  await until(() => currentId() && currentId() !== idA && button("draft.md"), "Same-name project B was not bound independently")
  const idB = currentId()
  expect(!button("chapters") && !button("批准执行"), "Project A leaked into project B")
  await click("draft.md")
  await click("编辑")
  await until(() => elements(".sw-file-editor textarea")[0]?.value === "original B", "Wrong target for project B editor")

  async function restore(id) {
    frame.contentWindow.sessionStorage.setItem("smith-web-selected-session-v2", id)
    await reload()
    await until(() => button("管理当前对话") && currentId() === id, "Bound chat failed to reopen")
  }
  frame.contentWindow.sessionStorage.setItem("test-directory-permission", "prompt")
  await restore(idA)
  await until(() => button("重新连接文件夹")?.innerText.includes("重新连接"), "Restored directory skipped its permission check")
  expect(frame.contentWindow.sessionStorage.getItem("test-directory-permission") === "prompt", "Reopen requested permission without a click")
  await click("重新连接文件夹")
  await until(() => frame.contentWindow.sessionStorage.getItem("test-directory-permission") === "requested", "Reconnect never requested access")
  frame.contentWindow.sessionStorage.removeItem("test-directory-permission")
  await until(() => button("chapters") && button("批准执行"), "Restored approval lost its original workspace")
  expect(!button("draft.md"), "Unapproved file already exists in A")
  await click("批准执行")
  await until(() => contains("已写入 draft.md") && button("draft.md") && !button("停止生成"), "Approved write did not reach A")
  expect(await readText(a, "draft.md") === "Only project A", "Project A was not updated on disk")
  expect(await readText(b, "draft.md") === "original B", "Approval wrote to project B")
  await click("工作区")
  const panel = () => elements("section.wd-page")[0]
  const selectedRow = () => panel()?.querySelector('.wd-row[aria-expanded="true"]')
  const field = () => panel()?.querySelector('input[aria-label="工作区名称"]')
  await until(selectedRow, "Current workspace was not expanded")
  const workspaceA = selectedRow().parentElement.dataset.workspaceId
  await click("改名")
  setValue(await until(field, "Missing workspace name"), "笔记资料库")
  await click("保存")
  await until(() => selectedRow()?.textContent.includes("笔记资料库"), "Rename did not update the record list")
  await until(() => !button("断开文件夹") && contains("请先解除上方关联") && contains("直接关联"), "Missing session preventing disconnect")
  expect(!button("确认断开"), "A linked directory could be disconnected")
  await click("返回对话")
  await click("返回独立对话")
  await until(() => !button("管理当前对话") && button("展开工作区"), "Browser virtual workspace did not recover")
  expect(!button("draft.md") && !button("chapters"), "Native files leaked into virtual storage")

  // Keep the saved handle but remove its physical target before reloading the application.
  await (await root.getDirectoryHandle("tree-b")).removeEntry("Project", { recursive: true })
  await restore(idB)
  await until(() => button("重新连接文件夹")?.innerText.includes("重新连接"), "A missing directory was reported as connected")
  expect(!button("draft.md"), "A missing binding opened a different workspace")

  for (const id of [idA, idB]) {
    await restore(id)
    await click("管理当前对话")
    await click("删除对话")
    await click("确认删除")
    await until(() => !button("管理当前对话"), "Fixture chat remained selected after deletion")
  }
  await until(() => button("展开工作区"), "Fresh chat has no built-in workspace")
  await click("工作区")
  const localRow = () => panel()?.querySelector('[data-workspace-id="' + workspaceA + '"] .wd-row')
  const local = await until(localRow, "Saved workspace disappeared after reload")
  expect(local.textContent.includes("笔记资料库"), "Rename did not survive reload")
  if (local.getAttribute("aria-expanded") !== "true") local.click()
  await click("断开文件夹")
  await click("确认断开")
  await until(() => !localRow(), "Unused workspace was not removed")
  expect(await readText(a, "draft.md") === "Only project A", "Disconnecting deleted a local file")
  await click("返回对话")
}
