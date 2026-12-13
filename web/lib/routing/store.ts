import type { RoutesStatus } from './api'
import { openTerm, reopenSession } from '../term/store'
import { closedLaneWidth, hitTest, placeRouting, routingBounds, type Positions } from './layout'
import type { Column, FleetGroups } from '../fleet-layout'
import { buildScene, parseRoot, EMPTY_SCENE, type CanvasRoot, type Scene } from './scene'
import type { RouteRecord } from './types'

/**
 * The one place the routing view's state lives.
 *
 * Four things need it and they are not in one React tree in any useful sense:
 * the panel and prompt box (React, re-rendered on change), the canvas draw
 * loop (sixty times a second, must not cause a render), the click handler and
 * the camera (both outside React's render entirely). Passing it as props would
 * mean threading it through the visualizer's root component and the canvas's
 * prop list for the benefit of code that reads it from a ref anyway.
 *
 * So it is a small external store: React subscribes with
 * `useSyncExternalStore`, everything else reads `get()` when it needs to.
 * Positions are deliberately NOT part of the snapshot -- they are recomputed
 * every frame, and nothing that renders depends on them.
 */

export type RoutingSelection =
  | { type: 'router' }
  | { type: 'project'; name: string }
  | { type: 'route'; id: string }
  | null

export interface RoutingSnapshot {
  /** True on the ALL view, the only canvas the routing view is drawn on. */
  active: boolean
  status: RoutesStatus
  /** Newest first. */
  routes: RouteRecord[]
  scene: Scene
  selection: RoutingSelection
}

let snapshot: RoutingSnapshot = {
  active: false, status: 'loading', routes: [], scene: EMPTY_SCENE, selection: null,
}
let roots: CanvasRoot[] = []
/** Below this an agent is drawn as nothing; the canvas culls at the same value. */
const VISIBLE_OPACITY = 0.05
let positions: Positions = new Map()
const listeners = new Set<() => void>()

function commit(next: Partial<RoutingSnapshot>): void {
  const merged = { ...snapshot, ...next }
  // Rebuilt whenever its inputs may have changed: a few dozen records.
  merged.scene = merged.active ? buildScene(merged.routes, roots) : EMPTY_SCENE
  snapshot = merged
  for (const listener of listeners) listener()
}

let hoveredGhost: string | null = null

