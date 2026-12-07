'use client'

import { useState, useSyncExternalStore } from 'react'
import { COLORS } from '@/lib/colors'
import { HEADING, TYPE } from '@/lib/type'
import { harnessPost, useHarness, type HarnessSession } from '@/hooks/use-harness'
import { Stats, Unreachable } from './skills-page'
import { reopenSession, resumeTarget, termStore } from '@/lib/term/store'

/**
 * Every Claude session open on this machine, and the controls over them.
 *
 * The canvas shows what sessions are doing; this shows what they are holding.
 * A session is a process tree with memory in it whether or not anything is
 * happening, and the only place that was visible before was a terminal.
 *
 * Closing ends the process and keeps the conversation: every close leaves the
 * command that resumes it.
 */
export function SessionsPage() {
  const { data, reachable, reload } = useHarness(5000)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // A close is asked for twice: once to arm, once to do. A dialog would do the
  // same job and take the page away while it did.
  const [armed, setArmed] = useState<string | null>(null)
  const { terms } = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)

  if (reachable === false) return <Unreachable />
  if (!data) {
    return <div className={`p-6 ${TYPE.body} font-mono`} style={{ color: COLORS.textMuted }}>reading…</div>
  }
  const live = data.live_sessions
  if (!live || live.unavailable) {
    return (
      <div className={`p-6 ${TYPE.body} font-mono`} style={{ color: COLORS.textMuted }}>
        The session list is not available: this tare cannot read Claude Code&apos;s session files.
      </div>
    )
  }

  const act = async (body: Record<string, unknown>) => {
    setBusy(true)
    const out = await harnessPost('/api/sessions', body)
    setBusy(false)
    setArmed(null)
    setNote({ ok: out.ok, text: out.detail })
    reload()
  }
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNote({ ok: true, text: `copied the ${what}` })
    } catch {
      setNote({ ok: false, text: text })
    }
  }

  const sessions = [...live.sessions].sort((a, b) => b.tree_mb - a.tree_mb)
  const orphans = live.orphans ?? []
  const reapable = sessions.filter(s => s.reap)
  const total = sessions.reduce((sum, s) => sum + s.tree_mb, 0)
  const free = reapable.reduce((sum, s) => sum + s.tree_mb, 0) + orphans.reduce((sum, o) => sum + o.mb, 0)
  const maxMb = Math.max(1, ...sessions.map(s => s.tree_mb))
  const reaper = live.reaper ?? {}
  const recent = live.recent ?? []

  return (
    <div className="p-4 h-full flex flex-col gap-5 overflow-auto font-mono">
      <div className="flex flex-wrap items-end gap-6">
        <Stats items={[
          ['open', String(sessions.length)],
          ['memory held', mb(total)],
          ['idle now', String(sessions.filter(s => s.status === 'idle').length)],
          [`idle over ${live.policy_hours ?? 24}h`, String(reapable.length)],
          ['reclaimable', mb(free)],
        ]} />
        {free > 0 && (
          <button
            disabled={busy}
            onClick={() => armed === 'reap' ? void act({ action: 'reap' }) : setArmed('reap')}
            className={`${TYPE.small} px-3 py-1 rounded`}
            style={dangerStyle(armed === 'reap')}
          >
            {armed === 'reap'
              ? `confirm: close ${reapable.length} idle session(s), ${orphans.length} orphan(s)`
              : `close what is idle · free ${mb(free)}`}
          </button>
        )}
      </div>

      <div className={TYPE.micro} style={{ color: COLORS.textMuted }}>
        {reaper.installed
          ? `The reaper is ${reaper.loaded ? 'on' : 'installed but not loaded'}: every ${reaper.every_minutes} min it closes sessions idle over ${reaper.hours}h.`
          : 'The reaper is off, so idle sessions stay open until you close them.'}
        {reaper.last && ` Last run ${when(reaper.last.at)}: ${reaper.last.reaped} closed, ${mb(reaper.last.freed_mb)} freed.`}
      </div>

      {note && (
        <div role="status" className={TYPE.small} style={{ color: note.ok ? COLORS.complete : COLORS.error }}>
          {note.text}
        </div>
      )}

      <section>
        <h2 className={`${HEADING} mb-2`} style={{ color: COLORS.textPrimary }}>Open sessions</h2>
        {sessions.length === 0 ? (
          <div className={TYPE.small} style={{ color: COLORS.textMuted }}>No sessions are open.</div>
        ) : (
          <div className="flex flex-col">
            {sessions.map(s => (
              <SessionRow
                key={`${s.pid}:${s.session_id}`}
                session={s}
                share={s.tree_mb / maxMb}
                busy={busy}
                armed={armed === s.session_id}
                onArm={() => setArmed(s.session_id)}
                onClose={() => void act({ action: 'close', pid: s.pid, session_id: s.session_id })}
                onPin={() => void act({ action: s.pinned ? 'unpin' : 'pin', pid: s.pid, session_id: s.session_id })}
                onCopy={() => void copy(s.resume, 'resume command')}
                onShow={(() => {
                  const held = terms.find(t => t.alive && t.session_id === s.session_id)
                  return held ? () => termStore.activate(held.id) : undefined
                })()}
              />
            ))}
          </div>
        )}
      </section>

      {orphans.length > 0 && (
        <section>
          <h2 className={`${HEADING} mb-2`} style={{ color: COLORS.textPrimary }}>
            Orphaned helpers <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>their session is gone</span>
          </h2>
          {orphans.map(o => (
            <div key={o.pid} className={`${TYPE.small} truncate`} style={{ color: COLORS.textMuted }} title={o.cmd}>
              {o.pid} · {mb(o.mb)} · {o.cmd}
            </div>
          ))}
        </section>
      )}

      <section>
        <h2 className={`${HEADING} mb-2`} style={{ color: COLORS.textPrimary }}>Recently closed</h2>
        {recent.length === 0 ? (
          <div className={TYPE.small} style={{ color: COLORS.textMuted }}>Nothing has been closed yet.</div>
        ) : recent.map((r, i) => (
          <div key={i} className="flex items-baseline gap-3 py-1" style={{ borderTop: `1px solid ${COLORS.panelSeparator}` }}>
            <span className={`${TYPE.small} flex-shrink-0`} style={{ color: COLORS.textPrimary }}>{r.name || 'orphan'}</span>
            <span className={`${TYPE.small} flex-1 truncate`} style={{ color: COLORS.textMuted, minWidth: 0 }}>
              {r.title || r.command || ''}
            </span>
            <span className={`${TYPE.micro} flex-shrink-0`} style={{ color: COLORS.textMuted }}>
              {when(r.at)} · {mb(r.tree_mb ?? 0)} · {r.reason}
            </span>
            {resumeTarget(r.resume) && (
              <button
                onClick={() => {
                  const target = resumeTarget(r.resume)!
                  void reopenSession(target.sessionId, target.path).then(out => {
                    if (!out.ok) setNote({ ok: false, text: out.detail || 'Claude Code could not be started.' })
                  })
                }}
                className={TYPE.micro} style={quietStyle}
                title="Resume this conversation in the Claude Code panel"
              >
                open here
              </button>
            )}
            {r.resume && (
              <button onClick={() => void copy(r.resume!, 'resume command')} className={TYPE.micro} style={quietStyle}>
                copy resume
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}

const STATUS_COLOR: Record<string, string> = {
  busy: COLORS.tool_calling,
  waiting: COLORS.waiting_permission,
  idle: COLORS.textMuted,
}

function SessionRow({ session: s, share, busy, armed, onArm, onClose, onPin, onCopy, onShow }: {
  session: HarnessSession; share: number; busy: boolean; armed: boolean
  onArm: () => void; onClose: () => void; onPin: () => void; onCopy: () => void
  /** Set when the session is one of the tabs in the Claude Code panel. */
  onShow?: () => void
}) {
  const own = s.verdict === 'this session'
  const color = STATUS_COLOR[s.status] ?? COLORS.holoBase
  return (
    <div
      className="grid items-center gap-x-4 py-2"
      style={{
        gridTemplateColumns: 'minmax(0, 1.6fr) 92px minmax(120px, 1fr) auto',
        borderTop: `1px solid ${COLORS.panelSeparator}`,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div className={`${TYPE.body} truncate`} style={{ color: COLORS.textPrimary }} title={s.cwd}>
          {s.project || s.name}
          {s.pinned && <span className={TYPE.micro} style={{ color: COLORS.holoBase }}> · pinned</span>}
        </div>
        <div className={`${TYPE.small} truncate`} style={{ color: COLORS.textMuted }} title={s.title}>
          {s.title || s.cwd}
        </div>
      </div>
      <div className={TYPE.small}>
        <span style={{ color }}>● {s.status}</span>
        <div className={TYPE.micro} style={{ color: COLORS.textMuted }}>{ago(s.status_age)}</div>
      </div>
      <div>
        <div className="h-1.5 rounded overflow-hidden" style={{ background: COLORS.holoBg10 }}>
          <div style={{ width: `${Math.max(2, 100 * share)}%`, height: '100%', background: s.reap ? COLORS.waiting_permission : COLORS.holoBase }} />
        </div>
        <div className={`${TYPE.micro} mt-1`} style={{ color: COLORS.textMuted }}>
          {mb(s.tree_mb)} · {s.children} helper{s.children === 1 ? '' : 's'} · {s.verdict}
        </div>
      </div>
      <div className="flex gap-1.5 justify-end">
        {onShow && (
          <button onClick={onShow} className={TYPE.micro} style={{ ...quietStyle, color: COLORS.holoBright }}
                  title="This session is open in the Claude Code panel: go to it">
            show
          </button>
        )}
        <button onClick={onCopy} className={TYPE.micro} style={quietStyle} title="copy the command that resumes it">
          copy resume
        </button>
        <button onClick={onPin} disabled={busy} aria-pressed={s.pinned} className={TYPE.micro} style={quietStyle}
                title="a pinned session is never closed for being idle">
          {s.pinned ? 'unpin' : 'pin'}
        </button>
        <button
          onClick={armed ? onClose : onArm}
          disabled={busy || own}
          className={TYPE.micro}
          style={{ ...dangerStyle(armed), opacity: own ? 0.4 : 1, cursor: own ? 'default' : 'pointer' }}
          title={own ? 'this is the session the UI is running from' : 'ends the process; the conversation stays resumable'}
        >
          {armed ? 'confirm close' : 'close'}
        </button>
      </div>
    </div>
  )
}

const quietStyle: React.CSSProperties = {
  background: 'transparent', color: COLORS.textDim, cursor: 'pointer',
  border: `1px solid ${COLORS.holoBg10}`, borderRadius: 4, padding: '2px 8px', whiteSpace: 'nowrap',
}

function dangerStyle(armed: boolean): React.CSSProperties {
  return {
    background: armed ? 'rgba(255, 85, 102, 0.16)' : 'transparent',
    color: COLORS.error, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${armed ? COLORS.error : 'rgba(255, 85, 102, 0.35)'}`,
    borderRadius: 4, padding: '2px 8px',
  }
}

function mb(value: number): string {
  return value >= 1024 ? `${(value / 1024).toFixed(1)} GB` : `${Math.round(value)} MB`
}

function ago(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)}s`
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`
  if (seconds < 129600) return `${(seconds / 3600).toFixed(1)} h`
  return `${Math.round(seconds / 86400)} d`
}

function when(at: string): string {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString(undefined, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}
