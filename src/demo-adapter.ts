import { success, type LLMAdapter, type ModelRequest, type Reply, type Result } from "smith-agent-harness"

function response(content: string): Result<Reply> { return success({ role: "assistant", content }) }

function toolFor(input: string) {
  const remote = /^调用\s+(mcp__\S+)(?:\s+([\s\S]+))?$/.exec(input)
  if (remote) return { name: remote[1], args: JSON.parse(remote[2] ?? "{}") }
  const write = /^(?:写入|write)\s+([^\n]+)\r?\n([\s\S]*)$/i.exec(input)
  if (write) return { name: "write_file", args: { path: write[1].trim(), text: write[2], expectedRevision: null } }
  const read = /^(?:读取|read)\s+(.+)$/i.exec(input)
  if (read) return { name: "read_file", args: { path: read[1].trim() } }
  if (/^(?:提问|ask)$/i.test(input)) return { name: "ask_user", args: {
    questions: [{ id: "topic", kind: "text", prompt: "你想在这个工作区里做什么？" }]
  } }
  if (/计划|plan/i.test(input)) return { name: "plan", args: { action: "read" } }
  return null
}

function findCall(messages: ModelRequest["messages"], id: string) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role === "assistant") {
      const call = msg.calls?.find(item => item.id === id)
      if (call) return call
    }
  }
  return undefined
}

/** A small deterministic fixture for exercising Smith's public tool loop with the network offline. */
export const demoAdapter: LLMAdapter = {
  async generate({ messages, tools }, signal) {
    signal.throwIfAborted()
    const planning = messages.some(message => message.role === "system" && message.content.includes("[Plan]"))
    const last = messages.at(-1)
    if (last?.role === "user" && tools.some(tool => tool.name === "spawn_agent")) {
      const delegate = /^委派\s+(\S+)\s+([\s\S]+)$/.exec(last.content.trim())
      if (delegate) return success({ role: "assistant", content: "", calls: [{
        id: crypto.randomUUID(), name: "spawn_agent", args: { role: delegate[1], task: delegate[2] }
      }] })
    }
    if (last?.role === "tool") {
      if (!last.result.ok) return response("工具返回：" + last.result.msg)
      const call = findCall(messages, last.callId)
      const name = call?.name
      const data = last.result.data
      if (name === "read_file" && data && typeof data === "object" && "text" in data) {
        const more = "nextOffset" in data && data.nextOffset !== null
        return response(String(data.text) + (more ? "\n\n（这里只展示第一页，完整内容可在文件面板查看。）" : ""))
      }
      if (name === "write_file" && data && typeof data === "object" && "path" in data)
        return response("已写入 " + String(data.path) + "。可以在工作区文件面板打开它。")
      if (name?.startsWith("mcp__")) return response(JSON.stringify(data))
      if (name === "spawn_agent" && data && typeof data === "object" && "text" in data && "agentId" in data)
        return response(String(data.agentId) + " 返回了报告。\n\n" + String(data.text))
      if (name === "plan") {
        const args = call?.args
        if (args && typeof args === "object" && "action" in args && args.action === "read") {
          if (!data || typeof data !== "object" || !("version" in data) || typeof data.version !== "number")
            return response("未能读取计划的当前版本。")
          return success({ role: "assistant", content: "", calls: [{ name, id: crypto.randomUUID(), args: {
            action: "replace", expectedVersion: data.version, steps: [
              { description: "确定任务目标", status: "completed" }, { description: "准备工作区文件", status: "in_progress" },
              { description: "检查并交付结果", status: "pending" }
            ]
          } }] })
        }
        if (planning) return response("规划完成，未修改文件。\n\n1. 确定任务目标和交付内容。\n2. 核对工作区文件与所需权限。\n3. 在 Build 模式执行后检查结果。")
        return response("已保存这次演示的三步计划：确定任务目标、准备工作区文件、检查并交付结果。")
      }
      if (name === "ask_user") return response("已收到你的回答。本地演示完成了这次提问。")
      if (name !== "expand_tool") return response("工具已执行。")
    }
    const user = [...messages].reverse().find(msg => msg.role === "user")
    let tool
    try { tool = toolFor(user?.content.trimStart() ?? "") }
    catch { return response("工具参数需要使用 JSON 格式。") }
    if (planning && tool?.name !== "read_file" && tool?.name !== "ask_user") tool = toolFor("计划")
    if (!tool) return response("本地演示可以实际调用 Smith 的工具。输入「计划」生成任务计划，输入「读取 文件名」读取工作区文件，或输入「写入 文件名」并在下一行填写内容。输入「提问」可以体验交互问答。")
    const call = tools.some(entry => entry.name === tool.name) ? tool : { name: "expand_tool", args: { name: tool.name } }
    return success({ role: "assistant", content: "", calls: [{ ...call, id: crypto.randomUUID() }] })
  }
}
