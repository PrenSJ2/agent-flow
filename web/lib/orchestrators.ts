import type { V1Session } from './sessions-v1'
import type { TermInfo } from './term/store'

/**
 * Master orchestrators: one per project, shown on Now.
 *
 * tare already gives every project a standing orchestrator -- a Claude Code
 * session at the project's root, started with a role, remembered across
 * restarts, and kept as a `project:<name>` station (swarm `stations.py`). It
 * did not show anywhere. This joins what is already known into one record per
 * project:
 *
 *   - the project, from `/v1/projects`, so EVERY project has a master, whether
 *     or not anything is running in it;
 *   - the master's own tab and session, when it is open (a terminal whose
 *     `station` is the project's);
 *   - its workers: the project's other sessions. These are what Now has always
 *     listed -- the sub-orchestrators, the cards that wait on you.
 *
 * Pure, and free of React, so the rules are tested without a browser.
 */

export interface V1Project {
  id: string
  name: string
  path: string
  live_sessions: number
  last_active: string | null
}

/** `closed` is a master with no open tab: it is one click from running. */
export type MasterState = 'waiting' | 'working' | 'idle' | 'closed'

export interface Master {
  project: V1Project
  /** The master's tab, when it is open. */
  term: TermInfo | null
  /** The master's own session, when tare lists it. */
  session: V1Session | null
  state: MasterState
  /** Every other session in the project, newest first. */
  workers: V1Session[]
  waiting: V1Session[]
  working: V1Session[]
  idle: V1Session[]
  /** How many things in this project wait on you, the master included. */
  needsYou: number
}

/** How tare keys a project's orchestrator (swarm `stations.project_key`). */
export const stationKey = (project: string): string => `project:${project}`

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
const newest = (a: V1Session, b: V1Session): number => (a.since_seconds ?? Infinity) - (b.since_seconds ?? Infinity)

/**
 * One master per project, and one for any project a session names that
 * `/v1/projects` does not list (a folder opened by path), so no session is
 * ever left without one.
 */
export function masters(projects: V1Project[], sessions: V1Session[], terms: TermInfo[]): Master[] {
  // The station is keyed by name, so two projects of one name (two folders
  // called `Code`) are one master, not two that each claim every session.
  const known: V1Project[] = []
  for (const p of projects) {
    const i = known.findIndex(k => same(k.name, p.name))
    if (i < 0) { known.push(p); continue }
    const k = known[i]
    const at = (v: string | null) => (v ? Date.parse(v) || 0 : 0)
    known[i] = { ...k, live_sessions: k.live_sessions + p.live_sessions,
      last_active: at(p.last_active) > at(k.last_active) ? p.last_active : k.last_active }
  }
  for (const s of sessions) {
    if (s.project && !known.some(p => same(p.name, s.project))) {
      known.push({ id: `name:${s.project}`, name: s.project, path: s.cwd, live_sessions: 0, last_active: null })
    }
  }
  return known.map(project => {
    const term = terms.find(t => t.alive && same(t.station, stationKey(project.name))) ?? null
    const own = sessions.filter(s => same(s.project, project.name))
    const session = (term && own.find(s => s.id === term.session_id || (!!s.terminal_id && s.terminal_id === term.id))) || null
    const workers = own.filter(s => s !== session).sort(newest)
    const waiting = workers.filter(s => s.state === 'waiting')
    const working = workers.filter(s => s.state === 'working')
    const idle = workers.filter(s => s.state !== 'waiting' && s.state !== 'working')
    const state: MasterState = !term ? 'closed'
      : session?.state === 'waiting' ? 'waiting'
      : session?.state === 'working' ? 'working' : 'idle'
    return {
      project, term, session, state, workers, waiting, working, idle,
      needsYou: waiting.length + (state === 'waiting' ? 1 : 0),
    }
  })
}

const DAY = 86_400_000
/** A project with nothing running is still up front for this long after it was last used. */
export const RECENT_DAYS = 7

/** Whether a master earns a place up front: something is happening in it, or it was used lately. */
export function isActive(m: Master, now = Date.now()): boolean {
  if (m.term || m.workers.length > 0 || m.project.live_sessions > 0) return true
  const at = m.project.last_active ? Date.parse(m.project.last_active) : NaN
  return Number.isFinite(at) && now - at < RECENT_DAYS * DAY
}

function rank(m: Master): number {
  if (m.needsYou > 0) return 0
  if (m.state === 'working' || m.working.length > 0) return 1
  if (m.term || m.idle.length > 0) return 2
  return 3
}

/** Needs-you first, then working, then the rest; most recently used first within each. */
export function ranked(all: Master[]): Master[] {
  const at = (m: Master) => (m.project.last_active ? Date.parse(m.project.last_active) || 0 : 0)
  return [...all].sort((a, b) => rank(a) - rank(b) || at(b) - at(a) || a.project.name.localeCompare(b.project.name))
}

/** The masters to show up front, and the rest, which stay one click away. */
export function split(all: Master[], now = Date.now()): { shown: Master[]; rest: Master[] } {
  const ordered = ranked(all)
  return { shown: ordered.filter(m => isActive(m, now)), rest: ordered.filter(m => !isActive(m, now)) }
}

/** "2 need you · 1 working", or "Not running" when nothing is. */
export function rollup(m: Master): string {
  const parts: string[] = []
  if (m.needsYou > 0) parts.push(`${m.needsYou} need${m.needsYou === 1 ? 's' : ''} you`)
  const busy = m.working.length + (m.state === 'working' ? 1 : 0)
  if (busy > 0) parts.push(`${busy} working`)
  if (parts.length === 0) {
    if (m.idle.length > 0) parts.push(`${m.idle.length} idle`)
    else if (m.term) parts.push('Orchestrator ready')
    else parts.push('Not running')
  }
  return parts.join(' · ')
}
