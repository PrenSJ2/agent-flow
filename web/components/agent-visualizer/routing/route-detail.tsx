'use client'

import type { ReactNode } from 'react'
import { COLORS } from '@/lib/colors'
import { LEADING, TYPE } from '@/lib/type'
import { describeRoute, type RouteTone } from '@/lib/routing/route-path'
import type { RouteRecord } from '@/lib/routing/types'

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
