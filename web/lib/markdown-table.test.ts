import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTable, splitRow } from './markdown-table'

// The tables from the screenshot that showed as one line of pipes.
const CI = [
  '| PR | check | security |',
  '|---|---|---|',
  '| #757 (docs) | pass, 6m | pass |',
  '| #758 (vite 8.3.7) | pass, 13m | pass |',
  '| #759 (Play fail-closed) | pass, 7.5m | pass |',
  '| #760 (banking-callback test) | **pending** | **pending** |',
]

test('a table of rows is found whole', () => {
  const t = parseTable(CI, 0)
  assert.ok(t)
  assert.deepEqual(t.header, ['PR', 'check', 'security'])
  assert.equal(t.rows.length, 4)
  assert.deepEqual(t.rows[3], ['#760 (banking-callback test)', '**pending**', '**pending**'])
  assert.equal(t.next, CI.length)
})

test('it stops at a blank line and at a line that is not a row', () => {
  const t = parseTable([...CI, '', 'After.'], 0)
  assert.equal(t?.next, CI.length)
  const u = parseTable([...CI, 'Plain text'], 0)
  assert.equal(u?.next, CI.length)
})

test('a table still being written is already a table', () => {
  assert.equal(parseTable(CI.slice(0, 2), 0)?.rows.length, 0)
  assert.equal(parseTable(CI.slice(0, 3), 0)?.rows.length, 1)
})

test('a header with no separator under it is not a table', () => {
  assert.equal(parseTable(['| a | b |', '| c | d |'], 0), null)
  assert.equal(parseTable(['| a | b |'], 0), null)
  assert.equal(parseTable(['just words', 'more words'], 0), null)
})

test('the separator must match the header in width and be made of dashes', () => {
  assert.equal(parseTable(['| a | b |', '|---|'], 0), null)
  assert.equal(parseTable(['| a | b |', '| x | y |'], 0), null)
})

test('alignment comes from the colons', () => {
  const t = parseTable(['| a | b | c | d |', '|:--|:-:|--:|---|'], 0)
  assert.deepEqual(t?.align, ['left', 'center', 'right', null])
})

test('outer pipes are optional', () => {
  const t = parseTable(['a | b', '--- | ---', '1 | 2'], 0)
  assert.deepEqual(t?.header, ['a', 'b'])
  assert.deepEqual(t?.rows, [['1', '2']])
})

test('a row is padded or cut to the header width', () => {
  const t = parseTable(['| a | b |', '|---|---|', '| 1 |', '| 1 | 2 | 3 |'], 0)
  assert.deepEqual(t?.rows, [['1', ''], ['1', '2']])
})

test('an escaped pipe and a pipe in a code span stay in their cell', () => {
  assert.deepEqual(splitRow('| a \\| b | `x | y` | z |'), ['a | b', '`x | y`', 'z'])
  assert.deepEqual(splitRow('| `` a | b `` | c |'), ['`` a | b ``', 'c'])
})

test('an empty cell stays a cell', () => {
  assert.deepEqual(splitRow('| a |  | c |'), ['a', '', 'c'])
})

test('a line with no pipe is not a row', () => {
  assert.equal(splitRow('plain'), null)
})

test('it can start partway down the lines', () => {
  const t = parseTable(['Intro', ...CI], 1)
  assert.equal(t?.rows.length, 4)
  assert.equal(t?.next, CI.length + 1)
})

test('a backtick that never closes is plain text, not a swallowed row', () => {
  assert.deepEqual(splitRow('| it`s x | 2 |'), ['it`s x', '2'])
  const t = parseTable(['| a | b |', '|---|---|', '| ` | backtick |'], 0)
  assert.deepEqual(t?.rows, [['`', 'backtick']])
})
