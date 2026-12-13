/**
 * Where every agent sits: a tree that fans down.
 *
 * Session roots are in rows, left to right. Each root's subagents hang in
 * rows under it, and theirs under them. Every agent owns a column as wide
 * as everything beneath it, so nothing is drawn on top of anything else and
 * a line from a parent only ever goes down.
 *
 * Children used to be placed on a circle around their parent, in the widest
 * gap between their siblings. With three that reads; with a dozen workflow
 * agents it put nodes above the session, across its hub and over the lines
 * of the fleet next door.
 *
 * Computed from scratch each time an agent appears or leaves. An agent the
 * operator has dragged stays where it was put, and its own children fan out
 * under wherever that is.
 */

export interface Placeable {
  id: string
  parentId: string | null
  x: number
  y: number
  pinned: boolean
}

export const FLEET = {
  /** The width one agent needs: its node and the label under it. */
  slot: 160,
  /** From a session root down to its first row: clear of its label and bar. */
  rootDrop: 230,
  /** From any other agent down to its children, and between wrapped rows. */
  drop: 170,
  /** The most children in one row before they wrap to a second. */
  perRow: 6,
  /** Clear space between two neighbouring fleets. */
  fleetGap: 80,
} as const

interface Measured { width: number; height: number; rows: string[][] }

/**
 * Place `roots` (in the order given) and everything under them.
 * `rootSpacing` is the least distance between two neighbouring roots.
 */
export function layoutFleets<T extends Placeable>(agents: Iterable<T>, roots: T[], rootSpacing: number): void {
  const byId = new Map<string, T>()
  const kids = new Map<string, string[]>()
  for (const agent of agents) {
    byId.set(agent.id, agent)
    if (agent.parentId) {
      const list = kids.get(agent.parentId)
      if (list) list.push(agent.id)
      else kids.set(agent.parentId, [agent.id])
    }
  }

  const measured = new Map<string, Measured>()
  const measure = (id: string, depth: number, seen: Set<string>): Measured => {
    const children = (kids.get(id) ?? []).filter(child => !seen.has(child))
    for (const child of children) seen.add(child)
    // Balanced rows: seven children are four and three, not six and one.
    const rowCount = Math.max(1, Math.ceil(children.length / FLEET.perRow))
    const perRow = Math.ceil(children.length / rowCount)
    const rows: string[][] = []
    for (let i = 0; i < children.length; i += perRow) rows.push(children.slice(i, i + perRow))
    let width: number = FLEET.slot
    let height = 0
    for (const row of rows) {
      let rowWidth = 0, rowHeight = 0
      for (const child of row) {
        const m = measure(child, depth + 1, seen)
        rowWidth += m.width
        rowHeight = Math.max(rowHeight, m.height)
      }
      width = Math.max(width, rowWidth)
      height += (depth === 0 && row === rows[0] ? FLEET.rootDrop : FLEET.drop) + rowHeight
    }
    const out = { width, height, rows }
    measured.set(id, out)
    return out
  }

  const place = (id: string, depth: number): void => {
    const node = byId.get(id)
    const m = measured.get(id)
    if (!node || !m) return
    let y = node.y
    for (const row of m.rows) {
      y += depth === 0 && row === m.rows[0] ? FLEET.rootDrop : FLEET.drop
      const widths = row.map(child => measured.get(child)?.width ?? FLEET.slot)
      let cursor = node.x - widths.reduce((sum, w) => sum + w, 0) / 2
      let rowHeight = 0
      row.forEach((childId, i) => {
        const child = byId.get(childId)
        if (child && !child.pinned) {
          child.x = cursor + widths[i] / 2
          child.y = y
        }
        cursor += widths[i]
        rowHeight = Math.max(rowHeight, measured.get(childId)?.height ?? 0)
        place(childId, depth + 1)
      })
      y += rowHeight
    }
  }

  const seen = new Set<string>(roots.map(root => root.id))
  for (const root of roots) measure(root.id, 0, seen)

  // Rows of roots, wide rather than tall: up to four sessions are one row.
  const rowCount = Math.max(1, Math.round(Math.sqrt(roots.length / 1.8)))
  const perRow = Math.ceil(roots.length / rowCount)
  let y = 0
  for (let i = 0; i < roots.length; i += perRow) {
    const row = roots.slice(i, i + perRow)
    const widths = row.map(root => Math.max(rootSpacing, (measured.get(root.id)?.width ?? 0) + FLEET.fleetGap))
    let cursor = -widths.reduce((sum, w) => sum + w, 0) / 2
    let rowHeight = 0
    row.forEach((root, j) => {
      if (!root.pinned) {
        root.x = cursor + widths[j] / 2
        root.y = y
      }
      cursor += widths[j]
      rowHeight = Math.max(rowHeight, measured.get(root.id)?.height ?? 0)
    })
    y += rowHeight + rootSpacing
  }
  for (const root of roots) place(root.id, 0)
}

/** Where every agent is now, to compare with after a layout. */
export function positionsOf(agents: Iterable<Placeable>): Map<string, { x: number; y: number }> {
  const at = new Map<string, { x: number; y: number }>()
  for (const agent of agents) at.set(agent.id, { x: agent.x, y: agent.y })
  return at
}

/**
 * An agent's tool calls go where it went.
 *
 * They are placed once, beside the agent, when the call starts, and every
 * spawn lays the whole canvas out again. Left where they were, a busy agent's
 * calls stayed behind where it used to be, strung to it across other fleets
 * or off the edge of the view, and the agent itself looked idle.
 */
export function carryToolCalls<T extends { agentId: string; x: number; y: number }>(
  before: Map<string, { x: number; y: number }>,
  agents: Map<string, Placeable>,
  toolCalls: Map<string, T>,
): void {
  for (const [id, call] of toolCalls) {
    const agent = agents.get(call.agentId)
    const was = before.get(call.agentId)
    if (!agent || !was) continue
    const dx = agent.x - was.x, dy = agent.y - was.y
    if (dx === 0 && dy === 0) continue
    toolCalls.set(id, { ...call, x: call.x + dx, y: call.y + dy })
  }
}
