import { ROUTER_NODE, type Scene, type SceneGhost } from './scene'
import { FLEET, type Column, type Rect } from '../fleet-layout'

/**
 * Where everything in the routing view sits.
 *
 * A tree read from the top: the router, a row of project hubs under it, and
 * under those the running sessions -- the roots of the agent fleets -- in a
 * wide grid. A prompt's path router -> project -> session reads downward, and
 * a project's hub sits above its own sessions.
 *
 * It was concentric first, with the router in the middle of a ring of
 * sessions. A ring is as tall as it is wide and the view it has to fit is
 * short and wide, so fitting it zoomed out until no name could be read: three
 * sessions drew at under half size. A tree three levels deep is wide and
 * shallow, which is the shape of the window.
 *
 * It is computed, not simulated. The canvas does build a d3 force simulation,
 * and the first version of this added the router and hubs to it as nodes; they
 * never moved. The simulation is only ever advanced with `tick()`, which
 * computes positions but does not dispatch the `tick` event its results are
 * copied out on, so nothing it calculates reaches the screen and agents sit
 * exactly where their spawn code put them.
 *
 * Two functions do the work. `gridPositions` places the session roots when a
 * root appears. `placeRouting` runs every frame and derives the router, hubs
 * and stand-ins from wherever the roots are at that moment, so a session that
 * has been dragged takes its hub with it.
 */

export interface Point { x: number; y: number }

/** A session root as the layout sees it: where it is, and its column. */
export interface RootPoint extends Point { column?: Column }

/** Node id -> position. Rebuilt every frame, read by drawing and clicking. */
export type Positions = Map<string, Point>

export const ROUTING_GEOMETRY = {
  routerRadius: 34,
  projectRadius: 22,
  /**
   * A session that is not on the canvas -- closed, or not started -- is drawn
   * small: it is not doing anything, and a full-size node took a full slot.
   */
  ghostRadius: 20,
  /** Distance between levels: router to hubs, hubs to the top row of sessions. */
  levelGap: 190,
  /** The least two hubs are apart, which is the room one hub's label needs. */
  hubSpacing: 240,
  /** How far under its hub a session that is not on the canvas sits. */
  ghostDrop: 190,
  /** Distance between two stand-ins of one project: one compact label wide. */
  ghostStep: 130,
  /** The most stand-ins drawn for one project; the rest are a count. */
  maxGhosts: 2,
  /** Width of the "+3 closed" chip that stands for the rest. */
  chipW: 84,
  /** Screen pixels the timeline bar covers at the bottom of the canvas. */
  bottomReserve: 96,
  /** Screen pixels the routes panel covers on the right when it is open. */
  panelReserve: 404,
  /** Slack around a node's radius when testing a click against it. */
  hitSlop: 8,
  /** Room left around a node for its label when fitting the camera. */
  fitPadding: 34,
} as const

/**
 * Positions for the session roots, in the order given: a wide grid centred
 * on the origin.
 *
 * Rows are chosen for a roughly 16:9 view, so up to four sessions are one
 * row and eight are two. `ids` should already be sorted so one project's
 * sessions are adjacent (see `compareRootsByProject`); then they are also
 * next to each other under their hub. A short last row is centred under the
 * ones above.
 */
export function gridPositions(count: number, spacing: number): Point[] {
  if (count <= 0) return []
  const rows = Math.max(1, Math.round(Math.sqrt(count / 1.8)))
  const cols = Math.ceil(count / rows)
  const out: Point[] = []
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols)
    const inRow = row === rows - 1 ? count - row * cols : cols
    const col = i - row * cols
    out.push({ x: (col - (inRow - 1) / 2) * spacing, y: (row - (rows - 1) / 2) * spacing })
  }
  return out
}

export const moreNode = (project: string) => `route:more:${project}`

/**
 * A project's closed sessions as drawn: the few most recently routed to, and
 * how many more there are, which are drawn as one chip.
 */
