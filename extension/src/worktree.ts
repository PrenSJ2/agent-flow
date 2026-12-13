/**
 * Whether a directory is a linked git worktree, and of which repository.
 *
 * A session started in a worktree runs in a directory named for the worktree
 * (`tare-worktrees/fix-login`, `.claude/worktrees/agent-1a2b`), so naming its
 * project after the directory files it as a project of its own. Git knows
 * better: a linked worktree's common git directory is the main checkout's
 * `.git`, and the main checkout's directory name is the project.
 *
 * Answers are cached per directory for a short while: this is asked for every
 * session and subagent, and a session's branch rarely changes under it.
 */
import { execFileSync } from 'child_process'
import * as path from 'path'

export interface WorktreeInfo {
  /** The branch checked out there, or a short commit when detached. */
  branch: string
  /** The repository it is a worktree of: the main checkout's directory name. */
  repo: string
  /** The worktree's own top-level directory. */
  path: string
}

export interface Placement {
  /** The project the directory belongs to: the main checkout's name. */
  project: string
  /** Set when the directory is inside a linked worktree. */
  worktree: WorktreeInfo | null
}

const CACHE_MS = 30_000
const cache = new Map<string, { at: number; value: Placement | null }>()

/** `<repo>/.claude/worktrees/<name>/...`: Claude Code's own worktrees. */
const CLAUDE_WORKTREE = /^(.*?)[/\\]\.claude[/\\]worktrees[/\\]([^/\\]+)/

function fromPath(cwd: string): Placement | null {
  const m = CLAUDE_WORKTREE.exec(cwd)
  if (!m) return null
  const repo = path.basename(m[1])
  return { project: repo, worktree: { branch: m[2], repo, path: path.join(m[1], '.claude', 'worktrees', m[2]) } }
}

/**
 * Where `cwd` sits: its project, and its worktree if it is in a linked one.
 * Null when it is not in a git repository and not under `.claude/worktrees`.
 */
export function placementOf(cwd: string | undefined | null): Placement | null {
  if (!cwd) return null
  const hit = cache.get(cwd)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value

  let value: Placement | null = null
  try {
    const out = execFileSync('git', [
      '-C', cwd, 'rev-parse', '--path-format=absolute',
      '--git-common-dir', '--git-dir', '--show-toplevel', '--abbrev-ref', 'HEAD',
    ], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
    const [commonDir, gitDir, top, ref] = out.split(/\r?\n/).map(line => line.trim())
    if (commonDir && top) {
      // `<main>/.git` for an ordinary repository; a bare one is its own dir.
      const mainRoot = path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir.replace(/\.git$/, '')
      const repo = path.basename(mainRoot)
      const linked = !!gitDir && path.resolve(gitDir) !== path.resolve(commonDir)
      let branch = ref && ref !== 'HEAD' ? ref : ''
      if (linked && !branch) {
        try {
          branch = execFileSync('git', ['-C', cwd, 'rev-parse', '--short', 'HEAD'],
            { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
        } catch { /* an unborn branch has no commit to name */ }
      }
      value = { project: repo, worktree: linked ? { branch: branch || path.basename(top), repo, path: top } : null }
    }
  } catch {
    // Not a repository, git missing, or the directory has gone: the path may
    // still say it is one of Claude Code's worktrees.
    value = fromPath(cwd)
  }
  cache.set(cwd, { at: Date.now(), value })
  return value
}

/** The working directory a transcript line records, if it records one. */
export function cwdOfLine(line: string): string | undefined {
  const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(line)
  if (!m) return undefined
  try { return JSON.parse(`"${m[1]}"`) as string } catch { return undefined }
}
