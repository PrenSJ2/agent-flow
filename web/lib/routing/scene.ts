import { projectOf } from '../tabcolor'
import { describeRoute, shortSession, type RoutePath } from './route-path'
import type { RouteRecord } from './types'

/**
 * What the routing view puts on the ALL canvas, before any of it has a
 * position.
 *
 * Two sources have to be reconciled into one picture. The canvas knows the
 * sessions that are running, as the root agent of each fleet. The route log
 * knows where prompts were sent, by project name and session id. A project
 * can appear in either or both: a repository with three live sessions and no
 * routes still gets its cluster, and a route to a project with nothing running
 * still has somewhere to be drawn going.
 *
 * Pure on purpose -- names in, a graph out -- so the grouping can be tested
 * without a canvas or a force simulation, which is where a mistake here would
 * otherwise only show up as a line drawn to the wrong node.
 */

export const ROUTER_NODE = 'route:router'
export const projectNode = (name: string) => `route:project:${name}`
export const ghostNode = (key: string) => `route:session:${key}`

/** A session root on the canvas, read back out of its namespaced agent id. */
export interface CanvasRoot {
  /** The agent id, e.g. `tare#a1b2/orchestrator`. */
  id: string
  /** The repository the session's tag carries; '' when the relay sent no cwd. */
  repo: string
  /** The first characters of the session id, as the tag carries them. */
  short: string
}

/**
 * `tare#a1b2/orchestrator` -> { repo: 'tare', short: 'a1b2' }.
 *
 * Null for an untagged name, which is every agent outside the ALL view: a
 * single-session canvas has no projects to group, so it has no roots here.
 */
export function parseRoot(agentId: string): CanvasRoot | null {
  const cut = agentId.indexOf('/')
  if (cut === -1) return null
  const tag = agentId.slice(0, cut)
  // The last '#', not the first: the short id never contains one, and a
  // repository name occasionally does.
  const hash = tag.lastIndexOf('#')
  return {
    id: agentId,
    repo: hash === -1 ? '' : tag.slice(0, hash),
    short: hash === -1 ? tag : tag.slice(hash + 1),
  }
}

export interface SceneProject {
  node: string
  /** '' for sessions whose working directory the relay did not report. */
  name: string
  /** Agent ids of the session roots in this cluster. */
  roots: string[]
  /** A "new" project nobody has created yet: a proposed path and nothing else. */
  proposed: boolean
}

/** A session a route points at that has no node of its own on the canvas. */
export interface SceneGhost {
  node: string
  project: string
  label: string
  /** True when nothing was launched: the session is a plan. */
  planned: boolean
  /** The session and where it ran, when known: enough to reopen it. */
  sessionId: string | null
  path: string | null
}

export interface SceneRoute {
  route: RouteRecord
  path: RoutePath
  /** Node id of the project the prompt went to, when it went to one. */
  projectNode: string | null
  /** Agent id or ghost node id of the session at the end, when there is one. */
  sessionNode: string | null
}

export interface Scene {
  projects: SceneProject[]
  ghosts: SceneGhost[]
  /** Newest first. */
  routes: SceneRoute[]
}

export const EMPTY_SCENE: Scene = { projects: [], ghosts: [], routes: [] }

/**
 * The canvas root a session id belongs to, if it is on the canvas.
 *
 * The tag only keeps the first four characters of the id, so this is a prefix
 * match and can in principle be ambiguous. A root in the right repository
 * wins; failing that a single root with the prefix is taken, and two are
 * treated as no match rather than picking one.
 */
function matchRoot(sessionId: string, repos: Set<string>, roots: CanvasRoot[]): CanvasRoot | null {
  const sameShort = roots.filter(root => root.short && sessionId.startsWith(root.short))
  const inRepo = sameShort.filter(root => repos.has(root.repo))
  if (inRepo.length === 1) return inRepo[0]
  if (inRepo.length === 0 && sameShort.length === 1) return sameShort[0]
  return null
}

