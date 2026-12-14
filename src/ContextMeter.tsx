import { useEffect, useId, useMemo, useRef, useState } from "react"
import type { AgentMode, ContextUsage, ContextUsageSnapshot, InputRoute } from "smith-agent-harness"
import type { WebHost } from "./host"
import { Icon } from "./Icons"
import "./ContextMeter.css"

const categories = {
  overhead: ["请求结构", "#a6aeab"], system: ["系统提示词", "#6a7692"],
  tools: ["工具定义", "#8c67c4"], instructions: ["任务指导", "#be8429"],
  memory: ["记忆", "#ac547e"], plan: ["任务计划", "#936232"], workspace: ["工作区材料", "#408776"],
  conversation: ["对话消息", "#557eb6"], toolCalls: ["工具调用", "#be6552"],
  toolResults: ["工具返回结果", "#24858c"], unattributed: ["未细分", "#89957a"]
} satisfies Record<ContextUsage["breakdown"][number]["category"], [string, string]>
const unitLabels = { bytes: "字节", tokens: "tokens", units: "计量单位" }
const number = new Intl.NumberFormat("zh-CN")
const percent = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 })
const percentage = (value: number) => value > 0 && value < 0.05 ? "<0.1%" : percent.format(value) + "%"

interface Props {
  mode: AgentMode
  lastMode?: AgentMode
  host: WebHost | null
  sessionId: string | null
  workspaceId?: string
  projectId?: string
  draft: string
  model: InputRoute
  modelLabel: string
  textOnly: boolean
  snapshot?: ContextUsageSnapshot | null
  available: boolean
  busy: boolean
  historyTail?: string
}

export function ContextMeter({ host, mode, lastMode, sessionId, workspaceId, projectId, draft, model, modelLabel, textOnly, snapshot, available, busy, historyTail }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const [opened, setOpened] = useState(false)
  const input = draft.trim()
  const { providerId, modelName, routeKey } = model
  const modelChanged = snapshot && ((snapshot.providerId !== undefined && snapshot.providerId !== providerId)
    || (snapshot.modelName !== undefined && snapshot.modelName !== modelName))
  const wantsPreview = available && !busy && (!snapshot || !!input || modelChanged || mode !== (lastMode ?? "execute"))
  const scope = useMemo(() => ({ sessionId, mode, location: { workspaceId, projectId }, model: { providerId, modelName, routeKey }, textOnly, historyTail }),
    [sessionId, mode, workspaceId, projectId, providerId, modelName, routeKey, textOnly, historyTail])
  const request = useMemo(() => wantsPreview && host ? { host, scope, input } : null, [wantsPreview, host, scope, input])
  const [preview, setPreview] = useState<{ request: NonNullable<typeof request>; usage?: ContextUsage; error?: string }>()
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const result = await request.host.previewContextUsage(request.scope.sessionId, request.input, request.scope.model, controller.signal, request.scope.mode)
        if (!controller.signal.aborted) setPreview(result.ok ? { request, usage: result.data } : { request, error: result.msg })
      } catch (error) {
        if (!controller.signal.aborted) setPreview({ request, error: error instanceof Error ? error.message : String(error) })
      }
    }, 400)
    return () => { clearTimeout(timer); controller.abort() }
  }, [request])
  useEffect(() => {
    if (!opened) return
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Element)) return
      if (!ref.current?.contains(event.target) && !event.target.closest(".composer textarea")) setOpened(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") { setOpened(false); trigger.current?.focus() }
    }
    document.addEventListener("pointerdown", dismiss)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", onKey) }
  }, [opened])
  const current = request && preview?.request === request ? preview : undefined
  // 输入变化时保留同一上下文的上次估算；切换模型或会话后不能沿用。
  const retained = request && preview?.request.scope === scope && preview.request.host === host ? preview : undefined
  const estimate = retained ? retained.usage : !modelChanged ? snapshot?.usage : undefined
  const usage = available ? wantsPreview ? estimate : snapshot?.usage : undefined
  const source = wantsPreview ? "待发送估算" : "最近请求"
  const empty = !available ? "暂无可用数据" : current?.error || (wantsPreview ? "正在估算…" : "尚无请求快照")
  const lastModel = [snapshot?.providerId, snapshot?.modelName].filter(Boolean).join(" / ")
  const unit = usage && unitLabels[usage.unit]
  return <div className="context-meter" ref={ref}>
    <button type="button" ref={trigger} className="context-trigger" aria-label="上下文占用" aria-busy={Boolean(request && !current)} title={request && !current ? "正在更新估算" : "上下文占用"} disabled={!available}
      aria-expanded={opened} aria-controls={opened ? panelId : undefined} onClick={() => setOpened(!opened)}>
      <span className="context-ring" aria-hidden="true" style={{ backgroundImage:
        `conic-gradient(#648046 ${Math.min(usage?.usedPercent ?? 0, 100)}%, #cdd2c4 0)` }}/>
      <span>上下文 {usage ? percentage(usage.usedPercent) : "—"}</span>
      {usage && <small>{wantsPreview ? "预计" : "上次"}</small>}
    </button>
    {opened && <section className="context-panel" id={panelId} aria-label="上下文用量明细">
      <header><h2>上下文占用</h2><button type="button" className="icon-button" aria-label="关闭用量明细"
        onClick={() => { setOpened(false); trigger.current?.focus() }}><Icon name="x" size={16}/></button></header>
      <p className="context-source">{source}{(wantsPreview || lastModel) && " · "}{wantsPreview ? modelLabel : lastModel}</p>
      {usage ? <>
        <div className="usage-total"><strong>{percentage(usage.usedPercent)} 已用</strong>
          <span>{number.format(usage.used)} / {number.format(usage.window)} {unit}</span></div>
        <div className="usage-bar" aria-hidden="true">{usage.breakdown.map(part =>
          <i key={part.category} style={{ width: part.percent + "%", backgroundColor: categories[part.category][1] }}/>)}
          <i className="reserved-segment" style={{ width: (usage.reserved / usage.window * 100) + "%" }}/></div>
        <dl className="usage-parts">{usage.breakdown.map(part => <div key={part.category}>
          <dt><i style={{ backgroundColor: categories[part.category][1] }}/>{categories[part.category][0]}</dt>
          <dd>{number.format(part.amount)} <small>{percentage(part.percent)}</small></dd>
        </div>)}</dl>
        <dl className="usage-limits"><div><dt>回复预留</dt><dd>{number.format(usage.reserved)} {unit}</dd></div>
          <div><dt>剩余可用</dt><dd>{number.format(usage.remaining)} {unit}</dd></div></dl>
        <p className="context-note">{usage.unit === "bytes" ? "按请求的 UTF-8 字节估算，各分项占比以总预算为基准。" : "按宿主的计数器估算，各分项占比以总预算为基准。"}</p>
      </> : <p className="context-note" role="status">{empty}</p>}
    </section>}
  </div>
}
