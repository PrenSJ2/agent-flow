import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  layoutFleets, toolSlot, bubbleLane, agentRect, overlaps, FLEET, TOOL_STACK,
  type Placeable, type Rect, type StackedCard,
} from '../../web/lib/fleet-layout'
import {
  placeRouting, routingRects, closedLaneWidth, closedSessions, moreNode, ROUTING_GEOMETRY,
} from '../../web/lib/routing/layout'
import { ghostNode, projectNode, ROUTER_NODE, type Scene, type SceneGhost } from '../../web/lib/routing/scene'
import { sessionTitle } from '../../web/lib/session-namespace'

/**
 * The ALL view at the density it is used at: six projects, a session in
 * each, a subagent under one, a closed session beside it. Nothing drawn for
 * one project may land on another's, and nothing may land on a label.
 */

interface Node extends Placeable { isMain: boolean }

const PROJECTS = ['vive', 'Code', 'regulatoryAi', 'tare', 'cctv', 'dough.tax']

function ghost(project: string, key: string): SceneGhost {
  return { node: ghostNode(key), project, label: key, planned: false, sessionId: key, path: `/p/${project}` }
}

function sceneOf(roots: Node[], ghosts: SceneGhost[]): Scene {
  const projects = new Map<string, string[]>()
  for (const name of PROJECTS) projects.set(name, [])
  for (const root of roots) projects.get(root.id.slice(0, root.id.indexOf('#')))!.push(root.id)
  for (const g of ghosts) if (!projects.has(g.project)) projects.set(g.project, [])
  return {
    projects: [...projects].map(([name, ids]) => ({ node: projectNode(name), name, roots: ids, proposed: false }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    ghosts,
    routes: [],
  }
}

/** Lay the canvas out as the ALL view does, and return everything drawn. */
function fixture(opts: { ghosts?: SceneGhost[]; extraRoots?: string[] } = {}) {
  const agents: Node[] = []
  const root = (id: string) => {
    const node: Node = { id, parentId: null, x: 0, y: 0, pinned: false, isMain: true }
    agents.push(node)
    return node
  }
  const roots = PROJECTS.map((name, i) => root(`${name}#${i}000/orchestrator`))
  for (const id of opts.extraRoots ?? []) roots.push(root(id))
  roots.sort((a, b) => a.id.localeCompare(b.id))
  // A subagent under regulatoryAi, as in the screenshot ("Scope #7").
  const reg = roots.find(r => r.id.startsWith('regulatoryAi#'))!
  agents.push({ id: 'regulatoryAi#2000/scope-7', parentId: reg.id, x: 0, y: 0, pinned: false, isMain: false })

  const ghosts = opts.ghosts ?? [ghost('regulatoryAi', 'r-closed-1')]
  const scene = sceneOf(roots, ghosts)
  const groupOf = (id: string) => id.slice(0, id.indexOf('#'))
  layoutFleets(agents, roots, 460, { groupOf, reserveOf: name => closedLaneWidth(scene, name) })

  const byId = new Map(agents.map(a => [a.id, a]))
  const positions = placeRouting(true, scene, id => byId.get(id) ?? null)

  // Tool cards: a full stack under every agent.
  const cards: StackedCard[] = []
  for (const agent of agents) {
    const hasChildren = agents.some(a => a.parentId === agent.id)
    for (let i = 0; i < TOOL_STACK.maxCards; i++) {
      const at = toolSlot(agent, hasChildren, cards)
      if (at.replaces) break
      cards.push({ id: `${agent.id}:${i}`, agentId: agent.id, x: at.x, y: at.y, state: 'running', startTime: i, opacity: 1 })
    }
  }
  const cardRects: Rect[] = cards.map(c => ({
    x1: c.x - TOOL_STACK.cardW / 2, y1: c.y - TOOL_STACK.cardH / 2, x2: c.x + TOOL_STACK.cardW / 2, y2: c.y + TOOL_STACK.cardH / 2,
  }))
  return { agents, roots, scene, positions, cards, cardRects }
}

function assertDisjoint(rects: { name: string; rect: Rect }[]) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      assert.ok(!overlaps(rects[i].rect, rects[j].rect),
        `${rects[i].name} overlaps ${rects[j].name}: ${JSON.stringify(rects[i].rect)} ${JSON.stringify(rects[j].rect)}`)
    }
  }
}

test('six projects: no node, label, card or closed session lands on another', () => {
  const { agents, positions, cardRects } = fixture()
  const rects = [
    ...agents.map(a => ({ name: a.id, rect: agentRect(a) })),
    ...[...positions.keys()].map((node, i) => ({ name: node, rect: routingRects(positions)[i] })),
    ...cardRects.map((rect, i) => ({ name: `card ${i}`, rect })),
  ]
  assertDisjoint(rects)
})

