'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { COLORS } from '@/lib/colors'
import { LEADING, TYPE } from '@/lib/type'
import { submitPrompt } from '@/hooks/use-routing'
import { loadProjects, loadReply, type ProjectChoice, type PromptOutcome, type PromptRequest, type Reply } from '@/lib/routing/api'
import { describeRoute } from '@/lib/routing/route-path'
import { routingStore } from '@/lib/routing/store'
import { showRouting } from '@/lib/tare-bus'
import { TONE_COLOR } from '../agent-visualizer/routing/route-detail'

/**
 * The prompt bar: where you talk to tare instead of to a terminal.
 *
 * Docked under every tab. A prompt goes to the router, which picks the
 * project (or you pick one from the list), and a session is started for it:
 * that is the default, because a bar that only says where a prompt WOULD go
 * reads as stuck. "route only" is the opt-out, and it is remembered.
 *
 * What the session says comes back here, above the bar, as it is written.
 * The next thing you type goes to that same session -- it is a conversation
 * -- until you start a new one or pick a different project.
 */

interface Turn {
  key: number
  prompt: string
  routeId: string
  project: string | null
  /** What the orchestrator did: started, continued, in which worktree. */
  note: string
  reply: Reply
}

const WAITING: Reply = { state: 'running', text: '', doing: 'starting the session', detail: '', session_id: null }
const LAUNCH_KEY = 'tare.launch'
const REPLY_POLL_MS = 1500

function storedLaunch(): boolean {
  try { return window.localStorage.getItem(LAUNCH_KEY) !== 'off' } catch { return true }
}

