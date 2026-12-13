import { test } from 'node:test'
import assert from 'node:assert/strict'

import { normaliseRoute, normaliseRoutes, type RouteRecord } from '../../web/lib/routing/types'
import { describeRoute } from '../../web/lib/routing/route-path'
import {
  buildScene, compareRootsByProject, parseRoot, projectNode, ghostNode, ROUTER_NODE,
} from '../../web/lib/routing/scene'
import {
  placeRouting, gridPositions, hitTest, routingBounds, ROUTING_GEOMETRY, type Point,
} from '../../web/lib/routing/layout'
import {
  loadRoutes, sendPrompt, saysRouterMissing, statusLabel, CONSOLE_URL, type Fetch,
} from '../../web/lib/routing/api'
import { FIXTURE_BODY, FIXTURE_ROUTES } from '../../web/lib/routing/fixture'

/**
 * The routing view, below the pixels: reading a route record, grouping what
 * goes on the canvas, and what is said when the console API is not there.
 *
 * The fixture is the contract's merged record written out once for each way a
 * prompt's journey can end, so most of these read it by id.
 */

const byId = (id: string): RouteRecord => {
  const route = FIXTURE_ROUTES.find(r => r.id === id)
  assert.ok(route, `fixture has no route ${id}`)
  return route
}

const CONTINUED = 'a41c09e2'
const STARTED = 'b7e2d410'
const PLANNED = 'c0513aa7'
const ROUTED_ONLY = 'd96f0e3b'
const NEW_PROJECT = 'e2a7c5d8'
const AMBIGUOUS = 'f18b4c6e'
const NONE = '0a93e7f1'
const REFUSED = '1c4d8a25'

// ── The record ──────────────────────────────────────────────────────────────

test('the fixture carries every field of the merged record', () => {
  const raw = (FIXTURE_BODY as { routes: Record<string, unknown>[] }).routes
  const routed = ['id', 'at', 'prompt', 'kind', 'project', 'path', 'candidates', 'reason',
    'knowledge', 'forced', 'approach', 'approach_why', 'stage', 'dispatch', 'session']
  const dispatched = ['id', 'at', 'action', 'project', 'path', 'session_id', 'worktree', 'pid',
    'reason', 'command', 'applied', 'stage']
  for (const route of raw) {
    assert.deepEqual(Object.keys(route).sort(), [...routed].sort(), `route ${route.id}`)
    assert.equal(route.stage, 'routed')
    const dispatch = route.dispatch as Record<string, unknown> | null
    if (dispatch) {
      assert.deepEqual(Object.keys(dispatch).sort(), [...dispatched].sort(), `dispatch ${route.id}`)
      assert.equal(dispatch.stage, 'dispatched')
    }
    const session = route.session as Record<string, unknown> | null
    if (session) {
      assert.deepEqual(Object.keys(session).sort(), ['at', 'id', 'session_id', 'stage', 'transcript'])
    }
  }
  assert.equal(FIXTURE_ROUTES.length, raw.length, 'the normaliser dropped a fixture record')
})

test('routes keep the order the console sent, which is the log\'s newest first', () => {
  const wire = (FIXTURE_BODY as { routes: { id: string }[] }).routes
  assert.deepEqual(FIXTURE_ROUTES.map(r => r.id), wire.map(r => r.id))
  assert.equal(FIXTURE_ROUTES[0].id, CONTINUED)
  // Not re-sorted by comparing timestamps as text: `+00:00` and `Z` are the
  // same instant and sort differently, and the log already knows the order.
  const mixed = { routes: [
    { id: 'newer', kind: 'project', project: 'tare', at: '2026-12-06T10:00:01+00:00' },
    { id: 'older', kind: 'project', project: 'tare', at: '2026-12-06T10:00:00Z' },
  ] }
  assert.deepEqual(normaliseRoutes(mixed).map(r => r.id), ['newer', 'older'])
})

test('a record with fields missing degrades instead of throwing', () => {
  const route = normaliseRoute({ id: 'x1', kind: 'project', project: 'tare' })
  assert.ok(route)
  assert.deepEqual(route.candidates, [])
  assert.deepEqual(route.knowledge, [])
  assert.equal(route.dispatch, null)
  assert.equal(route.session, null)
  assert.equal(route.forced, false)
  assert.equal(describeRoute(route).outcome, 'routed to tare; not launched')
})

test('junk is dropped, and a body that is not the routes body is an empty list', () => {
  assert.equal(normaliseRoute(null), null)
  assert.equal(normaliseRoute({ kind: 'project' }), null, 'no id, nothing to key it by')
  assert.deepEqual(normaliseRoutes({}), [])
  assert.deepEqual(normaliseRoutes('<html>'), [])
  assert.deepEqual(normaliseRoutes({ routes: [null, 3, { id: 'ok', kind: 'none' }] }).map(r => r.id), ['ok'])
})

