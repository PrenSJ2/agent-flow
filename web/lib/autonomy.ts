import { CONSOLE_URL } from './routing/api'

/**
 * The autonomy dial: how far the sessions open in tare carry on without you.
 *
 * One level for every Claude Code tab. tare holds it and each session reads
 * it when it stops, so a change here reaches all of them at their next stop.
 */

export type AutonomyLevel = 'normal' | 'medium' | 'high'

export interface AutonomySession { title: string; session_id: string; level: string; note: string }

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
    means: 'At its next stop each session is handed to a detached supervisor that keeps it going '
      + 'round by round, even with tare closed, and merges finished, tested work locally. '
      + 'It never pushes or publishes. Refused on main and other protected branches; a folder of worktrees is fine.',
  },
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
