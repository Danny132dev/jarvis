import { Fragment, type ReactNode } from 'react'

/**
 * A small Markdown renderer that builds React elements — never raw HTML — so
 * model-written text and vault notes cannot inject markup. Covers what JARVIS
 * and an Obsidian note actually use: headings, lists, quotes, code, emphasis,
 * links, [[wikilinks]] and #tags.
 */

type Props = { text: string; onWikiLink?: (target: string) => void }

const safeHref = (url: string) => (/^https?:\/\//i.test(url) ? url : null)

function inline(text: string, onWikiLink?: (t: string) => void, key = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\s][^*]*\*)|(~~[^~]+~~)|(\[\[[^\]]+\]\])|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)]+)|((?:^|\s)#[A-Za-z][\w/-]*)/g
  let last = 0
  let m: RegExpExecArray | null
  let n = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    const k = `${key}-${n++}`
    if (m[1]) out.push(<code key={k}>{t.slice(1, -1)}</code>)
    else if (m[2] || m[3]) out.push(<strong key={k}>{inline(t.slice(2, -2), onWikiLink, k)}</strong>)
    else if (m[4]) out.push(<em key={k}>{inline(t.slice(1, -1), onWikiLink, k)}</em>)
    else if (m[5]) out.push(<s key={k}>{t.slice(2, -2)}</s>)
    else if (m[6]) {
      const [target, label] = t.slice(2, -2).split('|')
      out.push(
        <a
          key={k}
          className="wikilink"
          href="#"
          onClick={(e) => {
            e.preventDefault()
            onWikiLink?.(target.split('#')[0])
          }}
        >
          {label ?? target}
        </a>,
      )
    } else if (m[7]) {
      const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!
      const href = safeHref(mm[2])
      out.push(
        href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer">
            {mm[1]}
          </a>
        ) : (
          mm[1]
        ),
      )
    } else if (m[8]) {
      out.push(
        <a key={k} href={t} target="_blank" rel="noopener noreferrer">
          {t.length > 60 ? t.slice(0, 57) + '…' : t}
        </a>,
      )
    } else if (m[9]) {
      const lead = t.startsWith('#') ? '' : t[0]
      out.push(lead, <span key={k} className="tag">{t.trim()}</span>)
    }
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text, onWikiLink }: Props) {
  // Frontmatter is metadata, not prose.
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '')
  const lines = body.split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    const key = `b${k++}`
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim()
      const code: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++])
      i++
      blocks.push(
        <pre key={key} data-lang={lang || undefined}>
          <code>{code.join('\n')}</code>
        </pre>,
      )
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      const level = Math.min(6, h[1].length + 1)
      const Tag = `h${level}` as 'h2'
      blocks.push(<Tag key={key}>{inline(h[2], onWikiLink, key)}</Tag>)
      i++
      continue
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line)
      const items: ReactNode[] = []
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '')
        const task = /^\[( |x|X)\]\s+/.exec(item)
        if (task) item = item.slice(task[0].length)
        items.push(
          <li key={`${key}-${items.length}`} className={task ? (task[1] === ' ' ? 'task' : 'task done') : undefined}>
            {task ? <span className="box">{task[1] === ' ' ? '☐' : '☑'}</span> : null}
            {inline(item, onWikiLink, `${key}-${items.length}`)}
          </li>,
        )
        i++
      }
      blocks.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>)
      continue
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''))
      blocks.push(<blockquote key={key}>{inline(quote.join(' '), onWikiLink, key)}</blockquote>)
      continue
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key} />)
      i++
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(```|#{1,6}\s|>\s?|\s*([-*+]|\d+[.)])\s+)/.test(lines[i])
    ) {
      para.push(lines[i++])
    }
    blocks.push(
      <p key={key}>
        {para.map((l, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(l, onWikiLink, `${key}-${j}`)}
          </Fragment>
        ))}
      </p>,
    )
  }
  return <div className="md">{blocks}</div>
}
