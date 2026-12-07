import { normaliseRoute, normaliseRoutes, type PromptAnswer, type RouteRecord } from './types'

/**
 * Talking to the tare console's routing API, and saying plainly what went
 * wrong when it does not answer.
 *
 * There are three ordinary ways for this to fail and they call for three
 * different sentences: the console is not running; the console is running but
 * is an older one with no routing API; the API is there and reports that the
 * router behind it is not installed. Collapsing them into "could not load"
 * leaves someone restarting a console that was never the problem.
 *
 * `fetch` is passed in rather than taken from the global so all of that can be
 * tested without a browser or a server.
 */

export const CONSOLE_URL = 'http://127.0.0.1:4242'

/** How many routes are asked for. Each one may put a node on the canvas. */
export const ROUTE_LIMIT = 20

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export type RoutesStatus =
  /** Nothing has answered yet. */
  | 'loading'
  /** The API answered; `routes` may still be empty. */
  | 'ok'
  /** The console is up but has no `/api/routes`: it predates routing. */
  | 'no-api'
  /** The console has the API -- it answered earlier -- and this read failed. */
  | 'failed'
  /** Nothing is listening on the console's port. */
  | 'no-console'
  /** Built-in sample records, asked for with `?routes=fixture`. */
  | 'fixture'

export interface RoutesResult {
  status: RoutesStatus
  routes: RouteRecord[]
}

/**
 * Whether anything is listening on the console's port.
 *
 * The console answers an unknown path with a 404 that carries no CORS header,
 * and a browser reports that to a page exactly as it reports a refused
 * connection: a rejected fetch with no status. A `no-cors` request cannot read
 * the answer either, but it does RESOLVE when a server replied and reject when
 * none did, which is the one bit needed to tell the two apart.
 */
async function consoleIsUp(fetchImpl: Fetch): Promise<boolean> {
  try {
    await fetchImpl(`${CONSOLE_URL}/api/routes`, { mode: 'no-cors', cache: 'no-store' })
    return true
  } catch {
    return false
  }
}

/**
 * Whether the console has the routing API, asked the only way a page can.
 *
 * A reply the page is not allowed to read says nothing about its status: the
 * console's 404 for an unknown path, its 403 from the Origin guard and its 500
 * all arrive without a CORS header and look identical. What CAN be read is a
 * success, so the question is put to an endpoint that succeeds when routing is
 * there: `/api/routes` answering means `/api/prompt` exists too.
 */
async function routingApiAnswers(fetchImpl: Fetch): Promise<boolean> {
  try {
    return (await fetchImpl(`${CONSOLE_URL}/api/routes?limit=1`, { cache: 'no-store' })).ok
  } catch {
    return false
  }
}

/**
 * The recent routes, or an empty list labelled with why there are none.
 *
 * `answeredBefore` is whether this console has already served the routes once.
 * An unreadable reply from a console that has the API is a failure on its
 * side, not a console that predates routing, and only the caller's memory can
 * tell those apart.
 */
export async function loadRoutes(fetchImpl: Fetch, answeredBefore = false): Promise<RoutesResult> {
  const missing: RoutesStatus = answeredBefore ? 'failed' : 'no-api'
  try {
    const res = await fetchImpl(`${CONSOLE_URL}/api/routes?limit=${ROUTE_LIMIT}`, { cache: 'no-store' })
    if (res.ok) return { status: 'ok', routes: normaliseRoutes(await res.json()) }
    // An answer, and it is not the routes. Only a 404 says the endpoint is
    // not there; anything else is the endpoint failing.
    return { status: res.status === 404 ? missing : 'failed', routes: [] }
  } catch {
    return { status: (await consoleIsUp(fetchImpl)) ? missing : 'no-console', routes: [] }
  }
}

/** What the routing view says about itself, one line, for each status. */
export function statusLabel(status: RoutesStatus, count: number): string {
  switch (status) {
    case 'loading': return 'reading routes'
    case 'ok': return count === 0 ? 'no prompts routed yet' : `${count} recent route${count === 1 ? '' : 's'}`
    case 'no-api': return 'this tare console has no routing API'
    case 'failed': return 'the tare console could not read the routes'
    case 'no-console': return 'tare console not running'
    case 'fixture': return `${count} sample routes (fixture)`
  }
}

/** The longer version, for where there is room to say what to do about it. */
export function statusHelp(status: RoutesStatus): string {
  switch (status) {
    case 'no-api':
      return `The tare console at ${CONSOLE_URL} answered, but it has no /api/routes or /api/prompt. `
        + 'It predates routing: update tare and restart the console.'
    case 'failed':
      return `The tare console at ${CONSOLE_URL} has the routing API but did not answer with the routes. `
        + 'Its own output says why.'
    case 'no-console':
      return `Nothing is listening at ${CONSOLE_URL}. Start it with: tare up`
    case 'fixture':
      return 'These are built-in sample records, not this machine\'s routes. Remove ?routes=fixture to read the real log.'
    default:
      return ''
  }
}

export type PromptOutcome =
  /** The API answered `ok: true`. */
  | { state: 'routed'; route: RouteRecord | null; detail: string }
  /** The API answered `ok: false`: it is there, and it declined. */
  | { state: 'declined'; route: RouteRecord | null; detail: string; routerMissing: boolean }
  /** No usable answer at all. `message` says which of the two reasons. */
  | { state: 'unreachable'; message: string }

