import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

import { placementOf, cwdOfLine } from '../../extension/src/worktree'
import { sessionTag } from '../../web/lib/session-namespace'
import { layoutFleets, positionsOf, carryToolCalls, type Placeable } from '../../web/lib/fleet-layout'

/**
 * Sessions in git worktrees are filed under their repository, and the canvas
 * keeps a busy agent's tool calls beside it when the layout moves it.
 */

function git(cwd: string, ...args: string[]) {
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' })
}

test('a linked worktree is placed under the repository it belongs to', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-')))
  const main = path.join(root, 'myrepo')
  fs.mkdirSync(main)
  git(main, 'init', '-q', '-b', 'main')
  git(main, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
  const linked = path.join(root, 'myrepo-fix-login')
  git(main, 'worktree', 'add', '-q', '-b', 'fix/login', linked)
  fs.mkdirSync(path.join(linked, 'src'))

  assert.deepEqual(placementOf(main), { project: 'myrepo', worktree: null })
  const inner = placementOf(path.join(linked, 'src'))
  assert.equal(inner?.project, 'myrepo')
  assert.deepEqual(inner?.worktree, { branch: 'fix/login', repo: 'myrepo', path: linked })
  fs.rmSync(root, { recursive: true, force: true })
})

test('a Claude Code worktree is recognised by its path when git cannot say', () => {
  const placed = placementOf('/nowhere/repo/.claude/worktrees/agent-1a2b/src')
  assert.deepEqual(placed, {
    project: 'repo', worktree: { branch: 'agent-1a2b', repo: 'repo', path: '/nowhere/repo/.claude/worktrees/agent-1a2b' },
  })
  assert.equal(placementOf('/nowhere/at/all'), null)
})

test('the working directory is read off a transcript line', () => {
  assert.equal(cwdOfLine('{"type":"user","cwd":"/a/b c","message":{}}'), '/a/b c')
  assert.equal(cwdOfLine('{"type":"summary"}'), undefined)
})

test('a session in a worktree is tagged with its project, not its directory', () => {
  const base = { id: 'abcd1234', label: '', status: 'active' as const, startTime: 0, lastActivityTime: 0 }
  assert.equal(sessionTag({ ...base, cwd: '/x/myrepo-fix-login', project: 'myrepo' }, base.id), 'myrepo#abcd')
  assert.equal(sessionTag({ ...base, cwd: '/x/myrepo' }, base.id), 'myrepo#abcd')
  assert.equal(sessionTag(undefined, base.id), 'abcd')
})

test('when the layout moves an agent, its tool calls move with it', () => {
  const node = (id: string, parentId: string | null): Placeable => ({ id, parentId, x: 0, y: 0, pinned: false })
  const agents = new Map<string, Placeable>([['root', node('root', null)], ['a', node('a', 'root')]])
  const lay = () => layoutFleets(agents.values(), [agents.get('root')!], 460)
  lay()
  const was = { ...agents.get('a')! }
  const toolCalls = new Map([['tc', { agentId: 'a', x: was.x + 120, y: was.y - 40 }]])
  // A sibling arrives: the row widens and `a` moves over.
  agents.set('b', node('b', 'root'))
  const before = positionsOf(agents.values())
  lay()
  carryToolCalls(before, agents, toolCalls)
  const now = agents.get('a')!
  assert.notEqual(now.x, was.x)
  assert.deepEqual(toolCalls.get('tc'), { agentId: 'a', x: now.x + 120, y: now.y - 40 })
})
