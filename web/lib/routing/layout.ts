import { ROUTER_NODE, parseRoot, type Scene } from './scene'

/**
 * Where everything in the routing view sits.
 *
 * Concentric, with the router at the origin: project hubs on an inner ring,
 * sessions a route points at that are not running on a middle one, and the
 * running sessions -- the roots of the agent fleets -- on the outer ring they
 * already occupied. A project's hub sits on the spoke towards its own
 * sessions, so the path router -> project -> session reads outward along one
 * direction and a cluster is a wedge.
 *
 * It is computed, not simulated. The canvas does build a d3 force simulation,
 * and the first version of this added the router and hubs to it as nodes; they
 * never moved. The simulation is only ever advanced with `tick()`, which
 * computes positions but does not dispatch the `tick` event its results are
 * copied out on, so nothing it calculates reaches the screen and agents sit
 * exactly where their spawn code put them. A layout that depended on it would
 * be depending on a no-op. Rings are also the honest match for what is there:
 * the session roots are laid out on a ring, deterministically, and this
 * extends the same idea inward.
 *
 * Two functions do the work. `ringPositions` places the session roots when a
 * root appears (it replaces the even ring with one grouped by project).
 * `placeRouting` runs every frame and derives the hubs and stand-ins from
 * wherever the roots are at that moment, so a session that has been dragged
 * takes its hub's spoke with it.
 */

export interface Point { x: number; y: number }

/** Node id -> position. Rebuilt every frame, read by drawing and clicking. */
export type Positions = Map<string, Point>

export const ROUTING_GEOMETRY = {
  routerRadius: 34,
  projectRadius: 22,
  ghostRadius: 16,
  /** Radius of the ring the project hubs sit on. */
  hubRing: 225,
  /** Radius of the ring for sessions that are not on the canvas. */
  ghostRing: 375,
  /**
   * The least the session ring may be. About twice the hub ring, so a hub is
   * half-way out, with room on either side for its label and the session's.
   */
  minSessionRing: 460,
  /** Angle between two stand-ins of one project, on the ghost ring. */
  ghostStep: 0.36,
  /** The least angle a stand-in keeps from the spoke to a running session. */
  ghostClearance: 0.3,
  /** Screen pixels the prompt box covers at the bottom of the canvas. */
  promptBoxReserve: 210,
  /** Empty space left between two projects' clusters, in session widths. */
  clusterGap: 0.75,
  /** Slack around a node's radius when testing a click against it. */
  hitSlop: 8,
  /** Room left around a node for its label when fitting the camera. */
  fitPadding: 34,
} as const

const TAU = Math.PI * 2

/**
 * Positions for the session roots, in the order given.
 *
 * `ids` must already be sorted so one project's sessions are adjacent (see
 * `compareRootsByProject`). Each project then gets a share of the circle in
 * proportion to its sessions, its sessions sit `spacing` apart in the middle
 * of that share, and what is left over becomes the gap between clusters --
 * which is what makes them read as clusters and not as one evenly dotted ring.
 *
 * When no id carries a session tag there are no projects to group by, and the
 * result is exactly the even ring this replaced: n points `spacing` apart.
 * That is every canvas except ALL.
 */
export function ringPositions(ids: string[], spacing: number): Point[] {
  const n = ids.length
  const projects = ids.map(id => parseRoot(id)?.repo ?? null)
  if (n === 0) return []

  if (projects.every(project => project === null)) {
    const radius = n < 2 ? spacing : spacing / (2 * Math.sin(Math.PI / n))
    return ids.map((_, i) => {
      const angle = (i / n) * TAU
      return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
    })
  }

  // Runs of the same project. An untagged root among tagged ones is a cluster
  // of its own, under no name.
  const clusters: { size: number }[] = []
  projects.forEach((project, i) => {
    if (i > 0 && project === projects[i - 1]) clusters[clusters.length - 1].size++
    else clusters.push({ size: 1 })
  })

  const G = ROUTING_GEOMETRY
  const total = n + clusters.length * G.clusterGap
  // Wide enough that neighbours are `spacing` apart along the arc, and never
  // tighter than the hub ring needs.
  const radius = Math.max(G.minSessionRing, (total * spacing) / TAU)
  const step = spacing / radius

  const out: Point[] = []
  // The first cluster is centred on angle zero, which is where a lone session
  // root already spawns: a second session arriving then spreads the cluster
  // about the first one's spoke instead of swinging it round the router.
  let cursor = -(TAU * (clusters[0].size + G.clusterGap)) / total / 2
  for (const cluster of clusters) {
    const share = (TAU * (cluster.size + G.clusterGap)) / total
    const centre = cursor + share / 2
    for (let i = 0; i < cluster.size; i++) {
      const angle = centre + (i - (cluster.size - 1) / 2) * step
      out.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius })
    }
    cursor += share
  }
  return out
}