export interface PromptRequest {
  prompt: string
  /** A project the user picked by name, bypassing the router's choice. */
  target?: string
  /** Start or continue a session. Off unless asked for. */
  launch?: boolean
  /**
   * The route id of the previous message in this conversation. The prompt is
   * then sent as the next message of the session that route started, and the
   * router is not asked to choose a project again.
   */
  follow?: string
}

/** A project a prompt can be sent to, as `GET /api/projects` lists it. */
export interface ProjectChoice {
  name: string
  path: string
  live_sessions: number
}

/** What a launched route's session has said so far: `GET /api/reply`. */
export interface Reply {
  state: 'none' | 'running' | 'done' | 'failed'
  text: string
  /** What it is doing at this moment, e.g. `Bash: npm test`. */
  doing: string
  detail: string
  session_id: string | null
  cost?: number | null
}

/** The projects to offer. Empty when the API is older or not there. */
export async function loadProjects(fetchImpl: Fetch): Promise<ProjectChoice[]> {
  try {
    const res = await fetchImpl(`${CONSOLE_URL}/api/projects`, { cache: 'no-store' })
    if (!res.ok) return []
    const body = await res.json() as { projects?: unknown }
    if (!Array.isArray(body.projects)) return []
    return body.projects.flatMap(raw => {
      const p = raw as Record<string, unknown> | null
      return p && typeof p.name === 'string' && p.name
        ? [{ name: p.name, path: typeof p.path === 'string' ? p.path : '',
             live_sessions: typeof p.live_sessions === 'number' ? p.live_sessions : 0 }]
        : []
    })
  } catch {
    return []
  }
}

/** Null when there is no answer to read; the caller keeps what it had. */
export async function loadReply(fetchImpl: Fetch, routeId: string): Promise<Reply | null> {
  try {
    const res = await fetchImpl(`${CONSOLE_URL}/api/reply?route=${encodeURIComponent(routeId)}`, { cache: 'no-store' })
    if (!res.ok) return null
    const r = await res.json() as Record<string, unknown>
    const state = r.state
    if (state !== 'none' && state !== 'running' && state !== 'done' && state !== 'failed') return null
    return {
      state,
      text: typeof r.text === 'string' ? r.text : '',
      doing: typeof r.doing === 'string' ? r.doing : '',
      detail: typeof r.detail === 'string' ? r.detail : '',
      session_id: typeof r.session_id === 'string' ? r.session_id : null,
      cost: typeof r.cost === 'number' ? r.cost : null,
    }
  } catch {
    return null
  }
}

/**
 * Whether a refusal is the API saying the router is not there to ask.
 *
 * The contract gives the answer no machine-readable code for this, only
 * `detail` text, so it is recognised by what such a message has to mention:
 * the router, and its absence. Two near misses are deliberately not it. A
 * router that is in the build and failed to load is installed and broken, and
 * the orchestrator being absent is a different part missing after the prompt
 * WAS routed. A miss costs nothing but the plainer heading: the detail is
 * shown verbatim either way.
 */
export function saysRouterMissing(detail: string): boolean {
  return /\brouter\b/i.test(detail)
    && /not installed|not available|unavailable|no module|missing|absent/i.test(detail)
    && !/did not load|failed to load|cannot import|could not import/i.test(detail)
}

/**
 * Send a prompt to be routed.
 *
 * Always a JSON content type: the console refuses anything else on an endpoint
 * that can start processes, because a JSON body forces the CORS preflight that
 * only a loopback origin passes. `launch` is sent as an explicit boolean so
 * that "do not start anything" never depends on a server-side default.
 */
export async function sendPrompt(fetchImpl: Fetch, request: PromptRequest): Promise<PromptOutcome> {
  const body: Record<string, unknown> = { prompt: request.prompt, launch: request.launch === true }
  if (request.target) body.target = request.target
  if (request.follow) body.follow = request.follow

  let answer: unknown
  try {
    const res = await fetchImpl(`${CONSOLE_URL}/api/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      return {
        state: 'unreachable',
        message: res.status === 404
          ? 'This tare console has no prompt API. It predates routing: update tare and restart the console.'
          : `The tare console refused the prompt (HTTP ${res.status}).`,
      }
    }
    answer = await res.json()
  } catch {
    // No readable answer. Three different things look like this to a page,
    // and the routes endpoint is what separates the first from the second.
    let message: string
    if (await routingApiAnswers(fetchImpl)) {
      message = 'The tare console has the prompt API but sent no answer this page can read: '
        + 'it refused the request or failed while handling it. Its own output says which.'
    } else if (await consoleIsUp(fetchImpl)) {
      message = 'This tare console has no prompt API. It predates routing: update tare and restart the console.'
    } else {
      message = `The tare console is not running at ${CONSOLE_URL}. Start it with: tare up`
    }
    return { state: 'unreachable', message }
  }

  const parsed = parseAnswer(answer)
  if (!parsed) {
    return { state: 'unreachable', message: 'The tare console answered, but not with a route this UI can read.' }
  }
  if (parsed.ok) return { state: 'routed', route: parsed.route, detail: parsed.detail }
  return {
    state: 'declined',
    route: parsed.route,
    detail: parsed.detail,
    routerMissing: parsed.route === null && saysRouterMissing(parsed.detail),
  }
}

function parseAnswer(raw: unknown): PromptAnswer | null {
  if (!raw || typeof raw !== 'object') return null
  const answer = raw as Record<string, unknown>
  if (typeof answer.ok !== 'boolean') return null
  return {
    ok: answer.ok,
    detail: typeof answer.detail === 'string' ? answer.detail : '',
    route: normaliseRoute(answer.route),
  }
}