test('a kind this UI does not know stops at the router and says so', () => {
  const route = normaliseRoute({ id: 'x2', kind: 'teleport', project: 'tare', reason: 'because' })
  assert.ok(route)
  const path = describeRoute(route)
  assert.equal(path.stoppedAt, 'router')
  assert.match(route.reason, /unrecognised route kind "teleport": because/)
})

test('a dispatch with an unknown action is not drawn as one of the known ones', () => {
  const route = normaliseRoute({ id: 'x3', kind: 'project', project: 'tare', dispatch: { action: 'migrate', applied: true } })
  assert.ok(route)
  assert.equal(route.dispatch, null)
  assert.equal(describeRoute(route).tone, 'waiting')
})

// ── The journey ─────────────────────────────────────────────────────────────

test('a continued route names the session it continued, and the fork beside it', () => {
  const path = describeRoute(byId(CONTINUED))
  assert.deepEqual(path.hops.map(h => `${h.from}>${h.to}`), ['router>project', 'project>session'])
  assert.equal(path.reached, 'session')
  assert.equal(path.stoppedAt, null)
  assert.equal(path.tone, 'delivered')
  // The dispatch names the session continued; the session line names the
  // fork. "Continue session X" is about the first, as the command is.
  assert.equal(path.sessionId, '7f3a1c22-9d4e-4b0a-8c11-5e2f6a7b8c9d')
  assert.equal(path.forkId, 'c90d2b17-3e5f-4a61-b7d8-0f1e2d3c4b5a')
  assert.equal(path.hops[1].label, 'continue session 7f3a1c22')
  assert.equal(path.outcome, 'continued session 7f3a1c22 in tare')
  assert.match(byId(CONTINUED).dispatch!.command.join(' '), /--resume 7f3a1c22-/)
  // A start has one session, and no fork.
  assert.equal(describeRoute(byId(STARTED)).forkId, null)
  assert.equal(describeRoute(byId(STARTED)).sessionId, byId(STARTED).session!.session_id)
  assert.equal(path.hops[0].reason, 'the prompt names the prompt hook, which lives in tare')
  assert.match(path.hops[1].reason, /continues it, as a fork/)
})

test('a dry run reaches the project and plans the rest', () => {
  const path = describeRoute(byId(PLANNED))
  assert.equal(path.hops.length, 2)
  assert.equal(path.hops[1].done, false)
  assert.equal(path.reached, 'project')
  assert.equal(path.stoppedAt, null, 'not launched is not refused')
  assert.equal(path.tone, 'waiting')
  assert.equal(path.outcome, 'would start a session in homelab; not launched')
})

test('a route sent with launch off waits at the project', () => {
  const path = describeRoute(byId(ROUTED_ONLY))
  assert.equal(path.hops.length, 1)
  assert.equal(path.reached, 'project')
  assert.equal(path.stoppedAt, null)
  assert.equal(path.tone, 'waiting')
})

test('ambiguous and none stop at the router, with the router\'s reason', () => {
  const ambiguous = describeRoute(byId(AMBIGUOUS))
  assert.equal(ambiguous.stoppedAt, 'router')
  assert.equal(ambiguous.reached, 'router')
  assert.deepEqual(ambiguous.hops, [])
  assert.equal(ambiguous.outcome, 'stopped at the router: ambiguous between tare, swarm')
  // The orchestrator's refusal of an ambiguous route repeats the router's
  // stop. It must not move the stop to a project that was never chosen.
  assert.equal(ambiguous.stopReason, 'two projects could own a failing test and the prompt names neither')

  const none = describeRoute(byId(NONE))
  assert.equal(none.stoppedAt, 'router')
  assert.equal(none.outcome, 'stopped at the router: no project fits')
})

test('a refusal by a project\'s orchestrator stops at that project', () => {
  const path = describeRoute(byId(REFUSED))
  assert.equal(path.stoppedAt, 'project')
  assert.equal(path.reached, 'project')
  assert.equal(path.project, 'swarm')
  assert.equal(path.stopReason, 'the repository path no longer exists on disk')
  assert.equal(path.tone, 'stopped')
})

// ── The scene ───────────────────────────────────────────────────────────────

test('a tagged agent id is read back into repository and session prefix', () => {
  assert.deepEqual(parseRoot('tare#7f3a/orchestrator'), { id: 'tare#7f3a/orchestrator', repo: 'tare', short: '7f3a' })
  assert.deepEqual(parseRoot('7f3a/orchestrator'), { id: '7f3a/orchestrator', repo: '', short: '7f3a' })
  assert.equal(parseRoot('c#-notes#9b1c/orchestrator')?.repo, 'c#-notes')
  assert.equal(parseRoot('orchestrator'), null, 'untagged: a single-session canvas has no projects')
})

test('sessions are grouped by project, and a project with no routes still gets its cluster', () => {
  const roots = ['tare#1111/orchestrator', 'tare#2222/orchestrator', 'notes#3333/orchestrator']
    .map(id => parseRoot(id)!)
  const scene = buildScene([], roots)
  assert.deepEqual(scene.projects.map(p => [p.name, p.roots.length]), [['notes', 1], ['tare', 2]])
  assert.deepEqual(scene.ghosts, [])
  assert.ok(scene.projects.every(p => !p.proposed))
})

