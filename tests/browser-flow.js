// Served only by browser.test.mjs. The iframe loads the production bundle under its Pages base path.
import { verifyRecovery } from "./recovery-flow.js"
import { verifySidebar, verifyFiles } from "./layout-flow.js"
import { verifyDirectoryWorkspace } from "./workspace-flow.js"
import { verifyProjects } from "./project-flow.js"

let frame = document.querySelector("iframe")
const doc = () => frame.contentDocument
const visible = element => element.getClientRects().length > 0
const elements = selector => Array.from(doc().querySelectorAll(selector)).filter(visible)
const name = element => (element.getAttribute("aria-label") || element.innerText || element.title || "").trim()
const button = text => elements("button").find(el => name(el) === text && !el.disabled)
const contains = text => doc().body?.innerText.includes(text)

async function until(check, description) {
  const end = performance.now() + 7_500
  while (performance.now() < end) {
    const value = check()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  throw new Error(description + "\n" + doc().body?.innerText.slice(-1800) +
    "\nButtons: " + elements("button").map(name).join(" | "))
}

async function click(text) {
  const el = await until(() => button(text), "Missing button: " + text)
  el.click()
  // Distinct user interactions occur in separate browser tasks. Let React commit dialog/inert transitions.
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function fileAction(label, path, tab = false) {
  const row = await until(() => tab ? elements('[role="tab"]').find(el => el.title === path && !el.disabled)
    : path === null ? elements(".sw-file-list")[0] : path === undefined ? elements('.sw-tree-label[aria-pressed=true]')[0]
      : elements(".sw-tree-label").find(el => el.dataset.path === path), "Missing context target: " + path)
  row.dispatchEvent(new frame.contentWindow.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 80 }))
  const action = await until(() => elements("dialog[open] .chat-action-list button").find(el => el.innerText === label), "Missing menu item: " + label)
  action.click()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function createFile(path, text) {
  await fileAction("新建文件", null)
  setValue(await until(() => elements('input[aria-label="文件名称"]')[0], "Missing new file input"), path)
  await click("确认创建")
  const editor = await until(() => elements('[role="tabpanel"]').find(el => el.getAttribute("aria-label") === path)?.querySelector("textarea"), "Missing new editor")
  if (text) {
    setValue(editor, text)
    await click("保存文件")
    await until(() => !elements(".sw-file-editor button[type=submit]").length && !elements(".sw-tab.active i").length, "File did not save")
  }
}

async function openWorkspace() {
  const toggle = await until(() => button("展开工作区") || button("收起工作区") || button("添加浏览器工作区"), "Workspace toggle unavailable")
  if (name(toggle) === "添加浏览器工作区") await click("添加浏览器工作区")
  else if (toggle.getAttribute("aria-expanded") === "false") await click("展开工作区")
  await until(() => elements("#workspace-files")[0], "Workspace panel did not open")
}

function setValue(element, value) {
  // The native setter also exercises React's controlled input handlers.
  const win = frame.contentWindow
  const prototype = element.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value)
  element.dispatchEvent(new win.Event("input", { bubbles: true }))
}

async function send(message) {
  const input = await until(() => elements('textarea[aria-label="消息"]').find(el => !el.disabled), "Composer unavailable")
  setValue(input, message)
  await click("发送消息")
}

async function reload() {
  const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }))
  frame.contentWindow.location.reload()
  await loaded
}

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

function field(label) {
  const control = elements("dialog input,dialog textarea,.settings-page input,.settings-page textarea").find(el => el.getAttribute("aria-label") === label ||
    [...el.labels].some(item => item.innerText.trim() === label))
  expect(control, "Missing settings field: " + label)
  return control
}

const modelCheckbox = id => elements('.settings-page input[type="checkbox"]').find(el => el.getAttribute("aria-label") === id)
function selectSetting(label, value) {
  const control = elements(".settings-page select").find(el => el.getAttribute("aria-label") === label)
  expect(control, "Missing selector: " + label)
  control.value = value
  control.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }))
}

async function choosePreset(value) {
  const select = await until(() => elements('select[aria-label="提供方预设"]')[0], "Provider presets are missing")
  select.value = value
  select.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }))
  await until(() => select.value === value, "Provider preset did not change")
}

async function discardPendingDiscovery(endpoint) {
  setValue(field("提供方名称"), "草稿")
  setValue(field("API 根地址"), endpoint)
  setValue(field("API Key"), "draft-only-key")
  await click("获取模型")
  // The server acknowledges receiving the request before we cancel the draft.
  await fetch("/catalog-started")
  await click("返回列表")
  await fetch("/release-catalog", { method: "POST" })
  expect(!button("编辑 草稿"), "Fetching a catalog saved a provider without confirmation")
  expect(!Object.values(localStorage).includes("draft-only-key"), "A cancelled discovery persisted its API key")
  await click("添加提供方")
  await choosePreset("custom")
  expect(!modelCheckbox("stale-model"), "An earlier response populated a different draft")
}

