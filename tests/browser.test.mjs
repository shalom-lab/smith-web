import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, extname, join, resolve } from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"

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
const wireMessages = body => body.input ?? body.messages

test("Smith Web restores chats and approvals, migrates old settings and routes each provider to its own endpoint", async () => {
  const executable = await findChromium()
  await access(new URL("index.html", dist))
  const temporary = resolve(tmpdir())
  const profile = await mkdtemp(join(temporary, "smith-web-test-"))
  const downloads = join(profile, "downloads")
  const completed = Promise.withResolvers()
  const continueStream = Promise.withResolvers()
  const catalogStarted = Promise.withResolvers()
  const releaseCatalog = Promise.withResolvers()
  const requests = []
  const probes = []
  const credentials = { alpha: "Bearer fixture-key-a", beta: "Bearer fixture-key-b" }
  let legacyBootstrap = false
  let interruptedMessages
  let appOrigin

  const api = createServer(async (req, res) => {
    try {
      if (req.headers.origin !== appOrigin) { res.writeHead(403).end(); return }
      res.setHeader("Access-Control-Allow-Origin", appOrigin)
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type")
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
      if (req.method === "OPTIONS") { res.writeHead(204).end(); return }
      if (req.method === "GET" && req.url === "/delayed/models") {
        assert.equal(req.headers.authorization, "Bearer draft-only-key")
        catalogStarted.resolve()
        await releaseCatalog.promise
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify({ data: [{ id: "stale-model" }] }))
        return
      }
      const route = /^\/(alpha|beta)\/(models|chat\/completions|responses)$/.exec(req.url)
      if (!route) { res.writeHead(404).end(); return }
      const [, service, resource] = route
      const key = req.headers.authorization
      if (req.method === "GET" && resource === "models") {
        assert.equal(legacyBootstrap, false, "Migrating a previously saved provider transmitted its key")
        probes.push({ service, key })
        if (key !== credentials[service]) { res.writeHead(401).end(); return }
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify({ object: "list", data: [
          { id: "unselected", object: "model", name: "Directory only" },
          { id: "shared-model", object: "model", display_name: "Shared Workspace" }
        ] }))
        return
      }
      if (req.method !== "POST" || resource !== (service === "alpha" ? "chat/completions" : "responses")) {
        res.writeHead(404).end()
        return
      }
      const body = JSON.parse(await readBody(req))
      requests.push({ service, key, body })
      assert.equal(key, credentials[service], "A chat was sent with a credential belonging to a different endpoint")
      const prompt = wireMessages(body).findLast(item => item.role === "user")?.content
      if (prompt === "generation fails after acceptance") {
        res.writeHead(404, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: { code: "model_not_found", param: "model" } }))
        return
      }
      if (!body.stream) {
        assert.equal(prompt, "Reply with OK.")
        assert.equal(wireMessages(body).length, 1)
        assert.equal(body.tools, undefined)
        if (service === "alpha") {
          res.writeHead(400, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: { code: "unsupported_parameter", param: "model" } }))
          return
        }
      }
      if (resource === "responses") {
        assert.equal(body.tools, undefined, "A text-only model was sent tools")
        const text = service + " / " + body.model + " / " + prompt
        const response = { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }] }
        if (body.stream) {
          res.writeHead(200, { "Content-Type": "text/event-stream" })
          res.end("data: " + JSON.stringify({ type: "response.completed", response }) + "\n\n")
        } else {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify(response))
        }
        return
      }
      const last = body.messages.at(-1)
      const completedCall = last.role === "tool" ? body.messages
        .flatMap(message => message.tool_calls ?? []).findLast(call => call.id === last.tool_call_id) : undefined
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      const emit = (delta, finish_reason = null) => {
        res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + "\n\n")
      }
      let reason = "stop"
      const projectMountId = typeof prompt === "string" && /^project guarded write ([\w-]+)$/.exec(prompt)?.[1]
      if (completedCall && completedCall.function.name !== "expand_tool") {
        const result = JSON.parse(last.content)
        if (projectMountId) {
          assert.equal(result.code, 403, last.content)
          emit({ content: "Project policy denied the stale approval." })
        } else {
          assert.equal(result.ok, true, last.content)
          emit({ content: prompt === "read fixture" ? "Read back: " + result.data.text : "File saved." })
        }
      } else if (prompt === "edit project fixture" || prompt === "write fixture" || prompt === "read fixture" || projectMountId) {
        const write = prompt === "write fixture" || !!projectMountId
        const edit = prompt === "edit project fixture"
        const name = edit ? "edit_file" : write ? "write_file" : "read_file"
        const available = body.tools.some(tool => tool.function.name === name)
        assert.ok(available || completedCall?.function.name !== "expand_tool", "requested tool was not expanded")
        const previousRead = edit && body.messages.filter(row => row.role === "tool")
          .map(row => JSON.parse(row.content).data).findLast(data => data?.path === "hello.txt" && typeof data.text === "string")
        if (edit) assert.ok(previousRead?.revision, "The model did not receive the previous read revision")
        const args = !available ? { name } : edit
          ? { path: "hello.txt", expectedRevision: previousRead.revision, oldText: "Smith", newText: "the team" } : projectMountId
          ? { mountId: projectMountId, path: "pending.txt", text: "old approval", expectedRevision: null } : write
          ? { path: "hello.txt", text: "Hello from Smith", expectedRevision: null } : { path: "hello.txt" }
        emit({ tool_calls: [{ index: 0, id: crypto.randomUUID(), type: "function",
          function: { name: available ? name : "expand_tool", arguments: JSON.stringify(args) } }] })
        reason = "tool_calls"
      } else if (prompt === "resume after reload") {
        if (!interruptedMessages) {
          interruptedMessages = body.messages
          emit({ content: "Waiting for reload" })
          return
        }
        assert.deepEqual(body.messages, interruptedMessages, "Recovery must reuse the original conversation")
        emit({ content: "Recovered after reload" })
      } else if (prompt === "queue steer fixture") {
        emit({ content: "Waiting for steering" })
        return
      } else if (prompt === "stream fixture") {
        emit({ content: "Streaming now" })
        await continueStream.promise
        emit({ content: " and complete." })
      } else if (prompt === "partial fixture") {
        emit({ content: "Unfinished fixture answer" })
        reason = "length"
      } else {
        emit({ content: service + " / " + body.model + " / " + prompt })
      }
      emit({}, reason)
      res.end("data: [DONE]\n\n")
    } catch (error) {
      completed.reject(error)
      res.end()
    }
  })

  let remoteCalls = 0
  let apiOrigin
  const site = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname
    try {
      if (path === "/runner") {
        res.setHeader("Content-Type", "text/html; charset=utf-8")
        res.end('<!doctype html><meta charset=utf-8><style>*{box-sizing:border-box}body{margin:0}iframe{width:100vw;height:100vh;display:block;border:0}</style>' +
          '<iframe></iframe><script type="module" src="/browser-flow.js"></script>')
      } else if (["/browser-flow.js", "/recovery-flow.js", "/layout-flow.js", "/workspace-flow.js", "/project-flow.js"].includes(path)) {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8")
        res.end(await readFile(new URL("." + path, import.meta.url)))
      } else if (path === "/fixture-mcp" && req.method === "POST") {
        assert.equal(req.headers.authorization, "Bearer temporary-mcp-token")
        const { method, id, params } = JSON.parse(await readBody(req))
        if (method === "notifications/initialized") { res.writeHead(202).end(); return }
        let result
        if (method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} } }
        else if (method === "tools/list") result = { tools: [{ name: "lookup", inputSchema: { type: "object" } }] }
        else {
          assert.equal(method, "tools/call")
          assert.deepEqual(params, { name: "lookup", arguments: { value: 7 } })
          assert.equal(++remoteCalls, 1)
          result = { content: [{ type: "text", text: "verified remote response" }] }
        }
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify({ jsonrpc: "2.0", id, result }))
      } else if (path === "/fixture-calls") {
        res.end(String(remoteCalls))
      } else if (path === "/api-origin") {
        res.end(apiOrigin)
      } else if (path === "/catalog-started") {
        await catalogStarted.promise
        res.end()
      } else if (req.method === "POST" && path === "/release-catalog") {
        releaseCatalog.resolve()
        res.end()
      } else if (req.method === "POST" && path === "/continue") {
        continueStream.resolve()
        res.end()
      } else if (req.method === "POST" && path === "/legacy-bootstrap") {
        legacyBootstrap = true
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
        // Inject the permission fixture before the bundle reopens the real IndexedDB handles.
        if (file === "index.html") {
          const fixture = `<script>
            if (sessionStorage.getItem("test-no-opfs")) {
              navigator.storage.getDirectory = () => {
                window.opfsCalls = (window.opfsCalls || 0) + 1
                return Promise.reject(new Error("OPFS unavailable"))
              }
            }
            if (sessionStorage.getItem("test-directory-permission") === "prompt") {
              const proto = FileSystemHandle.prototype;
              const query = proto.queryPermission, request = proto.requestPermission;
              proto.queryPermission = function(options) {
                if (this.name === "Project" && sessionStorage.getItem("test-directory-permission") === "prompt")
                  return Promise.resolve("prompt");
                return query.call(this, options);
              };
              proto.requestPermission = function(options) {
                if (this.name === "Project") sessionStorage.setItem("test-directory-permission", "requested");
                return request.call(this, options);
              };
            }
          </script>`
          res.end(data.toString().replace("<head>", "<head>" + fixture))
        } else res.end(data)
      } else { res.writeHead(404).end() }
    } catch { res.writeHead(404).end() }
  })
  let browser
  let closed
  let timer
  try {
    await mkdir(downloads)
    await mkdir(join(profile, "Default"))
    await writeFile(join(profile, "Default", "Preferences"), JSON.stringify({
      download: { default_directory: downloads, prompt_for_download: false },
      profile: { default_content_setting_values: { automatic_downloads: 1 } }
    }))
    appOrigin = await listen(site)
    apiOrigin = await listen(api)
    browser = spawn(executable, ["--headless=new", "--disable-gpu", "--disable-background-networking", "--disable-popup-blocking",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--no-first-run",
      "--window-size=1440,1000", "--user-data-dir=" + profile, appOrigin + "/runner"], { windowsHide: true, stdio: "ignore" })
    closed = once(browser, "close")
    const exited = closed.then(([code]) => { throw new Error("Browser exited early: " + code) })
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Browser test timed out")), 90_000) })
    await Promise.race([completed.promise, exited, timeout])
    assert.deepEqual(await readFile(join(downloads, "旅行笔记.md")), Buffer.from("第一行，Smith。\n第二行 🧭\n"))
    assert.equal((await readFile(join(downloads, "空白.txt"))).length, 0)
    // Chrome finishes downloads asynchronously after the page reports completion.
    let zipName
    const deadline = Date.now() + 5000
    do {
      zipName = (await readdir(downloads)).find(name => name.endsWith(".zip"))
      if (zipName) break
      await delay(100)
    } while (Date.now() < deadline)
    assert.ok(zipName, "Missing multi-file ZIP download")
    const zip = await readFile(join(downloads, zipName))
    for (const [name, bytes] of [["docs/upload-a.bin", Buffer.from([0, 255, 19])], ["docs/upload-b.txt", Buffer.from("second upload")]]) {
      const pos = zip.indexOf(Buffer.from(name))
      assert.ok(pos >= 30, "ZIP omitted " + name)
      const extra = zip.readUInt16LE(pos - 2)
      const data = pos + Buffer.byteLength(name) + extra
      assert.deepEqual(zip.subarray(data, data + bytes.length), bytes)
    }
    assert.ok(requests.length >= 6)
    assert.equal(requests.filter(req => !req.body.stream).length, 2, "Saving the provider triggered an extra generation")
    assert.ok(probes.some(probe => probe.service === "alpha" && probe.key === credentials.alpha))
    assert.ok(probes.some(probe => probe.service === "beta" && probe.key === credentials.beta))
    assert.ok(probes.some(probe => probe.service === "alpha" && probe.key === "Bearer invalid-fixture-key"))
    assert.ok(probes.every(probe => probe.key === credentials[probe.service] ||
      (probe.service === "alpha" && probe.key === "Bearer invalid-fixture-key")), "A probe used another service's key")
    const selected = prompt => {
      const matches = requests.filter(({ body }) => wireMessages(body).findLast(msg => msg.role === "user")?.content === prompt)
      assert.equal(matches.length, 1, prompt)
      return matches[0]
    }
    for (const [prompt, service, model] of [
      ["pinned after new default", "alpha", "shared-model"],
      ["switch to beta", "beta", "shared-model"],
      ["switch back to alpha", "alpha", "alternate"],
      ["follow global default", "beta", "shared-model"],
      ["legacy migration", "alpha", "alternate"],
    ]) {
      const { body, service: actual } = selected(prompt)
      assert.equal(actual, service, prompt)
      assert.equal(body.model, model, prompt)
    }
    assert.ok(wireMessages(selected("switch to beta").body).some(msg => msg.content === "stream fixture"), "switch lost early history")
    assert.ok(selected("switch back to alpha").body.messages.some(msg => msg.content === "beta / shared-model / switch to beta"),
      "switching back lost the other provider's answer")
    assert.ok(!wireMessages(selected("follow global default").body).some(msg => msg.content === "stream fixture"), "new chat included another chat's history")
    assert.ok(!requests.some(req => wireMessages(req.body).some(msg => msg.content === "removed provider fixture")),
      "Deleting a pinned provider rerouted its conversation to another endpoint")
  } finally {
    clearTimeout(timer)
    continueStream.resolve()
    releaseCatalog.resolve()
    catalogStarted.resolve()
    browser?.kill()
    await closed?.catch(() => {})
    for (const server of [site, api]) { server.closeAllConnections(); server.close() }
    if (dirname(resolve(profile)) === temporary)
      await rm(profile, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 })
  }
})
