'use client'

import { useCallback, useId, useState } from 'react'
import { Z } from '@/lib/agent-types'
import { COLORS } from '@/lib/colors'
import { LEADING, TYPE } from '@/lib/type'
import { submitPrompt } from '@/hooks/use-routing'
import type { PromptOutcome, PromptRequest } from '@/lib/routing/api'
import { describeRoute } from '@/lib/routing/route-path'
import { routingStore } from '@/lib/routing/store'
import { TONE_COLOR } from './route-detail'

/**
 * Where a prompt is typed to tare instead of to a terminal.
 *
 * It goes to the router, not to a session: the box does not know or choose
 * which project the prompt is for. `launch` is off unless ticked, so by
 * default sending a prompt decides where it WOULD go and starts nothing --
 * the same dry-run-first rule the rest of tare follows, and the right default
 * for a control that can otherwise start a headless session with one keypress.
 *
 * The answer is shown here in a sentence, and its route is selected on the
 * canvas so the panel opens on the detail.
 */
export function PromptBox() {
  const [prompt, setPrompt] = useState('')
  const [launch, setLaunch] = useState(false)
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<{ outcome: PromptOutcome; request: PromptRequest } | null>(null)
  const inputId = useId()

  const send = useCallback(async (request: PromptRequest) => {
    if (!request.prompt.trim() || sending) return
    setSending(true)
    setAnswer(null)
    const outcome = await submitPrompt(request)
    setSending(false)
    setAnswer({ outcome, request })
    // The text is kept on a failure: retyping a prompt because the console
    // was down is exactly the annoyance a prompt box should not add.
    if (outcome.state === 'routed') setPrompt('')
    // Launch goes back to off after every send, whatever happened: starting
    // a session should be a decision made for one prompt, not a mode the box
    // was left in an hour ago.
    setLaunch(false)
  }, [sending])

  const submit = () => send({ prompt: prompt.trim(), launch })

  return (
    <div
      className="absolute font-mono"
      style={{
        bottom: 84, left: '50%', transform: 'translateX(-50%)',
        width: 'min(640px, calc(100% - 48px))', zIndex: Z.sidePanel,
      }}
    >
      <div className="glass-card flex flex-col gap-2" style={{ padding: 10 }}>
        {answer && (
          <Answer
            outcome={answer.outcome}
            onDismiss={() => setAnswer(null)}
            launch={launch}
            // The prompt is the one that was asked about; `launch` is NOT taken
            // from that request. It is whatever the checkbox says now, and the
            // checkbox went back to off when the answer arrived, so a button
            // that carries only a project's name cannot start a session unless
            // launch has been ticked again in plain sight.
            onTarget={target => send({ prompt: answer.request.prompt, target, launch })}
          />
        )}

        <label htmlFor={inputId} className={`${TYPE.micro}`} style={{ color: COLORS.textMuted }}>
          Prompt for the router. It picks the project; @name picks it for you.
        </label>
        <div className="flex gap-2 items-end">
          <textarea
            id={inputId}
            value={prompt}
            rows={Math.min(4, Math.max(1, prompt.split('\n').length))}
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
            className={`${TYPE.body} flex-1 rounded px-2 py-1.5`}
            style={{ resize: 'none', outline: 'none', minWidth: 0 }}
          />
          <button
            onClick={() => void submit()}
            disabled={sending || !prompt.trim()}
            className={`${TYPE.small} px-3 py-1.5 rounded flex-shrink-0`}
            style={{
              background: COLORS.playBtnBg,
              border: `1px solid ${COLORS.playBtnBorder}`,
              color: COLORS.holoBright,
              cursor: sending || !prompt.trim() ? 'default' : 'pointer',
              opacity: sending || !prompt.trim() ? 0.55 : 1,
            }}
          >
            {sending ? 'routing…' : launch ? 'route and launch' : 'route'}
          </button>
        </div>
        <label className={`${TYPE.micro} flex items-center gap-1.5`} style={{ color: COLORS.textMuted, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={launch}
            onChange={e => setLaunch(e.target.checked)}
            disabled={sending}
          />
          <span style={{ color: launch ? COLORS.waiting_permission : COLORS.textMuted }}>
            {launch
              ? 'launch: this will start or continue a headless session'
              : 'launch a session (off: the prompt is only routed, nothing starts)'}
          </span>
        </label>
      </div>
    </div>
  )
}

function Answer({ outcome, launch, onDismiss, onTarget }: {
  outcome: PromptOutcome
  /** The launch checkbox as it stands, which is what a candidate click sends. */
  launch: boolean
  onDismiss: () => void
  onTarget: (project: string) => void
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
      ? 'The router is not installed on this tare console, so the prompt was not routed.'
      : 'The tare console did not route this prompt.'
    color = COLORS.error
  } else if (path) {
    // Declined with a route in hand: it was routed and something after that
    // failed. The route says how far it got; `detail` below says what failed.
    headline = path.outcome
    color = outcome.state === 'declined' ? COLORS.error : TONE_COLOR[path.tone]
  } else {
    headline = 'The console accepted the prompt and returned no route.'
    color = COLORS.textDim
  }
  // A capital, because here the outcome is a sentence, not a list cell.
  headline = headline.charAt(0).toUpperCase() + headline.slice(1)
  const detail = outcome.state === 'unreachable' ? '' : outcome.detail

  return (
    <div
      role="status"
      className={`${TYPE.small} ${LEADING} flex flex-col gap-1 pb-2`}
      style={{ borderBottom: `1px solid ${COLORS.holoBg10}` }}
    >
      <div className="flex items-start gap-2">
        <span className="flex-1" style={{ color }}>{headline}</span>
        <button
          onClick={onDismiss}
          aria-label="dismiss the answer"
          className={`${TYPE.micro} flex-shrink-0`}
          style={{ background: 'transparent', border: 'none', color: COLORS.textMuted, cursor: 'pointer' }}
        >
          ✕
        </button>
      </div>

      {detail && <div style={{ color: COLORS.textDim, overflowWrap: 'anywhere' }}>{detail}</div>}

      {route && path && (
        <>
          {(path.hops[0]?.reason || path.stopReason) && (
            <div style={{ color: COLORS.textDim }}>
              <span style={{ color: COLORS.textMuted }}>router: </span>
              {path.hops[0]?.reason || path.stopReason}
            </div>
          )}
          {route.dispatch?.reason && path.stoppedAt !== 'router' && (
            <div style={{ color: COLORS.textDim }}>
              <span style={{ color: COLORS.textMuted }}>{path.project ?? 'project'} orchestrator: </span>
              {route.dispatch.reason}
            </div>
          )}
          {route.knowledge.length > 0 && (
            <div style={{ color: COLORS.textDim }}>
              <span style={{ color: COLORS.textMuted }}>knowledge attached: </span>
              {route.knowledge.map(k => k.name).join(', ')}
            </div>
          )}
          {/* An ambiguous route is a question back to the user, and the
              candidates are its answers: one click resends the same prompt
              with the target named, which the router does not second-guess. */}
          {route.kind === 'ambiguous' && route.candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span style={{ color: launch ? COLORS.waiting_permission : COLORS.textMuted }}>
                {launch ? 'route it and launch a session in' : 'route it to (nothing starts)'}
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
                    border: `1px solid ${COLORS.holoBg10}`, cursor: 'pointer',
                  }}
                >
                  {candidate.name}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => routingStore.select({ type: 'route', id: route.id })}
            className={`${TYPE.micro} self-start`}
            style={{ background: 'transparent', border: 'none', padding: 0, color: COLORS.holoBase, cursor: 'pointer' }}
          >
            show this route on the canvas
          </button>
        </>
      )}
    </div>
  )
}
