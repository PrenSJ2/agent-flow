/**
 * The agent strategy tare's supervisor last named for each session.
 *
 * At autonomy high the supervisor reprompts a session that stopped, and since
 * the router learned to pick a strategy (tdd, subagents, worktree, ...) its
 * reprompt lines in `~/.claude/swarm/supervisor.jsonl` carry the one it asked
 * for. The canvas shows it on the session's node; the route log, which the
 * canvas already reads from the tare console, carries the router's own pick.
 *
 * Read on request and only the end of the file: it is an append-only log, and
 * only each session's latest word matters.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type * as http from 'http'

const TAIL_BYTES = 2 * 1024 * 1024

export function supervisorLogPath(): string {
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  return path.join(home, 'swarm', 'supervisor.jsonl')
}

export interface SupervisorApproach { approach: string; why: string; at: string }

/** Latest reprompt approach per session id, from the log's text. */
export function latestApproaches(text: string): Record<string, SupervisorApproach> {
  const out: Record<string, SupervisorApproach> = {}
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes('"approach"')) continue
    let entry: Record<string, unknown>
    try { entry = JSON.parse(line) } catch { continue }
    if (entry.event !== 'reprompt' || typeof entry.session !== 'string') continue
    if (typeof entry.approach !== 'string' || !entry.approach) continue
    out[entry.session] = {
      approach: entry.approach.trim().toLowerCase(),
      why: typeof entry.why === 'string' ? entry.why.slice(0, 400) : '',
      at: typeof entry.at === 'string' ? entry.at : '',
    }
  }
  return out
}

function readTail(file: string): string {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const start = Math.max(0, size - TAIL_BYTES)
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    const text = buf.toString('utf8')
    // A cut first line is not JSON; drop it rather than misread it.
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text
  } catch {
    return ''
  } finally {
    if (fd !== null) try { fs.closeSync(fd) } catch { /* already gone */ }
  }
}

/** `GET /api/approaches` */
export function handleApproaches(_req: http.IncomingMessage, res: http.ServerResponse): void {
  const body = JSON.stringify({ sessions: latestApproaches(readTail(supervisorLogPath())) })
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}
