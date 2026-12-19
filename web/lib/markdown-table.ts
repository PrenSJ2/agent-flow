/**
 * GitHub-style Markdown tables, found in a list of lines.
 *
 * A table is a header row, a separator row (`|---|:--:|--:|`) and any rows
 * after it. Outer pipes are optional, `\|` and a pipe inside a code span stay
 * in their cell, and a row with too few or too many cells is padded or cut to
 * the header's width, as GitHub does. A table can start straight after a
 * paragraph line, and one still being written (header and separator so far)
 * is already a table.
 */

export type Align = 'left' | 'center' | 'right' | null

export interface Table {
  header: string[]
  align: Align[]
  rows: string[][]
  /** The index of the first line after the table. */
  next: number
}

/** Split one row into trimmed cells. Null when the line is not a row at all. */
export function splitRow(line: string): string[] | null {
  const text = line.trim()
  if (!text.includes('|')) return null
  const cells = split(text, true)
  // A backtick that never closes is just a backtick (as on GitHub), not a
  // code span swallowing the rest of the row.
  return cells ?? split(text, false)!
}

function split(text: string, spans: boolean): string[] | null {
  const cells: string[] = []
  let cell = ''
  let code = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && text[i + 1] === '|') { cell += '|'; i++; continue }
    if (spans && ch === '`') {
      // A run of backticks opens a code span and the same run closes it.
      let run = 1
      while (text[i + run] === '`') run++
      code = code === 0 ? run : code === run ? 0 : code
      cell += text.slice(i, i + run)
      i += run - 1
      continue
    }
    if (ch === '|' && code === 0) { cells.push(cell.trim()); cell = ''; continue }
    cell += ch
  }
  if (code !== 0) return null
  cells.push(cell.trim())
  // The pipes around a row leave an empty cell at each end.
  if (text.startsWith('|')) cells.shift()
  if (text.endsWith('|') && !text.endsWith('\\|')) cells.pop()
  return cells
}

function alignment(cell: string): Align | undefined {
  if (!/^:?-+:?$/.test(cell)) return undefined
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null
}

/** The table that starts at `lines[at]`, or null if none does. */
export function parseTable(lines: string[], at: number): Table | null {
  const head = splitRow(lines[at] ?? '')
  const rule = splitRow(lines[at + 1] ?? '')
  if (!head || !rule || head.length === 0 || rule.length !== head.length) return null
  const align: Align[] = []
  for (const cell of rule) {
    const a = alignment(cell)
    if (a === undefined) return null
    align.push(a)
  }
  const rows: string[][] = []
  let next = at + 2
  for (; next < lines.length; next++) {
    const line = lines[next]
    if (!line.trim()) break
    const cells = splitRow(line)
    if (!cells) break
    rows.push(Array.from({ length: head.length }, (_, i) => cells[i] ?? ''))
  }
  return { header: head, align, rows, next }
}
