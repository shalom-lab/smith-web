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

async function configure(endpoint, model, key, checkIsolation = false) {
  await click("连接设置")
  const field = label => {
    const control = elements("dialog label").find(el => el.innerText.trim() === label)?.querySelector("input")
    expect(control, "Missing settings field: " + label)
    return control
  }
  await until(() => elements("dialog[open]").length, "Settings did not open")
  setValue(field("API 根地址"), endpoint)
  setValue(field("默认模型"), model)
  expect(field("API Key").value === "", "A stored key was filled back into the form")
  if (checkIsolation) {
    await click("保存连接设置")
    await until(() => elements('dialog [role="alert"]').some(el => el.innerText.includes("API Key")),
      "Changing endpoints without a new key was accepted")
  }
  setValue(field("API Key"), key)
  await click("保存连接设置")
  await until(() => !elements("dialog[open]").length, "Settings were not saved")
}

async function main() {
  const api = await (await fetch("/api-origin")).text()
  await until(() => button("连接设置"), "Workspace did not start")
  await until(() => elements("img").every(img => img.complete && img.naturalWidth > 0), "A first-screen image failed to load")
  await send("提问")
  const question = 'textarea[aria-label="你想在这个工作区里做什么？"]'
  await until(() => elements(question)[0], "New browser could not use the advertised local demo")
  await reload()
  setValue(await until(() => elements(question)[0], "Saved question was lost"), "测试浏览器里的问答")
  await click("提交回答")
  await until(() => contains("已收到你的回答") && !button("停止生成"), "Local question could not resume")
  await click("新对话")
  await configure(api + "/alpha", "fixture-a", "fixture-key-a")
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
  await configure(api + "/beta", "fixture-b", "fixture-key-b", true)
  await click("切换模型")
  const selection = await until(() => doc().querySelector("#remote-model"), "Per-session model selector unavailable")
  setValue(selection, "fixture-override")
  await click("应用")
  await until(() => button("切换模型")?.innerText.includes("fixture-override"), "Per-session model override was not saved")
  await reload()
  await send("model fixture")
  await until(() => contains("Model replied from fixture-override") && !button("停止生成"), "New model selection was not used")

  frame.style.width = "390px"
  await until(() => doc().documentElement.clientWidth === 390, "Mobile viewport did not resize")
  expect(doc().documentElement.scrollWidth <= 390, "Conversation overflows the mobile viewport")
  const composer = elements('textarea[aria-label="消息"]')[0].getBoundingClientRect()
  expect(composer.width > 120 && composer.right <= 390, "Mobile composer is outside the viewport")
  await click("打开导航")
  await click("新对话")
  await until(() => contains("从一个任务开始"), "Mobile navigation could not open a fresh conversation")
  expect(!contains("Read back: Hello from Smith"), "Another conversation's file result leaked into the new conversation")
  await click("打开导航")
  await click("提问")
  await until(() => contains("已收到你的回答"), "Sidebar did not reopen the original offline conversation")
  await click("管理当前对话")
  setValue(await until(() => elements("dialog input")[0], "Conversation title cannot be edited"), "已验收演示")
  await click("保存名称")
  await until(() => button("管理当前对话")?.innerText.includes("已验收演示"), "Conversation rename failed")
  await click("管理当前对话")
  await click("删除对话")
  await until(() => contains("永久删除「已验收演示」"), "Delete did not identify the exact conversation")
  await click("确认删除")
  await until(() => contains("从一个任务开始") && !elements("dialog[open]").length, "Delete did not finish")
  await reload()
  await click("打开导航")
  await until(() => button("stream fixture"), "Deleting one conversation removed the other")
  expect(!button("已验收演示") && !button("提问"), "Deleted conversation reappeared on reload")
}

try {
  await main()
  await fetch("/result", { method: "POST", body: "{}" })
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: String(error.stack ?? error) }) })
}
