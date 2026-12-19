/**
 * The record shapes the tare console API speaks for routing.
 *
 * A prompt sent to tare is not answered by a chat session. It is DECIDED on,
 * twice, and each decision writes a line to a log: the machine-level router
 * picks a project (`stage: "routed"`), then that project's orchestrator
 * continues a session or starts one (`stage: "dispatched"`), and once the new
 * session's id is known a third line records it (`stage: "session"`). The API
 * folds the three into one merged record per prompt, which is what is typed
 * here.
 *
 * The API is a separate, separately-versioned process. Nothing below trusts a
 * field to be present: `normaliseRoute` is the only way a record gets in, so
 * an older or newer console degrades a route's detail instead of white-
 * screening the canvas.
 */

/** A preference or finding the router attached to the prompt, and why. */
export interface AppliedKnowledge {
  name: string
  /** "preference" | "finding" */
  kind: string
  text: string
  /** The term that matched, in words a person can read. */
  reason: string
  path: string
}

export interface RouteCandidate {
  name: string
  path: string
  why: string
}

export type RouteKind = 'project' | 'new' | 'ambiguous' | 'none'
export type DispatchAction = 'start' | 'continue' | 'refuse'

/** What the project's orchestrator decided. `applied` false is a dry run. */
export interface RouteDispatch {
  id: string
  at: string
  action: DispatchAction
  project: string | null
  path: string | null
  /** The session continued, or the new one once known. */
  session_id: string | null
  /** Set when the new session got its own git worktree. */
  worktree: string | null
  pid: number | null
  reason: string
  /** Exactly what was, or would be, run. */
  command: string[]
  applied: boolean
}

export interface RouteSession {
  id: string
  at: string
  session_id: string
  transcript: string
}

/** One prompt's whole journey: the routed fields plus `dispatch` and `session`. */
export interface RouteRecord {
  id: string
  at: string
  prompt: string
  kind: RouteKind
  project: string | null
  /** Absolute. For "new" a PROPOSED path: nothing has been created. */
  path: string | null
  /** Best first. */
  candidates: RouteCandidate[]
  reason: string
  knowledge: AppliedKnowledge[]
  /** The user named the target. */
  forced: boolean
  /**
   * How the router said the work should be done: direct, plan, tdd,
   * subagents, review, worktree, best-of-n, workflow, ralph, recursive,
   * optionally with "+learn". '' when it decided nothing.
   */
  approach: string
  /** The router's one sentence on why that approach. */
  approach_why: string
  dispatch: RouteDispatch | null
  session: RouteSession | null
}

/** What `POST /api/prompt` answers. */
export interface PromptAnswer {
  ok: boolean
  detail: string
  route: RouteRecord | null
}

const KINDS: readonly string[] = ['project', 'new', 'ambiguous', 'none']
const ACTIONS: readonly string[] = ['start', 'continue', 'refuse']

function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}
function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function normaliseDispatch(raw: unknown): RouteDispatch | null {
  const d = obj(raw)
  // An action this UI does not know cannot be drawn as any of the three it
  // does, so the dispatch is dropped and the route reads as not dispatched --
  // which understates what happened rather than inventing it.
  if (!d || !ACTIONS.includes(str(d.action))) return null
  return {
    id: str(d.id),
    at: str(d.at),
    action: str(d.action) as DispatchAction,
    project: strOrNull(d.project),
    path: strOrNull(d.path),
    session_id: strOrNull(d.session_id),
    worktree: strOrNull(d.worktree),
    pid: typeof d.pid === 'number' ? d.pid : null,
    reason: str(d.reason),
    command: list(d.command).filter((part): part is string => typeof part === 'string'),
    applied: d.applied === true,
  }
}

function normaliseSession(raw: unknown): RouteSession | null {
  const s = obj(raw)
  if (!s || !str(s.session_id)) return null
  return { id: str(s.id), at: str(s.at), session_id: str(s.session_id), transcript: str(s.transcript) }
}

/** A record from the wire, or null when it has no id to key it by. */
export function normaliseRoute(raw: unknown): RouteRecord | null {
  const r = obj(raw)
  if (!r || !str(r.id)) return null
  const known = KINDS.includes(str(r.kind))
  return {
    id: str(r.id),
    at: str(r.at),
    prompt: str(r.prompt),
    // A kind this UI has never heard of stops at the router, and says so in
    // the reason: drawing it as travelling somewhere would be a guess.
    kind: known ? str(r.kind) as RouteKind : 'none',
    project: strOrNull(r.project),
    path: strOrNull(r.path),
    candidates: list(r.candidates).map(obj).filter((c): c is Record<string, unknown> => c !== null)
      .map(c => ({ name: str(c.name), path: str(c.path), why: str(c.why) }))
      .filter(c => c.name),
    reason: known ? str(r.reason)
      : `unrecognised route kind "${str(r.kind)}"${str(r.reason) ? `: ${str(r.reason)}` : ''}`,
    knowledge: list(r.knowledge).map(obj).filter((k): k is Record<string, unknown> => k !== null)
      .map(k => ({ name: str(k.name), kind: str(k.kind), text: str(k.text), reason: str(k.reason), path: str(k.path) }))
      .filter(k => k.name),
    forced: r.forced === true,
    approach: str(r.approach).trim().toLowerCase(),
    approach_why: str(r.approach_why),
    dispatch: normaliseDispatch(r.dispatch),
    session: normaliseSession(r.session),
  }
}

/**
 * The `routes` list of a `GET /api/routes` body, in the order it came.
 *
 * That order is `routelog.recent`'s, newest first, and it is kept: the log is
 * the authority on which route is the latest, and re-sorting here by comparing
 * timestamps as text would disagree with it the day two writers format a time
 * differently.
 */
export function normaliseRoutes(body: unknown): RouteRecord[] {
  return list(obj(body)?.routes)
    .map(normaliseRoute)
    .filter((route): route is RouteRecord => route !== null)
}
