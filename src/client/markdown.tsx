import type * as ReactNS from 'react'

export function sanitizeClientHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    return parsed.href
  } catch {
    return ''
  }
}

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
      const safeExternal = sanitizeClientHttpUrl(href)
      const isExternal = safeExternal !== ''
      nodes.push(
        <a
          key={`a${idx++}`}
          href={isExternal ? safeExternal : '#'}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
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

export interface RenderMarkdownOptions {
  onToggleCheckbox?: (lineIndex: number, checked: boolean) => void
  checkboxDisabled?: boolean
  lineOffset?: number
}

export function renderMarkdown(
  md: unknown,
  onFileLink?: (href: string) => void,
  options: RenderMarkdownOptions = {},
): ReactNS.ReactNode[] {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
  const lineOffset = typeof options.lineOffset === 'number' ? options.lineOffset : 0
  const onToggleCheckbox = typeof options.onToggleCheckbox === 'function' ? options.onToggleCheckbox : undefined
  const checkboxDisabled = options.checkboxDisabled === true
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
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      const tag = `h${Math.min(6, heading[1].length)}`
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
      const items: Array<{ text: string; lineIndex: number; task: { checked: boolean; text: string } | null }> = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*+]\s+/, '')
        const taskMatch = body.match(/^\[([ xX])\](?:\s+(.*))?$/)
        items.push({
          text: body,
          lineIndex: i + lineOffset,
          task: taskMatch ? { checked: taskMatch[1].toLowerCase() === 'x', text: taskMatch[2] ?? '' } : null,
        })
        i++
      }
      const hasTask = items.some((it) => it.task !== null)
      out.push(
        <ul key={`ul${k++}`} className={hasTask ? 'dsh-md-task-list' : undefined}>
          {items.map((it, idx) =>
            it.task ? (
              <li
                key={idx}
                className="dsh-md-task-item"
                data-checked={it.task.checked ? 'true' : 'false'}
                data-line-index={it.lineIndex}
              >
                <label className="dsh-md-task-label">
                  <input
                    type="checkbox"
                    className="dsh-md-task-checkbox"
                    checked={it.task.checked}
                    disabled={checkboxDisabled}
                    readOnly={!onToggleCheckbox}
                    onChange={
                      onToggleCheckbox && !checkboxDisabled
                        ? (ev: ReactNS.ChangeEvent<HTMLInputElement>) => {
                            onToggleCheckbox(it.lineIndex, ev.target.checked)
                          }
                        : undefined
                    }
                  />
                  <span className="dsh-md-task-text">{renderInlineMd(it.task.text, onFileLink)}</span>
                </label>
              </li>
            ) : (
              <li key={idx}>{renderInlineMd(it.text, onFileLink)}</li>
            ),
          )}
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
      !/^(#{1,6}\s|`{3,}|~{3,}|>|\s*[-*+]\s+|\s*\d+\.\s+)/.test(lines[i])
    ) {
      pBuf.push(lines[i])
      i++
    }
    out.push(<p key={`p${k++}`}>{renderInlineMd(pBuf.join(' '), onFileLink)}</p>)
  }
  return out
}

export function PersonaPanelIcon(props: { size?: number }) {
  const size = props?.size ?? 16
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx={8} cy={8} r={5.8} stroke="currentColor" strokeWidth={1.3} />
      <path d="M8 4.8L9 7L11.2 8L9 9L8 11.2L7 9L4.8 8L7 7L8 4.8Z" fill="currentColor" />
    </svg>
  )
}

export function HomePanelIcon(props: { size?: number }) {
  const size = props?.size ?? 16
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x={2.2} y={2.6} width={5} height={4.6} rx={1.5} fill="currentColor" />
      <rect x={8.9} y={2.6} width={4.9} height={2} rx={1} fill="currentColor" opacity={0.62} />
      <rect x={8.9} y={6.2} width={4.9} height={1.4} rx={0.7} fill="currentColor" opacity={0.62} />
      <rect x={2.2} y={9} width={11.6} height={4.2} rx={1.6} fill="currentColor" opacity={0.85} />
    </svg>
  )
}