async function addProvider(name, endpoint, key, checkPresets = false) {
  await click("设置")
  await click("添加提供方")
  if (checkPresets) {
    expect(field("提供方名称").value === "OpenAI" && field("API 根地址").value === "https://api.openai.com/v1",
      "Default OpenAI preset did not populate the form")
    expect(elements('select[aria-label="对话协议"]')[0].value === "responses", "OpenAI preset used the wrong protocol")
    setValue(field("API Key"), "unsaved-preset-key")
    await choosePreset("deepseek")
    await until(() => field("提供方名称").value === "DeepSeek" && field("API 根地址").value === "https://api.deepseek.com",
      "DeepSeek preset did not update the service")
    expect(field("API Key").value === "", "Selecting a preset copied a credential to another service")
    expect(elements('select[aria-label="对话协议"]')[0].value === "chat-completions", "DeepSeek preset used the wrong protocol")
  }
  await choosePreset("custom")
  await until(() => field("API 根地址").value === "", "Custom provider inherited a preset endpoint")
  if (checkPresets) await discardPendingDiscovery(new URL("../delayed", endpoint).href)
  setValue(field("提供方名称"), name)
  setValue(field("API 根地址"), endpoint)
  expect(field("API Key").value === "", "A stored key was copied to a new provider")
  setValue(field("API Key"), key)
  await click("获取模型")
  await until(() => modelCheckbox("shared-model") && modelCheckbox("unselected"), "Remote model directory did not appear")
  expect(!modelCheckbox("shared-model").checked && !modelCheckbox("unselected").checked, "All models were preselected")
  setValue(field("搜索模型"), "Workspace")
  await until(() => modelCheckbox("shared-model") && !modelCheckbox("unselected"), "Search failed to match provider display names")
  modelCheckbox("shared-model").click()
  await until(() => modelCheckbox("shared-model")?.checked, "Discovered model selection was lost")
  if (name === "Alpha") {
    await click("手动添加模型")
    setValue(field("模型 ID"), "alternate")
    await click("添加模型")
    await until(() => button("移除 alternate"), "A private deployment alias could not be selected")
    selectSetting("选择模型", "alternate")
    await click("测试文本生成")
    await until(() => elements('.settings-page [role="alert"]').some(el => el.innerText.includes("400") && el.innerText.includes("/chat/completions")),
      "A rejected model probe did not explain the failing endpoint")
  } else {
    selectSetting("此模型的协议", "responses")
    field("仅文本（关闭工具）").click()
    await click("测试文本生成")
    await until(() => contains("「shared-model」已通过文本生成测试"), "Draft text-generation test failed")
  }
  await click("验证目录并保存")
  await until(() => button("编辑 " + name), "Provider did not appear in the list")
  await click("返回对话")
}

async function checkExample(title, prompt) {
  const example = await until(() => elements(".starter").find(el => el.querySelector("strong").textContent === title),
    "Missing example " + title)
  expect(!example.closest("[inert]") && !elements("dialog[open]").length, "Example blocked by an active modal")
  example.click()
  const field = elements('textarea[aria-label="消息"]')[0]
  await until(() => field.value.includes(prompt), "Example did not fill the composer: " + title)
  await new Promise(resolve => frame.contentWindow.requestAnimationFrame(resolve))
  expect(doc().activeElement === field, "Example lost focus to " + doc().activeElement.tagName +
    " in " + title + ", disabled=" + field.disabled + ", connected=" + field.isConnected)
  expect(!elements(".starter").length && !button("管理当前对话") && !button("停止生成"),
    "Picking an example created a session, sent a message, or exposed the draft to replacement")
  setValue(field, "")
  await until(() => elements(".starter").length, "Clearing the draft did not restore examples")
}

async function pin(name, model) {
  await click("切换模型")
  const menu = elements(".model-pop")[0]
  expect(menu && !menu.innerText.includes("Smith Local") && !menu.innerText.includes("会话上下文会发往") &&
    button("跟随默认设置") && button("管理提供方"), "Unexpected model menu contents")
  await click(name + " · " + model)
  await until(() => !elements(".model-pop").length && button("切换模型")?.innerText.includes(name + " · " + model),
    "Session model was not selected")
}

async function expectReply(prompt, service, model) {
  await send(prompt)
  await until(() => contains(service + " / " + model + " / " + prompt) && !button("停止生成"),
    "Unexpected endpoint or model for " + prompt)
}

