import type { RouteRecord } from './types'

/**
 * A route, read as a journey: which hops the prompt made, why, and where it
 * stopped.
 *
 * The record is three log lines folded together and says all of this only
 * implicitly -- a `dispatch` of null, an `applied` of false and an action of
 * "refuse" are three different ways of not reaching a session, and they mean
 * three different things to the person who typed the prompt. Both the canvas
 * and the panel need the same reading of them, so it is derived once, here,
 * with no drawing and no React in it.
 */

export type RouteNodeKind = 'router' | 'project' | 'session'

export interface RouteHop {
  from: 'router' | 'project'
  to: 'project' | 'session'
  /** Who made the decision this hop records. */
  decidedBy: 'router' | 'project'
  /** The decision in a few words: "to tare", "start a session". */
  label: string
  /** Why, in the decider's own words. Never invented here. */
  reason: string
  /** False for a dry run: the hop was planned and nothing was started. */
  done: boolean
}

export type RouteTone = 'delivered' | 'waiting' | 'stopped'

export interface RoutePath {
  hops: RouteHop[]
  /** The furthest node the prompt got to. */
  reached: RouteNodeKind
  /** The node that stopped it, when one did. Null while it is merely waiting. */
  stoppedAt: 'router' | 'project' | null
  /** Why it stopped there, when it did. */
  stopReason: string
  tone: RouteTone
  /** One line for a list row. */
  outcome: string
  /**
   * The session at the end of the path, when its id is known. For a
   * `continue` this is the session that was continued, not the fork.
   */
  sessionId: string | null
  /** The fork a `continue` ran in, once its id is known. Null otherwise. */
  forkId: string | null
  /** The project the path runs through, when it reaches one. */
  project: string | null
}

/** Enough of a session id to recognise, matching the canvas's own tags. */
export function shortSession(id: string): string {
  return id.slice(0, 8)
}

export function describeRoute(route: RouteRecord): RoutePath {
  const dispatch = route.dispatch

  // The router did not choose. Nothing downstream can have run on its behalf:
  // the contract makes the orchestrator refuse these, so a dispatch here only
  // repeats the router's own stop and does not move it.
  if (route.kind === 'none' || route.kind === 'ambiguous') {
    const names = route.candidates.map(c => c.name)
    return {
      hops: [],
      reached: 'router',
      stoppedAt: 'router',
      stopReason: route.reason,
      tone: 'stopped',
      outcome: route.kind === 'none'
        ? 'stopped at the router: no project fits'
        : `stopped at the router: ambiguous${names.length ? ` between ${names.join(', ')}` : ''}`,
      sessionId: null,
      forkId: null,
      project: null,
    }
  }

  const project = route.project ?? dispatch?.project ?? null
  const where = project ?? 'a project'
  const first: RouteHop = {
    from: 'router',
    to: 'project',
    decidedBy: 'router',
    label: route.kind === 'new' ? `new project ${where}` : `to ${where}`,
    reason: route.forced && !route.reason ? 'you named the target' : route.reason,
    done: true,
  }

  // Routed and left there. Routing launches nothing, so this is the ordinary
  // result of sending a prompt with launch off -- waiting, not refused.
  if (!dispatch) {
    return {
      hops: [first], reached: 'project', stoppedAt: null, stopReason: '',
      tone: 'waiting',
      outcome: route.kind === 'new'
        ? `routed to a new project, ${where}; not launched`
        : `routed to ${where}; not launched`,
      sessionId: null, forkId: null, project,
    }
  }

  if (dispatch.action === 'refuse') {
    return {
      hops: [first], reached: 'project', stoppedAt: 'project', stopReason: dispatch.reason,
      tone: 'stopped',
      outcome: `refused by ${where}'s orchestrator`,
      sessionId: null, forkId: null, project,
    }
  }

  // The two ids mean different things for the two actions. A `start` has one
  // session: the dispatch may not know its id yet, and the session line does.
  // A `continue` has two: the dispatch names the session that was continued,
  // and the session line names the fork the prompt actually ran in (`claude
  // --resume <continued> --fork-session`). "Continue session X" has to name
  // the first, or it contradicts the command printed underneath it.
  const continued = dispatch.action === 'continue'
  const recorded = route.session?.session_id ?? null
  const sessionId = continued
    ? dispatch.session_id ?? recorded
    : recorded ?? dispatch.session_id
  const forkId = continued && recorded && recorded !== sessionId ? recorded : null
  const target = sessionId ? `session ${shortSession(sessionId)}` : 'a session'
  const second: RouteHop = {
    from: 'project',
    to: 'session',
    decidedBy: 'project',
    label: continued ? `continue ${target}` : 'start a session',
    reason: dispatch.reason,
    done: dispatch.applied,
  }

  let outcome: string
  if (!dispatch.applied) {
    outcome = continued
      ? `would continue ${target} in ${where}; not launched`
      : `would start a session in ${where}; not launched`
  } else if (continued) {
    outcome = `continued ${target} in ${where}`
  } else {
    outcome = sessionId
      ? `started ${target} in ${where}`
      : `starting a session in ${where}`
  }

  return {
    hops: [first, second],
    // A dry run got as far as the project: the session hop is a plan.
    reached: dispatch.applied ? 'session' : 'project',
    stoppedAt: null, stopReason: '',
    tone: dispatch.applied ? 'delivered' : 'waiting',
    outcome, sessionId, forkId, project,
  }
}
