import { NODE, type Agent } from '@/lib/agent-types'
import { COLORS } from '@/lib/colors'
import { resolveTabColor } from '@/lib/tabcolor'
import { alphaHex } from '@/lib/utils'
import { statusLabel } from '@/lib/routing/api'
import { ROUTING_GEOMETRY, closedSessions, moreNode, type Point } from '@/lib/routing/layout'
import type { RouteTone } from '@/lib/routing/route-path'
import { ROUTER_NODE, type SceneRoute } from '@/lib/routing/scene'
import { routingStore } from '@/lib/routing/store'
import { drawPolygon, truncateText } from './draw-misc'
import { drawSessionNode } from './draw-agents'
import { termStore } from '@/lib/term/store'
import { WAITING_COLOR, autonomyStore, projectTurns } from '@/lib/autonomy'
import {
  approachesByNode, approachLabel, setApproachHits, supervisorApproaches, type BadgeHit,
} from '@/lib/routing/approach'

/**
 * The routing view, drawn on the ALL canvas underneath the agents.
 *
 * Three kinds of node that are not agents -- the router at the centre, a hub
 * for each project, and a hollow marker for a session a route points at that
 * is not running -- and the routes between them. Where they sit is the force
 * computed by `lib/routing/layout.ts`; this only paints.
 *
 * What is drawn loudly is decided by one rule: the routes "in focus" are the
 * selected one, or the selected node's, or failing any selection the most
 * recent. Those get colour and a prompt travelling along them. Everything
 * else is structure, kept faint, because twenty routes drawn at full strength
 * over three links is a smear, not a picture.
 */

const TONE: Record<RouteTone, string> = {
  delivered: COLORS.complete,
  waiting: COLORS.waiting_permission,
  stopped: COLORS.error,
}

const LABEL_FONT = '11px monospace'
const NAME_FONT = '12px monospace'

/** Seconds for the prompt to cross one hop, and to rest before it repeats. */
const HOP_SECONDS = 1.1
const REST_SECONDS = 1.6
const WAITING_SHOWN_MS = 30 * 60 * 1000
/** A route this new is drawn arriving; an older one is already where it went. */
const ARRIVING_MS = 20 * 1000
// The trip being drawn: which route, and when it set off. A prompt travels
// its route once -- when it arrives, or when you select it -- and stops.
let trip: { key: string; start: number } = { key: '', start: 0 }

interface Placed extends Point { r: number }

/** The point on the rim of `from`, towards `to`. Lines stop at rims, not centres. */
function rim(from: Placed, to: Point): Point {
  const d = Math.hypot(to.x - from.x, to.y - from.y) || 1
  return { x: from.x + ((to.x - from.x) / d) * from.r, y: from.y + ((to.y - from.y) / d) * from.r }
}

function segment(ctx: CanvasRenderingContext2D, a: Placed, b: Placed) {
  const start = rim(a, b)
  const end = rim(b, a)
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()
  return { start, end }
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, font = LABEL_FONT, maxWidth = 190) {
  ctx.font = font
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(truncateText(ctx, text, maxWidth), x, y)
}

/** "2 waiting · 1 refused", from how the routes that reached a node ended. */
function tally(routes: SceneRoute[], stoppedWord: string): { text: string; tone: RouteTone } | null {
  // Routed and never started is only worth a count while it is recent: an
  // hour on, nobody is waiting on it, and it is still listed in the routes.
  const recent = (r: SceneRoute) => Date.now() - Date.parse(r.route.at) < WAITING_SHOWN_MS
  const waiting = routes.filter(r => r.path.tone === 'waiting' && recent(r)).length
  const stopped = routes.filter(r => r.path.tone === 'stopped').length
  const parts: string[] = []
  if (waiting) parts.push(`${waiting} routed, not started`)
  if (stopped) parts.push(`${stopped} ${stoppedWord}`)
  if (parts.length === 0) return null
  return { text: parts.join(' · '), tone: stopped ? 'stopped' : 'waiting' }
}

