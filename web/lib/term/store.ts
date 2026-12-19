import { CONSOLE_URL } from '../routing/api'
import { offerAsked } from './links'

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
  /** What tare keeps this tab as, when it is one of its own: `router`, or
   *  `project:<name>` for a project's orchestrator. Empty for an ordinary tab. */
  station: string
}

export interface TermSnapshot {
  terms: TermInfo[]
  active: string | null
  /** The dock is showing. Off, the terminals keep running out of sight. */
  open: boolean
  /** Sessions Claude is working in right now: what tare says of the session
   *  where it knows, and steady printing where it does not. */
  busy: Record<string, boolean>
  /** Sessions that stopped working while you were looking elsewhere. */
  unseen: Record<string, boolean>
}

let snapshot: TermSnapshot = { terms: [], active: null, open: false, busy: {}, unseen: {} }
const listeners = new Set<() => void>()

function commit(next: Partial<TermSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

function without(map: Record<string, boolean>, id: string | null): Record<string, boolean> {
  if (!id || !(id in map)) return map
  const rest = { ...map }
  delete rest[id]
  return rest
}

/** The tab on screen, in a window someone can see. */
function watching(id: string): boolean {
  return snapshot.open && snapshot.active === id
    && (typeof document === 'undefined' || document.visibilityState === 'visible')
}

export const termStore = {
  get: (): TermSnapshot => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  add(term: TermInfo): void {
    const others = snapshot.terms.filter(t => t.id !== term.id)
    adds += 1
    commit({ terms: [...others, term], active: term.id, open: true })
  },
  ended(id: string): void {
    commit({ terms: snapshot.terms.map(t => (t.id === id ? { ...t, alive: false } : t)) })
  },
  remove(id: string): void {
    const terms = snapshot.terms.filter(t => t.id !== id)
    const active = snapshot.active === id ? (terms[terms.length - 1]?.id ?? null) : snapshot.active
    pulses.delete(id)
    commit({
      terms, active, open: terms.length > 0 && snapshot.open,
      busy: without(snapshot.busy, id), unseen: without(without(snapshot.unseen, id), active),
    })
  },
  activate(id: string): void { commit({ active: id, open: true, unseen: without(snapshot.unseen, id) }) },
  setOpen(open: boolean): void {
    commit({ open, unseen: open ? without(snapshot.unseen, snapshot.active) : snapshot.unseen })
  },
  /** The window came back into view: the tab on screen has been seen. */
  looked(): void {
    if (snapshot.active && snapshot.unseen[snapshot.active] && watching(snapshot.active)) {
      commit({ unseen: without(snapshot.unseen, snapshot.active) })
    }
  },
}

// ── Working, or stopped ─────────────────────────────────────────────────────
//
// Claude Code animates while it works and prints nothing while it waits, so
// a terminal that has been printing steadily is one where Claude is working,
// and one that then falls silent has finished or is asking for something.
// That is all this reads: no parsing of what is on the screen.

/** A run of output: when it began and when its last bytes came. */
export interface Pulse { since: number; last: number }

/** Silence this long ends a run. */
export const QUIET_MS = 1500
/** A run this long is work, not an echo of typing or a screen redraw. */
export const WORK_MS = 1000
/** Work this long is worth saying has stopped. */
export const NOTICE_MS = 3000

export function pulseAfter(pulse: Pulse | undefined, now: number): Pulse {
  return !pulse || now - pulse.last > QUIET_MS ? { since: now, last: now } : { since: pulse.since, last: now }
}

export function isWorking(pulse: Pulse | undefined, now: number): boolean {
  return !!pulse && now - pulse.last <= QUIET_MS && pulse.last - pulse.since >= WORK_MS
}

export function wasWorthNoticing(pulse: Pulse | undefined): boolean {
  return !!pulse && pulse.last - pulse.since >= NOTICE_MS
}

const pulses = new Map<string, Pulse>()
let ticker: ReturnType<typeof setInterval> | null = null
/** Counts terminals opened from this page, so a list fetched before one was
 *  opened is not taken as saying it is gone. */
let adds = 0

function tick(): void {
  const now = Date.now()
  let busy = snapshot.busy
  let unseen = snapshot.unseen
  let live = false
  for (const [id, pulse] of pulses) {
    const working = isWorking(pulse, now)
    if (now - pulse.last <= QUIET_MS) live = true
    // tare has said whether this one is mid-turn; printing is not asked.
    if (told.has(id)) continue
    if (working === !!busy[id]) continue
    if (working) busy = { ...busy, [id]: true }
    else {
      busy = without(busy, id)
      if (wasWorthNoticing(pulse) && !watching(id)) unseen = { ...unseen, [id]: true }
    }
  }
  if (busy !== snapshot.busy || unseen !== snapshot.unseen) commit({ busy, unseen })
  if (!live && ticker) { clearInterval(ticker); ticker = null }
}

/** Terminals tare has an account of: true while the session is mid-turn. */
const told = new Map<string, boolean>()

/**
 * What tare says of each session's turn, which is the session's own record
 * and so beats the guess from printing: an idle Claude Code session redraws
 * its screen and would read as working for ever.
 */
export function afterTold(
  was: { busy: Record<string, boolean>; unseen: Record<string, boolean> },
  working: Record<string, boolean>,
  watched: (id: string) => boolean,
): { busy: Record<string, boolean>; unseen: Record<string, boolean> } {
  let { busy, unseen } = was
  for (const [id, now] of Object.entries(working)) {
    if (now === !!busy[id]) continue
    if (now) busy = { ...busy, [id]: true }
    else {
      busy = without(busy, id)
      if (!watched(id)) unseen = { ...unseen, [id]: true }
    }
  }
  return { busy, unseen }
}

export function tellWorking(working: Record<string, boolean>): void {
  for (const id of [...told.keys()]) if (!(id in working)) told.delete(id)
  const first = Object.keys(working).filter(id => !told.has(id))
  for (const [id, now] of Object.entries(working)) told.set(id, now)
  // First word on a terminal is not a stop worth announcing.
  const quiet = (id: string) => first.includes(id) || watching(id)
  const next = afterTold(snapshot, working, quiet)
  if (next.busy !== snapshot.busy || next.unseen !== snapshot.unseen) commit(next)
}

/** A terminal printed something. */
export function noteOutput(id: string): void {
  pulses.set(id, pulseAfter(pulses.get(id), Date.now()))
  if (!ticker) ticker = setInterval(tick, 500)
}

// ── The API ─────────────────────────────────────────────────────────────────

interface Answer { ok: boolean; detail: string; term: Record<string, unknown> | null }

// Keystrokes are sent one request after another, so a request with no limit
// froze the console whenever one stalled. tare queues input and answers at
// once; anything slower than this is a stalled connection. Only input and
// resizes are limited: starting a session routes first and can take a while.
const INPUT_TIMEOUT_MS = 10_000

async function post(path: string, body: unknown, timeoutMs = 0): Promise<Answer> {
  const abort = new AbortController()
  const timer = timeoutMs ? setTimeout(() => abort.abort(), timeoutMs) : undefined
  try {
    const res = await fetch(`${CONSOLE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: abort.signal,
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
    if (abort.signal.aborted) return { ok: false, detail: 'tare did not answer in time; try again.', term: null }
    return { ok: false, detail: 'tare is not running. Start it with: tare up', term: null }
  } finally {
    if (timer) clearTimeout(timer)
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
    station: typeof raw.station === 'string' ? raw.station : '',
  }
}

/** Where a new Claude Code session should start. Exactly one of the three. */
export type TermPlace =
  | { route: string; prompt?: string }
  | { project: string; prompt?: string }
  | { path: string; prompt?: string; resume?: string }
  /** tare's own sessions: the router, or a project's orchestrator. Each is
   *  one conversation, opened if it is not and told the prompt if it is. */
  | { station: 'router'; prompt?: string }
  | { station: 'project'; project: string; prompt?: string
      /** Say it to the project's standing orchestrator. Without this a prompt
       *  starts a worker session for it; with no prompt either way the
       *  orchestrator is simply opened. */
      orchestrator?: boolean }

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

/** Go to the tab holding a session, given the start of its id. */
export function showSession(short: string): boolean {
  if (!short) return false
  const held = snapshot.terms.find(t => t.alive && t.session_id.startsWith(short))
  if (held) termStore.activate(held.id)
  return !!held
}

/** Go to a tab open in a project: the one on screen if it is one, else the newest. */
export function showProject(name: string): boolean {
  const inProject = (t: TermInfo) => t.alive && (t.title === name || t.cwd.replace(/\/+$/, '').split('/').pop() === name)
  const held = snapshot.terms.find(t => t.id === snapshot.active && inProject(t))
    ?? [...snapshot.terms].reverse().find(inProject)
  if (held) termStore.activate(held.id)
  return !!held
}

export async function closeTerm(id: string): Promise<void> {
  await post('/api/term/close', { id })
  termStore.remove(id)
}

export const sendInput = (id: string, data: string) => post('/api/term/input', { id, data }, INPUT_TIMEOUT_MS)
// `redraw` makes the session draw itself again even when the size has not
// changed: what a newly attached window is sent first is the session's past
// output, drawn at past sizes, and played back at this one it is garbled.
export const sendResize = (id: string, cols: number, rows: number, redraw = false) =>
  post('/api/term/resize', redraw ? { id, cols, rows, redraw } : { id, cols, rows }, INPUT_TIMEOUT_MS)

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

/**
 * What the API holds now, merged into what this page shows. A reloaded page
 * picks its terminals back up; a restarted API's reopened sessions replace
 * the tabs that ended with the old one; a session opened in another window
 * appears here too. The first call opens the panel, later ones leave it be.
 */
export async function syncRunning(first = false): Promise<void> {
  const before = adds
  let listed: TermInfo[]
  try {
    const res = await fetch(`${CONSOLE_URL}/api/term`, { cache: 'no-store' })
    if (!res.ok) return
    const body = await res.json() as { terms?: unknown }
    if (!Array.isArray(body.terms)) return
    offerAsked(body.terms.flatMap(raw => {
      const r = raw as Record<string, unknown>
      return typeof r.link === 'string' && r.link && typeof r.id === 'string'
        ? [{ id: r.id, title: typeof r.title === 'string' ? r.title : '', link: r.link }] : []
    }))
    listed = body.terms.flatMap(raw => {
      const info = asInfo(raw as Record<string, unknown>)
      return info ? [info] : []
    })
  } catch { return /* not running: leave what is on screen */ }
  if (before !== adds) return
  const next = mergeListed(snapshot.terms, snapshot.active, listed)
  if (!next) return
  for (const id of pulses.keys()) if (!next.terms.some(t => t.id === id)) pulses.delete(id)
  const keep = (map: Record<string, boolean>) =>
    Object.fromEntries(Object.entries(map).filter(([id]) => next.terms.some(t => t.id === id)))
  commit({
    ...next,
    open: next.terms.length > 0 && (snapshot.open || first),
    busy: keep(snapshot.busy), unseen: keep(snapshot.unseen),
  })
}

/**
 * The page's tabs brought in line with the API's list; null when they
 * already are. Tabs keep their order, new ones go last. When the tab on
 * screen is gone, the one holding the same conversation takes its place.
 */
export function mergeListed(
  terms: TermInfo[], active: string | null, listed: TermInfo[],
): { terms: TermInfo[]; active: string | null } | null {
  const byId = new Map(listed.map(t => [t.id, t]))
  const kept = terms.flatMap(t => (byId.has(t.id) ? [byId.get(t.id)!] : []))
  const known = new Set(kept.map(t => t.id))
  const merged = [...kept, ...listed.filter(t => !known.has(t.id))]
  let nextActive = active
  if (!active || !byId.has(active)) {
    const was = terms.find(t => t.id === active)
    nextActive = (was && merged.find(t => t.session_id === was.session_id)?.id)
      ?? merged[merged.length - 1]?.id ?? null
  }
  const same = nextActive === active && merged.length === terms.length
    && merged.every((t, i) => t.id === terms[i].id && t.alive === terms[i].alive && t.title === terms[i].title
      && t.station === terms[i].station)
  return same ? null : { terms: merged, active: nextActive }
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
