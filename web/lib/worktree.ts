import type { WorktreeInfo } from './bridge-types'

/**
 * Which session roots on the ALL canvas run in a git worktree.
 *
 * Keyed by session tag (`tare#a1b2`), the prefix every agent of that session
 * carries on the shared canvas. The bridge publishes it whenever the session
 * list changes; the canvas reads it per frame, so a session that moves into a
 * worktree mid-run (Claude Code's EnterWorktree) is marked without a redraw.
 *
 * A module-level map rather than React state because the canvas painter runs
 * outside React and only needs the latest value.
 */
const byTag = new Map<string, WorktreeInfo>()

export function publishWorktrees(entries: Iterable<readonly [string, WorktreeInfo | undefined]>): void {
  byTag.clear()
  for (const [tag, info] of entries) if (info) byTag.set(tag, info)
}

export function worktreeOfTag(tag: string): WorktreeInfo | undefined {
  return tag ? byTag.get(tag) : undefined
}

/** How a worktree is labelled on the canvas: its branch, marked as a branch. */
export function worktreeLabel(info: Pick<WorktreeInfo, 'branch'>): string {
  return `⑂ ${info.branch || 'worktree'}`
}