export function drawRouting(
  ctx: CanvasRenderingContext2D,
  agents: Map<string, Agent>,
  time: number,
) {
  if (!routingStore.get().active) return
  // Places the nodes for this frame, and regroups the scene first if the set
  // of sessions on the canvas has changed -- so the snapshot is read after.
  const positions = routingStore.frame(agents)
  const { scene, status, routes, selection } = routingStore.get()
  const G = ROUTING_GEOMETRY

  const routerAt = positions.get(ROUTER_NODE)
  if (!routerAt) return
  const router: Placed = { ...routerAt, r: G.routerRadius }

  const place = (node: string | null, r: number): Placed | null => {
    if (!node) return null
    const at = positions.get(node)
    if (at) return { ...at, r }
    const agent = agents.get(node)
    return agent ? { x: agent.x, y: agent.y, r: (agent.isMain ? NODE.radiusMain : NODE.radiusSub) + 6 } : null
  }

  const latest = scene.routes[0]
  const inFocus = (r: SceneRoute): boolean => {
    if (selection?.type === 'route') return r.route.id === selection.id
    if (selection?.type === 'project') return r.path.project === selection.name
    if (selection?.type === 'router') return true
    return r === latest
  }
  // The prompt is only shown travelling on ONE route: the selected one, or
  // the latest among those in focus. Several dots racing down one link say
  // nothing about any of them.
  const travelling = scene.routes.find(inFocus) ?? null

  ctx.save()
  ctx.lineCap = 'round'

  // ── Structure: router -> project -> session, faint ───────────────────────
  for (const project of scene.projects) {
    const hub = place(project.node, G.projectRadius)
    if (!hub) continue
    const color = resolveTabColor(project.name)
    const through = scene.routes.filter(r => r.projectNode === project.node).length
    ctx.strokeStyle = color + alphaHex(0.45)
    // Slightly heavier for a link more prompts have gone down, capped so a
    // busy project does not turn into a bar.
    ctx.lineWidth = 1 + Math.min(through, 4) * 0.5
    ctx.setLineDash(project.proposed ? [4, 6] : [])
    segment(ctx, router, hub)

    ctx.lineWidth = 1
    ctx.setLineDash([])
    for (const rootId of project.roots) {
      const root = place(rootId, 0)
      if (root) segment(ctx, hub, root)
    }
  }
  for (const ghost of scene.ghosts) {
    const hubNode = scene.projects.find(p => p.name === ghost.project)?.node ?? null
    const hub = place(hubNode, G.projectRadius)
    const at = place(ghost.node, G.ghostRadius)
    if (!hub || !at) continue
    ctx.strokeStyle = resolveTabColor(ghost.project) + alphaHex(0.45)
    ctx.lineWidth = 1
    ctx.setLineDash(ghost.planned ? [3, 5] : [])
    segment(ctx, hub, at)
  }
  ctx.setLineDash([])

  // ── Routes in focus: coloured by how they ended ──────────────────────────
  // Oldest first, so the most recent is painted last and ends up on top.
  for (let i = scene.routes.length - 1; i >= 0; i--) {
    const r = scene.routes[i]
    if (!inFocus(r)) continue
    const hub = place(r.projectNode, G.projectRadius)
    if (!hub) continue
    const strong = r === travelling
    ctx.strokeStyle = TONE[r.path.tone] + alphaHex(strong ? 0.9 : 0.4)
    ctx.lineWidth = strong ? 2.2 : 1.4
    ctx.setLineDash([])
    segment(ctx, router, hub)

    const end = place(r.sessionNode, G.ghostRadius)
    if (end) {
      // The session hop of a dry run is a plan, and is drawn as one.
      ctx.setLineDash(r.path.hops[1]?.done ? [] : [5, 5])
      segment(ctx, hub, end)
      ctx.setLineDash([])
    }
  }

  // An ambiguous route went nowhere, but it had somewhere in mind: the
  // candidates. Shown only for the route being looked at.
  if (travelling && travelling.path.stoppedAt === 'router' && selection?.type === 'route') {
    ctx.strokeStyle = COLORS.error + alphaHex(0.45)
    ctx.lineWidth = 1.2
    ctx.setLineDash([2, 6])
    for (const candidate of travelling.route.candidates) {
      const hub = place(scene.projects.find(p => p.name === candidate.name)?.node ?? null, G.projectRadius)
      if (hub) segment(ctx, router, hub)
    }
    ctx.setLineDash([])
  }

  // ── Project hubs ─────────────────────────────────────────────────────────
  for (const project of scene.projects) {
    const hub = place(project.node, G.projectRadius)
    if (!hub) continue
    const color = resolveTabColor(project.name)
    const selected = selection?.type === 'project' && selection.name === project.name
    const here = scene.routes.filter(r => r.projectNode === project.node)

    ctx.fillStyle = COLORS.cardBgDark
    ctx.strokeStyle = color + alphaHex(project.proposed ? 0.7 : 1)
    ctx.lineWidth = selected ? 2.5 : 1.5
    ctx.setLineDash(project.proposed ? [4, 4] : [])
    // A square on its corner: not an agent's polygon, not the router's ring.
    drawPolygon(ctx, hub.x, hub.y, hub.r, 4)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
    if (selected) {
      ctx.strokeStyle = color + alphaHex(0.35)
      ctx.lineWidth = 1
      drawPolygon(ctx, hub.x, hub.y, hub.r + 6, 4)
      ctx.stroke()
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(hub.x, hub.y, 3, 0, Math.PI * 2)
    ctx.fill()

    let y = hub.y + hub.r + 6
    label(ctx, project.name || 'no project reported', hub.x, y, COLORS.textPrimary, NAME_FONT)
    y += 15
    const sessions = project.roots.length
    label(ctx, project.proposed
      ? 'proposed, not created'
      : `orchestrator · ${sessions} session${sessions === 1 ? '' : 's'}`, hub.x, y, COLORS.textMuted)
    const count = tally(here, 'refused')
    if (count) { y += 14; label(ctx, count.text, hub.x, y, TONE[count.tone]) }
    // Whose turn it is in this project's tabs: the orchestrator is where
    // you look to see whether anything here is stopped on you.
    const turns = projectTurns(autonomyStore.get(), project.name)
    if (turns) {
      label(ctx, turns.text, hub.x, y + 14, turns.waiting ? WAITING_COLOR : COLORS.textMuted)
      if (turns.waiting) {
        ctx.strokeStyle = WAITING_COLOR + alphaHex(0.35 + 0.3 * Math.sin(time * 2.4))
        ctx.lineWidth = 1.5
        drawPolygon(ctx, hub.x, hub.y, hub.r + 10, 4)
        ctx.stroke()
      }
    }
  }

  // ── Sessions a route points at that are not on the canvas ────────────────
  // Compact, in their project's column: small, one short line of name and
  // one of state. Past a couple per project the rest are one "+n" chip.
  for (const ghost of scene.ghosts) {
    const at = place(ghost.node, G.ghostRadius)
    if (!at || !positions.has(ghost.node)) continue
    const color = resolveTabColor(ghost.project)
    const hovered = routingStore.hovered() === ghost.node
    const selected = selection?.type === 'route'
      && scene.routes.some(r => r.route.id === selection.id && r.sessionNode === ghost.node)
    // Drawn by the agent painter itself, as the session it is. Only what
    // an idle session cannot have -- context used -- is missing.
    const asked = scene.routes.find(r => r.sessionNode === ghost.node)?.route.prompt?.trim()
    const under = drawSessionNode(ctx, at.x, at.y, asked || ghost.label, color, time, {
      hovered, selected, planned: ghost.planned,
      radius: G.ghostRadius, labelWidth: G.ghostStep - 16,
    })
    // An idle session says nothing more, like the working ones. One that is
    // not running anywhere says so, because a click will start it.
    const inPanel = ghost.sessionId !== null
      && termStore.get().terms.some(t => t.alive && t.session_id === ghost.sessionId)
    const reopenable = !inPanel && ghost.sessionId && ghost.path
    const state = ghost.planned ? 'not started'
      : reopenable ? (hovered ? 'click to reopen' : 'closed') : ''
    if (state) label(ctx, state, at.x, under - 2, COLORS.textMuted, '9px monospace', G.ghostStep - 16)
  }
  for (const project of scene.projects) {
    const at = positions.get(moreNode(project.name))
    if (!at) continue
    const { hidden } = closedSessions(scene, project.name)
    const text = `+${hidden} closed`
    ctx.font = '10px monospace'
    const w = Math.min(G.chipW - 4, ctx.measureText(text).width + 14)
    ctx.fillStyle = COLORS.cardBgDark
    ctx.strokeStyle = resolveTabColor(project.name) + alphaHex(0.5)
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.roundRect(at.x - w / 2, at.y - 8, w, 16, 8)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = COLORS.textMuted
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, at.x, at.y + 0.5)
  }

  // ── How each session was told to work ────────────────────────────────────
  // A pill beside the session node a route started (or the supervisor last
  // reprompted): tdd, subagents, worktree... Its reason is the tooltip, found
  // through the hit boxes recorded here.
  {
    const hits: BadgeHit[] = []
    ctx.font = '10px monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    for (const [node, a] of approachesByNode(scene, supervisorApproaches())) {
      const at = place(node, G.ghostRadius)
      if (!at) continue
      const text = approachLabel(a.approach)
      const w = ctx.measureText(text).width + 14
      const h = 15
      const x = at.x + at.r + 4
      const y = at.y - at.r - 2
      ctx.fillStyle = COLORS.cardBgDark
      ctx.strokeStyle = COLORS.dispatch + alphaHex(a.by === 'supervisor' ? 1 : 0.75)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 7)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = COLORS.dispatch
      ctx.fillText(text, x + 7, y + h / 2 + 0.5)
      const who = a.by === 'supervisor' ? 'supervisor' : 'router'
      hits.push({ x, y, w, h, title: `${text} (chosen by the ${who})${a.why ? `: ${a.why}` : ''}` })
    }
    setApproachHits(hits)
  }

  // ── The router ───────────────────────────────────────────────────────────
  {
    const selected = selection?.type === 'router'
    const stoppedHere = scene.routes.filter(r => r.path.stoppedAt === 'router')
    ctx.fillStyle = COLORS.cardBgDark
    ctx.beginPath()
    ctx.arc(router.x, router.y, router.r, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = COLORS.holoBright
    ctx.lineWidth = selected ? 2.5 : 1.5
    ctx.stroke()
    ctx.strokeStyle = COLORS.holoBase + alphaHex(selected ? 0.6 : 0.3)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(router.x, router.y, router.r + 6, 0, Math.PI * 2)
    ctx.stroke()

    // One line in, three out: the mark says what the node does.
    ctx.strokeStyle = COLORS.holoBright
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(router.x - 16, router.y)
    ctx.lineTo(router.x - 2, router.y)
    for (const dy of [-11, 0, 11]) {
      ctx.moveTo(router.x - 2, router.y)
      ctx.lineTo(router.x + 14, router.y + dy)
    }
    ctx.stroke()

    let y = router.y + router.r + 12
    label(ctx, 'router', router.x, y, COLORS.textPrimary, NAME_FONT)
    y += 15
    // The empty states are said here, on the node, because with no routes and
    // no sessions this node is the only thing on the canvas to say them.
    const quiet = status === 'no-api' || status === 'no-console' || status === 'failed'
    label(ctx, statusLabel(status, routes.length), router.x, y, quiet ? COLORS.waiting_permission : COLORS.textMuted, LABEL_FONT, 260)
    if (stoppedHere.length > 0) {
      label(ctx, `${stoppedHere.length} stopped here`, router.x, y + 14, COLORS.error)
    }
  }

  // ── The prompt, travelling ───────────────────────────────────────────────
  if (travelling) {
    const chosen = selection !== null
    const key = `${travelling.route.id}:${chosen}`
    if (trip.key !== key) {
      const arriving = Date.now() - Date.parse(travelling.route.at) < ARRIVING_MS
      trip = { key, start: chosen || arriving ? time : Number.NEGATIVE_INFINITY }
    }
    drawTravellingPrompt(ctx, travelling, router, place, time - trip.start, chosen)
  } else {
    trip = { key: '', start: 0 }
  }

  ctx.restore()
}

