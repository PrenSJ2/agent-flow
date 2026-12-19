'use client'

import type { ReactNode } from 'react'
import { approachLabel, labelled } from '@/lib/routing/approach'
import { COLORS } from '@/lib/colors'
import { LEADING, TYPE } from '@/lib/type'
import { describeRoute, type RouteTone } from '@/lib/routing/route-path'
import type { RouteRecord } from '@/lib/routing/types'
import { useState } from 'react'
import { openTerm, reopenSession } from '@/lib/term/store'
import { routingStore } from '@/lib/routing/store'

export const TONE_COLOR: Record<RouteTone, string> = {
  delivered: COLORS.complete,
  waiting: COLORS.waiting_permission,
  stopped: COLORS.error,
}

/** "10:42" in the reader's own timezone; '' for a timestamp that is not one. */
export function clockTime(at: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function Step({ title, tone, children }: { title: string; tone?: RouteTone; children: ReactNode }) {
  return (
    <div className="pl-2" style={{ borderLeft: `2px solid ${tone ? TONE_COLOR[tone] : COLORS.holoBg10}` }}>
      <div className={`${TYPE.small} font-mono`} style={{ color: COLORS.textPrimary }}>{title}</div>
      <div className={`${TYPE.small} font-mono ${LEADING} flex flex-col gap-1`} style={{ color: COLORS.textDim }}>
        {children}
      </div>
    </div>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={`${TYPE.micro} font-mono`} style={{ color: COLORS.textMuted }}>
      {name} <span style={{ color: COLORS.textDim, overflowWrap: 'anywhere' }}>{children}</span>
    </div>
  )
}

/**
 * One route, read hop by hop.
 *
 * Each hop is a decision somebody made and wrote a reason for, and the reason
 * is the point: the canvas shows that a prompt went to `tare`, this says why
 * the router thought so, what else it weighed, and what it sent along. The
 * reasons are shown as written. Nothing here paraphrases them.
 */
export function RouteDetail({ route }: { route: RouteRecord }) {
  const path = describeRoute(route)
  const [first, second] = path.hops
  const dispatch = route.dispatch
  const project = path.project ?? 'the project'

  return (
    <div className="flex flex-col gap-3 pt-2">
      <div
        className={`${TYPE.body} font-mono ${LEADING} whitespace-pre-wrap`}
        style={{ color: COLORS.textPrimary, overflowWrap: 'anywhere' }}
      >
        {route.prompt}
      </div>

      <RouteActions route={route} sessionId={path.sessionId} started={path.tone === 'delivered'} />

      <Step title="1 · router" tone={path.stoppedAt === 'router' ? 'stopped' : 'delivered'}>
        {first ? (
          <div>
            <span style={{ color: COLORS.textPrimary }}>{first.label}</span>
            {/* Only when the reason does not already say so, which the
                router's own wording for a forced target usually does. */}
            {route.forced && !/named/i.test(first.reason) && (
              <span style={{ color: COLORS.textMuted }}> · you named the target</span>
            )}
          </div>
        ) : (
          <div style={{ color: COLORS.error }}>
            {route.kind === 'ambiguous' ? 'ambiguous: stopped here' : 'no project fits: stopped here'}
          </div>
        )}
        {(first?.reason || path.stopReason) && <div>{first?.reason || path.stopReason}</div>}
        {labelled(route.approach) && (
          <Fact name="approach">
            {approachLabel(route.approach)}{route.approach_why ? ` · ${route.approach_why}` : ''}
          </Fact>
        )}
        {route.path && (
          <Fact name={route.kind === 'new' ? 'proposed path' : 'path'}>{route.path}</Fact>
        )}
        {route.candidates.length > 0 && (
          <div>
            <div className={`${TYPE.micro}`} style={{ color: COLORS.textMuted }}>
              candidates considered, best first
            </div>
            <ul className="list-none p-0 m-0">
              {route.candidates.map(candidate => (
                <li key={candidate.name} className={`${TYPE.micro}`}>
                  <span style={{ color: candidate.name === route.project ? COLORS.complete : COLORS.textPrimary }}>
                    {candidate.name}
                  </span>
                  {candidate.name === route.project && <span style={{ color: COLORS.textMuted }}> (chosen)</span>}
                  {candidate.why && <span> — {candidate.why}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Step>

      {first && (
        <Step
          title={`2 · ${project} orchestrator`}
          tone={path.stoppedAt === 'project' ? 'stopped' : dispatch ? (dispatch.applied ? 'delivered' : 'waiting') : 'waiting'}
        >
          {!dispatch && (
            <div style={{ color: COLORS.waiting_permission }}>
              not asked: the prompt was routed with launch off, and routing starts nothing
            </div>
          )}
          {dispatch && path.stoppedAt === 'project' && (
            <>
              <div style={{ color: COLORS.error }}>refused: stopped here</div>
              {dispatch.reason && <div>{dispatch.reason}</div>}
            </>
          )}
          {dispatch && second && (
            <>
              <div>
                <span style={{ color: COLORS.textPrimary }}>{second.label}</span>
                {!second.done && (
                  <span style={{ color: COLORS.waiting_permission }}> · dry run, nothing was started</span>
                )}
              </div>
              {second.reason && <div>{second.reason}</div>}
              {dispatch.worktree && <Fact name="worktree">{dispatch.worktree}</Fact>}
              {dispatch.command.length > 0 && (
                <Fact name={dispatch.applied ? 'ran' : 'would run'}>{dispatch.command.join(' ')}</Fact>
              )}
              {dispatch.pid !== null && <Fact name="pid">{dispatch.pid}</Fact>}
            </>
          )}
        </Step>
      )}

      {second && (
        <Step title="3 · session" tone={second.done ? 'delivered' : 'waiting'}>
          {path.sessionId
            ? <Fact name={path.forkId ? 'continued' : 'session'}>{path.sessionId}</Fact>
            : <div>{second.done ? 'started; its id is not recorded yet' : 'none: nothing was launched'}</div>}
          {path.forkId && <Fact name="forked as">{path.forkId}</Fact>}
          {route.session?.transcript && <Fact name="transcript">{route.session.transcript}</Fact>}
        </Step>
      )}

      <div>
        <div className={`${TYPE.small} font-mono`} style={{ color: COLORS.textPrimary }}>
          Knowledge attached
          <span style={{ color: COLORS.textMuted }}> · {route.knowledge.length || 'none'}</span>
        </div>
        {route.knowledge.map(item => (
          <div key={item.name} className="mt-1.5">
            <div className={`${TYPE.small} font-mono`}>
              <span style={{ color: COLORS.discoveryFinding }}>{item.name}</span>
              {item.kind && <span style={{ color: COLORS.textMuted }}> · {item.kind}</span>}
            </div>
            {item.reason && (
              <div className={`${TYPE.micro} font-mono`} style={{ color: COLORS.textDim }}>
                attached because {item.reason}
              </div>
            )}
            {item.text && (
              <div
                className={`${TYPE.micro} font-mono ${LEADING} whitespace-pre-wrap mt-1 p-1.5 rounded`}
                style={{ color: COLORS.textDim, background: COLORS.codeBlockBg, overflowWrap: 'anywhere' }}
              >
                {item.text}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * What can be done with a route from here: start the one that was only
 * routed, or bring back the session a delivered one went to.
 */
function RouteActions({ route, sessionId, started }: { route: RouteRecord; sessionId: string | null; started: boolean }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const where = route.dispatch?.path ?? route.path
  const placed = (route.kind === 'project' || route.kind === 'new') && !!route.path

  const run = async (action: () => Promise<{ ok: boolean; detail: string }>) => {
    setBusy(true)
    setProblem('')
    const out = await action()
    setBusy(false)
    if (!out.ok) setProblem(out.detail || 'Claude Code could not be started.')
    // The conversation is in the Claude Code panel now; this one would only
    // squeeze the canvas between the two.
    else routingStore.select(null)
  }

  const button = (label: string, title: string, action: () => Promise<{ ok: boolean; detail: string }>) => (
    <button
      onClick={() => void run(action)}
      disabled={busy}
      title={title}
      className={`${TYPE.small} font-mono px-2 py-1 rounded`}
      style={{
        background: COLORS.playBtnBg, border: `1px solid ${COLORS.playBtnBorder}`,
        color: COLORS.holoBright, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1,
      }}
    >
      {busy ? 'opening…' : label}
    </button>
  )

  if (!(started && sessionId && where) && !(!started && placed)) return null
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {started && sessionId && where
        ? button('reopen in Claude Code', 'Resume this conversation in the Claude Code panel',
            () => reopenSession(sessionId, where))
        : button('start in Claude Code', 'Open Claude Code in this project with this prompt as the first message',
            () => openTerm({ route: route.id }))}
      {problem && <span role="alert" className={`${TYPE.micro} font-mono`} style={{ color: COLORS.error }}>{problem}</span>}
    </div>
  )
}
