// This test seeds an interrupted checkpoint in the disposable browser's empty fixture chat.
// Both operations had been dispatched. Only the note has a receipt. The legacy file operation has no mount snapshot.
async function seedCheckpoint(id) {
  const database = await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  try {
    await new Promise((resolve, reject) => {
      const tx = database.transaction("kv", "readwrite")
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error ?? Error("Could not seed recovery checkpoint"))
      const store = tx.objectStore("kv")
      const headKey = "smith:session:" + id
      const get = store.get(headKey)
      get.onsuccess = () => {
        const head = get.result
        if (!head?.state || head.state.history.length) { tx.abort(); return }
        const note = { title: "Recovery note", body: "written before the interruption" }
        const executionId = "recovery-test-task"
        const noteId = "committed-note"
        const calls = [
          { id: "c1", name: "save_note", args: note },
          { id: "c2", name: "write_file", args: { path: "recovery.txt", text: "test" } }
        ]
        const result = { ok: false, code: 1, data: null, msg: "待核实操作", notifyType: "toast" }
        const state = head.state
        state.taskId = executionId
        state.history = [{ role: "assistant", content: "", calls }, ...calls.map(c => ({ role: "tool", callId: c.id, result }))]
        state.messageIds = state.history.map(() => crypto.randomUUID())
        state.pendingOperations = calls.map((call, i) => ({
          call, executionId, operationId: i === 0 ? noteId : "unconfirmed-file", historyIndex: i + 1
        }))
        store.put(head, headKey)
        const key = (...parts) => JSON.stringify(["smith:notes:v1", id, ...parts])
        store.put({ count: 1 }, key())
        store.put({ sequence: 1, id: noteId, title: note.title, createdAt: Date.now() }, key(1))
        store.put({ sequence: 1, body: note.body }, key("body", noteId))
      }
    })
  } finally { database.close() }
}

export async function verifyRecovery({ frame, until, click, button, elements, contains, expect }) {
  const original = button("管理当前对话").innerText.trim()
  await click("新对话")
  await click("切换模型")
  await click("本地演示 · Smith Local")
  await until(() => button("管理当前对话") && !elements(".model-pop").length, "No empty chat was created")
  const id = frame.contentWindow.sessionStorage.getItem("smith-web-selected-session-v2")
  expect(id, "New conversation lacks a managed session ID")
  const fixture = "恢复记录测试"
  await click("管理当前对话")
  const title = elements("dialog input")[0]
  Object.getOwnPropertyDescriptor(frame.contentWindow.HTMLInputElement.prototype, "value").set.call(title, fixture)
  title.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }))
  await click("保存名称")
  await until(() => button("管理当前对话")?.innerText.trim() === fixture && !elements("dialog[open]").length,
    "Recovery fixture was not named")
  await seedCheckpoint(id)
  await click(original)
  await click(fixture)
  const panel = tool => elements(".interaction").find(el => el.querySelector("code")?.innerText === tool)
  const check = async tool => {
    const control = await until(() => [...(panel(tool)?.querySelectorAll("button") ?? [])]
      .find(el => el.textContent === "核实写入结果" && !el.disabled), "Missing recovery control for " + tool)
    control.click()
  }
  await check("write_file")
  await until(() => contains("工具暂时无法确定执行结果"), "Unknown file outcome was misreported")
  expect(!button("重新执行"), "Unknown write offered another dispatch")
  await check("save_note")
  await until(() => !panel("save_note") && elements(".tool-record summary").some(row =>
    row.innerText.includes("save_note") && row.innerText.includes("已完成")), "Note receipt did not reconcile history")
  await click("管理当前对话")
  await click("删除对话")
  await until(() => contains("删除后将失去核实记录") && frame.contentDocument.activeElement === button("返回"),
    "Unresolved operation deletion must warn and focus the safe action")
  await click("确认删除")
  await until(() => !elements("dialog[open]").length && !button("管理当前对话"), "Disposable conversation was not removed")
  await click(original)
  await until(() => button("管理当前对话")?.innerText.trim() === original, "Did not return to the original conversation")
}