/**
 * The prompt as a moving point, going as far as the route got and no further.
 *
 * It makes the trip once and rests where it ended, because the resting
 * place is the information: at the router for a route the router stopped, at
 * the hub for one that is waiting or was refused, on the session for one that
 * was delivered. A stopped route gets a ring where it stopped.
 */
function drawTravellingPrompt(
  ctx: CanvasRenderingContext2D,
  r: SceneRoute,
  router: Placed,
  place: (node: string | null, radius: number) => Placed | null,
  elapsed: number,
  chosen: boolean,
) {
  const G = ROUTING_GEOMETRY
  const color = TONE[r.path.tone]
  const stops: Placed[] = [router]
  const hub = place(r.projectNode, G.projectRadius)
  if (hub) stops.push(hub)
  const end = r.path.reached === 'session' ? place(r.sessionNode, G.ghostRadius) : null
  if (hub && end) stops.push(end)

  const hops = stops.length - 1
  const cycle = hops * HOP_SECONDS + REST_SECONDS
  // Once, not on a loop. A route you selected stays marked where it ended;
  // one that merely arrived is left alone once it has got there.
  if (elapsed > cycle && !chosen) return
  const t = Math.min(Math.max(elapsed, 0), cycle)
  const hop = Math.min(Math.floor(t / HOP_SECONDS), hops)
  const resting = hop >= hops
  const last = stops[stops.length - 1]

  let at: Point
  if (resting) {
    at = last
  } else {
    const from = stops[hop]
    const to = stops[hop + 1]
    const k = (t - hop * HOP_SECONDS) / HOP_SECONDS
    // Ease in and out, so it reads as leaving one node and arriving at the
    // next rather than as a dot on a conveyor.
    const eased = k * k * (3 - 2 * k)
    at = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased }
  }

  if (r.path.stoppedAt) {
    const pulse = 0.6
    ctx.strokeStyle = color + alphaHex(0.35 + 0.4 * pulse)
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(last.x, last.y, last.r + 10 + pulse * 3, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.fillStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 12
  ctx.beginPath()
  ctx.arc(at.x, at.y, 5, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0

  // The words ride above the point while it moves, and above the node it
  // ended on while it rests, clear of the labels underneath the nodes.
  ctx.font = LABEL_FONT
  const text = truncateText(ctx, r.route.prompt, 220)
  const width = ctx.measureText(text).width + 12
  const x = at.x
  const y = at.y - (resting ? last.r + 26 : 22)
  ctx.fillStyle = COLORS.cardBgDark
  ctx.strokeStyle = color + alphaHex(0.6)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(x - width / 2, y - 3, width, 17, 4)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = COLORS.textPrimary
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(text, x, y)
}