async function checkPeerAndDrafts() {
  const primary = frame
  const peer = window.open("/smith-web/", "_blank")
  expect(peer, "Could not open another workspace window")
  const second = { get contentDocument() { return peer.document }, contentWindow: peer }
  const composer = () => elements('textarea[aria-label="消息"]')[0]
  try {
    frame = second
    await until(() => button("管理当前对话")?.innerText.includes("stream fixture"), "Peer did not restore the same session")
    await pin("Beta", "shared-model")
    frame = primary
    await until(() => button("切换模型")?.innerText.includes("Beta · shared-model"), "Pinned model did not update across windows")
    await expectReply("peer routing fixture", "beta", "shared-model")
    await pin("Alpha", "alternate")
    await send("partial fixture")
    await until(() => button("继续生成") && contains("Unfinished fixture answer"), "Truncated answer disappeared")
    await reload()
    await until(() => button("复制回复") && button("继续生成") && contains("Unfinished fixture answer"), "Partial answer did not survive reload")
    await click("继续生成")
    await until(() => !button("继续生成") && !button("停止生成") && contains("alpha / alternate / 请从上一条回复截断的地方继续。"), "Continue did not use the current model")
    await send("generation fails after acceptance")
    await until(() => !button("停止生成") && contains("model_not_found") && contains("generation fails after acceptance"), "Missing recorded prompt on provider error")
    expect(!composer().value, "A recorded user message was restored to the draft")
    await reload()
    await until(() => contains("generation fails after acceptance") && composer()?.value === "",
      "Reload restored a draft after its user message was recorded")
    frame.contentWindow.sessionStorage.setItem("smith-web-tab-drafts-v2", "{invalid JSON")
    await reload()
    await until(() => button("管理当前对话")?.innerText.includes("stream fixture") && composer() && !composer().disabled,
      "A corrupt draft prevented the session from loading")
    setValue(composer(), "unsent primary draft")
    await reload()
    await until(() => button("管理当前对话")?.innerText.includes("stream fixture") && composer()?.value === "unsent primary draft",
      "Reload dropped an unsent session draft")
    expect(!Object.values(localStorage).some(value => value.includes("unsent primary draft")), "A tab draft leaked to persistent storage")
    frame = second
    expect(composer()?.value === "", "Another window inherited a later draft edit")
    await click("新对话")
    await expectReply("peer disposable", "beta", "shared-model")
    frame = primary
    const row = await until(() => button("peer disposable"), "Missing background session")
    expect(!doc().querySelector(".chat-more"), "Sidebar still renders ellipsis buttons")
    const anchor = row.getBoundingClientRect()
    const x = Math.round(anchor.left + 15), y = Math.round(anchor.top + 8)
    row.dispatchEvent(new frame.contentWindow.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: x, clientY: y }))
    await until(() => elements("dialog.chat-actions-popup[open]")[0], "Long press did not open session actions")
    row.dispatchEvent(new frame.contentWindow.PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }))
    row.dispatchEvent(new frame.contentWindow.MouseEvent("click", { bubbles: true, detail: 1 }))
    expect(composer().value === "unsent primary draft", "Long press selected the background conversation")
    elements("dialog.chat-actions-popup[open]")[0].dispatchEvent(new frame.contentWindow.Event("cancel", { cancelable: true }))
    await until(() => !elements("dialog[open]").length, "Session actions did not dismiss")
    row.dispatchEvent(new frame.contentWindow.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }))
    const popup = await until(() => elements("dialog.chat-actions-popup[open]")[0]?.getBoundingClientRect(), "Missing context menu")
    expect(Math.abs(popup.left - x) <= 1 && Math.abs(popup.top - y) <= 1, "Context menu did not open at pointer")
    await click("重命名")
    expect(field("对话名称").value === "peer disposable", "Rename opened a different conversation")
    await click("返回")
    await click("清空历史")
    await click("确认清空")
    await until(() => !elements("dialog[open]").length, "Clear dialog did not close")
    expect(composer().value === "unsent primary draft", "Clearing a background session discarded this draft")
    frame = second
    await until(() => elements(".welcome").length && !contains("beta / shared-model / peer disposable"), "Peer kept a cleared transcript")
    setValue(composer(), "draft belonging to removed chat")
    const savedDrafts = () => second.contentWindow.sessionStorage.getItem("smith-web-tab-drafts-v2") ?? ""
    await until(() => savedDrafts().includes("draft belonging to removed chat"), "Missing peer draft")
    frame = primary
    row.dispatchEvent(new frame.contentWindow.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }))
    await click("删除对话")
    await click("确认删除")
    // Exercise overlapping focus and broadcast refreshes while the selected chat disappears.
    const focusPeer = () => second.contentWindow.dispatchEvent(new second.contentWindow.Event("focus"))
    focusPeer()
    await until(() => !button("peer disposable"), "Deleted session remained in sidebar")
    focusPeer()
    expect(composer().value === "unsent primary draft", "Deleting a background session discarded this draft")
    await click("新对话")
    await until(() => composer()?.value === "", "New conversation inherited another session's draft")
    setValue(composer(), "draft for an uncreated session")
    await reload()
    await until(() => !button("管理当前对话") && composer()?.value === "draft for an uncreated session",
      "Reload dropped the new conversation draft")
    await click("stream fixture")
    await until(() => composer()?.value === "unsent primary draft", "Navigating discarded the unsent draft")
    setValue(composer(), "")
    frame = second
    await until(() => !button("管理当前对话") && contains("其他窗口删除"), "Stale window still targets a deleted session")
    expect(!savedDrafts().includes("draft belonging to removed chat"), "Deleted chat left a draft in another window")
    expect(!button("重新读取") && elements(".starter").length && !composer().disabled &&
      !second.contentWindow.sessionStorage.getItem("smith-web-selected-session-v2"),
      "Peer did not return to a usable new chat after deletion")
  } finally { peer.close(); frame = primary }
}

async function checkLegacyMigration(api) {
  // Start another installation on this ephemeral test origin, populated exactly like v0.1.
  const unload = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }))
  frame.src = "about:blank"
  await unload
  const deletion = indexedDB.deleteDatabase("smith-web")
  await new Promise((resolve, reject) => {
    deletion.onsuccess = resolve
    deletion.onerror = () => reject(deletion.error)
    deletion.onblocked = () => reject(new Error("Previous page kept its IndexedDB connection open"))
  })
  localStorage.clear()
  const endpoint = api + "/alpha"
  localStorage.setItem("openai-smith-web-config", JSON.stringify({ endpoint, modelName: "alternate" }))
  localStorage.setItem("openai-smith-web-key:" + encodeURIComponent(endpoint), "fixture-key-a")
  await fetch("/legacy-bootstrap", { method: "POST" })
  frame.style.width = ""
  frame.src = "/smith-web/"
  await until(() => button("切换模型")?.innerText.includes("alternate"), "Legacy provider was not restored at startup")
  await expectReply("legacy migration", "alpha", "alternate")
}

