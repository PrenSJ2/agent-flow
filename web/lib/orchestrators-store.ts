import { useEffect, useState, useSyncExternalStore } from 'react'
import { CONSOLE_URL } from './routing/api'
import { masters, stationKey, type Master, type V1Project } from './orchestrators'
import { useSessions } from './sessions-v1'
import { openTerm, termStore } from './term/store'

/**
 * The projects tare knows, read from `/v1/projects` every so often while
 * something shows them. The list can run past one page, so it follows the
 * cursor; a hundred to a page and a few pages at most, because a machine with
 * more projects than that has a search to write, not a longer scroll.
 */

interface Snapshot { projects: V1Project[]; reachable: boolean | null }

let snapshot: Snapshot = { projects: [], reachable: null }
const listeners = new Set<() => void>()
const commit = (next: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...next }
  for (const l of listeners) l()
}

const PAGE = 100
const MAX_PAGES = 5

function asProject(raw: unknown): V1Project[] {
  const p = raw as Record<string, unknown> | null
  if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.name) return []
  return [{
    id: p.id, name: p.name, path: typeof p.path === 'string' ? p.path : '',
    live_sessions: typeof p.live_sessions === 'number' ? p.live_sessions : 0,
    last_active: typeof p.last_active === 'string' ? p.last_active : null,
  }]
}

async function read(): Promise<void> {
  try {
    const found: V1Project[] = []
    let cursor: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = `limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const r = await fetch(`${CONSOLE_URL}/v1/projects?${query}`, { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const body = await r.json() as { items?: unknown[]; next_cursor?: string | null }
      found.push(...(body.items ?? []).flatMap(asProject))
      cursor = body.next_cursor ?? null
      if (!cursor) break
    }
    commit({ projects: found, reachable: true })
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
    timer = window.setInterval(() => { if (document.visibilityState === 'visible') void read() }, 15_000)
  }
  return () => {
    users -= 1
    if (users === 0) window.clearInterval(timer)
  }
}

/** Every project's master orchestrator, with its workers, as Now shows them. */
export function useMasters(): { masters: Master[]; reachable: boolean | null; at: number; busy: Record<string, boolean> } {
  useEffect(start, [])
  const projects = useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } }, () => snapshot, () => snapshot)
  const sessions = useSessions()
  const terms = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)
  return {
    masters: masters(projects.projects, sessions.sessions, terms.terms),
    // Sessions is the one that says whether tare is answering at all.
    reachable: sessions.reachable === false ? false : projects.reachable,
    at: sessions.at,
    busy: sessions.busy,
  }
}

/**
 * Open a project's orchestrator and bring its tab forward, starting it (or
 * resuming its conversation) if it is not running. With a `prompt` it is told
 * that too; without, it is only opened.
 */
export async function reachMaster(project: string, prompt?: string): Promise<{ ok: boolean; detail: string }> {
  const out = await openTerm({ station: 'project', project, orchestrator: true, ...(prompt ? { prompt } : {}) })
  if (out.ok) {
    const made = termStore.get().terms.find(t => t.station === stationKey(project))
    if (made) termStore.activate(made.id)
  }
  return out
}

export interface AgendaEntry { id: number; task: string; status: string }

/** What is still open for a project: the list the orchestrator and the ending judge work from. */
export async function loadAgenda(projectId: string): Promise<AgendaEntry[] | null> {
  if (projectId.startsWith('name:')) return []
  try {
    const r = await fetch(`${CONSOLE_URL}/v1/projects/${encodeURIComponent(projectId)}/agenda?status=open`, { cache: 'no-store' })
    if (!r.ok) return null
    const body = await r.json() as { items?: Record<string, unknown>[] }
    return (body.items ?? []).flatMap(i =>
      typeof i.id === 'number' && typeof i.task === 'string'
        ? [{ id: i.id, task: i.task, status: typeof i.status === 'string' ? i.status : 'open' }] : [])
  } catch {
    return null
  }
}

/** A project's open agenda, read when `enabled` (a card is expanded). */
export function useAgenda(projectId: string, enabled: boolean): AgendaEntry[] | null {
  const [items, setItems] = useState<AgendaEntry[] | null>(null)
  useEffect(() => {
    setItems(null)
    if (!enabled) return
    let live = true
    void loadAgenda(projectId).then(found => { if (live) setItems(found) })
    return () => { live = false }
  }, [projectId, enabled])
  return items
}