export function Composer({ onShowCanvas }: { onShowCanvas: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [launch, setLaunchState] = useState(true)
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<{ outcome: PromptOutcome; request: PromptRequest } | null>(null)
  const [projects, setProjects] = useState<ProjectChoice[]>([])
  const [target, setTarget] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [open, setOpen] = useState(true)
  const inputId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const turnKey = useRef(0)

  useEffect(() => { setLaunchState(storedLaunch()) }, [])
  const setLaunch = useCallback((next: boolean) => {
    setLaunchState(next)
    try { window.localStorage.setItem(LAUNCH_KEY, next ? 'on' : 'off') } catch { /* private mode */ }
  }, [])

  const refreshProjects = useCallback(() => {
    void loadProjects((input, init) => fetch(input, init)).then(found => {
      if (found.length) setProjects(found)
    })
  }, [])
  useEffect(refreshProjects, [refreshProjects])

  const last = turns.length ? turns[turns.length - 1] : null
  const working = last !== null && last.reply.state === 'running'
  /** The conversation the next message belongs to, when there is one. */
  const thread = last && last.reply.state !== 'none' ? last : null

  // The reply is read from the session's transcript as it is written.
  const liveRoute = working && last ? last.routeId : null
  useEffect(() => {
    if (!liveRoute) return
    let cancelled = false
    const read = async () => {
      const next = await loadReply((input, init) => fetch(input, init), liveRoute)
      if (cancelled || !next) return
      setTurns(all => all.map(turn => (turn.routeId === liveRoute
        // Until the session has written anything, keep saying it is starting.
        ? { ...turn, reply: next.state === 'running' && !next.text && !next.doing ? { ...next, doing: WAITING.doing } : next }
        : turn)))
    }
    void read()
    const timer = setInterval(() => void read(), REPLY_POLL_MS)
    return () => { cancelled = true; clearInterval(timer) }
  }, [liveRoute])

  // Keep the newest words in view.
  const lastText = last ? last.reply.text.length + last.reply.doing.length : 0
  useEffect(() => {
    const pane = paneRef.current
    if (pane) pane.scrollTop = pane.scrollHeight
  }, [turns.length, lastText, open])

  const reveal = useCallback((routeId: string) => {
    // Selected first: the panel opens on whatever is selected when the
    // routing view becomes the one on screen.
    routingStore.select({ type: 'route', id: routeId })
    onShowCanvas()
    showRouting()
  }, [onShowCanvas])

  const send = useCallback(async (request: PromptRequest) => {
    if (!request.prompt.trim() || sending) return
    setSending(true)
    setAnswer(null)
    const outcome = await submitPrompt(request)
    setSending(false)
    const route = outcome.state === 'unreachable' ? null : outcome.route
    const started = outcome.state === 'routed' && route?.dispatch?.applied === true
    if (started && route) {
      // A session is running for it: this is a turn of a conversation, and
      // its reply is what gets shown, not a line about where it was sent.
      setPrompt('')
      setOpen(true)
      setTurns(all => [...(request.follow ? all : []), {
        key: ++turnKey.current, prompt: request.prompt, routeId: route.id,
        project: route.dispatch?.project ?? route.project,
        note: request.follow ? '' : describeRoute(route).outcome,
        reply: WAITING,
      }])
    } else {
      // The text is kept on a failure: retyping a prompt because tare was
      // down is exactly the annoyance a prompt bar should not add.
      if (outcome.state === 'routed') setPrompt('')
      setAnswer({ outcome, request })
    }
    // The route is selected and the canvas put on its routing view, so it is
    // what you see there -- but the tab is not changed under you.
    // A started session's reply is shown here, so the routes panel is not
    // opened over the canvas for it; "show on canvas" does that on request.
    if (route) {
      if (!started) routingStore.select({ type: 'route', id: route.id })
      showRouting()
    }
  }, [sending])

  // "/" focuses the bar from anywhere that is not already a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const newConversation = useCallback(() => {
    setTurns([])
    setAnswer(null)
    inputRef.current?.focus()
  }, [])

  const submit = () => send(thread && launch
    ? { prompt: prompt.trim(), launch: true, follow: thread.routeId }
    : { prompt: prompt.trim(), launch, target: target || undefined })
  const idle = sending || working || !prompt.trim()
  const accent = launch ? COLORS.holoBase : COLORS.textMuted

  return (
    <div
      className="flex-shrink-0 font-mono"
      style={{ borderTop: `1px solid ${COLORS.holoBg10}`, background: COLORS.panelBg }}
    >
      <div className="mx-auto flex flex-col gap-2 px-3 py-2" style={{ maxWidth: 980 }}>
        {turns.length > 0 && (
          <Conversation
            turns={turns} open={open} paneRef={paneRef}
            onToggle={() => setOpen(v => !v)} onNew={newConversation} onReveal={reveal}
          />
        )}

        {answer && (
          <Answer
            outcome={answer.outcome}
            launch={launch}
            onDismiss={() => setAnswer(null)}
            onReveal={reveal}
            // A candidate is an answer to "which project?": the same prompt
            // again with the project named, under the switch as it stands.
            onTarget={name => send({ prompt: answer.request.prompt, target: name, launch })}
          />
        )}

        <div
          className="tare-composer flex items-end gap-2 rounded-md px-2 py-1.5"
          style={{ background: COLORS.holoBg05, border: `1px solid ${COLORS.holoBorder12}` }}
        >
          {thread ? (
            <span
              className={`${TYPE.small} px-2 py-1 rounded flex-shrink-0`}
              style={{ border: `1px solid ${COLORS.holoBg10}`, color: COLORS.holoBright }}
              title="Your next message goes to this session. Start a new conversation to pick again."
            >
              {thread.project ?? 'session'}
            </span>
          ) : (
            <select
              value={target}
              onChange={e => setTarget(e.target.value)}
              onFocus={refreshProjects}
              disabled={sending}
              aria-label="Project"
              title="Where the prompt goes. Leave it on auto and tare picks."
              className={`${TYPE.small} px-1.5 py-1 rounded flex-shrink-0`}
              style={{
                background: 'transparent', color: target ? COLORS.holoBright : COLORS.textMuted,
                border: `1px solid ${COLORS.holoBg10}`, maxWidth: 180, cursor: 'pointer',
              }}
            >
              <option value="">auto: tare picks</option>
              {projects.map(project => (
                <option key={project.name} value={project.name}>
                  {project.name}{project.live_sessions ? ` (${project.live_sessions} open)` : ''}
                </option>
              ))}
            </select>
          )}
          <label htmlFor={inputId} className={`${TYPE.body} pb-1 select-none`} style={{ color: accent }} aria-label="Prompt for tare">
            ›
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            value={prompt}
            rows={Math.min(6, Math.max(1, prompt.split('\n').length))}
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => {
              // Enter sends, Shift+Enter breaks the line -- and not while an
              // input method is composing, where Enter confirms a character.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!idle) void submit()
              }
            }}
            disabled={sending}
            placeholder={thread
              ? (working ? 'It is working. You can type the next message meanwhile.' : `Reply to ${thread.project ?? 'the session'}`)
              : 'Ask for something. To start a new project, say so and name it.'}
            className={`${TYPE.body} flex-1 py-1`}
            style={{
              resize: 'none', minWidth: 0, background: 'transparent', border: 'none',
              color: COLORS.textPrimary, outline: 'none',
            }}
          />
          {!thread && (
            <button
              type="button"
              onClick={() => setLaunch(!launch)}
              aria-pressed={!launch}
              disabled={sending}
              title={launch
                ? 'Sending starts a session in the project. Click to only see where a prompt would go.'
                : 'Route only: shows where the prompt would go and starts nothing. Click to start sessions again.'}
              className={`${TYPE.small} px-2 py-1 rounded flex-shrink-0`}
              style={{
                background: launch ? 'transparent' : 'rgba(255, 170, 51, 0.14)',
                border: `1px solid ${launch ? COLORS.holoBg10 : COLORS.waiting_permission}`,
                color: launch ? COLORS.textMuted : COLORS.waiting_permission,
                cursor: 'pointer',
              }}
            >
              {launch ? 'route only: off' : 'route only: on'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={idle}
            className={`${TYPE.small} px-3 py-1 rounded flex-shrink-0`}
            style={{
              background: COLORS.playBtnBg, border: `1px solid ${COLORS.playBtnBorder}`,
              color: COLORS.holoBright, cursor: idle ? 'default' : 'pointer', opacity: idle ? 0.5 : 1,
            }}
          >
            {sending ? 'sending…' : working ? 'working…' : thread || launch ? 'send ↵' : 'route ↵'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** The conversation so far: what you asked, and what the session said. */
function Conversation({ turns, open, paneRef, onToggle, onNew, onReveal }: {
  turns: Turn[]
  open: boolean
  paneRef: React.RefObject<HTMLDivElement | null>
  onToggle: () => void
  onNew: () => void
  onReveal: (routeId: string) => void
}) {
  const last = turns[turns.length - 1]
  const state = last.reply.state
  return (
    <div className="rounded-md" style={{ border: `1px solid ${COLORS.holoBg10}`, background: 'rgba(5, 8, 20, 0.6)' }}>
      <div className={`${TYPE.micro} flex items-center gap-3 px-3 py-1.5`} style={{ borderBottom: open ? `1px solid ${COLORS.panelSeparator}` : 'none' }}>
        <span style={{ color: COLORS.holoBright }}>{last.project ?? 'session'}</span>
        <span style={{ color: state === 'running' ? COLORS.tool_calling : state === 'failed' ? COLORS.error : COLORS.complete }}>
          {state === 'running' ? '● working' : state === 'failed' ? '● stopped' : '● ready for your reply'}
        </span>
        <span className="flex-1" />
        <button onClick={() => onReveal(last.routeId)} style={linkStyle}>show on canvas</button>
        <button onClick={onToggle} style={linkStyle} aria-expanded={open}>{open ? 'hide' : 'show'}</button>
        <button onClick={onNew} style={linkStyle} title="Clear this and start again; the session itself is kept and resumable">
          new conversation
        </button>
      </div>
      {open && (
        <div ref={paneRef} className="flex flex-col gap-3 px-3 py-2 overflow-y-auto" style={{ maxHeight: '42vh' }}>
          {turns.map(turn => (
            <div key={turn.key} className="flex flex-col gap-1">
              <div className={TYPE.body} style={{ color: COLORS.roleUserText, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                › {turn.prompt}
              </div>
              {turn.note && (
                <div className={TYPE.micro} style={{ color: COLORS.textMuted }}>{turn.note}</div>
              )}
              {turn.reply.text && (
                <div
                  className={`${TYPE.body} font-sans ${LEADING}`}
                  style={{ color: COLORS.textPrimary, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  {turn.reply.text}
                </div>
              )}
              {turn.reply.state === 'running' && (
                <div className={`${TYPE.small} truncate`} style={{ color: COLORS.tool_calling }} role="status">
                  ● {turn.reply.doing || 'thinking'}
                </div>
              )}
              {turn.reply.state === 'failed' && (
                <div className={TYPE.small} style={{ color: COLORS.error, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {turn.reply.detail || 'The session stopped with an error.'}
                </div>
              )}
              {turn.reply.state === 'done' && typeof turn.reply.cost === 'number' && (
                <div className={TYPE.micro} style={{ color: COLORS.textFaintest }}>${turn.reply.cost.toFixed(2)}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const linkStyle: React.CSSProperties = {
  background: 'transparent', border: 'none', padding: 0, color: COLORS.holoBase, cursor: 'pointer',
}

function Answer({ outcome, launch, onDismiss, onTarget, onReveal }: {
  outcome: PromptOutcome
  /** The launch switch as it stands, which is what a candidate click sends. */
  launch: boolean
  onDismiss: () => void
  onTarget: (project: string) => void
  onReveal: (routeId: string) => void
}) {
  const route = outcome.state === 'unreachable' ? null : outcome.route
  const path = route ? describeRoute(route) : null

  let headline: string
  let color: string
  if (outcome.state === 'unreachable') {
    headline = outcome.message
    color = COLORS.waiting_permission
  } else if (outcome.state === 'declined' && !path) {
    headline = outcome.routerMissing
      ? 'The router is not installed in this tare, so the prompt was not routed.'
      : outcome.detail || 'tare did not route this prompt.'
    color = COLORS.error
  } else if (path) {
    // Declined with a route in hand: it was routed and something after that
    // failed. The route says how far it got; the reason says what failed.
    headline = path.outcome
    color = outcome.state === 'declined' ? COLORS.error : TONE_COLOR[path.tone]
  } else {
    headline = 'tare accepted the prompt and returned no route.'
    color = COLORS.textDim
  }
  headline = headline.charAt(0).toUpperCase() + headline.slice(1)

  // One reason, the most specific there is: what the project's orchestrator
  // decided if it got that far, otherwise why the router sent or stopped it.
  const reason = route && path
    ? (path.stoppedAt !== 'router' && route.dispatch?.reason) || path.hops[0]?.reason || path.stopReason || ''
    : ''
  const knowledge = route?.knowledge ?? []
  const ambiguous = route?.kind === 'ambiguous' && route.candidates.length > 0

  return (
    <div role="status" className={`${TYPE.small} flex flex-col gap-1.5 px-1`}>
      <div className="flex items-baseline gap-3">
        <span className="flex-shrink-0" style={{ color }}>{headline}</span>
        <span className="flex-1 truncate" style={{ color: COLORS.textMuted, minWidth: 0 }} title={reason}>
          {reason}
        </span>
        {route && (
          <button
            onClick={() => onReveal(route.id)}
            className={`${TYPE.micro} flex-shrink-0`}
            style={{ background: 'transparent', border: 'none', padding: 0, color: COLORS.holoBase, cursor: 'pointer' }}
          >
            show on canvas
          </button>
        )}
        <button
          onClick={onDismiss}
          aria-label="dismiss the answer"
          className={`${TYPE.micro} flex-shrink-0`}
          style={{ background: 'transparent', border: 'none', color: COLORS.textMuted, cursor: 'pointer' }}
        >
          ✕
        </button>
      </div>

      {(knowledge.length > 0 || ambiguous) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {knowledge.length > 0 && (
            <>
              <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>using what you saved</span>
              {knowledge.map(k => (
                <span
                  key={k.name}
                  title={k.reason}
                  className={`${TYPE.micro} px-1.5 py-0.5 rounded`}
                  style={{ border: `1px solid ${COLORS.resultBorder}`, background: COLORS.resultBg, color: COLORS.complete }}
                >
                  {k.name}
                </span>
              ))}
            </>
          )}
          {/* An ambiguous route is a question back, and the candidates are its
              answers: one click resends the same prompt with the target named,
              which the router does not second-guess. */}
          {ambiguous && route && (
            <>
              <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>
                which project?
              </span>
              {route.candidates.map(candidate => (
                <button
                  key={candidate.name}
                  onClick={() => onTarget(candidate.name)}
                  title={candidate.why}
                  aria-label={launch
                    ? `route it to ${candidate.name} and launch a session`
                    : `route it to ${candidate.name}, starting nothing`}
                  className={`${TYPE.micro} px-1.5 py-0.5 rounded`}
                  style={{
                    background: 'transparent', color: COLORS.textPrimary,
                    border: `1px solid ${COLORS.holoBorder12}`, cursor: 'pointer',
                  }}
                >
                  {candidate.name}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