test('a route lands on the canvas session it names', () => {
  const roots = [parseRoot('tare#c90d/orchestrator')!, parseRoot('tare#ffff/orchestrator')!]
  const scene = buildScene([byId(CONTINUED)], roots)
  const [route] = scene.routes
  assert.equal(route.projectNode, projectNode('tare'))
  assert.equal(route.sessionNode, 'tare#c90d/orchestrator')
  assert.deepEqual(scene.ghosts, [], 'a session that is on the canvas needs no stand-in')
})

test('a session in its own worktree is filed under its route\'s project', () => {
  // The worktree directory is `applies-json`, so that is what the tag says.
  const roots = [parseRoot('applies-json#2e8b/orchestrator')!]
  const scene = buildScene([byId(STARTED)], roots)
  assert.deepEqual(scene.projects.map(p => p.name), ['tare'])
  assert.deepEqual(scene.projects[0].roots, ['applies-json#2e8b/orchestrator'])
  assert.equal(scene.routes[0].sessionNode, 'applies-json#2e8b/orchestrator')
})

test('two canvas sessions sharing a prefix in other repositories are not guessed between', () => {
  const roots = [parseRoot('alpha#c90d/orchestrator')!, parseRoot('beta#c90d/orchestrator')!]
  const scene = buildScene([byId(CONTINUED)], roots)
  assert.equal(scene.routes[0].sessionNode, ghostNode('7f3a1c22-9d4e-4b0a-8c11-5e2f6a7b8c9d'))
})

test('a continued route is drawn to the live session it continued, not to a stand-in for the fork', () => {
  const live = parseRoot('tare#7f3a/orchestrator')!
  const scene = buildScene([byId(CONTINUED)], [live])
  assert.equal(scene.routes[0].sessionNode, live.id)
  assert.equal(scene.ghosts.length, 0)
  // With the fork on the canvas as well, it is still the continued session.
  const both = buildScene([byId(CONTINUED)], [parseRoot('tare#c90d/orchestrator')!, live])
  assert.equal(both.routes[0].sessionNode, live.id)
  // Only the fork on the canvas: that is where the prompt is running.
  const forkOnly = buildScene([byId(CONTINUED)], [parseRoot('tare#c90d/orchestrator')!])
  assert.equal(forkOnly.routes[0].sessionNode, 'tare#c90d/orchestrator')
})

test('a session that is not on the canvas gets one stand-in, however many routes point at it', () => {
  const again = { ...byId(CONTINUED), id: 'again' }
  const scene = buildScene([byId(CONTINUED), again], [])
  assert.equal(scene.ghosts.length, 1)
  assert.equal(scene.ghosts[0].label, '7f3a1c22')
  assert.equal(scene.ghosts[0].planned, false)
  assert.equal(scene.routes[0].sessionNode, scene.routes[1].sessionNode)
})

test('the whole fixture, with nothing running', () => {
  const scene = buildScene(FIXTURE_ROUTES, [])
  assert.deepEqual(scene.projects.map(p => p.name), ['bakery-site', 'homelab', 'swarm', 'tare'])
  // Only the project nobody has created is proposed. homelab has a route
  // waiting and swarm a refusal, but both are existing projects.
  assert.deepEqual(scene.projects.filter(p => p.proposed).map(p => p.name), ['bakery-site'])
  // continued + started (not on the canvas) and the planned homelab session.
  assert.equal(scene.ghosts.length, 3)
  assert.deepEqual(scene.ghosts.filter(g => g.planned).map(g => g.project), ['homelab'])
  const stopped = scene.routes.filter(r => r.path.stoppedAt === 'router')
  assert.deepEqual(stopped.map(r => r.projectNode), [null, null])
  assert.equal(scene.routes.find(r => r.route.id === ROUTED_ONLY)?.sessionNode, null)
})

test('a new project stops being proposed once a session has started in it', () => {
  const base = byId(NEW_PROJECT)
  const started: RouteRecord = {
    ...base,
    dispatch: {
      id: base.id, at: base.at, action: 'start', project: 'bakery-site', path: base.path,
      session_id: 'aaaa1111-0000-4000-8000-000000000000', worktree: null, pid: 1,
      reason: 'created the directory and started a session', command: ['claude', '-p'], applied: true,
    },
  }
  assert.equal(buildScene([base], []).projects[0].proposed, true)
  assert.equal(buildScene([started], []).projects[0].proposed, false)
})

test('roots are ordered by project first, so a project\'s sessions sit together', () => {
  const roots = [
    { id: 'tare#1111/orchestrator', spawnTime: 1 },
    { id: 'homelab#2222/orchestrator', spawnTime: 2 },
    { id: 'tare#3333/orchestrator', spawnTime: 3 },
  ]
  assert.deepEqual([...roots].sort(compareRootsByProject).map(r => r.id),
    ['homelab#2222/orchestrator', 'tare#1111/orchestrator', 'tare#3333/orchestrator'])
  // Untagged names have no project, so a single-session canvas keeps the
  // spawn order it always had.
  const plain = [{ id: 'b', spawnTime: 2 }, { id: 'a', spawnTime: 2 }, { id: 'c', spawnTime: 1 }]
  assert.deepEqual([...plain].sort(compareRootsByProject).map(r => r.id), ['c', 'a', 'b'])
})

