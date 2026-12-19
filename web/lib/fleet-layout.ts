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

/**
 * The band of canvas a session's project owns, as offsets from the session
 * root's own x: everything of the project lies between `x - left` and
 * `x + right`, and from `x + lane` to `x + right` is kept free for the
 * project's closed sessions.
 */
export interface Column { left: number; right: number; lane: number }

export interface Placeable {
  id: string
  parentId: string | null
  x: number
  y: number
  pinned: boolean
  /** Set on session roots by `layoutFleets`. */
  column?: Column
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
  /** Left of a session root: half a slot, for its label and token bar. */
  rootLeft: 80,
  /**
   * Width of the lane right of a session root that its message bubbles are
   * drawn in. It is part of the root's footprint, so a neighbour never sits
   * in it.
   */
  bubbleLane: 170,
  /** Right of a session root: its node, the gap to its bubbles, the lane. */
  rootRight: 28 + 14 + 170,
  /** Between two sessions of one project, inside the project's column. */
  siblingGap: 24,
} as const

/**
 * How the roots of the ALL view are grouped. Each group (a project) is one
 * column: its sessions side by side, then a lane `reserveOf(group)` wide for
 * whatever else the project shows in that row (its closed sessions).
 */
export interface FleetGroups {
  groupOf(rootId: string): string
  reserveOf(group: string): number
}

interface Measured { width: number; height: number; rows: string[][] }

/**
 * Place `roots` (in the order given) and everything under them.
 * `rootSpacing` is the least distance between two neighbouring roots.
 *
 * With `groups` -- the ALL view -- roots are put in project columns, all in
 * one row under the projects' hubs, and each root is told the band of its
 * column (`Placeable.column`). Columns are sized to what is in them: the
 * roots' subtrees, the root's bubble lane and the project's reserve. They do
 * not wrap: a second row of columns would put its hub links across the first.
 */
