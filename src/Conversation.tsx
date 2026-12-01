import { memo, useState } from "react"
import type { Answer, Pending, SessionStatus, StoredMessage, ToolCall, Result } from "smith-agent-harness"
import { Icon } from "./Icons"

const logo = import.meta.env.BASE_URL + "smith-logo.svg"
const codeFence = String.fromCharCode(96).repeat(3)
const inlineMarks = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g

/** Keep model output as React text, including any markup supplied by a tool. */
function FormattedText({ text }: { text: string }) {
  function inline(line: string) {
    return line.split(inlineMarks).map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
      if (part.startsWith(String.fromCharCode(96)) && part.endsWith(String.fromCharCode(96)) && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>
      return part
    })
  }
  return <div className="formatted">{text.split(codeFence).map((block, i) => {
    if (i % 2) {
      const nl = block.indexOf("\n")
      return <pre key={i}><code>{nl >= 0 ? block.slice(nl + 1) : block}</code></pre>
    }
    return block.trim().split(/\n\s*\n/).filter(Boolean).map((part, j) => {
      const lines = part.split("\n")
      if (lines.every(line => /^\s*[-*] /.test(line))) return <ul key={i+"-"+j}>{lines.map((s,k) => <li key={k}>{inline(s.replace(/^\s*[-*] /,""))}</li>)}</ul>
      return <div className="prose-block" key={i+"-"+j}>{lines.map((line,k) => {
        const heading = line.match(/^#{1,6}\s+(.*)/)
        return heading ? <h3 key={k}>{inline(heading[1])}</h3> : <div key={k}>{inline(line)}</div>
      })}</div>
    })
  })}</div>
}

export function TextMessage({ user, text, progress }: { user?: boolean; text: string; progress?: string }) {
  return <article className={"message" + (user ? " user-message" : "")}>
    <span className={"msg-avatar" + (user ? " human" : "")}>{user ? <Icon name="user" size={15}/> : <img src={logo} alt=""/>}</span>
    <div className="msg-body"><strong className="msg-by">{user ? "你" : "Smith"}</strong>
      {user ? <p className="literal">{text}</p> : <FormattedText text={text}/>}
      {progress && <span className="run-progress" role="status"><span className="pulse-dot"/>{progress}</span>}
    </div>
  </article>
}

function ToolRecord({ call, result }: { call: ToolCall; result?: Result<unknown> }) {
  const [open, setOpen] = useState(false)
  return <details className="tool-record" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Icon name="terminal" size={14}/><code>{call.name}</code>
      <span>{result ? (result.ok ? "已完成" : "未完成") : "等待结果"}</span><Icon name="chevron" size={13}/></summary>
    {open && <><pre>{JSON.stringify(call.args,null,2)}</pre>
      {result && <pre>{result.ok ? JSON.stringify(result.data,null,2) : result.msg}</pre>}</>}
  </details>
}

function PartialReply({ text }: { text: string }) {
  const [feedback, setFeedback] = useState("")
  async function copy() {
    try { await navigator.clipboard.writeText(text); setFeedback("已复制") }
    catch { setFeedback("浏览器未允许复制，可以选中正文手动复制。") }
  }
  return <div className="partial-reply"><span>已达到输出上限</span>
    <button type="button" className="text-action" onClick={() => void copy()}>复制回复</button>
    {feedback && <span role="status">{feedback}</span>}</div>
}

export const History = memo(function History({ messages }: { messages: StoredMessage[] }) {
  const results = new Map(messages.filter(msg => msg.role === "tool").map(msg => [msg.callId, msg.result]))
  return <>{messages.map(msg => {
    if (msg.role !== "assistant" && msg.role !== "user") return null
    return <div key={msg.id}>{msg.content && <TextMessage user={msg.role === "user"} text={msg.content}/>}
      {msg.role === "assistant" && msg.stopReason === "length" && <PartialReply text={msg.content}/>}
      {msg.role === "assistant" && msg.calls?.map(call => <ToolRecord key={call.id} call={call} result={results.get(call.id)}/>)}
    </div>
  })}</>
})

