'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { vscodeBridge, type ConnectionStatus, type AgentEvent, type SessionInfo } from '@/lib/vscode-bridge'
import { SimulationEvent } from '@/lib/agent-types'
import { ALL_SESSIONS, namespaceEvent, sessionTag } from '@/lib/session-namespace'
import { publishWorktrees } from '@/lib/worktree'

/** False in the scripted demo, which has one canvas and no router. */
const OVERVIEW_IS_HOME = process.env.NEXT_PUBLIC_DEMO === '0'

/** Where the follow preference is remembered between reloads. */
const FOLLOW_KEY = 'tare.followSessions'

interface BridgeHookResult {
  isVSCode: boolean
  connectionStatus: ConnectionStatus
  /** Events received from VS Code extension, converted to SimulationEvent format */
  pendingEvents: readonly SimulationEvent[]
  /** Call after consuming events to clear the queue */
  consumeEvents: () => void
  /** Whether to show mock data (standalone mode or explicit config) */
  useMockData: boolean
  /** Whether CLAUDE_CODE_DISABLE_1M_CONTEXT=1 is set — caps context window to 200k */
  disable1MContext: boolean
  /** Open a file in the VS Code editor */
  bridgeOpenFile: (filePath: string, line?: number) => void
  /** Known sessions from the extension */
  sessions: SessionInfo[]
  /** Currently selected session ID */
  selectedSessionId: string | null
  /** Select a session to view (does not flush events — call flushSessionEvents after state swap). */
  selectSession: (sessionId: string | null) => void
  /** Flush buffered events for a session into pending. Call from useLayoutEffect after state swap. */
  flushSessionEvents: (sessionId: string, fromIndex?: number) => void
  /** Flush EVERY session's buffer, namespaced, as one time-ordered stream. */
  flushAllSessions: () => void
  /** Whether a newly active session steals the view. Persisted. */
  followSessions: boolean
  setFollowSessions: (follow: boolean) => void
  /** Get the current event count for a session (for save/restore) */
  getSessionEventCount: (sessionId: string) => number
  /** Ref to the currently selected session ID — updated synchronously, not via React state */
  selectedSessionIdRef: React.RefObject<string | null>
  /** Session IDs that have received events while not selected */
  sessionsWithActivity: Set<string>
  /** Remove a session from the list */
  removeSession: (sessionId: string) => void
}

/**
 * Connects the VS Code bridge to the React app.
 * When running standalone, returns useMockData=true and no events.
 * When inside VS Code, receives events and forwards control commands.
 *
 * Supports multi-session: events are buffered per-session so switching
 * sessions replays the correct event history.
 */