// ── The layout ──────────────────────────────────────────────────────────────

const noRoots = () => null
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

test('sessions are laid out in a wide grid centred on the origin', () => {
  assert.deepEqual(gridPositions(0, 460), [])
  assert.deepEqual(gridPositions(1, 460), [{ x: 0, y: 0 }])
  // Up to four in one row: wide and shallow, like the window it has to fit.
  const three = gridPositions(3, 460)
  assert.deepEqual(three.map(p => p.y), [0, 0, 0])
  assert.deepEqual(three.map(p => p.x), [-460, 0, 460])
  // Eight are two rows of four, and a short last row is centred.
  const eight = gridPositions(8, 460)
  assert.equal(new Set(eight.map(p => p.y)).size, 2)
  const five = gridPositions(5, 460)
  const last = five.filter(p => p.y > 0)
  assert.ok(Math.abs(last.reduce((sum, p) => sum + p.x, 0)) < 1e-9, 'the short row is centred')
  for (const grid of [three, five, eight]) {
    for (let i = 0; i < grid.length; i++) {
      for (let j = i + 1; j < grid.length; j++) assert.ok(apart(grid[i], grid[j]) >= 460 - 1e-9)
    }
  }
})

test('off the ALL view nothing is placed', () => {
  assert.equal(placeRouting(false, buildScene(FIXTURE_ROUTES, []), noRoots).size, 0)
})

test('on ALL with no routes and no sessions there is still a router, at the centre', () => {
  const positions = placeRouting(true, buildScene([], []), noRoots)
  assert.deepEqual([...positions], [[ROUTER_NODE, { x: 0, y: 0 }]])
})

test('the tree reads downward: router, then hubs, then sessions', () => {
  const ids = ['homelab#1111/orchestrator', 'tare#2222/orchestrator', 'tare#3333/orchestrator']
  const grid = gridPositions(ids.length, 460)
  const at = new Map(ids.map((id, i) => [id, grid[i]]))
  const scene = buildScene([], ids.map(id => parseRoot(id)!))
  const positions = placeRouting(true, scene, id => at.get(id) ?? null)
  const G = ROUTING_GEOMETRY

  const router = positions.get(ROUTER_NODE)!
  const homelab = positions.get(projectNode('homelab'))!
  const tare = positions.get(projectNode('tare'))!
  assert.equal(homelab.y, grid[0].y - G.levelGap)
  assert.equal(tare.y, homelab.y)
  assert.equal(router.y, homelab.y - G.levelGap)
  // Each hub is above its own sessions; tare's is above the middle of its two.
  assert.equal(homelab.x, grid[0].x)
  assert.equal(tare.x, (grid[1].x + grid[2].x) / 2)
  // And the router is centred over the hubs.
  assert.equal(router.x, (homelab.x + tare.x) / 2)
})

test('hubs never close up on each other, however the sessions were dragged', () => {
  const at = new Map<string, Point>([
    ['tare#1111/orchestrator', { x: 10, y: 0 }],
    ['notes#2222/orchestrator', { x: 0, y: 40 }],
  ])
  const scene = buildScene([], [...at.keys()].map(id => parseRoot(id)!))
  const positions = placeRouting(true, scene, id => at.get(id) ?? null)
  const gap = Math.abs(positions.get(projectNode('tare'))!.x - positions.get(projectNode('notes'))!.x)
  assert.ok(gap >= ROUTING_GEOMETRY.hubSpacing)
})

test('the whole fixture places every node, and no two on one spot', () => {
  const ids = ['tare#c90d/orchestrator', 'tare#1111/orchestrator', 'notes#9999/orchestrator']
    .sort((a, b) => compareRootsByProject({ id: a, spawnTime: 0 }, { id: b, spawnTime: 0 }))
  const grid = gridPositions(ids.length, 460)
  const at = new Map(ids.map((id, i) => [id, grid[i]]))
  const scene = buildScene(FIXTURE_ROUTES, ids.map(id => parseRoot(id)!))
  const positions = placeRouting(true, scene, id => at.get(id) ?? null)

  assert.equal(positions.size, 1 + scene.projects.length + scene.ghosts.length)
  const hubY = positions.get(projectNode('tare'))!.y
  for (const project of scene.projects) assert.equal(positions.get(project.node)!.y, hubY, project.name)
  for (const ghost of scene.ghosts) {
    assert.equal(positions.get(ghost.node)!.y, hubY + ROUTING_GEOMETRY.ghostDrop)
  }
  // Nothing the layout places may land on anything else it places, or on a
  // session: a node drawn under another cannot be read or clicked.
  const all = [...positions.values(), ...grid]
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      assert.ok(apart(all[i], all[j]) > 60, `nodes ${i} and ${j} are ${apart(all[i], all[j]).toFixed(0)} apart`)
    }
  }
  // The route to the session that IS on the canvas ends on it.
  const continued = scene.routes.find(r => r.route.id === CONTINUED)!
  assert.equal(continued.sessionNode, 'tare#c90d/orchestrator')
})

