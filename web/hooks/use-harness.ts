'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Reads the local harness console API.
 *
 * harness inventories this machine's Claude Code capabilities into a SQLite
 * graph and shelves the never-invoked ones to reclaim context tokens. Its data
 * — the capability graph, and what it has learned from its own use — is
 * genuinely different from the agent event stream this app already renders, so
 * it is fetched rather than derived.
 *
 * Failure is silent and non-fatal on purpose: harness is optional, and this app
 * must render its own views perfectly well when the console is not running.
 */

export const HARNESS_URL = 'http://127.0.0.1:4242'

export interface HarnessNode {
  i: string; n: string; k: string; o: string; s: string
  t: number; u: number; p: string; pl: string | null
  /** Domain, and the term that put it there — see tare's `categories.py`. */
  d: string; dw: string | null
  /** Where the capability lives on disk, home-shortened. '' when unknown. */
  f: string
}

export interface HarnessLearned {
  kind: string; subject: string; detail: string; evidence: string[]
}

export interface HarnessHistoryEntry {
  id: string; n: string; k: string; pl: string | null; s: string
  born: string | null; changed: string | null; last_edit: string | null
  edit_count: number
  edits: { ts: string; tool: string; project: string; file: string; session: string }[]
}

export interface HarnessHistory {
  added: HarnessHistoryEntry[]
  evolved: HarnessHistoryEntry[]
  session_edited: HarnessHistoryEntry[]
  installed: HarnessHistoryEntry[]
  counts: {
    own: number; from_plugins: number
    session_edited: number; authored_outside_sessions: number
  }
}

export interface HarnessShells {
  /** Keyed by PROJECT, not by session: a `claude` process exposes its working
   *  directory and not its session id, so two sessions in one repository
   *  cannot be told apart from outside. */
  projects: Record<string, { cmd: string; secs: number; pid: number }[]>
  services: number
  unavailable: boolean
}

export interface HarnessSession {
  pid: number; session_id: string; name: string; cwd: string; project: string
  status: string; status_age: number; started_age: number
  tree_mb: number; children: number; shells: number
  title: string; pinned: boolean; verdict: string; reap: boolean; resume: string
}

export interface HarnessSessions {
  unavailable: boolean
  sessions: HarnessSession[]
  policy_hours?: number
  orphans?: { pid: number; mb: number; secs: number; cmd: string }[]
  reaper?: { installed?: boolean; loaded?: boolean; hours?: number; every_minutes?: number
             last?: { at: string; reaped: number; freed_mb: number } }
  recent?: { at: string; name: string | null; title: string | null; tree_mb: number | null
             reason: string | null; resume: string | null; command: string | null }[]
}

export interface HarnessPreference {
  /** name, scope, summary, the terms that bring it back, times attached. */
  n: string; sc: string; s: string; w: string[]; t: string[]; p: string[]
  sup: string | null; used: number
}

/**
 * A request that changes something: close a session, save a preference.
 *
 * Never throws. The API answers `{ok, detail}` and so does this, including
 * when the API is not there, so a caller has one shape to show.
 */
export async function harnessPost(path: string, body: unknown): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(`${HARNESS_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.status === 404) return { ok: false, detail: 'this tare is older than the UI; reinstall it' }
    if (!res.ok) return { ok: false, detail: `tare answered ${res.status}` }
    const out = await res.json() as { ok?: boolean; detail?: string }
    return { ok: out.ok === true, detail: String(out.detail ?? '') }
  } catch {
    return { ok: false, detail: 'tare is not running; start it with `tare up`' }
  }
}

export interface HarnessData {
  totals: { live_tokens: number; never_invoked_tokens: number; before: number }
  nodes: HarnessNode[]
  edges: { s: string; d: string }[]
  /** Optional: the API is a separately-versioned process, and an older one
   *  simply does not send this. A missing field must degrade, not white-screen
   *  the page -- which is exactly what it did before this was optional. */
  history?: HarnessHistory
  shells?: HarnessShells
  live_sessions?: HarnessSessions
  memory: {
    /** The knowledge base — what was learned about the systems, as opposed to
     *  `learned`, which is what usage taught the tool about itself. */
    preferences?: { items: HarnessPreference[]; injections: number }
    findings?: {
      items: { n: string; sc: string; c: string; s: string; sup: string | null
               p: string[]; t: string[] }[]
      counts: Record<string, number>
    }
    learned: HarnessLearned[]
    projects: Record<string, [string, number][]>
    instructions: { tok: number; lines: number; proj: string; file: string }[]
    index_tokens: number
    event_counts: Record<string, number>
  }
}

export function useHarness(pollMs = 15000) {
  const [data, setData] = useState<HarnessData | null>(null)
  const [reachable, setReachable] = useState<boolean | null>(null)

  const loadRef = useRef<() => void>(() => {})

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const res = await fetch(`${HARNESS_URL}/api/data`, { cache: 'no-store' })
        if (!res.ok) throw new Error(String(res.status))
        const next = (await res.json()) as HarnessData
        if (!cancelled) { setData(next); setReachable(true) }
      } catch {
        // Not running, or not installed. Both are ordinary states.
        if (!cancelled) setReachable(false)
      }
    }
    loadRef.current = () => { void load() }

    load()
    // Polled rather than streamed: the underlying data changes when a scan or
    // a shelve runs, which is minutes apart, not milliseconds.
    const timer = setInterval(load, pollMs)
    return () => { cancelled = true; clearInterval(timer) }
  }, [pollMs])

  /** Read again now: after an action, waiting out the poll reads as failure. */
  const reload = useCallback(() => loadRef.current(), [])

  return { data, reachable, reload }
}
