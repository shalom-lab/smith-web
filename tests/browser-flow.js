// Served only by browser.test.mjs. The iframe loads the production bundle under its Pages base path.
const frame = document.querySelector("iframe")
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
  const control = elements("dialog input,dialog textarea").find(el => el.getAttribute("aria-label") === label ||
    [...el.labels].some(item => item.innerText.trim() === label))
  expect(control, "Missing settings field: " + label)
  return control
}

const modelCheckbox = id => elements('dialog input[type="checkbox"]').find(el => el.getAttribute("aria-label") === id)
function selectSetting(label, value) {
  const control = elements("dialog select").find(el => el.getAttribute("aria-label") === label)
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
  await click("连接设置")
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
    await until(() => elements('dialog [role="alert"]').some(el => el.innerText.includes("400") && el.innerText.includes("/chat/completions")),
      "A rejected model probe did not explain the failing endpoint")
  } else {
    selectSetting("对话协议", "responses")
    field("仅文本（关闭工具）").click()
    await click("测试文本生成")
    await until(() => contains("「shared-model」已通过文本生成测试"), "Draft text-generation test failed")
  }
  await click("验证目录并保存")
  await until(() => button("编辑 " + name), "Provider did not appear in the list")
  await click("关闭面板")
}

async function pin(name, model) {
  await click("切换模型")
  await click(name + " · " + model)
  await until(() => !elements(".model-pop").length && button("切换模型")?.innerText.includes(name + " · " + model),
    "Session model was not selected")
}

async function expectReply(prompt, service, model) {
  await send(prompt)
  await until(() => contains(service + " / " + model + " / " + prompt) && !button("停止生成"),
    "Unexpected endpoint or model for " + prompt)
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

async function main() {
  const api = await (await fetch("/api-origin")).text()
  await until(() => button("连接设置"), "Workspace did not start")
  await until(() => elements("img").every(img => img.complete && img.naturalWidth > 0), "A first-screen image failed to load")
  await send("提问")
  const question = 'textarea[aria-label="你想在这个工作区里做什么？"]'
  await until(() => elements(question)[0], "New browser could not use the advertised local demo")
  await click("管理当前对话")
  expect(elements("dialog button").find(el => name(el) === "清空历史")?.disabled, "Waiting conversation allowed clearing")
  await click("关闭对话管理")
  await reload()
  setValue(await until(() => elements(question)[0], "Saved question was lost"), "测试浏览器里的问答")
  await click("提交回答")
  await until(() => contains("已收到你的回答") && !button("停止生成"), "Local question could not resume")
  await click("新对话")
  await addProvider("Alpha", api + "/alpha", "fixture-key-a", true)
  await send("stream fixture")
  await until(() => contains("Streaming now"), "First stream delta was not shown while the request was open")
  expect(button("停止生成"), "Running model should show a stop control")
  await fetch("/continue", { method: "POST" })
  await until(() => contains("Streaming now and complete.") && !button("停止生成"), "Stream did not complete")
  await reload()
  await until(() => contains("Streaming now and complete."), "Saved conversation was not restored")
  await send("write fixture")
  await until(() => contains("hello.txt") && contains("Hello from Smith"), "File approval preview was not shown")
  await reload()
  await until(() => contains("hello.txt") && contains("Hello from Smith"), "File approval was lost after reload")
  await click("工作区文件")
  await until(() => contains("工作区里还没有文件"), "Unapproved tool write was already visible")
  await click("关闭面板")
  await click("批准执行")
  await until(() => contains("File saved.") && !button("停止生成"), "File write failed after approval")
  await click("工作区文件")
  await click("hello.txt")
  await until(() => elements("dialog textarea").some(el => el.value === "Hello from Smith"), "File editor disagrees with tool output")
  await click("关闭面板")
  await send("read fixture")
  await until(() => contains("Read back: Hello from Smith") && !button("停止生成"), "Saved file was not readable")
  await pin("Alpha", "shared-model")
  await addProvider("Beta", api + "/beta", "fixture-key-b")
  await click("连接设置")
  expect(button("编辑 Alpha") && button("编辑 Beta"), "Adding a second provider replaced the first")
  await click("编辑 Beta")
  expect(field("仅文本（关闭工具）").checked && elements('select[aria-label="对话协议"]')[0].value === "responses",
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
  await until(() => elements('dialog [role="alert"]').some(el => el.innerText.includes("401") && el.innerText.includes("/models")),
    "An invalid directory credential did not identify the failing endpoint")
  await click("关闭面板")
  await reload()
  await expectReply("pinned after new default", "alpha", "shared-model")
  await pin("Beta", "shared-model")
  await expectReply("switch to beta", "beta", "shared-model")
  await pin("Alpha", "alternate")
  await reload()
  await expectReply("switch back to alpha", "alpha", "alternate")

  frame.style.width = "390px"
  await until(() => doc().documentElement.clientWidth === 390, "Mobile viewport did not resize")
  expect(doc().documentElement.scrollWidth <= 390, "Conversation overflows the mobile viewport")
  const composer = elements('textarea[aria-label="消息"]')[0].getBoundingClientRect()
  expect(composer.width > 120 && composer.right <= 390, "Mobile composer is outside the viewport")
  await click("打开导航")
  await click("新对话")
  await until(() => contains("从一个任务开始"), "Mobile navigation could not open a fresh conversation")
  expect(!contains("Read back: Hello from Smith"), "Another conversation's file result leaked into the new conversation")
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
  await until(() => contains("从一个任务开始") && !elements("dialog[open]").length, "Clear did not refresh the transcript")
  await reload()
  await until(() => contains("从一个任务开始") && button("管理当前对话")?.innerText.includes("已验收演示"), "Clear lost the session after reload")
  await click("管理当前对话")
  await click("删除对话")
  await until(() => contains("永久删除「已验收演示」"), "Delete did not identify the exact conversation")
  await click("确认删除")
  await until(() => contains("从一个任务开始") && !elements("dialog[open]").length, "Delete did not finish")
  await reload()
  await click("打开导航")
  await until(() => button("stream fixture"), "Deleting one conversation removed the other")
  expect(!button("已验收演示") && !button("提问"), "Deleted conversation reappeared on reload")
  await click("stream fixture")
  frame.style.width = ""
  await click("连接设置")
  await click("编辑 Alpha")
  await click("删除提供方")
  await click("确认删除")
  await until(() => button("编辑 Beta") && !button("编辑 Alpha"), "Deletion did not preserve the other provider")
  await click("关闭面板")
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
