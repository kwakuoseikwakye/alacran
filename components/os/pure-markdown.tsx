import React from "react"

/**
 * Markdown as React text nodes — never HTML strings, so text an AI or a file
 * wrote can never run as markup. `compact` is the skill viewer's dense style
 * (byte-identical to what it always rendered); `reading` is the chat's, with
 * real paragraphs and lists, numbered ones included.
 *
 * ponytail: line-based, not a parser. Nested lists, tables and links render as
 * their plain text; reach for a real parser only if answers start needing them.
 */
export type MarkdownVariant = "compact" | "reading"

function inline(text: string, variant: MarkdownVariant = "compact"): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return variant === "reading" ? <strong key={i}>{part.slice(2, -2)}</strong> : <strong key={i} className="font-semibold text-os-text">{part.slice(2, -2)}</strong>
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return variant === "reading" ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        <code key={i} className="rounded bg-os-surface2 px-1 py-0.5 font-mono text-[11px] text-os-accent border border-os-border/40">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={i}>{part}</span>
  })
}

const BULLET = /^\s*[-*]\s/
const NUMBERED = /^\s*(\d{1,3})[.)]\s/

function readingMarkdown(src: string): React.ReactElement {
  const blocks: React.ReactNode[] = []
  let key = 0
  let para: string[] = []
  let list: { ordered: boolean; start: number; items: string[] } | null = null
  let fence: string[] | null = null

  const flushPara = () => {
    if (para.length) {
      const lines = para
      blocks.push(
        <p key={key++}>
          {lines.flatMap((l, i) => (i === 0 ? inline(l, "reading") : [<br key={`b${i}`} />, ...inline(l, "reading")]))}
        </p>
      )
    }
    para = []
  }
  const flushList = () => {
    if (list) {
      const items = list.items.map((item, i) => <li key={i}>{inline(item, "reading")}</li>)
      blocks.push(list.ordered ? <ol key={key++} start={list.start}>{items}</ol> : <ul key={key++}>{items}</ul>)
    }
    list = null
  }

  for (const line of src.replace(/\r\n/g, "\n").split("\n")) {
    if (line.trim().startsWith("```")) {
      if (fence) {
        blocks.push(<pre key={key++}><code>{fence.join("\n")}</code></pre>)
        fence = null
      } else {
        flushPara()
        flushList()
        fence = []
      }
      continue
    }
    if (fence) {
      fence.push(line)
      continue
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    const numbered = NUMBERED.exec(line)
    if (heading) {
      flushPara()
      flushList()
      const Tag = (["h3", "h4", "h5"] as const)[heading[1].length - 1]
      blocks.push(<Tag key={key++}>{inline(heading[2], "reading")}</Tag>)
    } else if (/^---\s*$/.test(line)) {
      flushPara()
      flushList()
      blocks.push(<hr key={key++} />)
    } else if (BULLET.test(line) || numbered) {
      flushPara()
      const ordered = Boolean(numbered)
      if (!list || list.ordered !== ordered) {
        flushList()
        list = { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] }
      }
      list.items.push(line.replace(ordered ? NUMBERED : BULLET, ""))
    } else if (line.trim() === "") {
      flushPara()
      flushList()
    } else {
      flushList()
      para.push(line)
    }
  }
  if (fence) blocks.push(<pre key={key++}><code>{(fence as string[]).join("\n")}</code></pre>)
  flushPara()
  flushList()
  return <div className="chat-md">{blocks}</div>
}

export function PureMarkdown({ src, variant = "compact" }: { src: string; variant?: MarkdownVariant }) {
  if (variant === "reading") return readingMarkdown(src)
  const elements: React.ReactNode[] = []
  let codeFence: string[] | null = null
  let key = 0

  const normalized = src.replace(/\r\n/g, '\n')

  for (const line of normalized.split('\n')) {
    if (line.trim().startsWith('```')) {
      if (codeFence) {
        elements.push(
          <pre key={key++} className="my-2.5 overflow-x-auto rounded border border-os-border bg-os-bg p-3 font-mono text-[11px] leading-relaxed text-os-muted">
            {codeFence.join('\n')}
          </pre>
        )
        codeFence = null
      } else {
        codeFence = []
      }
      continue
    }
    if (codeFence) {
      codeFence.push(line)
      continue
    }
    if (/^#\s/.test(line)) {
      elements.push(<h1 key={key++} className="mb-1.5 mt-4 text-base font-bold text-os-text">{inline(line.slice(2))}</h1>)
    } else if (/^##\s/.test(line)) {
      elements.push(<h2 key={key++} className="mb-1.5 mt-3.5 font-mono text-xs font-bold uppercase tracking-wider text-os-dim">{inline(line.slice(3))}</h2>)
    } else if (/^###\s/.test(line)) {
      elements.push(<h3 key={key++} className="mt-2 text-xs font-semibold text-os-text">{inline(line.slice(4))}</h3>)
    } else if (/^---\s*$/.test(line)) {
      elements.push(<hr key={key++} className="my-3 border-os-border" />)
    } else if (/^\s*[-*]\s/.test(line)) {
      elements.push(
        <div key={key++} className="flex gap-2 text-xs leading-relaxed text-os-muted my-0.5">
          <span className="text-os-accent">·</span>
          <span>{inline(line.replace(/^\s*[-*]\s/, ''))}</span>
        </div>
      );
    } else if (line.trim() === '') {
      elements.push(<div key={key++} className="h-2" />)
    } else {
      elements.push(<p key={key++} className="text-xs leading-relaxed text-os-muted">{inline(line)}</p>)
    }
  }

  if (codeFence) {
    elements.push(
      <pre key={key++} className="my-2.5 overflow-x-auto rounded border border-os-border bg-os-bg p-3 font-mono text-[11px] leading-relaxed text-os-muted">
        {codeFence.join('\n')}
      </pre>
    )
  }

  return <div className="space-y-1">{elements}</div>
}
