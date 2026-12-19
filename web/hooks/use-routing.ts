'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { loadRoutes, sendPrompt, type PromptOutcome, type PromptRequest } from '@/lib/routing/api'
import { FIXTURE_REQUESTED, FIXTURE_ROUTES } from '@/lib/routing/fixture'
import { routingStore, type RoutingSnapshot } from '@/lib/routing/store'
import { parseSupervisorApproaches, setSupervisorApproaches } from '@/lib/routing/approach'

/**
 * How often the route log is re-read while the ALL view is showing.
 *
 * Much shorter than the capability graph's poll: a route is something the
 * person watching just caused, or is waiting on, and its `session` line can
 * arrive seconds after its `routed` line. It is one small request to loopback.
 */
const ROUTES_POLL_MS = 4000

/** The routing view's state, re-rendering the caller when it changes. */
export function useRouting(): RoutingSnapshot {
  return useSyncExternalStore(routingStore.subscribe, routingStore.get, routingStore.get)
}

/** Whether this console has served the routes once: see `loadRoutes`. */
let answeredBefore = false

async function refresh(): Promise<void> {
  const result = await loadRoutes((input, init) => fetch(input, init), answeredBefore)
  if (result.status === 'ok') answeredBefore = true
  // A console that is gone may come back as an older one.
  else if (result.status === 'no-console') answeredBefore = false
  routingStore.setRoutes(result.status, result.routes)
  void refreshApproaches()
}

/**
 * The supervisor's latest strategy per session, from this page's own server
 * (the relay reads tare's supervisor log). A server too old to have the
 * endpoint, or none, leaves the router's picks to stand alone.
 */
async function refreshApproaches(): Promise<void> {
  const relayPort = process.env.NEXT_PUBLIC_RELAY_PORT || ''
  const url = relayPort ? `http://127.0.0.1:${relayPort}/api/approaches` : '/api/approaches'
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (res.ok) setSupervisorApproaches(parseSupervisorApproaches(await res.json()))
  } catch { /* nothing to add */ }
}

/**
 * Keeps the store's routes current while `active`.
 *
 * Failure is an ordinary state, not an error: the console is optional and may
 * be older than this UI. `loadRoutes` never throws; it answers with an empty
 * list and the reason, and the canvas says the reason.
 */
export function useRoutesPolling(active: boolean): void {
  useEffect(() => {
    if (FIXTURE_REQUESTED) {
      routingStore.setRoutes('fixture', FIXTURE_ROUTES)
      return
    }
    if (!active) return
    let cancelled = false
    const load = () => { if (!cancelled) void refresh() }
    load()
    const timer = setInterval(load, ROUTES_POLL_MS)
    return () => { cancelled = true; clearInterval(timer) }
  }, [active])
}

/**
 * Send a prompt, and put its route on the canvas straight away.
 *
 * The route in the answer is selected so the panel opens on what was just
 * sent; the log is then re-read, because a launched prompt gains a `session`
 * line a moment later that the answer cannot have had.
 */
export async function submitPrompt(request: PromptRequest): Promise<PromptOutcome> {
  const outcome = await sendPrompt((input, init) => fetch(input, init), request)
  if (outcome.state !== 'unreachable' && outcome.route) {
    routingStore.upsertRoute(outcome.route)
    routingStore.select({ type: 'route', id: outcome.route.id })
    if (!FIXTURE_REQUESTED) void refresh()
  }
  return outcome
}
