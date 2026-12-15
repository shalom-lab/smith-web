import { lazy, memo, Suspense, useMemo } from "react"

const MarkdownBody = lazy(() => import("./MarkdownBody"))
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="formatted"><Suspense fallback={<p className="literal">{text}</p>}><MarkdownBody text={text}/></Suspense></div>
})

export function previewType(path: string) {
  if (/\.(md|markdown)$/i.test(path)) return "markdown"
  if (/\.html?$/i.test(path)) return "html"
  return undefined
}

export function FilePreview({ path, text }: { path: string; text: string }) {
  switch (previewType(path)) {
    case "html": return <HtmlPreview text={text}/>
    case "markdown": return <Markdown text={text}/>
    default: return <pre>{text}</pre>
  }
}

export function HtmlPreview({ text }: { text: string }) {
  const source = useMemo(() => {
    // A template is inert. Strip navigation before passing the document to
    // an opaque-origin frame. CSP also blocks subrequests in inline CSS.
    const template = document.createElement("template")
    template.innerHTML = text
    template.content.querySelectorAll("script, iframe, frame, object, embed, meta, base, link, template, svg, math").forEach(el => el.remove())
    for (const el of template.content.querySelectorAll("*"))
      for (const attr of [...el.attributes])
        if (attr.name.startsWith("on") || ["href", "action", "formaction", "target", "is", "srcdoc"].includes(attr.name)) el.removeAttribute(attr.name)
    return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">` + template.innerHTML
  }, [text])
  return <iframe className="sw-html-preview" title="HTML 预览" sandbox="" referrerPolicy="no-referrer" srcDoc={source}/>
}
