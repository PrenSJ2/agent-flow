'use client'

import { Fragment, type ReactNode } from 'react'
import { IOS } from '@/lib/ios'
import { parseTable, type Table } from '@/lib/markdown-table'

/**
 * What Claude writes, readable: paragraphs, lists, tables, **bold**, `code`
 * and fenced blocks. Not a full Markdown renderer, only what Claude Code's
 * replies are made of; anything else shows as the text it is.
 */
export function Prose({ text, size = 13.5 }: { text: string; size?: number }) {
  const blocks: ReactNode[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let para: string[] = []
  let list: string[] = []
  const flushPara = () => {
    if (para.length) blocks.push(<p key={blocks.length} style={{ margin: 0 }}>{inline(para.join(' '))}</p>)
    para = []
  }
  const flushList = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 3 }}>
          {list.map((item, i) => <li key={i}>{inline(item)}</li>)}
        </ul>,
      )
    }
    list = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^```/.test(line)) {
      flushPara(); flushList()
      const code: string[] = []
      for (i += 1; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i])
      blocks.push(
        <pre key={blocks.length} className="font-mono" style={{
          margin: 0, padding: '8px 10px', borderRadius: 8, background: IOS.ground,
          fontSize: size - 1.5, overflowX: 'auto', whiteSpace: 'pre',
        }}>{code.join('\n')}</pre>,
      )
      continue
    }
    // A table can follow a line of text with no blank between, and rows that
    // are still arriving make it longer on the next read.
    const table = parseTable(lines, i)
    if (table) {
      flushPara(); flushList()
      blocks.push(<Grid key={blocks.length} table={table} size={size} />)
      i = table.next - 1
      continue
    }
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line)
    if (bullet) { flushPara(); list.push(bullet[1]); continue }
    if (!line.trim()) { flushPara(); flushList(); continue }
    const heading = /^#{1,4}\s+(.*)$/.exec(line)
    if (heading) {
      flushPara(); flushList()
      blocks.push(<p key={blocks.length} style={{ margin: 0, fontWeight: 600 }}>{inline(heading[1])}</p>)
      continue
    }
    if (list.length && /^\s{2,}/.test(line)) { list[list.length - 1] += ' ' + line.trim(); continue }
    flushList()
    para.push(line.trim())
  }
  flushPara(); flushList()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: size, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      {blocks}
    </div>
  )
}

/** A table, scrolling sideways rather than squeezing its columns to nothing. */
function Grid({ table, size }: { table: Table; size: number }) {
  const cell = (align: Table['align'][number]) => ({
    textAlign: align ?? 'left', padding: '5px 12px 5px 0', verticalAlign: 'top',
    borderBottom: `1px solid ${IOS.separator}`,
  }) as const
  return (
    <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: size - 1, lineHeight: 1.4, overflowWrap: 'normal' }}>
        <thead>
          <tr>
            {table.header.map((text, c) => (
              <th key={c} scope="col" style={{ ...cell(table.align[c]), fontWeight: 600, color: IOS.text, whiteSpace: 'nowrap' }}>
                {inline(text)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((text, c) => (
                <td key={c} style={{ ...cell(table.align[c]), minWidth: 56 }}>{inline(text)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i} style={{ fontWeight: 600, color: IOS.text }}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="font-mono" style={{
          fontSize: '0.88em', padding: '1px 5px', borderRadius: 5, background: IOS.surfaceSecondary,
        }}>{part.slice(1, -1)}</code>
      )
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}
