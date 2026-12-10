import type * as ReactNS from 'react'

// === 5. Markdown Renderer ===
export function renderInlineMd(text: string, onFileLink?: (href: string) => void): ReactNS.ReactNode[] {
  const nodes: ReactNS.ReactNode[] = []
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g
  let last = 0
  let m: RegExpExecArray | null
  let idx = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    if (m[1] !== undefined) {
      nodes.push(<code key={`c${idx++}`}>{m[1]}</code>)
    } else if (m[2] !== undefined) {
      nodes.push(<strong key={`b${idx++}`}>{m[2]}</strong>)
    } else if (m[3] !== undefined) {
      nodes.push(<em key={`i${idx++}`}>{m[3]}</em>)
    } else if (m[4] !== undefined) {
      const href = m[5]
      const isExternal = /^https?:\/\//i.test(href)
      nodes.push(
        <a
          key={`a${idx++}`}
          href={isExternal ? href : '#'}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noreferrer' : undefined}
          onClick={
            isExternal
              ? undefined
              : (ev: ReactNS.MouseEvent<HTMLAnchorElement>) => {
                  ev.preventDefault()
                  if (onFileLink) onFileLink(href)
                }
          }
        >
          {m[4]}
        </a>,
      )
    }
    last = re.lastIndex
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

export function renderMarkdown(md: unknown, onFileLink?: (href: string) => void): ReactNS.ReactNode[] {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
  const out: ReactNS.ReactNode[] = []
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      i++
      continue
    }
    const fence = line.match(/^(`{3,}|~{3,})/)
    if (fence) {
      const marker = fence[1]
      const buf: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith(marker)) {
        buf.push(lines[i])
        i++
      }
      i++
      out.push(
        <pre key={`pre${k++}`}>
          <code>{buf.join('\n')}</code>
        </pre>,
      )
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const tag = `h${heading[1].length}`
      out.push(h(tag, { key: `h${k++}` }, renderInlineMd(heading[2], onFileLink)))
      i++
      continue
    }
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={`hr${k++}`} />)
      i++
      continue
    }
    if (line.startsWith('>')) {
      const buf: string[] = []
      while (i < lines.length && lines[i].startsWith('>')) {
        buf.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      out.push(<blockquote key={`q${k++}`}>{renderInlineMd(buf.join('\n'), onFileLink)}</blockquote>)
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const splitRow = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      const headers = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitRow(lines[i]))
        i++
      }
      out.push(
        <table key={`tb${k++}`}>
          <thead>
            <tr>
              {headers.map((c, ci) => (
                <th key={ci}>{renderInlineMd(c, onFileLink)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, ci) => (
                  <td key={ci}>{renderInlineMd(c, onFileLink)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      out.push(
        <ul key={`ul${k++}`}>
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMd(it, onFileLink)}</li>
          ))}
        </ul>,
      )
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i++
      }
      out.push(
        <ol key={`ol${k++}`}>
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMd(it, onFileLink)}</li>
          ))}
        </ol>,
      )
      continue
    }
    const pBuf = [line]
    i++
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s|`{3,}|~{3,}|>|\s*[-*+]\s+|\s*\d+\.\s+)/.test(lines[i])
    ) {
      pBuf.push(lines[i])
      i++
    }
    out.push(<p key={`p${k++}`}>{renderInlineMd(pBuf.join(' '), onFileLink)}</p>)
  }
  return out
}

export function PersonaPanelIcon({ size = 16 }: { size?: number } = {}) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx={8} cy={8} r={5.8} stroke="currentColor" strokeWidth={1.3} />
      <path d="M8 4.8L9 7L11.2 8L9 9L8 11.2L7 9L4.8 8L7 7L8 4.8Z" fill="currentColor" />
    </svg>
  )
}

export function HomePanelIcon({ size = 16 }: { size?: number } = {}) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x={2.2} y={2.6} width={5} height={4.6} rx={1.5} fill="currentColor" />
      <rect x={8.9} y={2.6} width={4.9} height={2} rx={1} fill="currentColor" opacity={0.62} />
      <rect x={8.9} y={6.2} width={4.9} height={1.4} rx={0.7} fill="currentColor" opacity={0.62} />
      <rect x={2.2} y={9} width={11.6} height={4.2} rx={1.6} fill="currentColor" opacity={0.85} />
    </svg>
  )
}

export function QuotaRefreshIcon({ spinning = false }: { spinning?: boolean } = {}) {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={spinning ? 'dsh-home-spin' : undefined}
    >
      <path
        d="M13.2 8a5.2 5.2 0 1 1-1.38-3.53"
        stroke="currentColor"
        strokeWidth={1.45}
        strokeLinecap="round"
      />
      <path
        d="M12.5 2.5v2.7H9.8"
        stroke="currentColor"
        strokeWidth={1.45}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