type CheckResult = "completed" | "not_completed" | "unknown" | null
export function OperationRecovery({ toolName, disabled, onCheck, onRetry }: {
  toolName: string; disabled: boolean; onCheck: () => Promise<CheckResult>; onRetry: () => Promise<unknown>
}) {
  const [result, setResult] = useState<CheckResult>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  async function check() {
    setBusy(true)
    try { setResult(await onCheck()) }
    finally { setBusy(false) }
  }
  async function retry() {
    setConfirming(false); setResult(null); setBusy(true)
    try { await onRetry() }
    finally { setBusy(false) }
  }
  return <section className="interaction"><h3><Icon name="clock"/>待核实的工具操作</h3>
    <p><code>{toolName}</code> 的执行结果需要核实。</p>
    {result === "unknown" && <p role="status">工具暂时无法确定执行结果。</p>}
    {result === "not_completed" && <p role="status">已核实该操作未完成。</p>}
    {confirming ? <><p>再次执行 <code>{toolName}</code>？</p>
      <div className="actions"><button className="secondary" onClick={() => setConfirming(false)}>取消</button>
        <button className="primary" disabled={disabled || busy} onClick={() => void retry()}>确认重新执行</button></div></>
      : <div className="actions"><button type="button" className="secondary" disabled={disabled || busy} onClick={() => void check()}>核实写入结果</button>
        {result === "not_completed" && <button type="button" className="primary" disabled={disabled || busy}
          onClick={() => setConfirming(true)}>重新执行</button>}</div>}
  </section>
}

export function Questions({ pending, onAnswer, onStop }: { pending: Pending; onAnswer: (value: Answer[]) => void; onStop: () => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [other, setOther] = useState<Record<string, boolean>>({})
  function answer(id: string, updated: Partial<Answer>) {
    setAnswers(prev => ({ ...prev, [id]: { ...prev[id], questionId: id, ...updated } }))
  }
  const valid = pending.questions.every(q => {
    const a = answers[q.id]
    return q.kind === "text" ? Boolean(a?.text?.trim()) :
      (!other[q.id] || Boolean(a?.otherText?.trim())) && Boolean(a?.optionIds?.length || a?.otherText?.trim())
  })
  return <form className="interaction" onSubmit={e => { e.preventDefault(); if (valid) onAnswer(pending.questions.map(q => answers[q.id])) }}>
    <h3><Icon name="chat"/>Smith 需要你补充信息</h3>
    {pending.context && <p>{pending.context}</p>}
    {pending.questions.map(q => <fieldset key={q.id}><legend>{q.prompt}</legend>
      {q.kind === "text" ? <textarea aria-label={q.prompt} value={answers[q.id]?.text ?? ""} required
        onChange={e => answer(q.id, { text: e.target.value })}/> : <>
        {q.options.map(option => <label className="choice" key={option.id}><input
          type={q.kind === "single_select" ? "radio" : "checkbox"} name={q.id}
          checked={answers[q.id]?.optionIds?.includes(option.id) ?? false}
          onChange={e => {
            const ids = answers[q.id]?.optionIds ?? []
            if (q.kind === "single_select") {
              setOther(old => ({ ...old, [q.id]: false }))
              answer(q.id, { optionIds: [option.id], otherText: undefined })
            } else answer(q.id, { optionIds: e.target.checked ? [...ids, option.id] : ids.filter(id => id !== option.id) })
          }}/> {option.label}</label>)}
        {q.allowOther && <><label className="choice"><input type={q.kind === "single_select" ? "radio" : "checkbox"}
          name={q.id} checked={other[q.id] ?? false} onChange={e => {
            const checked = e.target.checked
            setOther(old => ({ ...old, [q.id]: checked }))
            answer(q.id, { optionIds: q.kind === "single_select" ? [] : answers[q.id]?.optionIds, otherText: checked ? "" : undefined })
          }}/> 其他答案</label>
          {other[q.id] && <input type="text" aria-label={q.prompt + "的其他答案"} required
            value={answers[q.id]?.otherText ?? ""} onChange={e => answer(q.id, {otherText: e.target.value})}/>}</>}
      </>}
    </fieldset>)}
    <div className="actions"><button type="button" className="secondary" onClick={onStop}>结束此轮</button>
      <button type="submit" className="primary" disabled={!valid}>提交回答</button></div>
  </form>
}

type Approval = Extract<SessionStatus, { status: "waiting_approval" }>["pending"]
export function ApprovalRequest({ pending, onDecide }: { pending: Approval; onDecide: (allow: boolean) => void }) {
  return <section className="interaction"><h3><Icon name="shield"/>工具调用需要确认</h3>
    <p>Smith 请求执行 <code>{pending.call.name}</code>。</p><pre>{pending.preview}</pre>
    <div className="actions"><button className="secondary" onClick={() => onDecide(false)}>拒绝</button>
      <button className="primary" onClick={() => onDecide(true)}>批准执行</button></div>
  </section>
}
