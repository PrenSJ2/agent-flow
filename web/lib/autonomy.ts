import { CONSOLE_URL } from './routing/api'

/**
 * The autonomy dial: how far the sessions open in tare carry on without you.
 *
 * One level for every Claude Code tab. tare holds it and each session reads
 * it when it stops, so a change here reaches all of them at their next stop.
 */

export type AutonomyLevel = 'normal' | 'medium' | 'high'

/** Whose turn it is in a tab. '' when tare cannot tell. */
export type TurnState = '' | 'working' | 'background' | 'waiting' | 'done'

export interface AutonomySession {
  title: string
  session_id: string
  /** The tab holding it, '' from a tare that does not say. */
  term_id: string
  level: string
  note: string
  state: TurnState
  /** Why the supervisor handed back, or let it finish. '' when it gave none. */
  why: string
  /** Working on something the supervisor asked for, not you. */
  carried: boolean
  round: number
}

export interface AutonomyState {
  /** False when this tare cannot do it; `detail` says why. */
  available: boolean
  level: AutonomyLevel
  sessions: AutonomySession[]
  detail: string
}

export const AUTONOMY: Record<AutonomyLevel, { label: string; color: string; tint: string; means: string }> = {
  normal: {
    label: 'off', color: '#6ba0b8', tint: 'transparent',
    means: 'Sessions stop when they stop and wait for you.',
  },
  medium: {
    label: 'medium', color: '#ffd24a', tint: 'rgba(255, 210, 74, 0.12)',
    means: 'Each time a session stops, a supervisor reads what it did and, as you would, '
      + 'tells it what to do next, lets it finish, or hands back what is yours to decide. '
      + 'Pushes, merges, deploys and anything else irreversible are always handed back.',
  },
  high: {
    label: 'high', color: '#ff6b5e', tint: 'rgba(255, 107, 94, 0.14)',
    means: 'Each time a session stops, a supervisor reads what it did and keeps it going in its tab, '
      + 'where you can watch, and merges finished, tested work locally. Pushes, gh and publishes are '
      + 'refused while it does, and it stops and says why when the next step is yours. '
      + 'Refused on main and other protected branches; a folder of worktrees is fine.',
  },
}

export const WAITING_COLOR = '#ffaa33'

/** The few words said beside a tab, and the colour they are said in. */
export function turnLabel(s: AutonomySession): { text: string; color: string } | null {
  if (s.state === 'waiting') return { text: 'waiting on you', color: WAITING_COLOR }
  if (s.state === 'done') return { text: 'finished', color: '#66ffaa' }
  if (s.state === 'background') return { text: 'waiting on its own command', color: '#6ba0b8' }
  if (s.state === 'working' && s.carried) {
    const level = s.level === 'medium' || s.level === 'high' ? s.level : 'medium'
    return { text: `autonomy · round ${s.round}`, color: AUTONOMY[level].color }
  }
  return null
}

/** Sessions stopped with the next move yours, those with a stated reason first. */
export function waitingOnYou(state: AutonomyState | null): AutonomySession[] {
  const waiting = (state?.sessions ?? []).filter(s => s.state === 'waiting')
  return [...waiting.filter(s => s.why), ...waiting.filter(s => !s.why)]
}

/** "2 waiting on you · 1 carried on", for the sessions of one project. */
export function projectTurns(state: AutonomyState | null, project: string): { text: string; waiting: boolean } | null {
  const here = (state?.sessions ?? []).filter(s => s.title === project)
  const waiting = here.filter(s => s.state === 'waiting').length
  const carried = here.filter(s => s.state === 'working' && s.carried).length
  const parts: string[] = []
  if (waiting) parts.push(`${waiting} waiting on you`)
  if (carried) parts.push(`${carried} on autonomy`)
  return parts.length ? { text: parts.join(' · '), waiting: waiting > 0 } : null
}

export function asAutonomy(raw: unknown): AutonomyState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const level = r.level === 'medium' || r.level === 'high' ? r.level : 'normal'
  const sessions = Array.isArray(r.sessions) ? r.sessions.flatMap(s => {
    if (!s || typeof s !== 'object') return []
    const e = s as Record<string, unknown>
    return [{
      title: typeof e.title === 'string' ? e.title : 'session',
      session_id: typeof e.session_id === 'string' ? e.session_id : '',
      level: typeof e.level === 'string' ? e.level : 'normal',
      note: typeof e.note === 'string' ? e.note : '',
      term_id: typeof e.term_id === 'string' ? e.term_id : '',
      state: (e.state === 'working' || e.state === 'background' || e.state === 'waiting' || e.state === 'done' ? e.state : '') as TurnState,
      why: typeof e.why === 'string' ? e.why : '',
      carried: e.carried === true,
      round: typeof e.round === 'number' ? e.round : 0,
    }]
  }) : []
  return {
    available: r.available === true, level, sessions,
    detail: typeof r.detail === 'string' ? r.detail : '',
  }
}

/** What each open session will not do at this level, one line each. */
export function autonomyNotes(state: AutonomyState): string[] {
  return state.sessions.filter(s => s.note).map(s => `${s.title}: ${s.note}`)
}

export async function loadAutonomy(): Promise<AutonomyState | null> {
  try {
    const res = await fetch(`${CONSOLE_URL}/api/autonomy`, { cache: 'no-store' })
    return res.ok ? asAutonomy(await res.json()) : null
  } catch { return null }
}

export async function setAutonomy(level: AutonomyLevel): Promise<{ ok: boolean; detail: string; state: AutonomyState | null }> {
  try {
    const res = await fetch(`${CONSOLE_URL}/api/autonomy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level }),
    })
    if (res.status === 404) return { ok: false, detail: 'This tare is older than the UI: update it and run `tare up` again.', state: null }
    if (!res.ok) return { ok: false, detail: `tare refused the request (HTTP ${res.status}).`, state: null }
    const out = await res.json() as Record<string, unknown>
    return { ok: out.ok === true, detail: typeof out.detail === 'string' ? out.detail : '', state: asAutonomy(out) }
  } catch {
    return { ok: false, detail: 'tare is not running. Start it with: tare up', state: null }
  }
}

// ── One copy of the answer, for the dial, the tabs and the canvas ───────────

const POLL_MS = 4000
let current: AutonomyState | null = null
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

function refresh(): void {
  void loadAutonomy().then(state => { if (state) autonomyStore.set(state) })
}

export const autonomyStore = {
  get: (): AutonomyState | null => current,
  set(state: AutonomyState): void {
    current = state
    listeners.forEach(fn => fn())
  },
  /** Polls while anything is listening: another window may turn the dial, and
   *  a session stops whenever it stops. */
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    if (timer === null) { refresh(); timer = setInterval(refresh, POLL_MS) }
    return () => {
      listeners.delete(fn)
      if (listeners.size === 0 && timer !== null) { clearInterval(timer); timer = null }
    }
  },
}
