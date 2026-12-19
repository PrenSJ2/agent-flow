'use client'

import { useEffect, useMemo, useState } from 'react'
import { IOS, ageShort, statusLine } from '@/lib/ios'
import {
  YOUR_CALL, ageOf, byState, conversation, displayTitle, lastWords, questionTail, reply, useSessions,
  type V1Session,
} from '@/lib/sessions-v1'
import { split } from '@/lib/orchestrators'
import { useMasters } from '@/lib/orchestrators-store'
import { MasterRow } from './master-card'
import { Empty, List, Section, useNow } from './now-parts'
import { Prose } from './prose'

// session-page reads these from here.
export { Chevron, useNow } from './now-parts'

/**
 * Now: what needs you, and every project's master orchestrator. The iPhone
 * app's first screen, laid out for a window: the waiting sessions as cards
 * you can answer from, then one orchestrator per project with the sessions
 * working under it.
 *
 * The cards are sub-orchestrators: a session working on one piece of a
 * project, which stops to ask you. Above them in the hierarchy, and always
 * there whether or not anything is running, is the project's master.
 */
export function NowPage({ onOpen, onOpenProject, onMap }: {
  onOpen: (id: string) => void; onOpenProject: (name: string) => void; onMap: () => void
}) {
  const { sessions, reachable, at, busy } = useSessions()
  const { waiting, working, idle } = byState(sessions)
  const { masters } = useMasters()
  const [showAll, setShowAll] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const now = useNow(30_000)
  const { shown, rest } = useMemo(() => split(masters, now), [masters, now])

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

        {masters.length > 0 && (
          <Section
            title="Projects"
            count={shown.length}
            action={rest.length > 0 && (
              <button className="ios-link" onClick={() => setShowAll(v => !v)}>
                {showAll ? 'Hide the rest' : `All ${masters.length} projects`}
              </button>
            )}
          >
            <List>
              {(showAll ? [...shown, ...rest] : shown).map(m => (
                <MasterRow key={m.project.id} master={m} now={now} onOpen={() => onOpenProject(m.project.name)} />
              ))}
            </List>
          </Section>
        )}
      </div>
    </div>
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
