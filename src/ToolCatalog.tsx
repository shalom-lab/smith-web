import type { smithToolCategories, ToolInfo } from "smith-agent-harness"
import { Icon } from "./Icons"

const labels = new Map<string, string>(Object.entries({
  file: "工作区文件", history: "会话历史", note: "会话笔记", plan: "任务计划", status: "运行状态",
  diagnostics: "诊断", model: "模型", prompt: "提示词预设", discovery: "工具发现", interaction: "用户交互",
  delegation: "Agent 委派", other: "其他工具"
} satisfies Record<keyof typeof smithToolCategories, string>))

export function ToolCatalog({ tools }: { tools: readonly ToolInfo[] }) {
  const groups = new Map<string, ToolInfo[]>()
  for (const tool of tools) {
    const group = groups.get(tool.category)
    if (group) group.push(tool)
    else groups.set(tool.category, [tool])
  }
  return <div className="tool-catalog">{[...groups].map(([category, entries]) => <section key={category}>
    <h3>{labels.get(category) ?? category}</h3>
    {entries.map(tool => <article key={tool.name}><div>
      <Icon name="terminal" size={15}/><strong>{tool.name}</strong>
      <small>{tool.source.kind === "mcp" ? "MCP" : tool.source.kind === "local" ? "本地" : "内置"}</small>
    </div><p>{tool.description}</p></article>)}
  </section>)}</div>
}
