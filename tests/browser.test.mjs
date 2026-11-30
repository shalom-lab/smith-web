import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, mkdtemp, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, extname, join, resolve } from "node:path"
import test from "node:test"

const dist = new URL("../dist/", import.meta.url)
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" }

async function findChromium() {
  if (process.env.SMITH_TEST_CHROMIUM) return process.env.SMITH_TEST_CHROMIUM
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ]
  for (const path of candidates) {
    try { await access(path); return path } catch {}
  }
  throw new Error("Install Chrome or Edge, or set SMITH_TEST_CHROMIUM to its executable.")
}

async function listen(server) {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return "http://127.0.0.1:" + server.address().port
}

async function readBody(req) {
  let body = ""
  for await (const chunk of req) body += chunk
  return body
}

test("Smith Web on a Pages subpath streams, restores approvals and keeps keys bound to their endpoints", async () => {
  const executable = await findChromium()
  await access(new URL("index.html", dist))
  const temporary = resolve(tmpdir())
  const profile = await mkdtemp(join(temporary, "smith-web-test-"))
  const completed = Promise.withResolvers()
  const continueStream = Promise.withResolvers()
  const requests = []
  let appOrigin

  const api = createServer(async (req, res) => {
    try {
      if (req.headers.origin !== appOrigin) { res.writeHead(403).end(); return }
      res.setHeader("Access-Control-Allow-Origin", appOrigin)
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type")
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
      if (req.method === "OPTIONS") { res.writeHead(204).end(); return }
      if (req.method !== "POST" || !/^\/(alpha|beta)\/chat\/completions$/.test(req.url)) {
        res.writeHead(404).end()
        return
      }
      const body = JSON.parse(await readBody(req))
      requests.push({ path: req.url, key: req.headers.authorization, body })
      const prompt = body.messages.findLast(item => item.role === "user")?.content
      const last = body.messages.at(-1)
      const completedCall = last.role === "tool" ? body.messages
        .flatMap(message => message.tool_calls ?? []).findLast(call => call.id === last.tool_call_id) : undefined
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      const emit = (delta, finish_reason = null) => {
        res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + "\n\n")
      }
      let reason = "stop"
      if (completedCall && completedCall.function.name !== "expand_tool") {
        const result = JSON.parse(last.content)
        assert.equal(result.ok, true, last.content)
        emit({ content: prompt === "read fixture" ? "Read back: " + result.data.text : "File saved." })
      } else if (prompt === "write fixture" || prompt === "read fixture") {
        const write = prompt === "write fixture"
        const name = write ? "write_file" : "read_file"
        const available = body.tools.some(tool => tool.function.name === name)
        assert.ok(available || completedCall?.function.name !== "expand_tool", "requested tool was not expanded")
        const args = !available ? { name } : write
          ? { path: "hello.txt", text: "Hello from Smith", expectedRevision: null } : { path: "hello.txt" }
        emit({ tool_calls: [{ index: 0, id: crypto.randomUUID(), type: "function",
          function: { name: available ? name : "expand_tool", arguments: JSON.stringify(args) } }] })
        reason = "tool_calls"
      } else if (prompt === "stream fixture") {
        emit({ content: "Streaming now" })
        await continueStream.promise
        emit({ content: " and complete." })
      } else {
        emit({ content: "Model replied from " + body.model })
      }
      emit({}, reason)
      res.end("data: [DONE]\n\n")
    } catch (error) {
      completed.reject(error)
      res.end()
    }
  })

  let apiOrigin
  const site = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname
    try {
      if (path === "/runner") {
        res.setHeader("Content-Type", "text/html; charset=utf-8")
        res.end('<!doctype html><meta charset=utf-8><style>*{box-sizing:border-box}body{margin:0}iframe{width:100vw;height:100vh;display:block;border:0}</style>' +
          '<iframe src="/smith-web/"></iframe><script type="module" src="/browser-flow.js"></script>')
      } else if (path === "/browser-flow.js") {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8")
        res.end(await readFile(new URL("./browser-flow.js", import.meta.url)))
      } else if (path === "/api-origin") {
        res.end(apiOrigin)
      } else if (req.method === "POST" && path === "/continue") {
        continueStream.resolve()
        res.end()
      } else if (req.method === "POST" && path === "/result") {
        const result = JSON.parse(await readBody(req))
        if (result.error) completed.reject(new Error(result.error))
        else completed.resolve()
        res.end()
      } else if (path === "/smith-web/" || /^\/smith-web\/(assets\/[\w.-]+|[\w.-]+)$/.test(path)) {
        const file = path.slice("/smith-web/".length) || "index.html"
        const data = await readFile(new URL(file, dist))
        res.setHeader("Content-Type", mime[extname(file)] ?? "application/octet-stream")
        res.end(data)
      } else { res.writeHead(404).end() }
    } catch { res.writeHead(404).end() }
  })
  let browser
  let closed
  let timer
  try {
    appOrigin = await listen(site)
    apiOrigin = await listen(api)
    browser = spawn(executable, ["--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run",
      "--window-size=1440,1000", "--user-data-dir=" + profile, appOrigin + "/runner"], { windowsHide: true, stdio: "ignore" })
    closed = once(browser, "close")
    const exited = closed.then(([code]) => { throw new Error("Browser exited early: " + code) })
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Browser test timed out")), 90_000) })
    await Promise.race([completed.promise, exited, timeout])
    assert.ok(requests.length >= 6)
    assert.ok(requests.every(req => req.body.stream === true))
    const first = requests.filter(req => req.path.startsWith("/alpha/"))
    const second = requests.filter(req => req.path.startsWith("/beta/"))
    assert.ok(first.length >= 5 && second.length >= 1)
    assert.ok(first.every(req => req.key === "Bearer fixture-key-a" && req.body.model === "fixture-a"))
    assert.ok(second.every(req => req.key === "Bearer fixture-key-b" && req.body.model === "fixture-override"))
    assert.ok(second.at(-1).body.messages.some(msg => msg.content === "stream fixture"), "model switch lost history")
  } finally {
    clearTimeout(timer)
    continueStream.resolve()
    browser?.kill()
    await closed?.catch(() => {})
    for (const server of [site, api]) { server.closeAllConnections(); server.close() }
    if (dirname(resolve(profile)) === temporary)
      await rm(profile, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 })
  }
})