test('every session root keeps a lane for its bubbles, clear of everything else', () => {
  const { agents, roots, positions, cardRects } = fixture()
  const drawn: { name: string; rect: Rect }[] = []
  for (const root of roots) {
    const others = [
      ...agents.filter(a => a !== root).map(agentRect),
      ...routingRects(positions),
      // Its own cards are under it; it may not run into them either.
      ...cardRects,
    ]
    const anchorX = root.x + 28 + 14
    const lane = bubbleLane(anchorX, root.y - 20, FLEET.bubbleLane, 110, FLEET.rootDrop - 40, others)
    assert.ok(lane, `${root.id} has no bubble lane`)
    assert.ok(lane.width >= FLEET.bubbleLane - 10, `${root.id}'s lane is only ${lane.width} wide`)
    drawn.push({ name: `${root.id} bubbles`, rect: { x1: anchorX, y1: root.y - 20, x2: anchorX + lane.width, y2: lane.bottom } })
  }
  // And no two lanes share any canvas.
  assertDisjoint(drawn)
})

test('a closed session sits in its own project\'s column, not in the gap', () => {
  const { roots, positions } = fixture()
  const reg = roots.find(r => r.id.startsWith('regulatoryAi#'))!
  const col = reg.column!
  const at = positions.get(ghostNode('r-closed-1'))!
  assert.ok(at.x - 60 >= reg.x + col.lane - 1, 'right of the session and its bubbles')
  assert.ok(at.x + 60 <= reg.x + col.right + 1, 'inside the column')
  assert.equal(at.y, reg.y, 'in the row of sessions')
  // The next project's column starts after this one ends.
  const next = roots.filter(r => r.x > reg.x).sort((a, b) => a.x - b.x)[0]
  assert.ok(next.x - next.column!.left >= reg.x + col.right + FLEET.fleetGap - 1)
})

test('columns are disjoint, and each holds its project\'s sessions and subagents', () => {
  const { agents, roots } = fixture({ extraRoots: ['tare#9999/orchestrator', 'tare#8888/orchestrator'] })
  const bands = new Map<string, { left: number; right: number }>()
  for (const root of roots) {
    const project = root.id.slice(0, root.id.indexOf('#'))
    const band = { left: root.x - root.column!.left, right: root.x + root.column!.right }
    const seen = bands.get(project)
    if (seen) {
      assert.ok(Math.abs(seen.left - band.left) < 1e-6 && Math.abs(seen.right - band.right) < 1e-6,
        `${project}'s roots agree on its column`)
    }
    bands.set(project, band)
  }
  const sorted = [...bands.values()].sort((a, b) => a.left - b.left)
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].left >= sorted[i - 1].right)
  for (const agent of agents) {
    const project = agent.id.slice(0, agent.id.indexOf('#'))
    const band = bands.get(project)!
    const rect = agentRect(agent)
    assert.ok(rect.x1 >= band.left - 1e-6 && rect.x2 <= band.right + 1e-6, `${agent.id} is outside its column`)
  }
  // One row: a second row of columns would put hub links across the first.
  assert.equal(new Set(roots.map(r => r.y)).size, 1)
})

test('past two closed sessions a project shows a count, still in its column', () => {
  const ghosts = ['a', 'b', 'c', 'd'].map(k => ghost('tare', `t-${k}`))
  const { roots, scene, positions, agents } = fixture({ ghosts })
  const { shown, hidden } = closedSessions(scene, 'tare')
  assert.equal(shown.length, ROUTING_GEOMETRY.maxGhosts)
  assert.equal(hidden, 2)
  const chip = positions.get(moreNode('tare'))!
  const tare = roots.find(r => r.id.startsWith('tare#'))!
  assert.ok(chip.x + ROUTING_GEOMETRY.chipW / 2 <= tare.x + tare.column!.right + 1)
  for (const g of ghosts.slice(2)) assert.equal(positions.has(g.node), false)
  const rects = [
    ...agents.map(a => ({ name: a.id, rect: agentRect(a) })),
    ...[...positions.keys()].map((node, i) => ({ name: node, rect: routingRects(positions)[i] })),
  ]
  assertDisjoint(rects)
})