test('with nothing running, the projects hang in a row under the router', () => {
  const scene = buildScene(FIXTURE_ROUTES, [])
  const positions = placeRouting(true, scene, noRoots)
  const router = positions.get(ROUTER_NODE)!
  const xs = scene.projects.map(project => positions.get(project.node)!.x).sort((a, b) => a - b)
  for (const project of scene.projects) {
    assert.equal(positions.get(project.node)!.y, router.y + ROUTING_GEOMETRY.levelGap)
  }
  assert.ok(Math.abs(router.x - (xs[0] + xs[xs.length - 1]) / 2) < 1e-9)
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= ROUTING_GEOMETRY.hubSpacing - 1e-9)
})

test('a click finds the node under it, and the camera box contains them all', () => {
  const scene = buildScene(FIXTURE_ROUTES, [])
  const positions = placeRouting(true, scene, noRoots)
  const routerAt = positions.get(ROUTER_NODE)!
  assert.deepEqual(hitTest(scene, positions, routerAt.x + 3, routerAt.y - 3), { type: 'router' })
  const homelab = positions.get(projectNode('homelab'))!
  assert.deepEqual(hitTest(scene, positions, homelab.x + 5, homelab.y), { type: 'project', name: 'homelab' })
  const ghost = scene.ghosts[0]
  const ghostAt = positions.get(ghost.node)!
  assert.deepEqual(hitTest(scene, positions, ghostAt.x, ghostAt.y), { type: 'ghost', node: ghost.node })
  assert.equal(hitTest(scene, positions, 5000, 5000), null)

  const box = routingBounds(positions)!
  for (const at of positions.values()) {
    assert.ok(at.x > box.minX && at.x < box.maxX && at.y > box.minY && at.y < box.maxY)
  }
  assert.equal(routingBounds(new Map()), null)
})

// ── The API, and what is said when it is not there ──────────────────────────

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** A fetch whose console is not listening at all. */
const down: Fetch = async () => { throw new TypeError('Failed to fetch') }

/**
 * A fetch whose console is up but predates routing. Its 404 has no CORS
 * header, so a page sees a rejected fetch -- unless it asked with `no-cors`,
 * which resolves opaquely.
 */
const oldConsole: Fetch = async (_input, init) => {
  if (init?.mode === 'no-cors') return new Response(null, { status: 200 })
  throw new TypeError('Failed to fetch')
}

test('routes are read from the console API', async () => {
  const calls: string[] = []
  const result = await loadRoutes(async input => { calls.push(input); return json(FIXTURE_BODY) })
  assert.equal(result.status, 'ok')
  assert.equal(result.routes.length, FIXTURE_ROUTES.length)
  assert.deepEqual(calls, [`${CONSOLE_URL}/api/routes?limit=20`])
  assert.equal(CONSOLE_URL, 'http://127.0.0.1:4242')
})

test('a missing endpoint is an empty, labelled state, not an error', async () => {
  const missing = await loadRoutes(oldConsole)
  assert.deepEqual(missing, { status: 'no-api', routes: [] })
  assert.equal(statusLabel(missing.status, 0), 'this tare console has no routing API')

  const readable404 = await loadRoutes(async () => json({}, 404))
  assert.deepEqual(readable404, { status: 'no-api', routes: [] })

  // A console that has the API and fails is not one that predates routing.
  const readable500 = await loadRoutes(async () => json({}, 500))
  assert.deepEqual(readable500, { status: 'failed', routes: [] })
  // An unreadable reply is only called a missing API on a console that has
  // never served the routes.
  assert.deepEqual(await loadRoutes(oldConsole, true), { status: 'failed', routes: [] })
  assert.equal(statusLabel('failed', 0), 'the tare console could not read the routes')
  assert.deepEqual(await loadRoutes(down, true), { status: 'no-console', routes: [] })

  const offline = await loadRoutes(down)
  assert.deepEqual(offline, { status: 'no-console', routes: [] })
  assert.equal(statusLabel(offline.status, 0), 'tare console not running')

  assert.equal(statusLabel('ok', 0), 'no prompts routed yet')
  assert.equal(statusLabel('ok', 1), '1 recent route')
})

