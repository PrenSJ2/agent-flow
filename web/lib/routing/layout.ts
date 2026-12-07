import { ROUTER_NODE, type Scene } from './scene'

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

/** Node id -> position. Rebuilt every frame, read by drawing and clicking. */
export type Positions = Map<string, Point>

export const ROUTING_GEOMETRY = {
  routerRadius: 34,
  projectRadius: 22,
  /** A session that is not on the canvas is drawn the size of one that is. */
  ghostRadius: 28,
  /** Distance between levels: router to hubs, hubs to the top row of sessions. */
  levelGap: 190,
  /** The least two hubs are apart, which is the room one hub's label needs. */
  hubSpacing: 240,
  /** How far under its hub a session that is not on the canvas sits. */
  ghostDrop: 190,
  /** Distance between two stand-ins of one project. */
  ghostStep: 170,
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

/**
 * The router, every hub and every stand-in, placed for this frame.
 *
 * `rootAt` gives a session root's current position, or null if the canvas no
 * longer has it. With `active` false -- any view but ALL -- nothing is placed.
 */
export function placeRouting(
  active: boolean,
  scene: Scene,
  rootAt: (agentId: string) => Point | null,
): Positions {
  const positions: Positions = new Map()
  if (!active) return positions
  const G = ROUTING_GEOMETRY

  // A hub with sessions on the canvas sits above the middle of them.
  const wanted: { node: string; x: number }[] = []
  const unplaced: string[] = []
  let top = Infinity
  for (const project of scene.projects) {
    let sum = 0, n = 0
    for (const id of project.roots) {
      const at = rootAt(id)
      if (!at) continue
      sum += at.x
      n++
      top = Math.min(top, at.y)
    }
    if (n === 0) unplaced.push(project.node)
    else wanted.push({ node: project.node, x: sum / n })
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
  // A project nothing is running in has no sessions to sit above. They go on
  // the ends of the row, alternating, so the row stays centred on the rest.
  if (wanted.length === 0) {
    unplaced.forEach((node, i) => {
      wanted.push({ node, x: (i - (unplaced.length - 1) / 2) * G.hubSpacing })
    })
  } else {
    unplaced.forEach((node, i) => {
      if (i % 2 === 0) wanted.push({ node, x: wanted[wanted.length - 1].x + G.hubSpacing })
      else wanted.unshift({ node, x: wanted[0].x - G.hubSpacing })
    })
  }
  for (const hub of wanted) positions.set(hub.node, { x: hub.x, y: hubY })

  const routerX = wanted.length ? (wanted[0].x + wanted[wanted.length - 1].x) / 2 : 0
  positions.set(ROUTER_NODE, { x: routerX, y: sessionsOnCanvas || wanted.length ? routerY : 0 })

  // A session that is not on the canvas sits in the row of sessions, under
  // its hub: one step right, one left, two right, and so on. The slot
  // directly underneath is left free when the project has sessions on the
  // canvas, because the lines down to them start there. A slot a session or
  // another stand-in already has is passed over.
  const taken: Point[] = []
  for (const project of scene.projects) {
    for (const id of project.roots) {
      const root = rootAt(id)
      if (root) taken.push(root)
    }
  }
  const free = (x: number, y: number) =>
    taken.every(other => Math.abs(other.x - x) >= G.ghostStep - 1 || Math.abs(other.y - y) >= G.ghostStep - 1)
  const used = new Map<string, number>()
  for (const ghost of scene.ghosts) {
    const hub = scene.projects.find(project => project.name === ghost.project)
    const at = hub ? positions.get(hub.node) : undefined
    if (!hub || !at) continue
    const hasRoots = hub.roots.some(id => rootAt(id) !== null)
    let slot = used.get(hub.node) ?? (hasRoots ? 1 : 0)
    const y = at.y + G.ghostDrop
    let x = at.x
    for (let tries = 0; tries < 64; tries++, slot++) {
      x = at.x + Math.ceil(slot / 2) * (slot % 2 === 1 ? 1 : -1) * G.ghostStep
      if (free(x, y)) break
    }
    used.set(hub.node, slot + 1)
    taken.push({ x, y })
    positions.set(ghost.node, { x, y })
  }
  return positions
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
