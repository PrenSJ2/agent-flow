'use client'

import { useEffect, useId, useState, type FormEvent } from 'react'
import { IOS } from '@/lib/ios'
import { ageOf, type V1Session } from '@/lib/sessions-v1'
import { rollup } from '@/lib/orchestrators'
import { reachMaster, useAgenda, useMasters } from '@/lib/orchestrators-store'
import { Chevron, List, Row, Section, useNow } from './now-parts'
import { AttachButton, AttachTray, useAttachments } from './attach'

const AGENDA_SHOWN = 8

/**
 * One project, as its master orchestrator: what is going on in it, a box to
 * tell the orchestrator something, what is left on its agenda, and the
 * workers it has started. The orchestrator's own terminal is the button in
 * the top right: it opens it, starting it (or picking its conversation back
 * up) when it is not running.
 */
export function ProjectPage({ name, onBack, onOpenSession }: {
  name: string; onBack: () => void; onOpenSession: (id: string) => void
}) {
  const { masters, at } = useMasters()
  const master = masters.find(m => m.project.name === name) ?? null
  const now = useNow(30_000)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null)
  const agenda = useAgenda(master?.project.id ?? '', !!master)
  const fieldId = useId()
  const attach = useAttachments()

  useEffect(() => {
    const back = (e: KeyboardEvent) => {
      const typing = ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName ?? '')
      if (e.key === 'Escape' && !typing) onBack()
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [onBack])

  const say = async (prompt?: string) => {
    if (sending) return
    setSending(true)
    setNote(null)
    // What it is told: the words, then where the files are (a browser never
    // has a file's path, so tare saved each one and says where).
    const sent = attach.files.map(f => f.id)
    const told = prompt
      ? [prompt, attach.files.length ? `Attached (read these files):\n${attach.files.map(f => `- ${f.path}`).join('\n')}` : ''].filter(Boolean).join('\n\n')
      : undefined
    const out = await reachMaster(name, told)
    setSending(false)
    if (out.ok) {
      if (prompt) { setText(''); attach.clear(sent); setNote({ text: `Told ${name}'s orchestrator.`, failed: false }) }
    } else {
      setNote({ text: out.detail || `Couldn't reach ${name}'s orchestrator.`, failed: true })
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (attach.adding > 0) return
    // Files with nothing said: there is nothing to tell it to do with them.
    if (!text.trim() && attach.files.length > 0) {
      setNote({ text: `Say what ${name}'s orchestrator should do with the file${attach.files.length === 1 ? '' : 's'}.`, failed: true })
      return
    }
    const prompt = text.trim()
    if (prompt) void say(prompt)
  }

  const worker = (s: V1Session, dot?: string, pulse?: boolean) => (
    <Row key={s.id} session={s} age={ageOf(s, at, now)} dot={dot} pulse={pulse} inProject onClick={() => onOpenSession(s.id)} />
  )

  return (
    // A file dropped anywhere on the page is attached, not opened in its place.
    <div className="tare-chrome h-full flex flex-col" style={{ background: IOS.ground, color: IOS.text }} {...attach.drop}>
      <div className="flex items-center gap-3 flex-shrink-0" style={{ padding: '14px 24px 12px', borderBottom: `1px solid ${IOS.separator}` }}>
        <button className="ios-link flex items-center gap-1" onClick={onBack} title="Back to Now (Esc)">
          <Chevron left /> Now
        </button>
        <div className="flex-1 min-w-0 text-center">
          <div className="truncate" style={{ fontSize: 14, fontWeight: 600 }}>{name}</div>
          <div className="truncate" style={{ fontSize: 12, color: master && master.needsYou > 0 ? IOS.needsYou : IOS.secondaryText }}>
            {master ? rollup(master) : 'gone from tare'}
          </div>
        </div>
        <button
          className="ios-button ios-secondary"
          style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}
          disabled={sending}
          onClick={() => void say()}
          title={master?.term
            ? `Show ${name}'s orchestrator in Claude Code`
            : `Start ${name}'s orchestrator in Claude Code, or pick its conversation back up`}
        >
          {sending && !text ? 'Opening…' : 'Terminal'}
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto flex flex-col" style={{ maxWidth: 760, padding: '8px 28px 40px' }}>
          <div style={{ marginTop: 14 }}><AttachTray attach={attach} /></div>
          <form onSubmit={submit} className="flex items-center gap-2" style={{ marginTop: 8 }}>
            <label htmlFor={fieldId} className="sr-only">Tell {name}'s orchestrator</label>
            <AttachButton attach={attach} disabled={sending} />
            <input
              id={fieldId}
              value={text}
              onChange={e => setText(e.target.value)}
              onPaste={attach.onPaste}
              placeholder={`Tell ${name}'s orchestrator…`}
              disabled={sending}
              className="flex-1 min-w-0"
              style={{ height: 36, borderRadius: 10, border: 'none', outline: 'none', padding: '0 12px', fontSize: 13.5, background: IOS.surface, color: IOS.text }}
            />
            <button className="ios-button ios-primary" style={{ height: 36, padding: '0 16px' }}
              disabled={sending || attach.adding > 0 || !text.trim()} type="submit">
              {sending && text ? 'Sending…' : 'Send'}
            </button>
          </form>
          {note && (
            <div role="status" style={{ marginTop: 8, fontSize: 12.5, color: note.failed ? IOS.destructive : IOS.secondaryText }}>{note.text}</div>
          )}

          {master && master.waiting.length > 0 && (
            <Section title="Needs you" count={master.waiting.length}>
              <List>{master.waiting.map(s => worker(s, IOS.needsYou))}</List>
            </Section>
          )}
          {master && master.working.length > 0 && (
            <Section title="Working" count={master.working.length}>
              <List>{master.working.map(s => worker(s, IOS.accent, true))}</List>
            </Section>
          )}
          {master && master.idle.length > 0 && (
            <Section title="Idle" count={master.idle.length}>
              <List>{master.idle.map(s => worker(s))}</List>
            </Section>
          )}
          {master && master.workers.length === 0 && (
            <div style={{ marginTop: 30, fontSize: 13.5, color: IOS.secondaryText }}>
              No workers running. Tell the orchestrator what you want and it starts workers for the pieces that should run on their own.
            </div>
          )}

          {agenda && agenda.length > 0 && (
            <Section title="Agenda" count={agenda.length}>
              <ul className="m-0 p-0" style={{ listStyle: 'none' }}>
                {agenda.slice(0, AGENDA_SHOWN).map(item => (
                  <li key={item.id} className="truncate" title={item.task} style={{ fontSize: 13.5, padding: '4px 0' }}>
                    <span style={{ color: IOS.tertiaryText, marginRight: 8 }}>○</span>{item.task}
                  </li>
                ))}
              </ul>
              {agenda.length > AGENDA_SHOWN && (
                <div style={{ fontSize: 12.5, color: IOS.tertiaryText, marginTop: 2 }}>and {agenda.length - AGENDA_SHOWN} more</div>
              )}
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}