export function layoutFleets<T extends Placeable>(
  agents: Iterable<T>, roots: T[], rootSpacing: number, groups?: FleetGroups,
): void {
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

  if (groups) {
    placeColumns(roots, groups, id => measured.get(id)?.width ?? FLEET.slot)
    for (const root of roots) place(root.id, 0)
    return
  }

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

/**
 * The ALL view's row of project columns, centred on the origin.
 *
 * A root's footprint is asymmetric: half a slot to its left for its label,
 * and its node plus the bubble lane to its right. A root with a wide subtree
 * is as wide as the subtree. One project's roots sit side by side, then its
 * reserve; columns are `fleetGap` apart.
 */
function placeColumns<T extends Placeable>(roots: T[], groups: FleetGroups, widthOf: (id: string) => number): void {
  const columns = new Map<string, T[]>()
  for (const root of roots) {
    const group = groups.groupOf(root.id)
    const list = columns.get(group)
    if (list) list.push(root)
    else columns.set(group, [root])
  }
  const left = (root: T) => Math.max(FLEET.rootLeft, widthOf(root.id) / 2)
  const right = (root: T) => Math.max(FLEET.rootRight, widthOf(root.id) / 2)
  const laid: { roots: T[]; xs: number[]; start: number; lane: number; end: number }[] = []
  let cursor = 0
  for (const [group, members] of columns) {
    const start = cursor
    const xs: number[] = []
    members.forEach((root, i) => {
      if (i > 0) cursor += FLEET.siblingGap
      cursor += left(root)
      xs.push(cursor)
      cursor += right(root)
    })
    const lane = cursor
    cursor += Math.max(0, groups.reserveOf(group))
    laid.push({ roots: members, xs, start, lane, end: cursor })
    cursor += FLEET.fleetGap
  }
  const shift = -(cursor - FLEET.fleetGap) / 2
  for (const column of laid) {
    column.roots.forEach((root, i) => {
      const x = column.xs[i] + shift
      root.column = { left: x - (column.start + shift), right: column.end + shift - x, lane: column.lane + shift - x }
      if (!root.pinned) {
        root.x = x
        root.y = 0
      }
    })
  }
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

// ─── What hangs off an agent: tool cards and message bubbles ────────────────

/** An axis-aligned box in canvas space. */
export interface Rect { x1: number; y1: number; x2: number; y2: number }

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2

/** Node radii, repeated here so this module stays free of the drawing code. */
const RADIUS = { main: 28, sub: 20 } as const

/**
 * The box an agent's node and everything drawn with it take: the badges and
 * percentage above, the name, the context bar and its token count below.
 */
export function agentRect(agent: { x: number; y: number; isMain: boolean }): Rect {
  const r = agent.isMain ? RADIUS.main : RADIUS.sub
  const half = agent.isMain ? 45 : 36
  return { x1: agent.x - half, y1: agent.y - r - 22, x2: agent.x + half, y2: agent.y + r + 46 }
}

/**
 * Tool cards stack straight down under their agent, below its label and
 * context bar, as wide as one slot at most. So they stay in the agent's own
 * column, never over a neighbour, and never up across the line to its hub.
 */
export const TOOL_STACK = {
  /** A card is never wider than this: one slot, less a margin each side. */
  cardW: FLEET.slot - 12,
  cardH: 30,
  step: 34,
  /** From the agent's centre to the top of the first card, past its radius. */
  below: 48,
  /** Room kept clear above the next row of agents (their badges and ring). */
  clearOfRow: 46,
  /** How many cards an agent with no children may stack. */
  maxCards: 3,
} as const

export interface StackedCard {
  id: string
  agentId: string
  x: number
  y: number
  state: string
  startTime: number
  opacity: number
}

/**
 * Where an agent's next tool card goes: the first free place in its stack.
 *
 * The stack is only as deep as the room under the agent allows -- to the row
 * of its own children when it has any. When every place is taken, the card
 * that has been finished longest gives up its place (`replaces`); failing
 * that, the oldest running one is drawn over.
 */
export function toolSlot(
  agent: { id: string; x: number; y: number; isMain: boolean },
  hasChildren: boolean,
  cards: Iterable<StackedCard>,
): { x: number; y: number; replaces: string | null } {
  const r = agent.isMain ? RADIUS.main : RADIUS.sub
  const top = agent.y + r + TOOL_STACK.below
  const drop = agent.isMain ? FLEET.rootDrop : FLEET.drop
  const room = drop - TOOL_STACK.clearOfRow - (r + TOOL_STACK.below)
  const count = hasChildren
    ? Math.max(1, Math.min(TOOL_STACK.maxCards, Math.floor((room - TOOL_STACK.cardH) / TOOL_STACK.step) + 1))
    : TOOL_STACK.maxCards
  const yOf = (k: number) => top + TOOL_STACK.cardH / 2 + k * TOOL_STACK.step

  const held: (StackedCard | null)[] = Array.from({ length: count }, () => null)
  for (const card of cards) {
    if (card.agentId !== agent.id) continue
    if (card.state !== 'running' && card.opacity <= 0) continue
    if (Math.abs(card.x - agent.x) > 1) continue
    const k = Math.round((card.y - yOf(0)) / TOOL_STACK.step)
    if (k < 0 || k >= count || Math.abs(card.y - yOf(k)) > 1) continue
    const was = held[k]
    if (!was || card.startTime > was.startTime) held[k] = card
  }
  const free = held.findIndex(card => card === null)
  if (free !== -1) return { x: agent.x, y: yOf(free), replaces: null }
  const pick = (running: boolean) => {
    let best = -1
    held.forEach((card, k) => {
      if (!card || (card.state === 'running') !== running) return
      if (best === -1 || card.startTime < held[best]!.startTime) best = k
    })
    return best
  }
  const finished = pick(false)
  if (finished !== -1) return { x: agent.x, y: yOf(finished), replaces: held[finished]!.id }
  const oldest = pick(true)
  return { x: agent.x, y: yOf(Math.max(0, oldest)), replaces: null }
}

/**
 * The lane an agent's message bubbles may use, right of its node: as wide as
 * `maxW` or up to the first thing in the way, and down to the first thing
 * under it. Null when it is narrower than `minW` -- the bubbles are not
 * drawn, rather than drawn over something else.
 */
export function bubbleLane(
  anchorX: number,
  top: number,
  maxW: number,
  minW: number,
  maxH: number,
  obstacles: Rect[],
): { width: number; bottom: number } | null {
  const margin = 6
  const firstBand = 48
  let right = anchorX + maxW
  for (const o of obstacles) {
    if (o.x2 <= anchorX || o.y2 <= top || o.y1 >= top + firstBand) continue
    right = Math.min(right, o.x1 - margin)
  }
  const width = right - anchorX
  if (width < minW) return null
  let bottom = top + maxH
  for (const o of obstacles) {
    if (o.x2 <= anchorX || o.x1 >= right || o.y2 <= top) continue
    bottom = Math.min(bottom, o.y1 - margin)
  }
  if (bottom - top < 24) return null
  return { width, bottom }
}
