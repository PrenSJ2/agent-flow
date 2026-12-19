import test from 'node:test'
import assert from 'node:assert/strict'
import { isActive, masters, ranked, rollup, split, stationKey, type V1Project } from './orchestrators'
import type { V1Session } from './sessions-v1'
import type { TermInfo } from './term/store'

const NOW = Date.parse('2026-12-19T13:00:00Z')
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()

const project = (name: string, last: string | null = null, live = 0): V1Project =>
  ({ id: `id-${name}`, name, path: `~/Code/${name}`, live_sessions: live, last_active: last })
const session = (id: string, projectName: string, state: string, since = 60, extra: Partial<V1Session> = {}): V1Session =>
  ({ id, state, project: projectName, cwd: `~/Code/${projectName}`, title: id, name: id,
     since_seconds: since, replyable: true, ...extra })
const term = (id: string, sessionId: string, station = '', alive = true): TermInfo =>
  ({ id, title: id, cwd: '', session_id: sessionId, alive, station })

test('every project has a master, running or not', () => {
  const found = masters([project('a'), project('b')], [], [])
  assert.deepEqual(found.map(m => m.project.name), ['a', 'b'])
  assert.ok(found.every(m => m.state === 'closed' && m.term === null && m.workers.length === 0))
})

test('a session in a project nobody listed still gets a master', () => {
  const found = masters([project('a')], [session('s1', 'ghost', 'waiting')], [])
  const ghost = found.find(m => m.project.name === 'ghost')
  assert.ok(ghost)
  assert.equal(ghost.workers.length, 1)
  assert.equal(ghost.needsYou, 1)
})

test('the master is the station tab, and is not counted among its own workers', () => {
  const sessions = [session('m1', 'a', 'working'), session('w1', 'a', 'waiting'), session('w2', 'a', 'idle')]
  const [m] = masters([project('a')], sessions, [term('t1', 'm1', stationKey('a')), term('t2', 'w1')])
  assert.equal(m.state, 'working')
  assert.equal(m.session?.id, 'm1')
  assert.deepEqual(m.workers.map(s => s.id).sort(), ['w1', 'w2'])
  assert.deepEqual(m.waiting.map(s => s.id), ['w1'])
  assert.equal(m.needsYou, 1)
})

test('a master waiting on you counts toward what needs you', () => {
  const [m] = masters([project('a')], [session('m1', 'a', 'waiting'), session('w1', 'a', 'waiting')],
    [term('t1', 'm1', stationKey('a'))])
  assert.equal(m.state, 'waiting')
  assert.equal(m.needsYou, 2)
  assert.equal(rollup(m), '2 need you')
})

test('an ordinary tab is not a master, and neither is another project\'s station', () => {
  const [a] = masters([project('a')], [session('w1', 'a', 'working')],
    [term('t1', 'w1'), term('t2', 'x', stationKey('b'))])
  assert.equal(a.term, null)
  assert.equal(a.state, 'closed')
  assert.equal(a.workers.length, 1)
})

test('an ended station tab is a closed master', () => {
  const [m] = masters([project('a')], [], [term('t1', 'm1', stationKey('a'), false)])
  assert.equal(m.state, 'closed')
})

test('an open master tare does not list yet is idle, not closed', () => {
  const [m] = masters([project('a')], [], [term('t1', 'm1', stationKey('a'))])
  assert.equal(m.state, 'idle')
  assert.equal(rollup(m), 'Orchestrator ready')
})

test('project names match without regard to case', () => {
  const [m] = masters([project('RegulatoryAi')], [session('w1', 'regulatoryAi', 'waiting')], [])
  assert.equal(m.workers.length, 1)
})

test('ranking: needs you, then working, then idle, then untouched; newest first within a rank', () => {
  const all = masters(
    [project('quiet', ago(30)), project('idle', ago(1)), project('busy', ago(2)), project('asks', ago(5)),
     project('busier', ago(1))],
    [session('i', 'idle', 'idle'), session('b', 'busy', 'working'), session('a', 'asks', 'waiting'),
     session('c', 'busier', 'working')],
    [])
  assert.deepEqual(ranked(all).map(m => m.project.name), ['asks', 'busier', 'busy', 'idle', 'quiet'])
})

test('up front: anything running or used within the week; the rest wait behind a disclosure', () => {
  const all = masters(
    [project('old', ago(40)), project('lately', ago(3)), project('never', null), project('live', ago(90), 1)],
    [], [])
  const { shown, rest } = split(all, NOW)
  assert.deepEqual(shown.map(m => m.project.name).sort(), ['lately', 'live'])
  assert.deepEqual(rest.map(m => m.project.name).sort(), ['never', 'old'])
  assert.equal(isActive(all.find(m => m.project.name === 'old')!, NOW), false)
})

test('a project with an open master is up front however old', () => {
  const [m] = masters([project('old', ago(200))], [], [term('t1', 'm1', stationKey('old'))])
  assert.equal(isActive(m, NOW), true)
})

test('rollup words', () => {
  const [a, b, c] = masters([project('a'), project('b'), project('c')],
    [session('1', 'a', 'working'), session('2', 'a', 'working'), session('3', 'a', 'waiting'), session('4', 'b', 'idle')], [])
  assert.equal(rollup(a), '1 needs you · 2 working')
  assert.equal(rollup(b), '1 idle')
  assert.equal(rollup(c), 'Not running')
})

test('two projects of one name are one master; a station tab matches in any case', () => {
  const found = masters([project('Code', ago(9), 1), project('code', ago(2), 2)],
    [session('w1', 'Code', 'waiting')], [term('t1', 'm1', stationKey('CODE'))])
  assert.equal(found.length, 1)
  assert.equal(found[0].project.live_sessions, 3)
  assert.equal(found[0].project.last_active, ago(2))
  assert.equal(found[0].needsYou, 1)
  assert.ok(found[0].term)
})
