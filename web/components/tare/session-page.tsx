'use client'

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { IOS, ageShort } from '@/lib/ios'
import {
  CARRY_ON, YOUR_CALL, ageOf, conversation, displayTitle, reply, useSessions, type Turn,
} from '@/lib/sessions-v1'
import { reopenSession, resumeTarget, termStore } from '@/lib/term/store'
import { Prose } from './prose'
import { AttachButton, AttachTray, useAttachments } from './attach'
import { Chevron, useNow } from './now-page'

/**
 * One session, as the iPhone shows it: what was said, tool runs folded, and
 * a way to answer. The terminal is a click away for anything more.
 */
export function SessionPage({ id, onBack, backLabel = 'Now' }: { id: string; onBack: () => void; backLabel?: string }) {
  const { sessions, at, busy } = useSessions()
  const session = sessions.find(s => s.id === id) ?? null
  const terms = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)
  const [turns, setTurns] = useState<Turn[] | null>(null)
  const [draft, setDraft] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const now = useNow(30_000)
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const attach = useAttachments()

  const working = session?.state === 'working'
  useEffect(() => {
    let live = true
    const load = () => void conversation(id).then(t => { if (live && t) setTurns(t) })
    load()
    const timer = window.setInterval(load, working ? 2500 : 8000)
    return () => { live = false; window.clearInterval(timer) }
  }, [id, working])

  // Stays at the bottom while you are there, as a chat does.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [turns])

  useEffect(() => { input.current?.focus() }, [id])
  useEffect(() => {
    const back = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.activeElement?.tagName !== 'TEXTAREA') onBack()
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [onBack])

  const held = session?.terminal_id ? terms.terms.find(t => t.id === session.terminal_id && t.alive) : undefined
  const resume = resumeTarget(session?.resume_command)
  const waiting = session?.state === 'waiting'
  const replyable = session?.replyable ?? false
  const sending = !!busy[id]

  const send = async (text: string, withFiles = true) => {
    if (attach.adding > 0) return
    const sent = withFiles ? attach.files.map(f => f.id) : []
    const out = await reply(id, text, sent)
    if (out.ok) {
      // The quick answers ("Your call") leave a half-written message alone.
      if (withFiles) { setDraft(''); attach.clear(sent) }
      setNote(null); pinned.current = true
    } else if (out.detail) setNote(out.detail)
  }
  const sendable = (!!draft.trim() || attach.files.length > 0) && attach.adding === 0 && !sending
  const openTerminal = async () => {
    if (held) { termStore.activate(held.id); return }
    if (resume && !session?.terminal_id && session?.state !== 'working' && session?.state !== 'waiting') {
      const out = await reopenSession(resume.sessionId, resume.path)
      if (!out.ok) setNote(out.detail)
    }
  }
  // Resuming a session that is still running elsewhere would fork it, so the
  // terminal is offered only where tare holds it or nothing does.
  const canOpen = !!held || (!!resume && session?.state === 'idle' && !session.terminal_id)

  return (
    // A file dropped anywhere on the page is attached, not opened in its place.
    <div className="tare-chrome h-full flex flex-col" style={{ background: IOS.ground, color: IOS.text }}
      {...(replyable ? attach.drop : {})}>
      <div className="flex items-center gap-3 flex-shrink-0" style={{ padding: '14px 24px 12px', borderBottom: `1px solid ${IOS.separator}` }}>
        <button className="ios-link flex items-center gap-1" onClick={onBack} title={`Back to ${backLabel} (Esc)`}>
          <Chevron left /> {backLabel}
        </button>
        <div className="flex-1 min-w-0 text-center">
          <div className="truncate" style={{ fontSize: 14, fontWeight: 600 }}>{session?.project ?? 'Session'}</div>
          <div className="truncate" style={{ fontSize: 12, color: IOS.secondaryText }}>
            {session ? [
              displayTitle(session) !== session.project ? displayTitle(session) : '',
              session.state === 'waiting' ? `needs you · ${ageShort(ageOf(session, at, now))}`
                : session.state === 'working' ? 'working' : 'idle',
              session.autonomy && session.autonomy !== 'normal' ? `autonomy ${session.autonomy}` : '',
            ].filter(Boolean).join(' · ') : 'gone from tare'}
          </div>
        </div>
        {canOpen ? (
          <button className="ios-button ios-secondary" style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}
            onClick={() => void openTerminal()} title="Show it in Claude Code">
            Terminal
          </button>
        ) : <span style={{ width: 70 }} />}
      </div>

      <div
        ref={scroller}
        className="flex-1 min-h-0 overflow-y-auto"
        onScroll={e => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        <div className="mx-auto flex flex-col" style={{ maxWidth: 760, padding: '20px 28px 28px', gap: 18 }}>
          {turns === null && <div style={{ color: IOS.secondaryText, fontSize: 13 }}>Reading the conversation…</div>}
          {turns !== null && turns.length === 0 && (
            <div style={{ color: IOS.secondaryText, fontSize: 13 }}>Nothing said yet.</div>
          )}
          {turns && fold(turns).map((item, i, all) => (
            item.kind === 'tools'
              ? <ToolRun key={item.key} turns={item.turns} />
              : <Said key={item.key} turn={item.turn} last={waiting && i === all.length - 1} />
          ))}
          {working && (
            <div className="flex items-center gap-2" style={{ color: IOS.secondaryText, fontSize: 13 }}>
              <span className="tare-pulse" style={{ width: 7, height: 7, borderRadius: 4, background: IOS.accent }} />
              Working…
            </div>
          )}
        </div>
      </div>

      <div className="flex-shrink-0" style={{ borderTop: `1px solid ${IOS.separator}`, background: IOS.ground }}>
        <div className="mx-auto flex flex-col gap-2" style={{ maxWidth: 760, padding: '12px 28px 14px' }}>
          {note && <div role="status" style={{ fontSize: 12.5, color: IOS.destructive }}>{note}</div>}
          {replyable ? (
            <>
              {waiting && (
                <div className="flex gap-2">
                  <button className="ios-button ios-primary flex-1" disabled={sending} onClick={() => void send(YOUR_CALL, false)}
                    title="Tell it to go with what it recommends">Your call</button>
                  <button className="ios-button ios-secondary flex-1" disabled={sending} onClick={() => void send(CARRY_ON, false)}
                    title="Tell it to continue">Continue</button>
                </div>
              )}
              <AttachTray attach={attach} />
              <div
                className="ios-field flex items-end gap-2"
                style={{ background: IOS.surface, borderRadius: 20, padding: '6px 6px 6px 8px' }}
              >
                <AttachButton attach={attach} />
                <textarea
                  ref={input}
                  value={draft}
                  rows={1}
                  onChange={e => setDraft(e.target.value)}
                  onPaste={attach.onPaste}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      if (sendable) void send(draft)
                    }
                    if (e.key === 'Escape') { e.currentTarget.blur() }
                  }}
                  placeholder={working ? 'Add something while it works' : 'Reply'}
                  className="flex-1 bg-transparent outline-none resize-none"
                  style={{ color: IOS.text, fontSize: 14, lineHeight: '20px', padding: '5px 0', maxHeight: 140, border: 'none',
                    fieldSizing: 'content' } as React.CSSProperties}
                />
                <button
                  className="ios-send"
                  disabled={!sendable}
                  onClick={() => void send(draft)}
                  aria-label="Send"
                  title="Send (Return)"
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
                  </svg>
                </button>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 12.5, color: IOS.secondaryText, textAlign: 'center', padding: '4px 0' }}>
              {session?.terminal_id ? 'Answer it in its terminal.'
                : 'This session runs in a terminal tare did not open, so it is answered there.'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

type Item = { kind: 'said'; key: string; turn: Turn } | { kind: 'tools'; key: string; turns: Turn[] }

/** Runs of tool calls become one foldable line. */
function fold(turns: Turn[]): Item[] {
  const out: Item[] = []
  for (const turn of turns) {
    if (turn.role === 'developer' || turn.role === 'system') continue
    const prev = out[out.length - 1]
    if (turn.role === 'tool') {
      if (prev?.kind === 'tools') prev.turns.push(turn)
      else out.push({ kind: 'tools', key: `t${turn.index}`, turns: [turn] })
    } else if (turn.text.trim()) {
      out.push({ kind: 'said', key: `s${turn.index}`, turn })
    }
  }
  return out
}

function Said({ turn, last }: { turn: Turn; last: boolean }) {
  if (turn.role === 'user') {
    return (
      <div className="flex justify-end">
        <div style={{ maxWidth: '78%', background: IOS.surfaceSecondary, borderRadius: 16, padding: '9px 13px' }}>
          <Prose text={turn.text} size={13.5} />
        </div>
      </div>
    )
  }
  return (
    <div style={last ? { borderLeft: `2px solid ${IOS.needsYou}`, paddingLeft: 12 } : undefined}>
      <Prose text={turn.text} size={14} />
    </div>
  )
}

function ToolRun({ turns }: { turns: Turn[] }) {
  const [open, setOpen] = useState(false)
  const names = [...new Set(turns.map(t => /^(\w+)/.exec(t.text)?.[1] ?? 'tool'))]
  return (
    <div>
      <button className="ios-link flex items-center gap-1.5" onClick={() => setOpen(v => !v)}
        style={{ fontSize: 12.5, color: IOS.secondaryText }}>
        <span style={{ display: 'inline-flex', transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .15s' }}>
          <Chevron />
        </span>
        {turns.length === 1 ? 'Ran 1 tool' : `Ran ${turns.length} tools`}
        <span style={{ color: IOS.tertiaryText }}>· {names.slice(0, 4).join(', ')}{names.length > 4 ? '…' : ''}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-1.5" style={{ marginTop: 8 }}>
          {turns.map(t => (
            <pre key={t.index} className="font-mono" style={{
              margin: 0, padding: '7px 10px', borderRadius: 8, background: IOS.surface, color: IOS.secondaryText,
              fontSize: 11.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 160, overflow: 'auto',
            }}>{t.text}</pre>
          ))}
        </div>
      )}
    </div>
  )
}