export function closedSessions(scene: Scene, project: string): { shown: SceneGhost[]; hidden: number } {
  const mine = scene.ghosts.filter(ghost => ghost.project === project)
  // Routes are newest first, so a ghost's first route is its most recent.
  const recency = (ghost: SceneGhost) => {
    const i = scene.routes.findIndex(r => r.sessionNode === ghost.node)
    return i === -1 ? Number.MAX_SAFE_INTEGER : i
  }
  mine.sort((a, b) => recency(a) - recency(b) || a.node.localeCompare(b.node))
  const max = ROUTING_GEOMETRY.maxGhosts
  return { shown: mine.slice(0, max), hidden: Math.max(0, mine.length - max) }
}

/** The width a project's closed sessions take in its column. */
export function closedLaneWidth(scene: Scene, project: string): number {
  const { shown, hidden } = closedSessions(scene, project)
  if (shown.length === 0) return 0
  return shown.length * ROUTING_GEOMETRY.ghostStep + (hidden ? ROUTING_GEOMETRY.chipW : 0)
}

/**
 * The router, every hub and every stand-in, placed for this frame.
 *
 * `rootAt` gives a session root's current position, or null if the canvas no
 * longer has it. With `active` false -- any view but ALL -- nothing is placed.
 *
 * A project's closed sessions go in its own column, in the lane the fleet
 * layout kept free for them right of its live sessions (`Column.lane`), never
 * in the gap between two columns. A project with nothing running gets a
 * column of its own at the end of the row, as wide as its closed sessions.
 */
export function placeRouting(
  active: boolean,
  scene: Scene,
  rootAt: (agentId: string) => RootPoint | null,
): Positions {
  const positions: Positions = new Map()
  if (!active) return positions
  const G = ROUTING_GEOMETRY

  // A hub with sessions on the canvas sits above the middle of them.
  const wanted: { node: string; x: number }[] = []
  const unplaced: string[] = []
  const laneOf = new Map<string, number>()
  let top = Infinity
  let minX = Infinity, maxX = -Infinity
  for (const project of scene.projects) {
    let sum = 0, n = 0
    let lane = -Infinity
    for (const id of project.roots) {
      const at = rootAt(id)
      if (!at) continue
      sum += at.x
      n++
      top = Math.min(top, at.y)
      const column = at.column
      lane = Math.max(lane, at.x + (column ? column.lane : FLEET.rootRight))
      minX = Math.min(minX, at.x - (column ? column.left : FLEET.rootLeft))
      maxX = Math.max(maxX, at.x + (column ? column.right : FLEET.rootRight + closedLaneWidth(scene, project.name)))
    }
    if (n === 0) unplaced.push(project.node)
    else {
      wanted.push({ node: project.node, x: sum / n })
      laneOf.set(project.node, lane)
    }
  }
  const sessionsOnCanvas = top !== Infinity
  // With nothing running the router is the origin and the tree hangs from it.
  const hubY = sessionsOnCanvas ? top - G.levelGap : G.levelGap
  const routerY = hubY - G.levelGap

  // Left to right, and no closer than a label is wide: two projects whose
  // sessions were dragged on top of each other still get two readable hubs.
  wanted.sort((a, b) => a.x - b.x || a.node.localeCompare(b.node))
  for (let i = 1; i < wanted.length; i++) {
    wanted[i].x = Math.max(wanted[i].x, wanted[i - 1].x + G.hubSpacing)
  }
  // A project nothing is running in has no sessions to sit above. Each gets
  // a column as wide as its closed sessions, on the ends of the row,
  // alternating, so the row stays centred on the rest.
  const nameOf = new Map(scene.projects.map(project => [project.node, project.name]))
  const widthOf = (node: string) => {
    const { shown, hidden } = closedSessions(scene, nameOf.get(node) ?? '')
    const items = shown.length + (hidden ? 1 : 0)
    return Math.max(G.hubSpacing, items * G.ghostStep)
  }
  if (wanted.length === 0) {
    const widths = unplaced.map(widthOf)
    let cursor = -widths.reduce((sum, w) => sum + w, 0) / 2
    unplaced.forEach((node, i) => {
      wanted.push({ node, x: cursor + widths[i] / 2 })
      cursor += widths[i]
    })
  } else {
    let right = Math.max(maxX + FLEET.fleetGap / 2, wanted[wanted.length - 1].x + G.hubSpacing / 2)
    let left = Math.min(minX - FLEET.fleetGap / 2, wanted[0].x - G.hubSpacing / 2)
    unplaced.forEach((node, i) => {
      const w = widthOf(node)
      if (i % 2 === 0) { wanted.push({ node, x: right + w / 2 }); right += w }
      else { wanted.unshift({ node, x: left - w / 2 }); left -= w }
    })
  }
  for (const hub of wanted) positions.set(hub.node, { x: hub.x, y: hubY })

  const routerX = wanted.length ? (wanted[0].x + wanted[wanted.length - 1].x) / 2 : 0
  positions.set(ROUTER_NODE, { x: routerX, y: sessionsOnCanvas || wanted.length ? routerY : 0 })

  // Closed sessions: in the project's lane, in the row of sessions; or, for a
  // project with nothing running, in a row centred under its hub.
  const y = hubY + G.ghostDrop
  for (const project of scene.projects) {
    const hub = positions.get(project.node)
    if (!hub) continue
    const { shown, hidden } = closedSessions(scene, project.name)
    const items = shown.length + (hidden ? 1 : 0)
    if (items === 0) continue
    const lane = laneOf.get(project.node)
    const xOf = lane !== undefined
      ? (i: number) => lane + G.ghostStep * (i + 0.5)
      : (i: number) => hub.x + (i - (items - 1) / 2) * G.ghostStep
    shown.forEach((ghost, i) => positions.set(ghost.node, { x: xOf(i), y }))
    if (hidden) {
      const x = lane !== undefined ? lane + G.ghostStep * shown.length + G.chipW / 2 : xOf(shown.length)
      positions.set(moreNode(project.name), { x, y })
    }
  }
  return positions
}