async function checkIsolatedReadFailure() {
  const original = button("管理当前对话").innerText.trim()
  await click("新对话")
  await pin("Alpha", "alternate")
  await until(() => button("管理当前对话") && !elements(".model-pop").length, "Missing disposable conversation")
  const id = frame.contentWindow.sessionStorage.getItem("smith-web-selected-session-v2")
  const fixture = "Unreadable fixture"
  await click("管理当前对话")
  setValue(field("对话名称"), fixture)
  await click("保存名称")
  await until(() => button("管理当前对话")?.innerText.trim() === fixture, "Could not name disposable conversation")
  await click(original)
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  const key = "smith:session:" + id
  const replace = value => new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite")
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
    tx.objectStore("kv").put(value, key)
  })
  try {
    const old = await new Promise((resolve, reject) => {
      const read = db.transaction("kv").objectStore("kv").get(key)
      read.onsuccess = () => resolve(read.result)
      read.onerror = () => reject(read.error)
    })
    await replace({ format: "unrecognized" })
    await reload()
    await until(() => button("管理当前对话")?.innerText.trim() === original, "One unreadable record broke the whole workspace")
    await click(fixture)
    await until(() => button("重新读取") && contains("暂时无法读取"), "Unreadable conversation was treated as empty")
    expect(button("新对话"), "New chat disabled by an unrelated unreadable conversation")
    await click("管理当前对话")
    expect(!button("清空历史") && !button("删除对话"), "An unreadable checkpoint allowed destructive changes")
    await click("关闭对话管理")
    await replace(old)
    await click("重新读取")
    await until(() => !button("重新读取") && button("切换模型") && elements(".welcome").length, "The recovered conversation stayed locked")
    await replace({ ...old, manifest: { ...old.manifest, pages: 1 } })
    await reload()
    await until(() => button("重新读取") && contains("暂时无法读取"), "Missing sealed page was silently discarded")
    await click("管理当前对话")
    await click("清空历史")
    await click("确认清空")
    await until(() => !button("重新读取") && button("切换模型") && elements(".welcome").length,
      "Confirmed clear could not recover a conversation with an intact idle checkpoint and a missing older page")

    // A saved idle queue needs explicit consent after reload. Use the disposable fixture chat.
    const page = start => ({
      history: Array.from({ length: 32 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "history-row-" + (start + i) })),
      messageIds: Array.from({ length: 32 }, () => crypto.randomUUID())
    })
    const generation = crypto.randomUUID()
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite")
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore("kv")
      store.put(page(0), JSON.stringify(["smith:history", id, generation, 0]))
      store.put({ ...old, state: { ...old.state, ...page(32) },
        manifest: { ...old.manifest, generation, pages: 1, archivedProgress: { turns: 16, steps: 16 } } }, key)
      store.put([{ id: crypto.randomUUID(), taskId: null, text: "resume-queued-once" }], "smith:inbox:" + id)
    })
    await reload()
    await until(() => button("继续处理队列") && button("加载更早的消息"), "Idle queue or history controls missing")
    expect(contains("32 轮 · 32 步") && contains("history-row-63") && !contains("history-row-0"), "Initial window or totals wrong")
    await click("加载更早的消息")
    await until(() => contains("history-row-0") && !button("加载更早的消息"), "Earlier messages not loaded")
    await click("继续处理队列")
    await until(() => contains("33 轮 · 33 步") && !elements(".input-queue").length && !button("停止生成"),
      "Queue did not resume once on the fixture model")
  } finally { db.close() }
  await click("管理当前对话")
  await click("删除对话")
  await click("确认删除")
  await until(() => !button("管理当前对话") && !elements("dialog[open]").length && !button(fixture),
    "Recovered fixture remained selected after deletion")
  await click(original)
  await until(() => button("管理当前对话")?.innerText.trim() === original && button("切换模型"),
    "Original chat was not ready after deleting the fixture")
}

async function verifyAgentSettings() {
  async function section(key, label) {
    const link = await until(() => elements('.settings-nav a').find(row => row.textContent === label), "Missing " + key)
    link.click()
    await until(() => elements(".agent-settings h2")[0]?.textContent === label, "Could not open " + key)
  }
  await click("设置")
  await section("tools", "工具权限")
  selectSetting("read_file 权限", "deny")
  await reload()
  await until(() => elements('select[aria-label="read_file 权限"]')[0]?.value === "deny", "Permission lost on reload")
  await click("返回对话")
  await click("可用工具")
  await until(() => contains("write_file") && !elements(".tool-catalog strong").some(row => row.textContent === "read_file"),
    "Denied tool remained visible")
  await click("关闭工具列表")
  await click("设置")
  await section("tools", "工具权限")
  selectSetting("read_file 权限", "allow")
  await section("agents", "协作角色")
  setValue(field("角色名"), "评审员")
  setValue(field("角色指令"), "阅读任务后给出评审意见")
  await click("添加角色")
  await until(() => button("编辑角色"), "Missing saved agent")
  await section("mcp", "MCP 服务")
  setValue(field("服务名"), "demo")
  setValue(field("服务地址"), location.origin + "/fixture-mcp")
  setValue(field("Bearer 令牌（可选）"), "temporary-mcp-token")
  await click("连接服务")
  await until(() => elements('select[aria-label="mcp__demo__lookup 权限"]')[0]?.value === "ask", "Remote permission missing")
  expect(!Object.values(localStorage).some(value => value.includes("temporary-mcp-token")), "MCP token persisted")
  await click("返回对话")
  await send('调用 mcp__demo__lookup {"value":7}')
  await until(() => button("批准执行"), "MCP approval was not requested")
  expect(await (await fetch("/fixture-calls")).text() === "0", "Remote call ran before approval")
  await click("批准执行")
  await until(() => contains("verified remote response") && !button("停止生成"), "Approved remote result missing")
  await send("委派 评审员 检查方案")
  await until(() => contains("评审员 返回了报告") && !button("停止生成"), "Child report missing")
  await click("设置")
  await section("mcp", "MCP 服务")
  localStorage.setItem("smith:mcp:demo", location.origin + "/different-service")
  await until(() => button("填入地址") && !contains("mcp__demo__lookup"), "Another tab changed the endpoint without revoking its tools")
  await click("移除服务")
  await click("确认移除服务")
  await section("agents", "协作角色")
  await click("删除角色")
  await click("取消")
  await click("删除角色")
  await click("确认删除角色")
  await click("返回对话")
}

