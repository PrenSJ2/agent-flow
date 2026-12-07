'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { COLORS } from '@/lib/colors'
import { TYPE } from '@/lib/type'
import { submitPrompt } from '@/hooks/use-routing'
import type { PromptOutcome, PromptRequest } from '@/lib/routing/api'
import { describeRoute } from '@/lib/routing/route-path'
import { routingStore } from '@/lib/routing/store'
import { showRouting } from '@/lib/tare-bus'
import { TONE_COLOR } from '../agent-visualizer/routing/route-detail'

/**
 * The prompt bar: where a prompt is typed to tare instead of to a terminal.
 *
 * Docked under every tab, because asking for something is not an activity
 * that belongs to one view. The prompt goes to the router, not to a session:
 * the bar does not know or choose which project it is for.
 *
 * `launch` is off unless switched on, and goes back to off after every send.
 * By default a prompt is routed and nothing starts -- the same dry-run-first
 * rule the rest of tare follows, and the right default for a control that can
 * otherwise start a headless session with one keypress.
 *
 * The answer is one line above the bar. Its detail is not repeated here: the
 * route is put on the canvas and its panel opened, which is where the hops,
 * reasons and attached knowledge are laid out.
 */
export function Composer({ onShowCanvas }: { onShowCanvas: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [launch, setLaunch] = useState(false)
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<{ outcome: PromptOutcome; request: PromptRequest } | null>(null)
  const inputId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)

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
    setAnswer({ outcome, request })
    // The text is kept on a failure: retyping a prompt because tare was down
    // is exactly the annoyance a prompt bar should not add.
    if (outcome.state === 'routed') setPrompt('')
    // Starting a session is a decision made for one prompt, not a mode the
    // bar was left in an hour ago.
    setLaunch(false)
    // The route is selected and the canvas put on its routing view, so it is
    // what you see there -- but the tab is not changed under you. A model
    // can take ten seconds to route, and by then you may be reading
    // something else; "show on canvas" is one click away in the answer.
    if (outcome.state !== 'unreachable' && outcome.route) {
      routingStore.select({ type: 'route', id: outcome.route.id })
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

  const submit = () => send({ prompt: prompt.trim(), launch })
  const idle = sending || !prompt.trim()
  const accent = launch ? COLORS.waiting_permission : COLORS.holoBase

  return (
    <div
      className="flex-shrink-0 font-mono"
      style={{ borderTop: `1px solid ${COLORS.holoBg10}`, background: COLORS.panelBg }}
    >
      <div className="mx-auto flex flex-col gap-2 px-3 py-2" style={{ maxWidth: 980 }}>
        {answer && (
          <Answer
            outcome={answer.outcome}
            launch={launch}
            onDismiss={() => setAnswer(null)}
            onReveal={reveal}
            // The prompt is the one that was asked about; `launch` is whatever
            // the switch says NOW, and it went back to off when the answer
            // arrived, so a button that carries only a project's name cannot
            // start a session unless launch was switched on again in plain sight.
            onTarget={target => send({ prompt: answer.request.prompt, target, launch })}
          />
        )}

        <div
          className="tare-composer flex items-end gap-2 rounded-md px-2 py-1.5"
          style={{ background: COLORS.holoBg05, border: `1px solid ${launch ? COLORS.waiting_permission : COLORS.holoBorder12}` }}
        >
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
                void submit()
              }
            }}
            disabled={sending}
            placeholder="Ask for something. tare picks the project, or name it with @project"
            className={`${TYPE.body} flex-1 py-1`}
            style={{
              resize: 'none', minWidth: 0, background: 'transparent', border: 'none',
              color: COLORS.textPrimary, outline: 'none',
            }}
          />
          <button
            type="button"
            onClick={() => setLaunch(v => !v)}
            aria-pressed={launch}
            disabled={sending}
            title={launch
              ? 'On: sending will start or continue a headless session in the project'
              : 'Off: the prompt is only routed, nothing starts'}
            className={`${TYPE.small} px-2 py-1 rounded flex-shrink-0`}
            style={{
              background: launch ? 'rgba(255, 170, 51, 0.14)' : 'transparent',
              border: `1px solid ${launch ? COLORS.waiting_permission : COLORS.holoBg10}`,
              color: launch ? COLORS.waiting_permission : COLORS.textMuted,
              cursor: 'pointer',
            }}
          >
            {launch ? '● launch a session' : '○ route only'}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={idle}
            className={`${TYPE.small} px-3 py-1 rounded flex-shrink-0`}
            style={{
              background: launch ? 'rgba(255, 170, 51, 0.14)' : COLORS.playBtnBg,
              border: `1px solid ${launch ? COLORS.waiting_permission : COLORS.playBtnBorder}`,
              color: launch ? COLORS.waiting_permission : COLORS.holoBright,
              cursor: idle ? 'default' : 'pointer',
              opacity: idle ? 0.5 : 1,
            }}
          >
            {sending ? 'routing…' : launch ? 'launch ↵' : 'route ↵'}
          </button>
        </div>
      </div>
    </div>
  )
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
              <span className={TYPE.micro} style={{ color: launch ? COLORS.waiting_permission : COLORS.textMuted }}>
                {launch ? 'launch it in' : 'which project?'}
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
