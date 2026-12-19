/**
 * Subagent file watching logic extracted from SessionWatcher.
 *
 * Manages per-session subagent JSONL file discovery, tailing, and event emission.
 *
 * When inline progress events are active for a subagent (tracked via
 * session.inlineProgressAgents), the file watcher still tracks file position
 * but skips event emission to avoid duplicates. This allows seamless fallback
 * to file-based watching on reconnection when inline progress is no longer flowing.
 */

import * as fs from 'fs'
import * as path from 'path'
import { AgentEvent, SubagentState, WatchedSession, emitSubagentSpawn } from './protocol'
import { SESSION_ID_DISPLAY, ORCHESTRATOR_NAME, generateSubagentFallbackName, resolveSubagentChildName } from './constants'
import { readNewFileLines } from './fs-utils'
import { TranscriptParser } from './transcript-parser'
import { handlePermissionDetection, PermissionDetectionDelegate } from './permission-detection'
import { createLogger } from './logger'
import { placementOf, cwdOfLine } from './worktree'

const log = createLogger('SubagentWatcher')

export interface SubagentWatcherDelegate extends PermissionDetectionDelegate {
  getSession(sessionId: string): WatchedSession | undefined
  resetInactivityTimer(sessionId: string): void
}

/**
 * Read the .meta.json sidecar file to resolve the subagent's name.
 * Falls back to generateSubagentFallbackName if the meta file is missing or unreadable.
 */
function resolveNameFromMeta(jsonlPath: string, fallbackIndex: number): string {
  const metaPath = jsonlPath.replace(/\.jsonl$/, '.meta.json')
  try {
    const raw = fs.readFileSync(metaPath, 'utf-8')
    const meta = JSON.parse(raw) as Record<string, unknown>
    const name = resolveSubagentChildName(meta)
    if (name && name !== 'subagent') return name
  } catch { /* meta file may not exist for older Claude Code versions */ }
  return generateSubagentFallbackName('', fallbackIndex)
}

/**
 * Every subagent transcript a session has: the ones it started itself, which
 * sit in the subagents directory, and the ones its workflows started, which
 * sit one level down in `workflows/<run id>/`. Reading only the first is why
 * a session running a dozen workflow agents used to be drawn as doing nothing.
 */
export function listSubagentFiles(subDir: string): string[] {
  const found: string[] = []
  const collect = (dir: string) => {
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.jsonl') && file !== 'journal.jsonl') found.push(path.join(dir, file))
    }
  }
  collect(subDir)
  const runs = path.join(subDir, 'workflows')
  try {
    for (const run of fs.readdirSync(runs, { withFileTypes: true })) {
      if (!run.isDirectory()) continue
      try { collect(path.join(runs, run.name)) } catch { /* a run directory that went away */ }
    }
  } catch { /* no workflows in this session */ }
  return found
}

/** A name no other subagent of the session is drawn under. Workflow runs
 *  from one script give their agents the same labels, and two agents with
 *  one name would be drawn as one. */
function distinctName(wanted: string, taken: Iterable<SubagentState>, filePath: string): string {
  const used = new Set<string>()
  for (const state of taken) used.add(state.agentName)
  if (!used.has(wanted)) return wanted
  const run = /wf_([0-9a-f]{4})/.exec(filePath)?.[1]
  let name = run ? `${wanted} · ${run}` : wanted
  for (let n = 2; used.has(name); n++) name = `${wanted} · ${n}`
  return name
}

/**
 * What the canvas is told about a subagent besides its name: the workflow run
 * that started it, read from where its transcript sits, and the git worktree
 * it works in when that is not its session's (worktree isolation).
 */
function spawnExtra(filePath: string, cwd: string | undefined, session: WatchedSession): Record<string, unknown> | undefined {
  const extra: Record<string, unknown> = {}
  const run = /[/\\]workflows[/\\]wf_([0-9a-z]+)/i.exec(filePath)?.[1]
  if (run) extra.workflow = run.slice(0, 6)
  const own = cwd ? placementOf(cwd)?.worktree : undefined
  if (own && own.path !== session.worktree?.path) extra.worktree = { branch: own.branch, repo: own.repo }
  return Object.keys(extra).length ? extra : undefined
}

/**
 * A subagent the transcript parser spawned (from its Agent call) was named
 * before anything knew where it would work. Once its own transcript shows a
 * worktree, the canvas is told, without spawning it again.
 */
function annotate(
  delegate: SubagentWatcherDelegate, state: SubagentState, filePath: string,
  session: WatchedSession, sessionId: string,
): void {
  if (state.annotated || !state.cwd) return
  state.annotated = true
  const extra = spawnExtra(filePath, state.cwd, session)
  if (!extra) return
  delegate.emit({
    time: delegate.elapsed(sessionId),
    type: 'agent_spawn',
    payload: { name: state.agentName, annotate: true, ...extra },
  }, sessionId)
}

/** Scan the subagents directory for new JSONL files and start tailing them */
export function scanSubagentsDir(
  delegate: SubagentWatcherDelegate,
  parser: TranscriptParser,
  sessionId: string,
): void {
  const session = delegate.getSession(sessionId)
  if (!session || !session.subagentsDir) return

  // Start watching the directory itself once it exists
  if (!session.subagentsDirWatcher && fs.existsSync(session.subagentsDir)) {
    try {
      // Recursive where the platform has it, so a workflow's agents are
      // seen when they start; elsewhere the poll finds them.
      const rescan = () => scanSubagentsDir(delegate, parser, sessionId)
      try {
        session.subagentsDirWatcher = fs.watch(session.subagentsDir, { recursive: true }, rescan)
      } catch {
        session.subagentsDirWatcher = fs.watch(session.subagentsDir, rescan)
      }
    } catch (err) { log.debug('Subagent dir watch failed:', err) }
  }

  const subDir = session.subagentsDir
  if (!fs.existsSync(subDir)) return

  try {
    for (const filePath of listSubagentFiles(subDir)) {
      if (session.subagentWatchers.has(filePath)) continue
      startWatchingSubagentFile(delegate, parser, filePath, sessionId)
    }
  } catch (err) { log.debug('Subagent dir scan failed:', err) }
}

