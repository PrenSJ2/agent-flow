import { CONSOLE_URL } from '../routing/api'

/**
 * The Claude Code terminals open in the UI.
 *
 * A terminal is a process the tare API holds; this is the page's list of
 * them. An external store rather than React state because three places need
 * it and they are not parent and child: the prompt bar opens terminals, the
 * dock draws them, and the shell makes room for the dock.
 */

export interface TermInfo {
  id: string
  title: string
  cwd: string
  session_id: string
  alive: boolean
}

export interface TermSnapshot {
  terms: TermInfo[]
  active: string | null
  /** The dock is showing. Off, the terminals keep running out of sight. */
  open: boolean
}

let snapshot: TermSnapshot = { terms: [], active: null, open: false }
const listeners = new Set<() => void>()

function commit(next: Partial<TermSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

export const termStore = {
  get: (): TermSnapshot => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  add(term: TermInfo): void {
    const others = snapshot.terms.filter(t => t.id !== term.id)
    commit({ terms: [...others, term], active: term.id, open: true })
  },
  /** What the API still holds, after a page load. Never steals the focus. */
  adopt(terms: TermInfo[]): void {
    if (terms.length === 0) return
    const known = new Set(snapshot.terms.map(t => t.id))
    const merged = [...snapshot.terms, ...terms.filter(t => !known.has(t.id))]
    commit({ terms: merged, active: snapshot.active ?? merged[merged.length - 1].id, open: true })
  },
  ended(id: string): void {
    commit({ terms: snapshot.terms.map(t => (t.id === id ? { ...t, alive: false } : t)) })
  },
  remove(id: string): void {
    const terms = snapshot.terms.filter(t => t.id !== id)
    const active = snapshot.active === id ? (terms[terms.length - 1]?.id ?? null) : snapshot.active
    commit({ terms, active, open: terms.length > 0 && snapshot.open })
  },
  activate(id: string): void { commit({ active: id, open: true }) },
  setOpen(open: boolean): void { commit({ open }) },
}

// ── The API ─────────────────────────────────────────────────────────────────

interface Answer { ok: boolean; detail: string; term: Record<string, unknown> | null }

async function post(path: string, body: unknown): Promise<Answer> {
  try {
    const res = await fetch(`${CONSOLE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.status === 404) return { ok: false, detail: 'This tare is older than the UI: update it and run `tare up` again.', term: null }
    if (!res.ok) return { ok: false, detail: `tare refused the request (HTTP ${res.status}).`, term: null }
    const out = await res.json() as Record<string, unknown>
    return {
      ok: out.ok === true,
      detail: typeof out.detail === 'string' ? out.detail : '',
      term: out.term && typeof out.term === 'object' ? out.term as Record<string, unknown> : null,
    }
  } catch {
    return { ok: false, detail: 'tare is not running. Start it with: tare up', term: null }
  }
}

function asInfo(raw: Record<string, unknown> | null): TermInfo | null {
  if (!raw || typeof raw.id !== 'string') return null
  return {
    id: raw.id,
    title: typeof raw.title === 'string' ? raw.title : 'session',
    cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
    session_id: typeof raw.session_id === 'string' ? raw.session_id : '',
    alive: raw.alive !== false,
  }
}

/** Where a new Claude Code session should start. Exactly one of the three. */
export type TermPlace =
  | { route: string }
  | { project: string; prompt?: string }
  | { path: string; prompt?: string; resume?: string }

/** Start Claude Code and show it. Answers with why not, when it cannot. */
export async function openTerm(place: TermPlace): Promise<{ ok: boolean; detail: string }> {
  const answer = await post('/api/term', place)
  const info = answer.ok ? asInfo(answer.term) : null
  if (info) termStore.add(info)
  return { ok: info !== null, detail: answer.detail }
}

/**
 * Bring a finished or idle session back: the tab that already holds it when
 * there is one, otherwise Claude Code resumed on that conversation.
 */
export async function reopenSession(sessionId: string, path: string): Promise<{ ok: boolean; detail: string }> {
  const held = snapshot.terms.find(t => t.session_id === sessionId && t.alive)
  if (held) { termStore.activate(held.id); return { ok: true, detail: '' } }
  return openTerm({ path, resume: sessionId })
}

export async function closeTerm(id: string): Promise<void> {
  await post('/api/term/close', { id })
  termStore.remove(id)
}

export const sendInput = (id: string, data: string) => post('/api/term/input', { id, data })
export const sendResize = (id: string, cols: number, rows: number) => post('/api/term/resize', { id, cols, rows })

/** Save a pasted or dropped file where the session can read it; its path. */
export async function uploadFile(file: File): Promise<{ path: string | null; detail: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  const answer = await post('/api/term/upload', { name: file.name || 'pasted.png', data: btoa(binary) })
  const path = answer.ok && typeof answer.term?.path === 'string' ? answer.term.path : null
  return { path, detail: answer.detail }
}

/** The system's folder dialog, on the machine the API runs on (this one). */
export async function chooseDirectory(): Promise<{ path: string | null; detail: string }> {
  const answer = await post('/api/choose-dir', {})
  const path = answer.ok && typeof answer.term?.path === 'string' ? answer.term.path : null
  return { path, detail: answer.detail }
}

/** Terminals the API is still holding: a reloaded page picks them back up. */
export async function adoptRunning(): Promise<void> {
  try {
    const res = await fetch(`${CONSOLE_URL}/api/term`, { cache: 'no-store' })
    if (!res.ok) return
    const body = await res.json() as { terms?: unknown }
    if (!Array.isArray(body.terms)) return
    termStore.adopt(body.terms.flatMap(raw => {
      const info = asInfo(raw as Record<string, unknown>)
      return info ? [info] : []
    }))
  } catch { /* not running: nothing to adopt */ }
}

export const streamUrl = (id: string) => `${CONSOLE_URL}/api/term/stream?id=${encodeURIComponent(id)}&from=0`

/**
 * Where and what a stored resume command resumes. It is written as
 * `cd <dir> && claude --resume <id>`, with the directory quoted when it has
 * to be; anything else is left to be copied, not guessed at.
 */
export function resumeTarget(command: string | null | undefined): { path: string; sessionId: string } | null {
  const found = /^cd (.+) && claude --resume ([\w-]+)$/.exec((command ?? '').trim())
  if (!found) return null
  let path = found[1]
  if (path.startsWith("'") && path.endsWith("'")) path = path.slice(1, -1).replace(/'\\''/g, "'")
  return path.startsWith('/') ? { path, sessionId: found[2] } : null
}
