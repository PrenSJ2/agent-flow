import { useEffect, useSyncExternalStore } from 'react'
import { CONSOLE_URL } from './routing/api'

/**
 * Every Claude Code session on this Mac, as the iPhone app sees them: from
 * tare's `/v1/sessions`. The Now view and a session's page read this; the
 * map keeps its own event stream.
 */

export interface V1Session {
  id: string
  state: 'waiting' | 'working' | 'idle' | string
  project: string
  cwd: string
  title: string
  name: string
  since_seconds: number | null
  replyable: boolean
  terminal_id?: string
  autonomy?: string
  question?: string
  why?: string
  memory_mb?: number
  resume_command?: string
}

export interface Turn {
  index: number
  role: 'assistant' | 'user' | 'tool' | string
  text: string
}

export interface SessionsSnapshot {
  sessions: V1Session[]
  /** False once a read failed; null before the first. */
  reachable: boolean | null
  /** When `sessions` was read, for ages that keep counting. */
  at: number
  /** Sessions a reply is on its way to. */
  busy: Record<string, boolean>
}

/** What the iPhone's buttons send (TareKit QuickReply). */
export const YOUR_CALL = 'go with your recommendation'
export const CARRY_ON = 'continue'

let snapshot: SessionsSnapshot = { sessions: [], reachable: null, at: Date.now(), busy: {} }
const listeners = new Set<() => void>()
function commit(next: Partial<SessionsSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  for (const l of listeners) l()
}

/** One entry per session: tare can list a session twice for a moment while
 *  its tab moves, and the newer one is the one that is true. */
export function dedupe(items: V1Session[]): V1Session[] {
  const byId = new Map<string, V1Session>()
  for (const s of items) {
    const had = byId.get(s.id)
    if (!had || (s.since_seconds ?? Infinity) < (had.since_seconds ?? Infinity)) byId.set(s.id, s)
  }
  return [...byId.values()]
}

async function read(): Promise<void> {
  try {
    const r = await fetch(`${CONSOLE_URL}/v1/sessions`, { cache: 'no-store' })
    if (!r.ok) throw new Error(String(r.status))
    const body = await r.json() as { items?: V1Session[] }
    commit({ sessions: dedupe(body.items ?? []), reachable: true, at: Date.now() })
  } catch {
    commit({ reachable: false })
  }
}

let users = 0
let timer: number | undefined
function start(): () => void {
  users += 1
  if (users === 1) {
    void read()
    timer = window.setInterval(() => { if (document.visibilityState === 'visible') void read() }, 3000)
  }
  return () => {
    users -= 1
    if (users === 0) window.clearInterval(timer)
  }
}

export const sessionsStore = {
  get: (): SessionsSnapshot => snapshot,
  subscribe(l: () => void): () => void {
    listeners.add(l)
    return () => { listeners.delete(l) }
  },
  refresh: read,
}

/** The sessions, read every few seconds while something shows them. */
export function useSessions(): SessionsSnapshot {
  useEffect(start, [])
  return useSyncExternalStore(sessionsStore.subscribe, sessionsStore.get, sessionsStore.get)
}

/** A session's age now, counting the time since the list was read. */
export function ageOf(s: V1Session, at: number, now = Date.now()): number | null {
  return s.since_seconds == null ? null : s.since_seconds + Math.max(0, Math.floor((now - at) / 1000))
}

export function byState(sessions: V1Session[]) {
  const newest = (a: V1Session, b: V1Session) => (a.since_seconds ?? 0) - (b.since_seconds ?? 0)
  return {
    waiting: sessions.filter(s => s.state === 'waiting').sort(newest),
    working: sessions.filter(s => s.state === 'working').sort(newest),
    idle: sessions.filter(s => s.state !== 'waiting' && s.state !== 'working').sort(newest),
  }
}

/** A session's name as people say it: its title, else its project. */
export function displayTitle(s: V1Session): string {
  return s.title || s.name || s.project
}

/**
 * The part of a waiting session's question worth reading on a card: tare
 * sends the end of its last message, cut at the front, and the end is where
 * the question is.
 */
export function questionTail(q: string | undefined, paragraphs = 2): string | null {
  if (!q) return null
  const cut = /^…/.test(q)
  const text = q.replace(/^…\s*/, '').trim()
  if (!text || (/^(Hi!|Hello)/.test(text) && text.length < 60)) return null
  let parts = text.split(/\n\s*\n/).filter(p => p.trim())
  // The first paragraph of a cut message starts mid-sentence: leave it out
  // when there is more to show.
  if (cut && parts.length > 1) parts = parts.slice(1)
  return parts.slice(-paragraphs).join('\n\n')
}

export async function reply(
  id: string, text: string, attachments: string[] = [],
): Promise<{ ok: boolean; detail: string }> {
  const body = text.trim()
  // Files alone are a message: tare puts their paths in it.
  if ((!body && attachments.length === 0) || snapshot.busy[id]) return { ok: false, detail: '' }
  commit({ busy: { ...snapshot.busy, [id]: true } })
  try {
    const r = await fetch(`${CONSOLE_URL}/v1/sessions/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(attachments.length ? { text: body, attachments } : { text: body }),
    })
    const out = await r.json().catch(() => ({})) as { error?: { message?: string } }
    if (!r.ok) return { ok: false, detail: out.error?.message ?? `tare said ${r.status}` }
    // It is working again: say so now, before the next read does.
    commit({
      sessions: snapshot.sessions.map(s => s.id === id
        ? { ...s, state: 'working', question: undefined, why: undefined, since_seconds: 0 } : s),
      at: Date.now(),
    })
    return { ok: true, detail: '' }
  } catch {
    return { ok: false, detail: 'tare could not be reached' }
  } finally {
    const rest = { ...snapshot.busy }
    delete rest[id]
    commit({ busy: rest })
  }
}

export async function conversation(id: string): Promise<Turn[] | null> {
  try {
    const r = await fetch(`${CONSOLE_URL}/v1/sessions/${encodeURIComponent(id)}/conversation`, { cache: 'no-store' })
    if (!r.ok) return null
    const body = await r.json() as { items?: Turn[] }
    return body.items ?? []
  } catch {
    return null
  }
}

/** The last thing it said: what a card shows when its question says nothing. */
export function lastWords(turns: Turn[]): string | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'assistant' && turns[i].text.trim()) return turns[i].text.trim()
  }
  return null
}
