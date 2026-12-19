import test from 'node:test'
import assert from 'node:assert/strict'
import { nameOf, pastedFiles, sizeText } from './attachments'

const file = (name: string, type: string) => new File(['x'], name, { type })

test('a screenshot, with no text, is attached', () => {
  const shot = file('image.png', 'image/png')
  assert.deepEqual(pastedFiles([shot], ''), [shot])
})

test('a copied table is pasted as text, not as the picture that comes with it', () => {
  const picture = file('image.png', 'image/png')
  assert.deepEqual(pastedFiles([picture], 'a\tb\n1\t2'), [])
  assert.deepEqual(pastedFiles([picture], '| a | b |\n|---|---|'), [])
})

test('a file copied in Finder is attached though its name comes as text', () => {
  const doc = file('notes.txt', 'text/plain')
  assert.deepEqual(pastedFiles([doc], 'notes.txt'), [doc])
})

test('nothing on the clipboard but text is left alone', () => {
  assert.deepEqual(pastedFiles([], 'hello'), [])
})

test('a pasted image gets a name of its own, a real name is kept', () => {
  const at = new Date('2026-12-19T14:17:44Z')
  assert.equal(nameOf(file('image.png', 'image/png'), at), 'pasted-20261219-141744.png')
  assert.equal(nameOf(file('', 'image/jpeg'), at), 'pasted-20261219-141744.jpg')
  assert.equal(nameOf(file('report.pdf', 'application/pdf'), at), 'report.pdf')
})

test('sizes read plainly', () => {
  assert.equal(sizeText(300), '1 KB')
  assert.equal(sizeText(2048), '2 KB')
  assert.equal(sizeText(7 * 1024 * 1024), '7.0 MB')
})

test('one cell or one sentence copied from Excel or Word is pasted as text', () => {
  const picture = file('image.png', 'image/png')
  assert.deepEqual(pastedFiles([picture], '42\n'), [])
  assert.deepEqual(pastedFiles([picture], 'One sentence from a document.'), [])
})