export const routingStore = {
  get: (): RoutingSnapshot => snapshot,

  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },

  setActive(active: boolean): void {
    if (active === snapshot.active) return
    // Leaving ALL drops the selection with it: the panel belongs to a canvas
    // that is no longer on screen.
    if (!active) { roots = []; positions = new Map() }
    commit({ active, ...(active ? {} : { selection: null }) })
  },

  setRoutes(status: RoutesStatus, routes: RouteRecord[]): void {
    // A poll that found nothing new is not a change. Without this every
    // subscriber re-renders every few seconds for an identical list.
    if (status === snapshot.status && JSON.stringify(routes) === JSON.stringify(snapshot.routes)) return
    commit({ status, routes })
  },

  /**
   * Put one route in the list now, ahead of the next poll.
   *
   * The answer to a prompt carries its route, and waiting up to a poll
   * interval to draw the thing the user just did reads as it not having
   * worked.
   */
  upsertRoute(route: RouteRecord): void {
    // A route already listed is replaced where it is; a new one is the
    // newest, so it goes first. The next poll brings the log's own order.
    const known = snapshot.routes.some(existing => existing.id === route.id)
    commit({
      routes: known
        ? snapshot.routes.map(existing => (existing.id === route.id ? route : existing))
        : [route, ...snapshot.routes],
    })
  },

  select(selection: RoutingSelection): void {
    const a = snapshot.selection
    const same = a === selection || (a !== null && selection !== null && a.type === selection.type
      && (a.type === 'router'
        || (a.type === 'project' && selection.type === 'project' && a.name === selection.name)
        || (a.type === 'route' && selection.type === 'route' && a.id === selection.id)))
    if (!same) commit({ selection })
  },

  /**
   * Called once a frame by the canvas, with the agents it is about to draw.
   *
   * Does two things. It notices when the set of session roots has changed --
   * the store cannot see agents any other way -- and regroups the scene, which
   * is rare. And it places every routing node for this frame, which is cheap:
   * the hubs follow the sessions, so they are derived, never stored.
   */
  frame(agents: Map<string, { id: string; parentId: string | null; x: number; y: number; opacity: number; column?: Column }>): Positions {
    if (!snapshot.active) return positions
    const next: CanvasRoot[] = []
    for (const agent of agents.values()) {
      // A session that has ended fades out but stays in the map. It is no
      // longer on the canvas in any sense a person would recognise, so a
      // route to it gets a stand-in and its hub stops counting it.
      if (agent.parentId || agent.opacity < VISIBLE_OPACITY) continue
      const root = parseRoot(agent.id)
      if (root) next.push(root)
    }
    if (next.length !== roots.length || next.some((root, i) => root.id !== roots[i].id)) {
      roots = next
      commit({})
    }
    positions = placeRouting(true, snapshot.scene, id => agents.get(id) ?? null)
    return positions
  },

  /** The pointer moved: which stand-in session it is over, if any. Not
   *  state anyone subscribes to -- the canvas reads it as it paints. */
  hover(x: number, y: number): void {
    const hit = snapshot.active ? hitTest(snapshot.scene, positions, x, y) : null
    hoveredGhost = hit?.type === 'ghost' ? hit.node : null
  },
  hovered: () => hoveredGhost,

  /**
   * A click on the canvas, in canvas coordinates. Returns true when a routing
   * node took it. A click that lands on nothing clears the selection, the way
   * it does for agents.
   */
  click(x: number, y: number): boolean {
    if (!snapshot.active) return false
    const hit = hitTest(snapshot.scene, positions, x, y)
    if (!hit) { routingStore.select(null); return false }
    if (hit.type === 'router') {
      // The router is a Claude Code session: a click opens it, with the
      // routes it has made beside it.
      routingStore.select({ type: 'router' })
      void openTerm({ station: 'router' })
    } else if (hit.type === 'project') {
      // So is a project's orchestrator. Without tare to open it, the click
      // shows what was routed to the project.
      routingStore.select(null)
      void openTerm({ station: 'project', project: hit.name }).then(opened => {
        if (!opened.ok) routingStore.select({ type: 'project', name: hit.name })
      })
    } else {
      // A session nobody has open stands for the route that points at it.
      const via = snapshot.scene.routes.find(r => r.sessionNode === hit.node)
      const detail = () => routingStore.select(via ? { type: 'route', id: via.route.id } : null)
      const ghost = snapshot.scene.ghosts.find(g => g.node === hit.node)
      if (ghost && !ghost.planned && ghost.sessionId && ghost.path) {
        // A session that ran and is idle: clicking it brings the
        // conversation back in the Claude Code panel. If that cannot be
        // done, the route's detail says what is known about it.
        void reopenSession(ghost.sessionId, ghost.path).then(opened => { if (!opened.ok) detail() })
      } else detail()
    }
    return true
  },

  bounds: () => (snapshot.active ? routingBounds(positions) : null),

  /** Where the routing nodes were placed this frame. */
  placed: (): Positions => positions,

  /**
   * How the fleet layout should group session roots into project columns,
   * and how much room each column keeps for the project's closed sessions.
   * Null off the ALL view, where there is one session and nothing to group.
   */
  columns(): FleetGroups | null {
    if (!snapshot.active) return null
    const scene = snapshot.scene
    const projectOf = new Map<string, string>()
    for (const project of scene.projects) for (const id of project.roots) projectOf.set(id, project.name)
    return {
      groupOf: id => projectOf.get(id) ?? parseRoot(id)?.repo ?? id,
      reserveOf: name => closedLaneWidth(scene, name),
    }
  },

  /** Changes exactly when `columns()` would group or size differently. */
  columnsKey(): string {
    if (!snapshot.active) return ''
    const scene = snapshot.scene
    return scene.projects
      .map(project => `${project.name}:${project.roots.join(',')}:${closedLaneWidth(scene, project.name)}`)
      .join('|')
  },
}