export function useVSCodeBridge(): BridgeHookResult {
  const [isVSCode, setIsVSCode] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected')
  const [useMockData, setUseMockData] = useState(
    process.env.NEXT_PUBLIC_DEMO !== '0'
  )
  const [disable1MContext, setDisable1MContext] = useState(false)
  const pendingEventsRef = useRef<SimulationEvent[]>([])
  const [, setEventVersion] = useState(0) // trigger re-render on new events

  // Session state
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const selectedSessionIdRef = useRef<string | null>(null)
  const sessionEventsRef = useRef<Map<string, SimulationEvent[]>>(new Map())
  // id -> display tag. A ref because `onEvent` runs outside React's render
  // and needs the current mapping without re-subscribing on every session
  // list update.
  const sessionTagsRef = useRef<Map<string, string>>(new Map())
  const sessionsRef = useRef<SessionInfo[]>([])

  /**
   * Change the session list, and the ref, together.
   *
   * The ref is read outside React: `onEvent` decides whether an event is for a
   * live session, and `flushAllSessions` decides which sessions ALL replays.
   * That replay runs in a layout effect, in the same commit as the session
   * list change that asked for it, before the passive effect that used to copy
   * `sessions` into the ref. So it read the list from before the change: a
   * session that had just started or woken up was not live yet as far as the
   * replay knew, its history was skipped, the canvas had been cleared, and
   * every event after that for its root found no node to land on. Its tool
   * calls and messages were dropped and its subagents floated free of it.
   */
  const commitSessions = useCallback((update: (prev: SessionInfo[]) => SessionInfo[]) => {
    const next = update(sessionsRef.current)
    if (next === sessionsRef.current) return
    sessionsRef.current = next
    setSessions(next)
    // Which session roots on the shared canvas are drawn as worktrees.
    publishWorktrees(next.map(s => [
      sessionTagsRef.current.get(s.id) ?? sessionTag(s, s.id), s.worktree,
    ] as const))
  }, [])

  /**
   * Forget a session's tag if it was made before the session was known.
   *
   * A session's first event is usually its SessionStart hook, which reaches
   * the page before the relay has found the transcript and announced the
   * session with its working directory. The tag made then has no project in
   * it, so the session was filed under no project on ALL for as long as it
   * ran. Recomputed here instead; this only happens as a session starts or
   * wakes up, which redraws ALL from the buffers anyway, so no live node is
   * renamed under anyone's feet.
   */
  const retag = (session: SessionInfo) => {
    const known = sessionTagsRef.current.get(session.id)
    if (known && !known.includes('#') && sessionTag(session, session.id) !== known) {
      sessionTagsRef.current.delete(session.id)
    }
  }

  // Following is on by default because it is what the view has always done,
  // and off is the deliberate choice. Persisted: having to turn it off again
  // on every reload is the same annoyance one layer down.
  const [followSessions, setFollowSessionsState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    return window.localStorage?.getItem(FOLLOW_KEY) !== 'off'
  })
  const followRef = useRef(followSessions)
  followRef.current = followSessions

  const setFollowSessions = useCallback((follow: boolean) => {
    setFollowSessionsState(follow)
    try { window.localStorage?.setItem(FOLLOW_KEY, follow ? 'on' : 'off') } catch { /* private mode */ }
  }, [])
  /** True while a session switch is pending (between auto-select and useLayoutEffect).
   *  Prevents the animation frame from processing events in the wrong simulation context. */
  const sessionSwitchPendingRef = useRef(false)
  const [sessionsWithActivity, setSessionsWithActivity] = useState<Set<string>>(new Set())

  // Connect to standalone dev relay server via SSE when not in VS Code
  useEffect(() => {
    if (typeof window === 'undefined') return
    const bridge = vscodeBridge
    if (!bridge) return

    // Skip in VS Code — extension handles events via postMessage
    if (bridge.isVSCode) return

    // Connect to relay in dev mode or standalone CLI mode
    const isStandalone = process.env.AGENT_FLOW_STANDALONE === '1'
    if (!isStandalone && (process.env.NODE_ENV !== 'development' || process.env.NEXT_PUBLIC_DEMO !== '0')) return

    const relayPort = process.env.NEXT_PUBLIC_RELAY_PORT || ''
    const es = new EventSource(relayPort ? `http://127.0.0.1:${relayPort}/events` : '/events')

    es.onopen = () => {
      setConnectionStatus('connected')
      setUseMockData(false)
    }
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data)
        window.postMessage(data, '*')
      } catch {}
    }
    es.onerror = () => {
      setConnectionStatus('disconnected')
    }

    return () => {
      es.close()
    }
  }, [])

  useEffect(() => {
    const bridge = vscodeBridge
    if (!bridge) { return }

    // Listen for bridge initialization (event-driven, no polling)
    const unsubInit = bridge.onInit(() => {
      setIsVSCode(true)
      setUseMockData(false)
    })

    // Listen for events — buffer by session, deliver to pending if session matches.
    // selectedSessionIdRef is updated synchronously (not via React state) so it's
    // always current even before React re-renders.
    const unsubEvent = bridge.onEvent((event: AgentEvent) => {
      const simEvent: SimulationEvent = {
        time: event.time,
        type: event.type as SimulationEvent['type'],
        payload: event.payload,
        sessionId: event.sessionId,
      }

      // Always buffer by session (for replay on session switch)
      if (event.sessionId) {
        const buf = sessionEventsRef.current.get(event.sessionId) || []
        buf.push(simEvent)
        sessionEventsRef.current.set(event.sessionId, buf)
      }

      // Deliver to pending if session matches (ref is always current).
      // Skip if a session switch is pending — useLayoutEffect will flush
      // from the session buffer once the simulation state is swapped.
      const selected = selectedSessionIdRef.current
      const idleOnAll = selected === ALL_SESSIONS && event.sessionId
        && sessionsRef.current.find(s => s.id === event.sessionId)?.status === 'completed'
      if (selected === ALL_SESSIONS && event.sessionId && !sessionSwitchPendingRef.current && !idleOnAll) {
        // Namespaced on the way into the shared simulation; the per-session
        // buffer above keeps the original, so switching back to one session
        // still replays untagged names.
        pendingEventsRef.current.push(
          namespaceEvent(simEvent, tagFor(event.sessionId)))
        setEventVersion(v => v + 1)
      } else if (selected && event.sessionId === selected && !sessionSwitchPendingRef.current) {
        pendingEventsRef.current.push(simEvent)
        setEventVersion(v => v + 1)
      } else if (event.sessionId && event.sessionId !== selected) {
        // Track background activity for unselected sessions
        setSessionsWithActivity(prev => {
          if (prev.has(event.sessionId!)) return prev
          const next = new Set(prev)
          next.add(event.sessionId!)
          return next
        })
      }

      // Re-add dismissed sessions when new events arrive
      if (event.sessionId && dismissedSessionsRef.current.has(event.sessionId)) {
        const saved = dismissedSessionsRef.current.get(event.sessionId)
        dismissedSessionsRef.current.delete(event.sessionId)
        if (saved) {
          commitSessions(prev => {
            if (prev.find(s => s.id === saved.id)) return prev
            return [...prev, { ...saved, status: 'active' as const, lastActivityTime: Date.now() }]
          })
        }
      }
    })

    const unsubStatus = bridge.onStatus((status) => {
      setConnectionStatus(status)
    })

    const unsubConfig = bridge.onConfig((config) => {
      if (config.showMockData !== undefined) { setUseMockData(config.showMockData) }
      if (config.disable1MContext !== undefined) { setDisable1MContext(config.disable1MContext) }
    })

    // Session lifecycle tracking
    // Note: these handlers only update session list + selection state.
    // Event flushing is handled by the consumer (index.tsx effect) to avoid
    // races between auto-flush here and save/restore logic there.
    const unsubSession = bridge.onSession((type, data) => {
      if (type === 'reset') {
        // Panel was reopened — clear all stale state
        commitSessions(() => [])
        sessionTagsRef.current.clear()
        setSelectedSessionId(null)
        selectedSessionIdRef.current = null
        pendingEventsRef.current.length = 0
        sessionEventsRef.current.clear()
        setSessionsWithActivity(new Set())
        dismissedSessionsRef.current.clear()
        setEventVersion(v => v + 1)
        return
      }
      if (type === 'list') {
        const sessionList = data as SessionInfo[]
        // The ref as well (see `commitSessions`): choosing the overview below
        // replays every session's events in a layout effect, and the replay
        // names each agent after its session's project from this list.
        for (const session of sessionList) retag(session)
        commitSessions(() => sessionList)
        // Auto-select: prefer active sessions, then most recently active.
        // Only set selection — useLayoutEffect handles flushing events.
        if (!selectedSessionIdRef.current && sessionList.length > 0) {
          const sorted = [...sessionList].sort((a, b) => {
            const aActive = a.status === 'active' ? 1 : 0
            const bActive = b.status === 'active' ? 1 : 0
            if (aActive !== bActive) return bActive - aActive
            return b.lastActivityTime - a.lastActivityTime
          })
          // Where the page talks to a live relay the overview is home: every
          // live session and the router. Chosen here, once the sessions are
          // known, because their names on the shared canvas come from this list.
          const autoId = OVERVIEW_IS_HOME ? ALL_SESSIONS : sorted[0].id
          sessionSwitchPendingRef.current = true
          pendingEventsRef.current.length = 0
          selectedSessionIdRef.current = autoId
          setSelectedSessionId(autoId)
        }
      } else if (type === 'started') {
        const session = data as SessionInfo
        retag(session)
        commitSessions(prev => {
          const existing = prev.find(s => s.id === session.id)
          if (existing) {
            // Session resumed after inactivity — mark active again
            return prev.map(s => s.id === session.id
              ? { ...s, status: 'active' as const, lastActivityTime: Date.now() }
              : s)
          }
          return [...prev, session]
        })
        // Auto-select the newly started session -- unless following is off,
        // or ALL is showing.
        //
        // ALL is never stolen from even with following on: it already shows
        // the session that just woke up, so switching to that session alone
        // is strictly less than what was on screen. Sending a message to one
        // session used to throw you out of the overview every time.
        const following = followRef.current
        const onAll = selectedSessionIdRef.current === ALL_SESSIONS
        if (following && !onAll) {
          // Set switch-pending so the animation frame does not process events
          // in the wrong simulation state before useLayoutEffect swaps it.
          sessionSwitchPendingRef.current = true
          pendingEventsRef.current.length = 0
          selectedSessionIdRef.current = session.id
          setSelectedSessionId(session.id)
        }
      } else if (type === 'updated') {
        const { sessionId, label, ...where } = data as { sessionId: string; label: string } & Partial<SessionInfo>
        // A session that moved into or out of a worktree reports where it
        // is now; with no worktree in the message it is in none.
        commitSessions(prev => prev.map(s =>
          s.id !== sessionId ? s
            : where.cwd ? { ...s, label, ...where, project: where.project, worktree: where.worktree }
            : { ...s, label }
        ))
      } else if (type === 'ended') {
        const sessionId = data as string
        commitSessions(prev => prev.map(s =>
          s.id === sessionId ? { ...s, status: 'completed' as const } : s
        ))
      }
    })

    return () => {
      unsubInit()
      unsubEvent()
      unsubStatus()
      unsubConfig()
      unsubSession()
    }
  }, [])

  const consumeEvents = useCallback(() => {
    // Clear in-place so stale closures in animation callbacks
    // also see the cleared array (prevents multi-frame reprocessing)
    pendingEventsRef.current.length = 0
  }, [])

  /** Switch session selection. Does NOT flush events — call flushSessionEvents
   *  from useLayoutEffect after the simulation state has been saved/swapped. */
  const selectSession = useCallback((sessionId: string | null) => {
    // Block event delivery to pending until the simulation state is swapped
    sessionSwitchPendingRef.current = true
    pendingEventsRef.current.length = 0
    selectedSessionIdRef.current = sessionId
    setSelectedSessionId(sessionId)
    if (sessionId) {
      setSessionsWithActivity(prev => {
        if (!prev.has(sessionId)) return prev
        const next = new Set(prev)
        next.delete(sessionId)
        return next
      })
    }
  }, [])

  /** Flush buffered events for the selected session into pending.
   *  Must be called from useLayoutEffect AFTER simulation state is saved/swapped. */
  /** The namespace prefix for a session, computed once and then kept. */
  const tagFor = useCallback((sessionId: string): string => {
    const known = sessionTagsRef.current.get(sessionId)
    if (known) return known
    const tag = sessionTag(sessionsRef.current.find(s => s.id === sessionId), sessionId)
    sessionTagsRef.current.set(sessionId, tag)
    return tag
  }, [])

  /**
   * Every session's events at once, in one stream.
   *
   * Sorted by arrival across sessions rather than concatenated per session:
   * the simulation advances its clock from event times, so replaying one
   * session to its end before starting the next would make the second appear
   * to happen entirely after the first.
   *
   * Reads `sessionsRef`, which `commitSessions` keeps current: this runs in a
   * layout effect, before any passive effect of the same commit.
   */
  const flushAllSessions = useCallback(() => {
    sessionSwitchPendingRef.current = false
    const merged: SimulationEvent[] = []
    // Live sessions only. Every finished session's fleet stayed on the
    // shared canvas, so ALL spread out over a day's worth of idle agents.
    // With nothing live, fall back to everything rather than an empty view.
    const live = new Set(sessionsRef.current.filter(s => s.status === 'active').map(s => s.id))
    for (const [sessionId, buffered] of sessionEventsRef.current) {
      if (live.size > 0 && !live.has(sessionId)) continue
      const tag = tagFor(sessionId)
      for (const event of buffered) merged.push(namespaceEvent(event, tag))
    }
    merged.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
    pendingEventsRef.current.length = 0
    pendingEventsRef.current.push(...merged)
    setEventVersion(v => v + 1)
  }, [tagFor])

  const flushSessionEvents = useCallback((sessionId: string, fromIndex = 0) => {
    sessionSwitchPendingRef.current = false
    const buffered = sessionEventsRef.current.get(sessionId) || []
    pendingEventsRef.current.length = 0
    pendingEventsRef.current.push(...buffered.slice(fromIndex))
    setEventVersion(v => v + 1)
  }, [])

  const getSessionEventCount = useCallback((sessionId: string): number => {
    return sessionEventsRef.current.get(sessionId)?.length ?? 0
  }, [])

  const dismissedSessionsRef = useRef<Map<string, SessionInfo>>(new Map())

  const removeSession = useCallback((sessionId: string) => {
    commitSessions(prev => {
      const session = prev.find(s => s.id === sessionId)
      if (session) { dismissedSessionsRef.current.set(sessionId, session) }
      return prev.filter(s => s.id !== sessionId)
    })
    setSessionsWithActivity(prev => {
      if (!prev.has(sessionId)) return prev
      const next = new Set(prev)
      next.delete(sessionId)
      return next
    })
  }, [commitSessions])

  const bridgeOpenFile = useCallback((filePath: string, line?: number) => {
    vscodeBridge?.openFile(filePath, line)
  }, [])

  return {
    isVSCode,
    connectionStatus,
    pendingEvents: pendingEventsRef.current,
    consumeEvents,
    useMockData,
    disable1MContext,
    bridgeOpenFile,
    sessions,
    selectedSessionId,
    selectedSessionIdRef,
    selectSession,
    flushSessionEvents,
    flushAllSessions,
    followSessions,
    setFollowSessions,
    getSessionEventCount,
    sessionsWithActivity,
    removeSession,
  }
}