test('a project with only closed sessions gets a column at the end of the row', () => {
  const { roots, positions, agents } = fixture({ ghosts: [ghost('homelab', 'h-1'), ghost('homelab', 'h-2')] })
  const rightmost = Math.max(...roots.map(r => r.x + r.column!.right))
  const leftmost = Math.min(...roots.map(r => r.x - r.column!.left))
  for (const key of ['h-1', 'h-2']) {
    const at = positions.get(ghostNode(key))!
    assert.ok(at.x - 60 >= rightmost || at.x + 60 <= leftmost, `${key} is inside another project's column`)
  }
  assert.ok(positions.has(ROUTER_NODE))
  const rects = [
    ...agents.map(a => ({ name: a.id, rect: agentRect(a) })),
    ...[...positions.keys()].map((node, i) => ({ name: node, rect: routingRects(positions)[i] })),
  ]
  assertDisjoint(rects)
})

test('tool cards stack straight down under their agent, inside one slot', () => {
  const agent = { id: 'a', x: 100, y: 0, isMain: true }
  const cards: StackedCard[] = []
  const ys: number[] = []
  for (let i = 0; i < TOOL_STACK.maxCards; i++) {
    const at = toolSlot(agent, true, cards)
    assert.equal(at.x, agent.x)
    assert.equal(at.replaces, null)
    ys.push(at.y)
    cards.push({ id: `c${i}`, agentId: 'a', x: at.x, y: at.y, state: 'complete', startTime: i, opacity: 1 })
  }
  assert.deepEqual([...ys].sort((a, b) => a - b), ys, 'downwards')
  assert.ok(ys[0] - TOOL_STACK.cardH / 2 > agentRect(agent).y2, 'below the label and token bar')
  // Clear of the row of children under it.
  const child = agentRect({ x: agent.x, y: FLEET.rootDrop, isMain: false })
  assert.ok(ys[ys.length - 1] + TOOL_STACK.cardH / 2 < child.y1)
  assert.ok(TOOL_STACK.cardW <= FLEET.slot - 8)
  // Full: the card finished longest ago makes way.
  const next = toolSlot(agent, true, cards)
  assert.equal(next.replaces, 'c0')
  assert.equal(next.y, ys[0])
  // A faded card's place is free again.
  cards[1] = { ...cards[1], opacity: 0 }
  assert.deepEqual(toolSlot(agent, true, cards), { x: agent.x, y: ys[1], replaces: null })
})

test('a subagent with children stacks only as deep as the room above them', () => {
  const sub = { id: 's', x: 0, y: 0, isMain: false }
  const first = toolSlot(sub, true, [])
  const cards: StackedCard[] = [{ id: 'x', agentId: 's', x: first.x, y: first.y, state: 'running', startTime: 0, opacity: 1 }]
  const second = toolSlot(sub, true, cards)
  const children = agentRect({ x: 0, y: FLEET.drop, isMain: false })
  assert.ok(second.y + TOOL_STACK.cardH / 2 < children.y1, 'never into the next row')
})

test('a bubble lane stops at the first thing in the way, and is dropped when too narrow', () => {
  const wall: Rect = { x1: 200, y1: -100, x2: 300, y2: 100 }
  const lane = bubbleLane(50, -20, 220, 110, 200, [wall])!
  assert.equal(lane.width, 200 - 6 - 50)
  assert.equal(bubbleLane(120, -20, 220, 110, 200, [wall]), null)
  const floor: Rect = { x1: 0, y1: 80, x2: 400, y2: 120 }
  assert.equal(bubbleLane(50, -20, 220, 110, 200, [floor])!.bottom, 80 - 6)
})

test('a session is named by its prompt, never by a raw home path', () => {
  assert.equal(sessionTitle('/Users/seb/.local/share/screenshot.png', 'tare'), 'tare')
  assert.equal(sessionTitle('  /home/me/x  /home/me/y ', 'notes'), 'notes')
  assert.equal(sessionTitle('fix the bug in /Users/seb/Documents/Code/tare/app.ts', 'tare'),
    'fix the bug in ~/Documents/Code/tare/app')
  assert.equal(sessionTitle('<command-name>/review</command-name> <command-args></command-args>', 'tare'), '/review')
  assert.equal(sessionTitle('we are still\nseeing the overlap', 'x'), 'we are still seeing the overlap')
  assert.equal(sessionTitle('', 'cctv'), 'cctv')
})

test('a prompt that opens with a pasted path is named by the words after it', () => {
  assert.equal(sessionTitle('/Users/seb/.local/share/shots/Screen Shot.png', 'Code'), 'Code')
  assert.equal(sessionTitle('/Users/seb/.local/share/shots/Screen Shot.png what is this', 'Code'), 'what is this')
  assert.equal(sessionTitle('read notes.md and summarise', 'Code'), 'read notes.md and summarise')
})