/** The angle in the middle of the widest gap between the angles given. */
function widestGap(taken: number[]): number {
  if (taken.length === 0) return -Math.PI / 2
  const sorted = [...taken].sort((a, b) => a - b)
  let bestGap = -1
  let bestMid = 0
  for (let i = 0; i < sorted.length; i++) {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + TAU
    const gap = next - sorted[i]
    if (gap > bestGap) { bestGap = gap; bestMid = sorted[i] + gap / 2 }
  }
  return bestMid
}

const onRing = (angle: number, radius: number): Point =>
  ({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius })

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
  positions.set(ROUTER_NODE, { x: 0, y: 0 })

  // A hub with sessions on the canvas points at them. The direction is the
  // mean of the unit vectors towards each one, not the mean of the angles:
  // two sessions either side of the +/-180 degree seam average to "left" this
  // way and to "right" the other.
  const angleOf = new Map<string, number>()
  const unplaced: Scene['projects'] = []
  for (const project of scene.projects) {
    let sx = 0, sy = 0, first: number | null = null
    for (const id of project.roots) {
      const at = rootAt(id)
      if (!at) continue
      const angle = Math.atan2(at.y, at.x)
      if (first === null) first = angle
      sx += Math.cos(angle)
      sy += Math.sin(angle)
    }
    if (first === null) { unplaced.push(project); continue }
    // Sessions dragged to opposite sides of the router cancel out; then the
    // first one's direction is as good as any and at least does not jitter.
    angleOf.set(project.node, Math.hypot(sx, sy) > 0.2 ? Math.atan2(sy, sx) : first)
  }
  // A project nothing is running in has no direction of its own and takes the
  // widest gap left, one at a time, so two of them do not pick the same gap.
  for (const project of unplaced) {
    angleOf.set(project.node, widestGap([...angleOf.values()]))
  }
  for (const [node, angle] of angleOf) positions.set(node, onRing(angle, G.hubRing))

  // Stand-ins fan out either side of their hub's spoke, alternating: on it,
  // one step clockwise, one step anticlockwise, two steps, and so on. A slot
  // is skipped when it is too close to the direction of one of the project's
  // running sessions, because the line from the hub to that session passes
  // straight through it and the stand-in would be drawn on top of a route.
  const used = new Map<string, number[]>()
  for (const ghost of scene.ghosts) {
    const hub = scene.projects.find(project => project.name === ghost.project)
    const angle = hub ? angleOf.get(hub.node) : undefined
    if (!hub || angle === undefined) continue
    let taken = used.get(hub.node)
    if (!taken) {
      taken = []
      for (const id of hub.roots) {
        const at = rootAt(id)
        if (!at) continue
        // Relative to the spoke, folded into -PI..PI.
        const offset = Math.atan2(Math.sin(Math.atan2(at.y, at.x) - angle), Math.cos(Math.atan2(at.y, at.x) - angle))
        taken.push(offset)
      }
      used.set(hub.node, taken)
    }
    let offset = 0
    for (let slot = 0; slot < 64; slot++) {
      offset = Math.ceil(slot / 2) * G.ghostStep * (slot % 2 === 1 ? 1 : -1)
      if (taken.every(other => Math.abs(other - offset) >= G.ghostClearance)) break
    }
    taken.push(offset)
    positions.set(ghost.node, onRing(angle + offset, G.ghostRing))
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