function startWatchingSubagentFile(
  delegate: SubagentWatcherDelegate,
  parser: TranscriptParser,
  filePath: string,
  sessionId: string,
): void {
  const session = delegate.getSession(sessionId)
  if (!session) return

  // Resolve name from the meta file (deterministic, no queue race)
  const agentName = distinctName(
    resolveNameFromMeta(filePath, session.subagentWatchers.size + 1), session.subagentWatchers.values(), filePath)
  log.info(`Tailing subagent: ${path.basename(filePath)} as "${agentName}" (session ${sessionId.slice(0, SESSION_ID_DISPLAY)})`)

  const state: SubagentState = {
    watcher: null,
    fileSize: 0,
    agentName,
    pendingToolCalls: new Map(),
    seenToolUseIds: new Set(),
    permissionTimer: null,
    permissionEmitted: false,
    spawnEmitted: false,
  }
  session.subagentWatchers.set(filePath, state)

  // Pre-scan existing content for dedup IDs and determine if the subagent
  // is still active (has unmatched tool_use blocks = pending work).
  const pendingToolUseIds = new Set<string>()
  try {
    const stat = fs.statSync(filePath)
    if (stat.size > 0) {
      const content = fs.readFileSync(filePath, 'utf-8')
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) continue
        state.cwd = state.cwd ?? cwdOfLine(line)
        try {
          const raw: unknown = JSON.parse(line.trim())
          const entry = raw as { message?: { content?: Array<{ type: string; id?: string; tool_use_id?: string }> } }
          if (raw && typeof raw === 'object' && entry.message && Array.isArray(entry.message.content)) {
            for (const block of entry.message.content) {
              if (block.type === 'tool_use' && block.id) {
                state.seenToolUseIds.add(block.id)
                pendingToolUseIds.add(block.id)
              } else if (block.type === 'tool_result' && block.tool_use_id) {
                pendingToolUseIds.delete(block.tool_use_id)
              }
            }
          }
        } catch { /* skip unparseable subagent transcript lines */ }
      }
      state.fileSize = stat.size
    }
  } catch (err) { log.debug('Subagent initial read failed:', err) }

  // Only emit spawn for subagents that are still active (have pending work)
  // AND haven't already been spawned by the transcript parser.
  const alreadySpawned = session.spawnedSubagents.has(agentName)
  state.spawnEmitted = pendingToolUseIds.size > 0 || alreadySpawned
  if (pendingToolUseIds.size > 0 && !alreadySpawned) {
    session.spawnedSubagents.add(agentName)
    emitSubagentSpawn(delegate, ORCHESTRATOR_NAME, agentName, agentName, sessionId, spawnExtra(filePath, state.cwd, session))
    state.annotated = state.cwd !== undefined
  } else if (alreadySpawned) {
    annotate(delegate, state, filePath, session, sessionId)
  }

  // Watch for new content
  try {
    state.watcher = fs.watch(filePath, () => {
      readSubagentNewLines(delegate, parser, filePath, sessionId)
    })
  } catch (err) { log.debug('Subagent file watch failed:', err) }
}

export function readSubagentNewLines(
  delegate: SubagentWatcherDelegate,
  parser: TranscriptParser,
  filePath: string,
  sessionId: string,
): void {
  const session = delegate.getSession(sessionId)
  if (!session) return
  const state = session.subagentWatchers.get(filePath)
  if (!state) return

  const result = readNewFileLines(filePath, state.fileSize)
  if (!result) return
  state.fileSize = result.newSize

  // If inline progress events are handling this subagent, skip event emission
  // from the file watcher to avoid duplicates. We still advance fileSize above
  // so that if inline progress stops (e.g. reconnection), we resume from the
  // correct position without re-emitting old events.
  if (session.inlineProgressAgents.has(state.agentName)) {
    // Still keep the session alive — the subagent is working
    delegate.resetInactivityTimer(sessionId)
    return
  }

  // Lazily emit spawn on first new content if not already emitted
  if (!state.spawnEmitted) {
    state.spawnEmitted = true
    if (!session.spawnedSubagents.has(state.agentName)) {
      session.spawnedSubagents.add(state.agentName)
      for (const line of result.lines) { state.cwd = state.cwd ?? cwdOfLine(line); if (state.cwd) break }
      emitSubagentSpawn(delegate, ORCHESTRATOR_NAME, state.agentName, state.agentName, sessionId, spawnExtra(filePath, state.cwd, session))
      state.annotated = state.cwd !== undefined
    }
  }

  for (const line of result.lines) {
    parser.processTranscriptLine(line, state.agentName, state.pendingToolCalls, state.seenToolUseIds, sessionId)
  }

  if (!state.annotated) {
    for (const line of result.lines) { state.cwd = state.cwd ?? cwdOfLine(line); if (state.cwd) break }
    annotate(delegate, state, filePath, session, sessionId)
  }

  // Permission detection for subagent tools
  handlePermissionDetection(delegate, state.agentName, state.pendingToolCalls, state, sessionId)

  // Keep main session alive while subagents are working
  delegate.resetInactivityTimer(sessionId)
}
