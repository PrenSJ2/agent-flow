'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { IOS, ageShort, statusLine } from '@/lib/ios'
import {
  YOUR_CALL, ageOf, byState, conversation, displayTitle, lastWords, questionTail, reply, useSessions,
  type V1Session,
} from '@/lib/sessions-v1'
import { Prose } from './prose'

/**
 * Now: what needs you, what is working, and how much is idle. The iPhone
 * app's first screen, laid out for a window: the waiting sessions as cards
 * you can answer from, the working ones as a list.
 */
export function NowPage({ onOpen, onMap }: { onOpen: (id: string) => void; onMap: () => void }) {
  const { sessions, reachable, at, busy } = useSessions()
  const { waiting, working, idle } = byState(sessions)
  const [showIdle, setShowIdle] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const now = useNow(30_000)

  return (
    <div className="tare-chrome h-full overflow-y-auto" style={{ background: IOS.ground, color: IOS.text }}>
      <div className="mx-auto flex flex-col" style={{ maxWidth: 1080, padding: '26px 32px 40px' }}>
        <header className="flex items-end gap-4">
          <div className="flex-1 min-w-0">
            <h2 className="m-0" style={{ fontSize: 28, fontWeight: 700, letterSpacing: -0.4 }}>Now</h2>
            <div style={{ fontSize: 14, color: IOS.secondaryText, marginTop: 2 }}>
              {reachable === false ? 'tare is not answering' : reachable === null ? 'Reading…'
                : statusLine(waiting.length, working.length, idle.length)}
            </div>
          </div>
          <button className="ios-button ios-secondary" style={{ height: 30, padding: '0 14px' }} onClick={onMap}>
            Open the map
          </button>
        </header>

        {note && (
          <div role="status" style={{ marginTop: 16, fontSize: 13, color: IOS.destructive }}>{note}</div>
        )}

        {reachable && sessions.length === 0 && (
          <Empty>Nothing is running. Ask tare something below and it will pick the project.</Empty>
        )}

        {waiting.length > 0 && (
          <Section title="Needs you" count={waiting.length}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 14 }}>
              {waiting.map(s => (
                <NeedsYouCard
                  key={s.id}
                  session={s}
                  age={ageOf(s, at, now)}
                  busy={!!busy[s.id]}
                  onOpen={() => onOpen(s.id)}
                  onYourCall={async () => {
                    const out = await reply(s.id, YOUR_CALL)
                    setNote(out.ok ? null : `Couldn't answer ${s.project}: ${out.detail}`)
                  }}
                />
              ))}
            </div>
          </Section>
        )}

        {working.length > 0 && (
          <Section title="Working" count={working.length}>
            <List>
              {working.map(s => (
                <Row key={s.id} session={s} age={ageOf(s, at, now)} dot={IOS.accent} pulse onClick={() => onOpen(s.id)} />
              ))}
            </List>
          </Section>
        )}

        {idle.length > 0 && (
          <Section
            title="Idle"
            count={idle.length}
            action={
              <button className="ios-link" onClick={() => setShowIdle(v => !v)}>
                {showIdle ? 'Hide' : 'Show'}
              </button>
            }
          >
            {showIdle && (
              <List>
                {idle.map(s => (
                  <Row key={s.id} session={s} age={ageOf(s, at, now)} onClick={() => onOpen(s.id)} />
                ))}
              </List>
            )}
          </Section>
        )}
      </div>
    </div>
  )
}

/** Re-render every so often, so ages keep counting between reads. */
export function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(t)
  }, [every])
  return now
}

function Section({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section style={{ marginTop: 30 }}>
      <div className="flex items-baseline gap-2" style={{ marginBottom: 12 }}>
        <h3 className="m-0" style={{ fontSize: 17, fontWeight: 600 }}>{title}</h3>
        <span style={{ fontSize: 14, color: IOS.tertiaryText }}>{count}</span>
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div style={{
      marginTop: 30, padding: '28px 24px', borderRadius: 18, background: IOS.surface,
      color: IOS.secondaryText, fontSize: 14, textAlign: 'center',
    }}>{children}</div>
  )
}

function List({ children }: { children: ReactNode }) {
  return <div className="ios-list" style={{ background: IOS.surface, borderRadius: 14, overflow: 'hidden' }}>{children}</div>
}