/**
 * The boxes the routing nodes and their labels take, for whatever else is
 * drawn near them (message bubbles) to keep clear of.
 */
export function routingRects(positions: Positions): Rect[] {
  const out: Rect[] = []
  for (const [node, at] of positions) {
    if (node === ROUTER_NODE) out.push({ x1: at.x - 130, y1: at.y - 42, x2: at.x + 130, y2: at.y + 82 })
    else if (node.startsWith('route:project:')) out.push({ x1: at.x - 95, y1: at.y - 28, x2: at.x + 95, y2: at.y + 92 })
    else if (node.startsWith('route:more:')) out.push({ x1: at.x - 42, y1: at.y - 10, x2: at.x + 42, y2: at.y + 10 })
    else out.push({ x1: at.x - 60, y1: at.y - 26, x2: at.x + 60, y2: at.y + 50 })
  }
  return out
}

export type RoutingHit =
  | { type: 'router' }
  | { type: 'project'; name: string }
  | { type: 'ghost'; node: string }

/** The routing node under a point in canvas space, if any. */
export function hitTest(scene: Scene, positions: Positions, x: number, y: number): RoutingHit | null {
  const G = ROUTING_GEOMETRY
  const within = (id: string, radius: number) => {
    const at = positions.get(id)
    return at !== undefined && Math.hypot(x - at.x, y - at.y) <= radius + G.hitSlop
  }
  for (const ghost of scene.ghosts) if (within(ghost.node, G.ghostRadius)) return { type: 'ghost', node: ghost.node }
  for (const project of scene.projects) if (within(project.node, G.projectRadius)) return { type: 'project', name: project.name }
  if (within(ROUTER_NODE, G.routerRadius)) return { type: 'router' }
  return null
}

/** The box around every routing node, or null when there are none. */
export function routingBounds(positions: Positions): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (positions.size === 0) return null
  const pad = ROUTING_GEOMETRY.routerRadius + ROUTING_GEOMETRY.fitPadding
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const at of positions.values()) {
    minX = Math.min(minX, at.x - pad)
    maxX = Math.max(maxX, at.x + pad)
    minY = Math.min(minY, at.y - pad)
    maxY = Math.max(maxY, at.y + pad)
  }
  return { minX, maxX, minY, maxY }
}
