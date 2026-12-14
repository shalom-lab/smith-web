import assert from "node:assert/strict"
import test from "node:test"
import "fake-indexeddb/auto"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"

class Storage {
  getItem(key) { return this[key] ?? null }
  setItem(key, value) { this[key] = String(value) }
  removeItem(key) { delete this[key] }
}

test("Web host composes MCP and delegation independently of local permissions", async t => {
  const server = await createServer({
    configFile: false, esbuild: { jsx: "automatic" }, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  t.after(() => server.close())
  globalThis.window = new EventTarget()
  Object.defineProperty(globalThis, "localStorage", { value: new Storage(), configurable: true })
  Object.defineProperty(navigator, "locks", { value: { request: async (name, options, run) => run({ name }) } })
  const { openWebHost } = await server.ssrLoadModule("/src/host.ts")
  const { SettingsPage } = await server.ssrLoadModule("/src/SettingsPage.tsx")
  const role = { name: "reader", systemPrompt: "Read", maxModelRequests: 4, readWorkspace: false }
  localStorage.setItem("smith:agent-role:reader", JSON.stringify(role))
  localStorage.setItem("smith:mcp:docs", "https://example.invalid/")
  localStorage.setItem("smith:tool-permission:write_file", "deny")

  for (const options of [undefined, { mcp: true }, { multiAgent: true }, { mcp: true, multiAgent: true }]) {
    await t.test(JSON.stringify(options) ?? "defaults", async t => {
      const host = await openWebHost(options)
      t.after(() => host.close())
      const settings = host.agentSettings
      const names = host.listTools().map(tool => tool.name)
      assert.ok(names.includes("read_file"))
      assert.equal(settings.grants.get("write_file").permission, "deny")
      assert.equal(names.includes("spawn_agent"), !!options?.multiAgent)
      assert.equal(!!settings.team, !!options?.multiAgent)
      assert.equal(!!settings.mcp, !!options?.mcp)
      for (const [section, enabled] of [["mcp", options?.mcp], ["agents", options?.multiAgent]]) {
        if (enabled) continue
        globalThis.location = { hash: "#settings/" + section }
        const html = renderToStaticMarkup(createElement(SettingsPage, { host, settings: host.settings() }))
        assert.ok(!html.includes(location.hash))
        assert.match(html, /href="#settings\/models" aria-current="page"/)
      }
      if (options?.multiAgent) assert.deepEqual(settings.team.list(), [role])
      else {
        assert.throws(() => settings.saveRole(role), /未启用/)
        assert.throws(() => settings.removeRole(role.name), /未启用/)
      }
      if (options?.mcp) {
        assert.equal(settings.services()[0].namespace, "docs")
        assert.deepEqual(settings.mcp.list(), [])
      } else {
        assert.deepEqual(settings.services(), [])
        await assert.rejects(settings.connect("docs", "invalid", ""), /未启用/)
        await assert.rejects(settings.disconnect("docs", true), /未启用/)
      }
    })
  }
})