async function main() {
  const disk = await (await navigator.storage.getDirectory()).getDirectoryHandle("smith-web-workspaces", { create: true })
  const preserved = await disk.getDirectoryHandle("opfs-retained", { create: true })
  const file = await preserved.getFileHandle("retained.txt", { create: true })
  const writer = await file.createWritable()
  await writer.write("project files survive")
  await writer.close()
  const archived = { id: "retained-project", name: "已保存项目", archived: true, version: 1,
    workspaces: [{ id: "main", workspaceId: preserved.name, label: "资料", mode: "read-write", attachedAt: 1, writeGrantedAt: 1 }] }
  const oldKeys = ["smith:session-directory", "smith:session:old", "smith:session-activity:orphan", "smith:inbox:old",
    '["smith:history","old","gen",1]', '["smith:history-staging","old"]', '["smith:notes:v1","old","index"]',
    '["smith:plan","old","t"]', '["smith:plan-index","old"]', "smith:logs:v1:page:0"]
  await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web", 1)
    open.onupgradeneeded = () => {
      const kv = open.result.createObjectStore("kv")
      for (const key of oldKeys) kv.put("old payload", key)
      kv.put([archived], "smith:projects")
      kv.put("keep", "smith:config:test")
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => { open.result.close(); resolve() }
  })
  sessionStorage.setItem("test-no-opfs", "true")
  sessionStorage.setItem("smith-web-tab-drafts-v1", JSON.stringify({ new: { text: "old draft" } }))
  frame.src = "/smith-web/"
  await until(() => button("设置"), "Failed to upgrade the old database")
  expect(!elements('textarea[aria-label="消息"]')[0].value && !sessionStorage.getItem("smith-web-tab-drafts-v1"), "Old draft survived")
  await new Promise((resolve, reject) => {
    const open = indexedDB.open("smith-web")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction("kv").objectStore("kv").getAllKeys()
      get.onsuccess = () => {
        db.close()
        if (oldKeys.some(key => get.result.includes(key)) || !["smith:projects", "smith:config:test"].every(key => get.result.includes(key)))
          reject(new Error("Upgrade cleared the wrong records"))
        else resolve()
      }
    }
  })
  expect(await (await file.getFile()).text() === "project files survive", "Database upgrade removed workspace files")
  await click("切换模型")
  expect(elements(".model-pop button").map(name).join("|") === "跟随默认设置|管理提供方",
    "Without providers only the default and provider settings should be listed")
  await click("切换模型")
  await checkExample("制定计划", "计划")
  await checkExample("体验问答", "提问")
  await checkExample("创建文件", "写入 草稿.md\n")
  const cards = elements(".starter").map(el => el.getBoundingClientRect())
  expect(cards.length === 3 && cards.every(card => card.top === cards[0].top && card.height < 100),
    "Desktop examples should fit a single compact row")
  await send("纯聊天")
  await until(() => contains("本地演示可以实际调用") && !button("停止生成"), "First turn required OPFS")
  expect(!frame.contentWindow.opfsCalls, "Sending the first turn touched OPFS")
  await reload()
  await until(() => contains("本地演示可以实际调用") && button("展开工作区"), "Reload cleared a new conversation")
  expect(!frame.contentWindow.opfsCalls, "Opening the pure chat touched OPFS")
  sessionStorage.removeItem("test-no-opfs")
  await reload()
  await click("新对话")
  await click("对话工作区")
  const draftToggle = await until(() => elements('input[aria-label="自带工作区"]')[0], "Missing draft workspace")
  expect(draftToggle.checked, "Independent drafts should start with storage enabled")
  draftToggle.click()
  await until(() => button("添加浏览器工作区"), "Cannot opt out of draft storage")
  expect(elements(".starter").length === 2 && !contains("创建文件"), "Example ignored the workspace opt-out")
  await reload()
  await until(() => button("对话工作区"), "Draft workspace settings did not reload")
  expect(button("添加浏览器工作区"), "Reload silently enabled storage for an opted-out draft")
  await click("对话工作区")
  elements('input[aria-label="自带工作区"]')[0].click()
  await until(() => button("展开工作区"), "Draft storage could not be enabled")
  expect(!button("管理当前对话"), "Toggling a draft created an empty conversation")
  await click("对话工作区")
  elements('input[aria-label="自带工作区"]')[0].click()
  await until(() => button("添加浏览器工作区"), "Second opt-out failed")
  const originalAdd = frame.contentWindow.IDBObjectStore.prototype.add
  const originalDirectory = frame.contentWindow.navigator.storage.getDirectory
  let physicalCalls = 0
  frame.contentWindow.navigator.storage.getDirectory = function() { physicalCalls++; return originalDirectory.call(this) }
  frame.contentWindow.IDBObjectStore.prototype.add = function(...args) {
    if (this.name === "directories") throw new frame.contentWindow.DOMException("registry fixture unavailable", "QuotaExceededError")
    return originalAdd.apply(this, args)
  }
  try {
    await click("添加浏览器工作区")
    await until(() => contains("registry fixture unavailable"), "Registration failure was not reported")
    expect(physicalCalls === 0, "An unregistered OPFS directory was created")
  } finally {
    frame.contentWindow.IDBObjectStore.prototype.add = originalAdd
    frame.contentWindow.navigator.storage.getDirectory = originalDirectory
  }
  await click("添加浏览器工作区")
  await until(() => contains("工作区里还没有文件"), "Adding a workspace did not open the tree")
  await click("收起工作区")
  sessionStorage.setItem("test-no-opfs", "true")
  await reload()
  await until(() => button("展开工作区"), "Linked chat did not reopen")
  expect(!frame.contentWindow.opfsCalls, "Listing linked sessions opened a collapsed workspace")
  await click("展开工作区")
  await until(() => button("重试打开") && contains("OPFS unavailable"), "File-open failure lost its cause or retry action")
  delete frame.contentWindow.navigator.storage.getDirectory
  sessionStorage.removeItem("test-no-opfs")
  await click("重试打开")
  await until(() => contains("工作区里还没有文件"), "Recovering OPFS required a reload")
  const api = await (await fetch("/api-origin")).text()
  await until(() => button("设置"), "Workspace did not start")
  await until(() => elements("img").every(img => img.complete && img.naturalWidth > 0), "A first-screen image failed to load")
  await verifySidebar({ frame, doc, button, click, reload, expect, until })
  await verifyDirectoryWorkspace({ fileAction, frame, elements, button, click, openWorkspace, setValue, send, reload, contains, expect, until })
  await click("可用工具")
  const fileGroup = await until(() => elements(".tool-catalog section").find(group =>
    group.querySelector("h3")?.textContent === "工作区文件"), "Granted file tools are missing their category")
  expect(fileGroup.textContent.includes("read_file") && fileGroup.textContent.includes("write_file") &&
    !fileGroup.textContent.includes("search_history"), "File tools are in the wrong category")
  await click("关闭工具列表")
  await click("上下文占用")
  const usedBytes = () => Number(elements(".usage-total span")[0]?.textContent.split("/")[0]?.replaceAll(",", "").trim())
  await until(() => contains("待发送估算") && usedBytes() > 0, "Empty chat has no local budget preview")
  expect(contains("32,768 字节") && contains("4,096 字节") && contains("工作区材料") && contains("工具定义"),
    "Preview did not use the host byte budget and real sections")
  const emptyBytes = usedBytes()
  const draftField = elements('textarea[aria-label="消息"]')[0]
  const meter = elements(".context-trigger")[0]
  const beforeInput = meter.textContent
  const beforeBounds = meter.getBoundingClientRect()
  const sendBounds = elements('.composer [aria-label="发送消息"]')[0]?.getBoundingClientRect()
  const composerBounds = elements(".composer-tools")[0].getBoundingClientRect()
  expect(sendBounds && composerBounds.right - sendBounds.right < 2, "Send action must align to the right of the composer")
  setValue(draftField, "秋".repeat(500))
  await until(() => meter.getAttribute("aria-busy") === "true", "Context preview did not schedule an update")
  expect(meter.textContent === beforeInput && Math.abs(meter.getBoundingClientRect().width - beforeBounds.width) < 1,
    "Typing replaced the previous estimate or resized the meter")
  await until(() => usedBytes() >= emptyBytes + 1500, "Draft bytes were not included")
  expect(!button("管理当前对话"), "Preview created a real conversation")
  setValue(draftField, "秋".repeat(12000))
  await until(() => !elements(".usage-total").length && /窗口|预算/.test(elements(".context-note")[0]?.textContent ?? ""),
    "Oversized draft kept a stale preview")
  setValue(draftField, "")
  await until(() => usedBytes() === emptyBytes, "Removing a draft did not restore the base preview")
  await click("关闭用量明细")
  const countLabel = () => elements(".conversation-count")[0]?.textContent.trim()
  expect(countLabel() === "0 轮 · 0 步", "Empty conversation has unexpected totals")
  const mode = () => elements('select[aria-label="任务模式"]')[0]
  async function changeMode(value) {
    const picker = await until(() => mode() && !mode().disabled && mode(), "Mode selector unavailable")
    picker.value = value
    picker.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }))
    await until(() => mode().value === value && !!elements(".plan-notice").length === (value === "plan"), "Mode did not change")
  }
  expect(mode()?.value === "execute", "Build must be the default")
  await changeMode("plan")
  expect(elements(".starter").length === 2 && !contains("创建文件"), "Plan demo offered file creation")
  setValue(elements('textarea[aria-label="消息"]')[0], "Plan draft")
  await reload()
  await until(() => mode() && !mode().disabled && elements('textarea[aria-label="消息"]')[0]?.value === "Plan draft", "Draft lost on reload")
  expect(mode().value === "plan", "Reload turned an unsent Plan draft into Build")
  await click("纯聊天")
  await until(() => button("管理当前对话") && !mode()?.disabled, "Could not visit an existing chat")
  await click("新对话")
  await until(() => elements('textarea[aria-label="消息"]')[0]?.value === "Plan draft", "Draft lost during navigation")
  expect(mode().value === "plan", "Navigation changed the unsent Plan draft mode")
  await click("可用工具")
  const planCatalog = await until(() => elements(".tool-catalog")[0], "Missing Plan catalog")
  expect(planCatalog.textContent.includes("read_file") && !/write_file|edit_file|save_note|spawn_agent/.test(planCatalog.textContent),
    "Plan advertised a mutating tool")
  await click("关闭工具列表")
  await send("提问")
  const question = 'textarea[aria-label="你想在这个工作区里做什么？"]'
  await until(() => elements(question)[0], "New browser could not use the advertised local demo")
  expect(mode().disabled && mode().value === "plan", "Mode changed during a pending question")
  const savedCount = await until(() => /^1 轮 · [1-9]\d* 步$/.test(countLabel()) && countLabel(), "Question progress was not recorded")
  await click("管理当前对话")
  expect(elements("dialog button").find(el => name(el) === "清空历史")?.disabled, "Waiting conversation allowed clearing")
  await click("关闭对话管理")
  await reload()
  await click("上下文占用")
  await until(() => contains("最近请求") && elements(".usage-total").length, "Question did not restore its request snapshot")
  await click("关闭用量明细")
  expect(mode().disabled && mode().value === "plan", "Reload lost the pending Plan task")
  expect(countLabel() === savedCount, "Reload changed the question totals")
  setValue(await until(() => elements(question)[0], "Saved question was lost"), "测试浏览器里的问答")
  await click("提交回答")
  await until(() => contains("已收到你的回答") && !button("停止生成"), "Local question could not resume")
  expect(countLabel() === "1 轮 · " + (Number(savedCount.split(" ")[3]) + 1) + " 步", "Answering a pending question must advance a step in the same turn")
  await send("写入 plan.md\nexample")
  await until(() => contains("规划完成，未修改文件") && !button("停止生成"), "Plan demo did not produce a plan")
  expect(!button("批准执行") && contains("工作区里还没有文件") && !button("plan.md"), "Plan wrote a file or requested a write")
  await changeMode("execute")
  await click("可用工具")
  await until(() => elements(".tool-catalog")[0]?.textContent.includes("write_file"), "Build did not restore the tool catalog")
  await click("关闭工具列表")
  await verifyAgentSettings()
  await click("新对话")
  expect(mode().value === "execute", "A completed Plan leaked into the next draft")
  await addProvider("Alpha", api + "/alpha", "fixture-key-a", true)
  await checkExample("梳理需求", "每次只问一个问题")
  await checkExample("创建文件", "保留原文件")
  await changeMode("plan")
  await checkExample("起草大纲", "不写入文件")
  await changeMode("execute")
  await verifyProjects({ createFile, frame, elements, button, click, openWorkspace, setValue, send, reload, contains, expect, until })
  await send("stream fixture")
  await until(() => contains("Streaming now"), "First stream delta was not shown while the request was open")
  await click("上下文占用")
  await until(() => contains("最近请求") && elements(".context-source")[0]?.textContent.includes("shared-model") && usedBytes() > 0,
    "In-flight usage did not come from the active request")
  await click("关闭用量明细")
  expect(button("停止生成"), "Running model should show a stop control")
  await fetch("/continue", { method: "POST" })
  await until(() => contains("Streaming now and complete.") && !button("停止生成"), "Stream did not complete")
  await reload()
  await until(() => contains("Streaming now and complete."), "Saved conversation was not restored")
  await send("queue steer fixture")
  await until(() => contains("Waiting for steering"), "Steering fixture did not start")
  await send("remove queued fixture")
  await click("删除排队消息")
  await until(() => !elements(".input-queue").length, "Deleted input remained queued")
  await send("edit queued fixture")
  await click("编辑排队消息")
  setValue(elements('.queue-editor textarea')[0], "revised follow-up")
  await click("保存修改")
  await until(() => elements(".queue-text")[0]?.textContent === "revised follow-up", "Queue edit was not saved")
  const turnsBeforeSteer = countLabel().split(" ")[0]
  await click("立即发送")
  await until(() => contains("alpha / shared-model / revised follow-up") && !button("停止生成"), "Queued steer did not interrupt the active model")
  expect(countLabel().split(" ")[0] === turnsBeforeSteer && !elements(".input-queue").length, "Steering opened another turn")
  await openWorkspace()
  await send("write fixture")
  await until(() => contains("hello.txt") && contains("Hello from Smith"), "File approval preview was not shown")
  await reload()
  await until(() => contains("hello.txt") && contains("Hello from Smith"), "File approval was lost after reload")
  await openWorkspace()
  await until(() => contains("工作区里还没有文件"), "Unapproved tool write was already visible")
  const messageInput = elements('textarea[aria-label="消息"]')[0]
  messageInput.focus()
  expect(doc().activeElement === messageInput, "The wide-screen files panel blocked the conversation")
  await click("批准执行")
  await until(() => contains("File saved.") && !button("停止生成"), "File write failed after approval")
  await click("hello.txt")
  await until(() => elements(".sw-file-editor textarea").some(el => el.value === "Hello from Smith"), "File editor disagrees with tool output")
  await verifyFiles({ createFile, fileAction, frame, doc, elements, setValue, click, button, reload, expect, until })
  await click("收起工作区")
  await send("read fixture")
  await until(() => contains("Read back: Hello from Smith") && !button("停止生成"), "Saved file was not readable")
  await pin("Alpha", "shared-model")
  await addProvider("Beta", api + "/beta", "fixture-key-b")
  await click("设置")
  expect(button("编辑 Alpha") && button("编辑 Beta"), "Adding a second provider replaced the first")
  await click("编辑 Beta")
  expect(field("仅文本（关闭工具）").checked && elements('select[aria-label="此模型的协议"]')[0].value === "responses" &&
    elements('select[aria-label="对话协议"]')[0].value === "chat-completions",
    "Reopening settings lost the per-model tools flag or protocol")
  await click("返回列表")
  const defaults = elements('select[aria-label="默认模型"]')[0]
  expect(![...defaults.options].some(item => item.text.includes("unselected")), "Unselected directory rows appeared in chat defaults")
  const option = [...defaults.options].find(item => item.text.trim() === "Beta · shared-model")
  expect(option, "Shared model of the second provider is missing from default choices")
  defaults.value = option.value
  defaults.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }))
  await until(() => button("编辑 Alpha") && defaults.value === option.value, "Default choice was not applied")
  await click("编辑 Alpha")
  expect(field("API Key").value === "", "Settings displayed the stored key")
  expect(button("移除 shared-model") && button("移除 alternate"), "Editing a provider dropped its existing selections")
  await click("获取模型")
  await until(() => modelCheckbox("shared-model")?.checked, "Fetching an updated catalog lost the saved selection")
  expect(button("移除 alternate"), "Refreshing the directory discarded a manual alias")
  modelCheckbox("unselected").click()
  await until(() => button("移除 unselected"), "Could not edit the local draft")
  await click("返回列表")
  await click("编辑 Alpha")
  expect(!button("移除 unselected"), "Cancelling a draft published a model selection")
  setValue(field("API 根地址"), api + "/beta")
  await until(() => !button("获取模型") && !button("移除 shared-model"), "Changing endpoint retained the old credential or selections")
  await click("返回列表")
  await click("编辑 Alpha")
  setValue(field("API Key"), "invalid-fixture-key")
  await click("验证目录并保存")
  await until(() => elements('.settings-page [role="alert"]').some(el => el.innerText.includes("401") && el.innerText.includes("/models")),
    "An invalid directory credential did not identify the failing endpoint")
  await click("返回对话")
  await reload()
  await expectReply("pinned after new default", "alpha", "shared-model")
  await pin("Beta", "shared-model")
  await click("上下文占用")
  await until(() => elements(".context-source")[0]?.textContent.includes("待发送估算 · Beta · shared-model") && usedBytes() > 0,
    "Changing provider with an empty draft kept the other model's budget")
  expect(!elements(".usage-parts dt").some(item => item.textContent === "工具定义"),
    "A text-only provider preview included tool definitions")
  await click("关闭用量明细")
  await expectReply("switch to beta", "beta", "shared-model")
  await pin("Alpha", "alternate")
  await reload()
  await expectReply("switch back to alpha", "alpha", "alternate")
  await send("resume after reload")
  await until(() => contains("Waiting for reload"), "Interrupted response did not start")
  await reload()
  await click("恢复原任务")
  await until(() => contains("Recovered after reload") && !button("恢复原任务") && !button("停止生成"),
    "The reopened chat did not finish its original task")
  await checkPeerAndDrafts()
  await verifyRecovery({ frame, until, click, button, elements, contains, expect })
  await checkIsolatedReadFailure()

  frame.style.width = "390px"
  await until(() => doc().documentElement.clientWidth === 390, "Mobile viewport did not resize")
  expect(doc().documentElement.scrollWidth <= 390, "Conversation overflows the mobile viewport")
  const composer = elements('textarea[aria-label="消息"]')[0].getBoundingClientRect()
  expect(composer.width > 120 && composer.right <= 390, "Mobile composer is outside the viewport")
  await click("打开导航")
  await click("新对话")
  await until(() => elements(".welcome").length, "Mobile navigation could not open a fresh conversation")
  expect(!contains("Read back: Hello from Smith"), "Another conversation's file result leaked into the new conversation")
  await checkExample("起草大纲", "不写入文件")
  const rows = elements(".starter").map(el => el.getBoundingClientRect())
  expect(rows.length === 3 && rows.every((row, i) => row.right <= 390 && (!i || row.top >= rows[i - 1].bottom)) &&
    !contains("创建文件"), "Text-only mobile examples should stack and omit file creation")
  await expectReply("follow global default", "beta", "shared-model")
  await click("打开导航")
  await click("提问")
  await until(() => contains("已收到你的回答"), "Sidebar did not reopen the original offline conversation")
  await click("管理当前对话")
  setValue(await until(() => elements("dialog input")[0], "Conversation title cannot be edited"), "已验收演示")
  await click("保存名称")
  await until(() => button("管理当前对话")?.innerText.includes("已验收演示"), "Conversation rename failed")
  await click("管理当前对话")
  await click("清空历史")
  await click("返回")
  await click("关闭对话管理")
  expect(contains("已收到你的回答"), "Cancelling cleared the conversation")
  await click("管理当前对话")
  await click("清空历史")
  await click("确认清空")
  await until(() => elements(".welcome").length && !elements("dialog[open]").length, "Clear did not refresh the transcript")
  await reload()
  await until(() => elements(".welcome").length && button("管理当前对话")?.innerText.includes("已验收演示"), "Clear lost the session after reload")
  await click("管理当前对话")
  await click("删除对话")
  await until(() => contains("永久删除「已验收演示」"), "Delete did not identify the exact conversation")
  await click("确认删除")
  await until(() => elements(".welcome").length && !elements("dialog[open]").length, "Delete did not finish")
  expect(!contains("其他窗口删除"), "Local deletion was reported as a peer action")
  await reload()
  await click("打开导航")
  await until(() => button("stream fixture"), "Deleting one conversation removed the other")
  expect(!button("已验收演示") && !button("提问"), "Deleted conversation reappeared on reload")
  await click("stream fixture")
  frame.style.width = ""
  await click("设置")
  await click("编辑 Alpha")
  await click("删除提供方")
  await click("确认删除")
  await until(() => button("编辑 Beta") && !button("编辑 Alpha"), "Deletion did not preserve the other provider")
  await click("返回对话")
  await reload()
  await until(() => button("切换模型")?.innerText.includes("已移除"), "A deleted pinned provider silently changed")
  await send("removed provider fixture")
  await until(() => elements('[role="alert"]').length && !button("停止生成"), "Missing provider did not surface an error")
  await checkLegacyMigration(api)
}

try {
  await main()
  await fetch("/result", { method: "POST", body: "{}" })
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: String(error.stack ?? error) }) })
}
