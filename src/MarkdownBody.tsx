import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

const plugins = [remarkGfm]
export default function MarkdownBody({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={plugins} components={{
    img: ({ alt }) => <span>{alt}</span>,
    a: ({ href, children }) => /^https?:\/\//i.test(href ?? "") ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>
  }}>{text}</ReactMarkdown>
}