test('a prompt is posted as JSON, with launch off unless asked for', async () => {
  const seen: { url: string; init?: RequestInit }[] = []
  const fetchImpl: Fetch = async (url, init) => {
    seen.push({ url, init })
    return json({ ok: true, detail: 'routed', route: (FIXTURE_BODY as { routes: unknown[] }).routes[3] })
  }
  const outcome = await sendPrompt(fetchImpl, { prompt: 'rotate the wireguard keys' })
  assert.equal(seen[0].url, `${CONSOLE_URL}/api/prompt`)
  assert.equal(seen[0].init?.method, 'POST')
  assert.deepEqual(seen[0].init?.headers, { 'Content-Type': 'application/json' })
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), { prompt: 'rotate the wireguard keys', launch: false })
  assert.equal(outcome.state, 'routed')
  assert.equal(outcome.state === 'routed' && outcome.route?.id, ROUTED_ONLY)

  await sendPrompt(fetchImpl, { prompt: 'fix the failing test', target: 'tare', launch: true })
  assert.deepEqual(JSON.parse(String(seen[1].init?.body)),
    { prompt: 'fix the failing test', launch: true, target: 'tare' })
})

test('the API reporting that the router is not installed gets a plain message', async () => {
  const outcome = await sendPrompt(
    async () => json({ ok: false, detail: 'swarm.router is not installed', route: null }),
    { prompt: 'anything' })
  assert.deepEqual(outcome, {
    state: 'declined', route: null, detail: 'swarm.router is not installed', routerMissing: true,
  })
  assert.ok(saysRouterMissing("the router is not available: No module named 'swarm.router'"))
  // The real console's own sentences (console.py, `_missing`).
  assert.ok(saysRouterMissing('the router is not installed in this build (swarm.router is missing)'))
  assert.ok(!saysRouterMissing(
    "the router is in this build but did not load (ImportError: cannot import name 'ROUTE_PROMPT_SIGNATURE' from 'tare.mine')"),
  'installed and broken is not "not installed"')
  assert.ok(!saysRouterMissing('the orchestrator is not installed in this build (swarm.orchestrator is missing)'),
    'the orchestrator being absent is not the router being absent')
  assert.ok(!saysRouterMissing('the prompt is empty'))
  assert.ok(!saysRouterMissing('prompt hook is not installed'), 'some other thing being absent is not the router')
})

test('a refusal that still carries a route keeps the route', async () => {
  const outcome = await sendPrompt(
    async () => json({ ok: false, detail: 'dispatch failed: claude not on PATH', route: (FIXTURE_BODY as { routes: unknown[] }).routes[2] }),
    { prompt: 'x', launch: true })
  assert.equal(outcome.state, 'declined')
  assert.equal(outcome.state === 'declined' && outcome.route?.id, PLANNED)
  assert.equal(outcome.state === 'declined' && outcome.routerMissing, false)
})

test('no prompt API and no console are told apart', async () => {
  const old = await sendPrompt(oldConsole, { prompt: 'x' })
  assert.equal(old.state, 'unreachable')
  assert.match(old.state === 'unreachable' ? old.message : '', /has no prompt API/)

  const offline = await sendPrompt(down, { prompt: 'x' })
  assert.match(offline.state === 'unreachable' ? offline.message : '', /is not running at http:\/\/127\.0\.0\.1:4242/)

  // The real console's 403 and 500 carry no CORS header, so the POST rejects
  // exactly as a 404 does. The routes endpoint answering is what says the
  // prompt API is there and this was a refusal or a failure.
  const guarded: Fetch = async (input, init) => {
    if (init?.method === 'POST') throw new TypeError('Failed to fetch')
    return input.includes('/api/routes') ? json({ routes: [] }) : new Response(null, { status: 200 })
  }
  const refused = await sendPrompt(guarded, { prompt: 'x' })
  assert.equal(refused.state, 'unreachable')
  assert.match(refused.state === 'unreachable' ? refused.message : '', /has the prompt API but sent no answer/)
  assert.doesNotMatch(refused.state === 'unreachable' ? refused.message : '', /predates routing/)

  const forbidden = await sendPrompt(async () => new Response('', { status: 403 }), { prompt: 'x' })
  assert.match(forbidden.state === 'unreachable' ? forbidden.message : '', /HTTP 403/)

  const nonsense = await sendPrompt(async () => json(['not', 'an', 'answer']), { prompt: 'x' })
  assert.match(nonsense.state === 'unreachable' ? nonsense.message : '', /not with a route this UI can read/)
})

test('a stored resume command says where and what to reopen, and anything else is not guessed at', async () => {
  const { resumeTarget } = await import('../../web/lib/term/store')
  assert.deepEqual(resumeTarget('cd /Users/x/code/app && claude --resume 0dc2688f-1a2b'),
    { path: '/Users/x/code/app', sessionId: '0dc2688f-1a2b' })
  assert.deepEqual(resumeTarget("cd '/Users/x/my code/app' && claude --resume abc-1"),
    { path: '/Users/x/my code/app', sessionId: 'abc-1' })
  assert.equal(resumeTarget('claude --resume abc'), null)
  assert.equal(resumeTarget('cd relative && claude --resume abc'), null)
  assert.equal(resumeTarget('cd /x && claude --resume abc; rm -rf /'), null)
  assert.equal(resumeTarget(null), null)
})

