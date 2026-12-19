import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildScene } from '../../web/lib/routing/scene'
import { FIXTURE_ROUTES } from '../../web/lib/routing/fixture'
import { normaliseRoute } from '../../web/lib/routing/types'
import {
  approachesByNode, approachLabel, labelled, parseSupervisorApproaches,
} from '../../web/lib/routing/approach'
import { latestApproaches } from '../../scripts/approaches'

/** The strategy a session was told to use, from the router and the supervisor. */

test('a route carries its approach, and "direct" or nothing is not labelled', () => {
  const r = normaliseRoute({ id: 'x', kind: 'project', approach: 'TDD+learn', approach_why: 'pin it first' })
  assert.equal(r?.approach, 'tdd+learn')
  assert.equal(r?.approach_why, 'pin it first')
  assert.equal(approachLabel('tdd+learn'), 'tdd + learn')
  assert.equal(labelled('direct'), false)
  assert.equal(labelled(''), false)
  assert.equal(labelled('best-of-n'), true)
  assert.equal(normaliseRoute({ id: 'y' })?.approach, '')
})

test('the session node a route started shows the router\'s approach', () => {
  const scene = buildScene(FIXTURE_ROUTES, [])
  const byNode = approachesByNode(scene, new Map())
  const continued = scene.routes.find(r => r.route.id === 'a41c09e2')!
  assert.ok(continued.sessionNode)
  assert.equal(byNode.get(continued.sessionNode!)?.approach, 'tdd')
  assert.equal(byNode.get(continued.sessionNode!)?.by, 'router')
})

test('a later supervisor reprompt replaces it; "direct" from it clears the badge', () => {
  const scene = buildScene(FIXTURE_ROUTES, [])
  const continued = scene.routes.find(r => r.route.id === 'a41c09e2')!
  const sid = continued.path.sessionId!
  const later = parseSupervisorApproaches({ sessions: { [sid]: { approach: 'subagents', why: 'split it', at: '2099-01-01T00:00:00Z' } } })
  assert.deepEqual(
    { ...approachesByNode(scene, later).get(continued.sessionNode!) },
    { approach: 'subagents', why: 'split it', by: 'supervisor', at: Date.parse('2099-01-01T00:00:00Z') })
  const earlier = parseSupervisorApproaches({ sessions: { [sid]: { approach: 'subagents', why: '', at: '2000-01-01T00:00:00Z' } } })
  assert.equal(approachesByNode(scene, earlier).get(continued.sessionNode!)?.approach, 'tdd')
  const direct = parseSupervisorApproaches({ sessions: { [sid]: { approach: 'direct', why: '', at: '2099-01-01T00:00:00Z' } } })
  assert.equal(approachesByNode(scene, direct).has(continued.sessionNode!), false)
})

test('a session on the canvas that no route names is matched by its short id', () => {
  const scene = buildScene([], [{ id: 'tare#ab12/orchestrator', repo: 'tare', short: 'ab12' }])
  const said = parseSupervisorApproaches({ sessions: { 'ab12ffff-0000': { approach: 'review', why: 'check it', at: '2026-01-01T00:00:00Z' } } })
  assert.equal(approachesByNode(scene, said).get('tare#ab12/orchestrator')?.approach, 'review')
})

test('the supervisor log gives each session its latest reprompt approach', () => {
  const log = [
    JSON.stringify({ at: '1', session: 's1', event: 'reprompt', approach: 'tdd', why: 'a' }),
    JSON.stringify({ at: '2', session: 's1', event: 'handback', approach: 'plan', why: 'b' }),
    JSON.stringify({ at: '3', session: 's1', event: 'reprompt', approach: 'Workflow', why: 'c' }),
    JSON.stringify({ at: '4', session: 's2', event: 'reprompt', why: 'no approach' }),
    'not json "approach"',
  ].join('\n')
  assert.deepEqual(latestApproaches(log), { s1: { approach: 'workflow', why: 'c', at: '3' } })
})
