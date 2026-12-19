import { parseRoot, type Scene } from './scene'

/**
 * Which agent strategy a session was told to use, for a badge on its node.
 *
 * Two sources. The router decides one when it routes a prompt (`approach` on
 * the route), and at autonomy high the supervisor names one again each time
 * it reprompts a session (`approach` on its reprompt line). The newer of the
 * two is what the session is doing now. "direct", or nothing decided, is the
 * ordinary case and is not labelled.
 */

export interface Approach {
  /** As written: "tdd", "worktree+learn", ... */
  approach: string
  /** Why, in one sentence: the badge's tooltip. */
  why: string
  /** Who said so. */
  by: 'router' | 'supervisor'
  /** ms since the epoch, to pick the newer of the two. */
  at: number
}

/** The latest supervisor reprompt approach per session id. */
export type SupervisorApproaches = Map<string, { approach: string; why: string; at: number }>

let supervisor: SupervisorApproaches = new Map()

export function setSupervisorApproaches(next: SupervisorApproaches): void {
  supervisor = next
}
export function supervisorApproaches(): SupervisorApproaches {
  return supervisor
}

/** Worth a badge: not "direct", not blank. */
export function labelled(approach: string | null | undefined): boolean {
  const a = (approach ?? '').trim().toLowerCase()
  return a !== '' && a !== 'direct'
}

/** "tdd+learn" -> "tdd + learn". */
export function approachLabel(approach: string): string {
  return approach.trim().toLowerCase().split('+').filter(Boolean).join(' + ')
}

/** The body of `GET /api/approaches`: `{ sessions: { [id]: { approach, why, at } } }`. */
export function parseSupervisorApproaches(body: unknown): SupervisorApproaches {
  const out: SupervisorApproaches = new Map()
  const sessions = body && typeof body === 'object' ? (body as { sessions?: unknown }).sessions : null
  if (!sessions || typeof sessions !== 'object') return out
  for (const [id, raw] of Object.entries(sessions as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    if (typeof r.approach !== 'string' || !r.approach) continue
    const at = typeof r.at === 'string' ? Date.parse(r.at) : Number(r.at)
    out.set(id, { approach: r.approach, why: typeof r.why === 'string' ? r.why : '', at: Number.isFinite(at) ? at : 0 })
  }
  return out
}

/**
 * The approach to show on each session node the scene draws -- a canvas root
 * or a stand-in -- keyed by that node's id. Unlabelled approaches are left
 * out, so an empty map means nothing to draw.
 */
export function approachesByNode(scene: Scene, fromSupervisor: SupervisorApproaches): Map<string, Approach> {
  const out = new Map<string, Approach>()
  // Routes are newest first: the first one that ends at a node is its latest.
  const sessionOf = new Map<string, string>()
  for (const r of scene.routes) {
    if (!r.sessionNode) continue
    if (r.path.sessionId && !sessionOf.has(r.sessionNode)) sessionOf.set(r.sessionNode, r.path.sessionId)
    if (out.has(r.sessionNode) || !r.route.approach) continue
    out.set(r.sessionNode, {
      approach: r.route.approach, why: r.route.approach_why, by: 'router', at: Date.parse(r.route.at) || 0,
    })
  }
  for (const ghost of scene.ghosts) if (ghost.sessionId) sessionOf.set(ghost.node, ghost.sessionId)

  // The supervisor's later word wins. A root is known by a short id prefix
  // when no route names it, which is enough among the sessions on screen.
  const nodes = new Set<string>([...sessionOf.keys()])
  for (const project of scene.projects) for (const id of project.roots) nodes.add(id)
  for (const node of nodes) {
    const sid = sessionOf.get(node)
    let said = sid ? fromSupervisor.get(sid) : undefined
    if (!said && !sid) {
      const short = parseRoot(node)?.short
      if (short) {
        const hits = [...fromSupervisor.entries()].filter(([id]) => id.startsWith(short))
        if (hits.length === 1) said = hits[0][1]
      }
    }
    if (!said) continue
    const routed = out.get(node)
    if (!routed || said.at >= routed.at) {
      out.set(node, { approach: said.approach, why: said.why, by: 'supervisor', at: said.at })
    }
  }
  for (const [node, a] of out) if (!labelled(a.approach)) out.delete(node)
  return out
}

/** Where each approach badge was drawn this frame, for its tooltip. */
export interface BadgeHit { x: number; y: number; w: number; h: number; title: string }
let hits: BadgeHit[] = []
export function setApproachHits(next: BadgeHit[]): void { hits = next }
/** The tooltip under a point in canvas coordinates, or ''. */
export function approachTitleAt(x: number, y: number): string {
  for (const h of hits) if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h.title
  return ''
}