function Row({ session, age, dot, pulse, onClick }: {
  session: V1Session; age: number | null; dot?: string; pulse?: boolean; onClick: () => void
}) {
  const title = displayTitle(session)
  return (
    <button className="ios-row flex items-center gap-3 w-full text-left" onClick={onClick}
      style={{ padding: '11px 16px', minHeight: 52 }}>
      <span
        className={pulse ? 'tare-pulse' : undefined}
        style={{ width: 8, height: 8, borderRadius: 4, flexShrink: 0, background: dot ?? 'transparent', border: dot ? 'none' : `1.5px solid ${IOS.quiet}` }}
      />
      <span className="flex-1 min-w-0">
        <span className="block truncate" style={{ fontSize: 14, color: IOS.text }}>{session.project}</span>
        {title !== session.project && (
          <span className="block truncate" style={{ fontSize: 12.5, color: IOS.secondaryText, marginTop: 1 }}>{title}</span>
        )}
      </span>
      {session.autonomy && session.autonomy !== 'normal' && (
        <span style={{ fontSize: 11.5, color: IOS.tertiaryText }}>autonomy {session.autonomy}</span>
      )}
      <span style={{ fontSize: 12.5, color: IOS.secondaryText, minWidth: 28, textAlign: 'right' }}>{ageShort(age)}</span>
      <Chevron />
    </button>
  )
}

export function Chevron({ left }: { left?: boolean }) {
  return (
    <svg viewBox="0 0 8 14" width="7" height="12" fill="none" stroke={IOS.tertiaryText} strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, transform: left ? 'scaleX(-1)' : undefined }}>
      <path d="m1.5 1.5 5 5.5-5 5.5" />
    </svg>
  )
}

/** A session that waits on you: what it said, and two ways to answer. */
function NeedsYouCard({ session, age, busy, onOpen, onYourCall }: {
  session: V1Session; age: number | null; busy: boolean; onOpen: () => void; onYourCall: () => void
}) {
  const [words, setWords] = useState<string | null>(null)
  const tail = questionTail(session.question)
  // When its question says nothing by itself, the card shows the last thing it said.
  useEffect(() => {
    if (tail) return
    let live = true
    void conversation(session.id).then(turns => { if (live && turns) setWords(lastWords(turns)) })
    return () => { live = false }
  }, [session.id, tail])
  const text = tail ?? (words ? questionTail(words) : null) ?? 'Finished its turn. Open it to see.'
  const title = displayTitle(session)

  return (
    <article
      className="ios-card flex flex-col"
      onClick={onOpen}
      style={{ background: IOS.surface, borderRadius: 18, padding: 18, cursor: 'default', minHeight: 200 }}
    >
      <div className="flex items-center gap-2" style={{ fontSize: 13.5 }}>
        <span style={{ width: 8, height: 8, borderRadius: 4, background: IOS.needsYou, flexShrink: 0 }} />
        <span style={{ fontWeight: 600 }}>{session.project}</span>
        {title !== session.project && (
          <span className="truncate flex-1 min-w-0" style={{ color: IOS.secondaryText }}>{title}</span>
        )}
        {title === session.project && <span className="flex-1" />}
        <span style={{ color: IOS.secondaryText }}>{ageShort(age)}</span>
      </div>
      <div className="ios-fade flex-1" style={{ marginTop: 10, maxHeight: 132, overflow: 'hidden', color: IOS.text }}>
        <Prose text={text} size={13.5} />
      </div>
      {session.why && (
        <div className="line-clamp-2" title={session.why} style={{ marginTop: 8, fontSize: 12, color: IOS.secondaryText }}>
          Handed back: {session.why}
        </div>
      )}
      <div className="flex gap-2" style={{ marginTop: 14 }} onClick={e => e.stopPropagation()}>
        {session.replyable ? (
          <>
            <button className="ios-button ios-primary flex-1" disabled={busy} onClick={onYourCall}
              title="Tell it to go with what it recommends">
              {busy ? 'Sending…' : 'Your call'}
            </button>
            <button className="ios-button ios-secondary flex-1" onClick={onOpen}>Reply</button>
          </>
        ) : (
          <button className="ios-button ios-secondary flex-1" onClick={onOpen}>Open</button>
        )}
      </div>
    </article>
  )
}