export function buildScene(routes: RouteRecord[], roots: CanvasRoot[]): Scene {
  // A session started in its own git worktree runs in a directory named for
  // the worktree, so its tag says `tare-fix-login` while its route says
  // `tare`. The route is the better authority on which project a session
  // belongs to, so a root a route points at is filed under the route's
  // project, not under whatever its directory happens to be called.
  const projectOfRoot = new Map<string, string>()
  const sessionNodeOf = new Map<string, string>()
  const described = routes.map(route => ({ route, path: describeRoute(route) }))

  for (const { route, path } of described) {
    if (!path.sessionId || !path.project) continue
    const repos = new Set([
      path.project,
      projectOf(route.dispatch?.worktree),
      projectOf(route.dispatch?.path),
      projectOf(route.path),
    ].filter(Boolean))
    // A continued route is drawn to the session it continued. Only when that
    // one is not on the canvas does it go to the fork, if the fork is.
    const root = matchRoot(path.sessionId, repos, roots)
      ?? (path.forkId ? matchRoot(path.forkId, repos, roots) : null)
    if (!root) continue
    sessionNodeOf.set(route.id, root.id)
    // First writer wins, and routes are newest first: a session forked into
    // by a later route keeps the project of the most recent one.
    if (!projectOfRoot.has(root.id)) projectOfRoot.set(root.id, path.project)
  }

  const projects = new Map<string, SceneProject>()
  const project = (name: string): SceneProject => {
    let entry = projects.get(name)
    if (!entry) {
      entry = { node: projectNode(name), name, roots: [], proposed: false }
      projects.set(name, entry)
    }
    return entry
  }

  for (const root of roots) {
    project(projectOfRoot.get(root.id) ?? root.repo).roots.push(root.id)
  }

  const ghosts = new Map<string, SceneGhost>()
  const sceneRoutes: SceneRoute[] = described.map(({ route, path }) => {
    if (path.project === null) return { route, path, projectNode: null, sessionNode: null }
    const entry = project(path.project)

    let sessionNode = sessionNodeOf.get(route.id) ?? null
    if (!sessionNode && path.hops.some(hop => hop.to === 'session')) {
      // Keyed by the session when it is known, so three prompts continued
      // into one session nobody has open share one node instead of fanning
      // out into three that look like three sessions.
      const key = path.sessionId ?? `pending-${route.id}`
      const planned = !path.hops.every(hop => hop.done)
      sessionNode = ghostNode(key)
      const seen = ghosts.get(sessionNode)
      if (!seen) {
        ghosts.set(sessionNode, {
          node: sessionNode,
          project: path.project,
          label: path.sessionId ? shortSession(path.sessionId) : (planned ? 'not launched' : 'starting'),
          planned,
          sessionId: path.sessionId ?? null,
          path: route.dispatch?.path ?? route.path ?? null,
        })
      } else if (!planned) {
        seen.planned = false
      }
    }
    return { route, path, projectNode: entry.node, sessionNode }
  })

  // Proposed means there is nothing there yet: the router suggested a path,
  // and no session has been started in it or is running in it.
  for (const entry of projects.values()) {
    const viaRoutes = sceneRoutes.filter(r => r.projectNode === entry.node)
    entry.proposed = entry.roots.length === 0
      && viaRoutes.length > 0
      && viaRoutes.every(r => r.route.kind === 'new' && r.path.tone !== 'delivered')
  }

  return {
    // Sorted so a poll that returns the same routes in another order does not
    // reshuffle the force simulation's nodes and send every cluster sliding.
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ghosts: [...ghosts.values()].sort((a, b) => a.node.localeCompare(b.node)),
    routes: sceneRoutes,
  }
}

/**
 * Orders session roots so one project's sessions sit next to each other.
 *
 * The ring the roots are first laid out on used to be in spawn order, which
 * interleaves projects: tare, homelab, tare, swarm. The project hubs then have
 * to drag their sessions past each other to form clusters, and a force layout
 * is bad at untangling crossed links. Starting grouped means it never has to.
 *
 * Untagged names all compare equal on project, so a single-session canvas
 * keeps exactly the spawn order it had.
 */
export function compareRootsByProject(
  a: { id: string; spawnTime: number },
  b: { id: string; spawnTime: number },
): number {
  const projectA = parseRoot(a.id)?.repo ?? ''
  const projectB = parseRoot(b.id)?.repo ?? ''
  return projectA.localeCompare(projectB) || (a.spawnTime - b.spawnTime) || a.id.localeCompare(b.id)
}
