/**
 * Shared types for the VS Code bridge protocol.
 *
 * These types mirror extension/src/protocol.ts and are kept separate
 * to avoid cross-project imports. When updating these, also update
 * the canonical definitions in extension/src/protocol.ts.
 */

export interface AgentEvent {
  time: number
  type: string
  payload: Record<string, unknown>
  sessionId?: string
}

/** A linked git worktree a session or agent runs in. */
export interface WorktreeInfo {
  /** The branch checked out there, or a short commit when detached. */
  branch: string
  /** The repository it is a worktree of (the main checkout's directory name). */
  repo: string
  /** The worktree's own top-level directory. */
  path: string
}

export interface SessionInfo {
  id: string
  label: string
  /**
   * Working directory the session runs in, when the relay supplies it.
   *
   * Optional because the relay does not send it today, though the hook payload
   * carries it. The tab colour falls back to hashing `label`, so plumbing this
   * through later is purely additive and simply makes the match exact.
   */
  cwd?: string
  /**
   * The repository the session belongs to, when the relay could tell: the
   * main checkout's name, also for a session running in one of its git
   * worktrees, whose directory is usually named something else.
   */
  project?: string
  /** Set when the session runs in a linked git worktree rather than the main checkout. */
  worktree?: WorktreeInfo
  status: 'active' | 'completed'
  startTime: number
  lastActivityTime: number
}

export type ConnectionStatus = 'connected' | 'disconnected' | 'watching'