test('a session a route points at that is not on the canvas carries what reopening it needs', () => {
  const route = normaliseRoute({
    id: 'r1', at: '2026-12-07T10:00:00+00:00', prompt: 'do it', kind: 'project', project: 'app',
    path: '/code/app', candidates: [], knowledge: [], reason: 'named', forced: false,
    dispatch: { action: 'start', applied: true, path: '/code/app', session_id: 'abcd1234-ffff', command: [], reason: '' },
    session: { id: 'r1', at: '2026-12-07T10:00:01+00:00', session_id: 'abcd1234-ffff', transcript: '' },
  })!
  const [ghost] = buildScene([route], []).ghosts
  assert.equal(ghost.sessionId, 'abcd1234-ffff')
  assert.equal(ghost.path, '/code/app')
  assert.equal(ghost.planned, false)
})

test('steady output is work, a burst is not, and only real work is worth saying has stopped', async () => {
  const { pulseAfter, isWorking, wasWorthNoticing, QUIET_MS } = await import('../../web/lib/term/store')
  // A page attaching replays the whole screen at once: one burst.
  let pulse = pulseAfter(undefined, 1000)
  assert.equal(isWorking(pulse, 1000), false)
  assert.equal(wasWorthNoticing(pulse), false)
  // A spinner: bytes every 200 ms for four seconds.
  for (let at = 1200; at <= 5000; at += 200) pulse = pulseAfter(pulse, at)
  assert.equal(isWorking(pulse, 5100), true)
  assert.equal(wasWorthNoticing(pulse), true)
  // Then silence.
  assert.equal(isWorking(pulse, 5000 + QUIET_MS + 1), false)
  // Output after a silence starts a new run; the old one is not counted.
  pulse = pulseAfter(pulse, 20000)
  assert.equal(isWorking(pulse, 20000), false)
  assert.equal(wasWorthNoticing(pulse), false)
})

test('tabs follow what the API holds, and a restarted session takes its old tab\'s place on screen', async () => {
  const { mergeListed } = await import('../../web/lib/term/store')
  const term = (id: string, session_id: string, alive = true) => ({ id, session_id, alive, title: session_id, cwd: '/x' })
  const mine = [term('a', 's1'), term('b', 's2')]
  // Nothing changed.
  assert.equal(mergeListed(mine, 'b', [term('a', 's1'), term('b', 's2')]), null)
  // Another window opened one: it is added, and the tab on screen stays.
  assert.deepEqual(mergeListed(mine, 'a', [term('a', 's1'), term('b', 's2'), term('c', 's3')]),
    { terms: [...mine, term('c', 's3')], active: 'a' })
  // The API restarted: same conversations, new ids. The one being looked at still is.
  assert.deepEqual(mergeListed(mine, 'a', [term('x', 's1'), term('y', 's2')]),
    { terms: [term('x', 's1'), term('y', 's2')], active: 'x' })
  // One ended.
  assert.deepEqual(mergeListed(mine, 'a', [term('a', 's1'), term('b', 's2', false)]),
    { terms: [term('a', 's1'), term('b', 's2', false)], active: 'a' })
  // Everything is gone.
  assert.deepEqual(mergeListed(mine, 'a', []), { terms: [], active: null })
})

test('a session\'s workflow agents are found beside its own subagents, and a run\'s journal is not one', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { listSubagentFiles } = await import('../../extension/src/subagent-watcher')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-'))
  const run = path.join(dir, 'workflows', 'wf_13db4e47-996')
  fs.mkdirSync(run, { recursive: true })
  for (const file of ['agent-a1.jsonl', 'agent-a1.meta.json']) fs.writeFileSync(path.join(dir, file), '')
  for (const file of ['agent-b2.jsonl', 'agent-b2.meta.json', 'journal.jsonl']) fs.writeFileSync(path.join(run, file), '')
  assert.deepEqual(listSubagentFiles(dir).map(f => path.relative(dir, f)).sort(),
    ['agent-a1.jsonl', path.join('workflows', 'wf_13db4e47-996', 'agent-b2.jsonl')])
  fs.rmSync(dir, { recursive: true })
})