export function QuotaRefreshIcon(props: { spinning?: boolean }) {
  const spinning = Boolean(props?.spinning)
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

export function QuotaProviderIcon(props: { provider?: string; size?: number }) {
  const provider = props?.provider
  const size = props?.size ?? 14
  const id = String(provider || '').trim().toLowerCase()
  if (id === 'antigravity') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-provider-svg"
        data-icon-provider="antigravity"
      >
        <path
          d="M8 1.75L9.7 6.3L14.25 8L9.7 9.7L8 14.25L6.3 9.7L1.75 8L6.3 6.3L8 1.75Z"
          stroke="currentColor"
          strokeWidth={1.3}
          strokeLinejoin="round"
          fill="currentColor"
          fillOpacity={0.18}
        />
        <circle cx={8} cy={8} r={1.25} fill="currentColor" />
      </svg>
    )
  }
  if (id === 'codex') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-provider-svg"
        data-icon-provider="codex"
      >
        <rect
          x={1.9}
          y={2.5}
          width={12.2}
          height={11}
          rx={2.5}
          stroke="currentColor"
          strokeWidth={1.3}
          fill="currentColor"
          fillOpacity={0.13}
        />
        <path
          d="M5 6.1L7.3 8L5 9.9"
          stroke="currentColor"
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M8.5 10.1H11" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'dsh') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-provider-svg"
        data-icon-provider="dsh"
      >
        <path
          d="M2.25 9.35C2.25 5.75 5.05 2.95 8.55 2.95C11.35 2.95 13.45 4.75 13.75 7.25C12.45 6.45 10.75 6.55 9.55 7.65C8.35 8.75 6.75 9.15 5.15 8.55C5.75 10.55 7.75 11.85 10.15 11.65C11.35 11.55 12.45 11.05 13.25 10.25C12.25 12.05 10.35 13.15 8.05 13.15C4.75 13.15 2.25 11.45 2.25 9.35Z"
          stroke="currentColor"
          strokeWidth={1.25}
          strokeLinejoin="round"
          fill="currentColor"
          fillOpacity={0.2}
        />
        <circle cx={9.85} cy={5.25} r={0.9} fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="dsh-quota-provider-svg"
      data-icon-provider="custom"
    >
      <circle
        cx={8}
        cy={8}
        r={5.75}
        stroke="currentColor"
        strokeWidth={1.3}
        fill="currentColor"
        fillOpacity={0.12}
      />
      <path
        d="M4.8 8.6L6.9 6.5L8.8 8.4L11.2 5.9"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={11.2} cy={5.9} r={1} fill="currentColor" />
    </svg>
  )
}

export type QuotaStatusIconKind =
  | 'low'
  | 'exhausted'
  | 'timeout'
  | 'unconfigured'
  | 'not-installed'
  | 'unavailable'
  | 'loading'

export function QuotaStatusIcon(props: {
  kind?: QuotaStatusIconKind
  size?: number
}) {
  const kind = props?.kind ?? 'unavailable'
  const size = props?.size ?? 11
  if (kind === 'low') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg"
        data-status-icon="low"
      >
        <path
          d="M8 2.3L14 13H2L8 2.3Z"
          stroke="currentColor"
          strokeWidth={1.45}
          strokeLinejoin="round"
        />
        <path d="M8 6.3V9.3" stroke="currentColor" strokeWidth={1.45} strokeLinecap="round" />
        <circle cx={8} cy={11.2} r={0.8} fill="currentColor" />
      </svg>
    )
  }
  if (kind === 'exhausted') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg"
        data-status-icon="exhausted"
      >
        <circle cx={8} cy={8} r={5.7} stroke="currentColor" strokeWidth={1.45} />
        <path d="M8 5V8.4" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
        <circle cx={8} cy={10.8} r={0.85} fill="currentColor" />
      </svg>
    )
  }
  if (kind === 'timeout') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg"
        data-status-icon="timeout"
      >
        <circle cx={8} cy={8.3} r={5.3} stroke="currentColor" strokeWidth={1.35} />
        <path d="M8 5.4V8.4L10.1 9.6" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M6.3 1.7H9.7" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === 'unconfigured') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg"
        data-status-icon="unconfigured"
      >
        <circle cx={5.6} cy={8.8} r={2.8} stroke="currentColor" strokeWidth={1.35} />
        <path d="M7.7 7.1L13.2 3.8M11.4 4.9L12.5 6.5M12.9 4L14 5.6" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === 'not-installed') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg"
        data-status-icon="not-installed"
      >
        <rect x={2.2} y={3} width={11.6} height={10} rx={2.2} stroke="currentColor" strokeWidth={1.35} strokeDasharray="2.4 1.8" />
        <path d="M5.6 8H10.4" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === 'loading') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="dsh-quota-status-svg dsh-home-spin"
        data-status-icon="loading"
      >
        <circle cx={8} cy={8} r={5.3} stroke="currentColor" strokeOpacity={0.25} strokeWidth={1.45} />
        <path d="M13.3 8A5.3 5.3 0 0 0 8 2.7" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="dsh-quota-status-svg"
      data-status-icon="unavailable"
    >
      <circle cx={8} cy={8} r={5.6} stroke="currentColor" strokeWidth={1.35} />
      <path d="M5.8 8H10.2" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" />
    </svg>
  )
}