test('agents fan down under their session: below their parent, in their own columns, clear of the fleet next door', async () => {
  const { layoutFleets, FLEET } = await import('../../web/lib/fleet-layout')
  const node = (id: string, parentId: string | null = null) => ({ id, parentId, x: 0, y: 0, pinned: false })
  const roots = [node('a'), node('b'), node('c')]
  const agents = [
    ...roots,
    // Fourteen under one session, as a run of workflows leaves them.
    ...Array.from({ length: 14 }, (_, i) => node(`a${i}`, 'a')),
    node('b0', 'b'), node('b1', 'b'), node('b0x', 'b0'), node('b0y', 'b0'),
  ]
  layoutFleets(agents, roots, 460)
  const at = new Map(agents.map(a => [a.id, a]))
  // Every agent is below its parent.
  for (const a of agents) if (a.parentId) assert.ok(a.y > at.get(a.parentId)!.y, `${a.id} is below its parent`)
  // No two agents share a spot: a slot apart on a row, or on different rows.
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const dx = Math.abs(agents[i].x - agents[j].x), dy = Math.abs(agents[i].y - agents[j].y)
      assert.ok(dx >= FLEET.slot - 1e-6 || dy >= FLEET.drop - 1e-6, `${agents[i].id} and ${agents[j].id} overlap`)
    }
  }
  // Fourteen wrap into balanced rows rather than one very wide one.
  assert.deepEqual([...new Set(agents.filter(a => a.parentId === 'a').map(a => a.y))].length, 3)
  // Each fleet keeps to its own side of its neighbour.
  const span = (root: string) => {
    const xs = agents.filter(a => a.id.startsWith(root)).map(a => a.x)
    return [Math.min(...xs), Math.max(...xs)]
  }
  assert.ok(span('a')[1] + FLEET.slot <= span('b')[0] + 1e-6)
  assert.ok(span('b')[1] + FLEET.slot <= span('c')[0] + 1e-6)
  // Roots are in one row, and the whole thing is centred.
  assert.deepEqual(roots.map(r => r.y), [0, 0, 0])
  // A dragged agent stays put, and its children hang under where it is.
  const pinned = { ...node('p', 'c'), x: 5000, y: 900, pinned: true }
  const child = node('pc', 'p')
  layoutFleets([...agents, pinned, child], roots, 460)
  assert.deepEqual([pinned.x, pinned.y], [5000, 900])
  assert.deepEqual([child.x, child.y], [5000, 900 + FLEET.drop])
})

test('the autonomy answer is read defensively, and a session that will not follow is named', async () => {
  const { asAutonomy, autonomyNotes } = await import('../../web/lib/autonomy')
  assert.equal(asAutonomy(null), null)
  const state = asAutonomy({
    available: true, level: 'high', detail: '',
    sessions: [
      { title: 'vive', session_id: 's1', level: 'high', note: 'not armed -- `high` refuses: on main' },
      { title: 'tare', session_id: 's2', level: 'high', note: '' },
      'junk',
    ],
  })!
  assert.equal(state.level, 'high')
  assert.equal(state.sessions.length, 2)
  assert.deepEqual(autonomyNotes(state), ['vive: not armed -- `high` refuses: on main'])
  // A level this UI does not know is shown as off, never as armed.
  assert.equal(asAutonomy({ available: true, level: 'reckless' })!.level, 'normal')
})

test('whose turn it is: waiting sessions are listed, reasons first, and counted per project', async () => {
  const { asAutonomy, waitingOnYou, projectTurns, turnLabel } = await import('../../web/lib/autonomy')
  const state = asAutonomy({
    available: true, level: 'high', sessions: [
      { title: 'vive', session_id: 'a', term_id: 't1', level: 'high', state: 'waiting', why: '' },
      { title: 'reg', session_id: 'b', term_id: 't2', level: 'high', state: 'waiting', why: 'needs your sign-in' },
      { title: 'reg', session_id: 'c', term_id: 't3', level: 'high', state: 'working', carried: true, round: 3 },
      { title: 'dough', session_id: 'd', term_id: 't4', level: 'high', state: 'working' },
      { title: 'old', session_id: 'e', level: 'normal' },
    ],
  })!
  assert.deepEqual(waitingOnYou(state).map(s => s.session_id), ['b', 'a'])
  assert.deepEqual(projectTurns(state, 'reg'), { text: '1 waiting on you · 1 on autonomy', waiting: true })
  assert.equal(projectTurns(state, 'dough'), null)
  assert.equal(turnLabel(state.sessions[2])?.text, 'autonomy · round 3')
  assert.equal(turnLabel(state.sessions[3]), null)
  assert.equal(state.sessions[4].state, '')
})

test('a tab is working when tare says so, whatever it prints', async () => {
  const { afterTold } = await import('../../web/lib/term/store')
  // An idle session that redraws had been read as working: tare says not.
  const idle = afterTold({ busy: { a: true }, unseen: {} }, { a: false }, () => false)
  assert.deepEqual(idle, { busy: {}, unseen: { a: true } })
  // Stopping in the tab you are looking at is not announced.
  assert.deepEqual(afterTold({ busy: { a: true }, unseen: {} }, { a: false }, () => true).unseen, {})
  assert.deepEqual(afterTold({ busy: {}, unseen: {} }, { a: true }, () => false).busy, { a: true })
})

test('links are found whole, and the browser offered first is the last used or the project\'s profile', async () => {
  const { findUrls, ordered } = await import('../../web/lib/term/links')
  const line = 'Go to: https://accounts.google.com/o/oauth2/auth?x=1&y=2. Then (see https://a.b/c)'
  assert.deepEqual(findUrls(line).map(u => u.url), ['https://accounts.google.com/o/oauth2/auth?x=1&y=2', 'https://a.b/c'])
  const list = [
    { id: 'chrome:Default', label: 'Chrome · Personal', profile: 'Personal' },
    { id: 'chrome:Profile 11', label: 'Chrome · dough.tax', profile: 'dough.tax' },
  ]
  assert.equal(ordered(list, 'https://x.y', 'dough.tax')[0].id, 'chrome:Profile 11')
})
