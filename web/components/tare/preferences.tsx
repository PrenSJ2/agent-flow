'use client'

import { useState } from 'react'
import { COLORS } from '@/lib/colors'
import { HEADING, TYPE } from '@/lib/type'
import { harnessPost, type HarnessPreference } from '@/hooks/use-harness'

/**
 * Standing choices: what you decided once so you do not say it again.
 *
 * Each is attached to a prompt only when the prompt contains one of its
 * terms, and the terms are shown on the card, so why something was or was not
 * attached is always readable. Saved and forgotten here; nothing about this
 * needs a terminal.
 */
export function Preferences({ items, injections, needle, onChanged }: {
  items: HarnessPreference[]
  injections: number
  needle: string
  onChanged: () => void
}) {
  const [text, setText] = useState('')
  const [terms, setTerms] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [armed, setArmed] = useState<string | null>(null)

  const shown = needle
    ? items.filter(p => [p.n, p.s, ...p.w].some(part => part.toLowerCase().includes(needle)))
    : items

  const run = async (body: Record<string, unknown>, after?: () => void) => {
    setBusy(true)
    const out = await harnessPost('/api/preferences', body)
    setBusy(false)
    setArmed(null)
    setNote({ ok: out.ok, text: out.detail })
    if (out.ok) { after?.(); onChanged() }
  }
  const ready = text.trim() !== '' && terms.trim() !== '' && !busy

  return (
    <section className="font-mono">
      <h2 className={`${HEADING} mb-1`} style={{ color: COLORS.textPrimary }}>Your standing choices</h2>
      <div className={`${TYPE.micro} mb-3`} style={{ color: COLORS.textMuted }}>
        Attached to a prompt when it mentions one of the choice&apos;s terms, in any project.
        {' '}Attached {injections} time{injections === 1 ? '' : 's'} so far.
      </div>

      <form
        className="flex flex-wrap items-end gap-2 mb-3"
        onSubmit={e => {
          e.preventDefault()
          if (ready) void run({ text: text.trim(), when: terms }, () => { setText(''); setTerms('') })
        }}
      >
        <Field label="The choice" grow>
          <input value={text} onChange={e => setText(e.target.value)} placeholder="Websites are built with SST and deployed to AWS" style={inputStyle} />
        </Field>
        <Field label="When a prompt mentions (comma separated)">
          <input value={terms} onChange={e => setTerms(e.target.value)} placeholder="website, landing page" style={{ ...inputStyle, width: 300 }} />
        </Field>
        <button
          type="submit"
          disabled={!ready}
          className={`${TYPE.small} px-3 rounded`}
          style={{
            height: 30, background: COLORS.playBtnBg, border: `1px solid ${COLORS.playBtnBorder}`,
            color: COLORS.holoBright, cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.5,
          }}
        >
          save
        </button>
      </form>

      {note && (
        <div role="status" className={`${TYPE.small} mb-3`} style={{ color: note.ok ? COLORS.complete : COLORS.error }}>
          {note.text}
        </div>
      )}

      {shown.length === 0 ? (
        <div className={TYPE.small} style={{ color: COLORS.textMuted }}>
          {needle ? 'No saved choice matches the search.' : 'Nothing saved yet. Save the first one above.'}
        </div>
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>
          {shown.map(p => (
            <div key={p.n} className="p-2.5 rounded flex flex-col gap-1.5" style={{
              border: `1px solid ${COLORS.holoBg10}`, borderLeft: `2px solid ${COLORS.complete}`,
              opacity: p.sup ? 0.6 : 1,
            }}>
              <div className={`${TYPE.body} font-sans`} style={{ color: COLORS.textPrimary }}>{p.s}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>when a prompt mentions</span>
                {p.w.map(term => (
                  <span key={term} className={`${TYPE.micro} px-1.5 py-0.5 rounded`}
                        style={{ border: `1px solid ${COLORS.holoBorder12}`, color: COLORS.textDim }}>
                    {term}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className={`${TYPE.micro} flex-1`} style={{ color: COLORS.textMuted }}>
                  {p.used === 0 ? 'not attached yet' : `attached ${p.used} time${p.used === 1 ? '' : 's'}`}
                  {p.sc !== 'universal' && ` · ${p.sc}${p.p.length ? `: ${p.p.join(', ')}` : ''}`}
                  {p.sup && ` · superseded by ${p.sup}`}
                </span>
                <button
                  onClick={() => armed === p.n ? void run({ forget: p.n }) : setArmed(p.n)}
                  disabled={busy}
                  className={TYPE.micro}
                  style={{
                    background: armed === p.n ? 'rgba(255, 85, 102, 0.16)' : 'transparent',
                    border: `1px solid ${armed === p.n ? COLORS.error : COLORS.holoBg10}`,
                    color: armed === p.n ? COLORS.error : COLORS.textMuted,
                    borderRadius: 4, padding: '2px 8px', cursor: 'pointer',
                  }}
                >
                  {armed === p.n ? 'confirm forget' : 'forget'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const inputStyle: React.CSSProperties = {
  height: 30, width: '100%', padding: '0 8px', borderRadius: 4,
  background: COLORS.holoBg05, color: COLORS.textPrimary,
  border: `1px solid ${COLORS.holoBorder12}`, fontFamily: 'inherit', fontSize: 14,
}

function Field({ label, grow, children }: { label: string; grow?: boolean; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1" style={grow ? { flex: '1 1 320px', minWidth: 0 } : undefined}>
      <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>{label}</span>
      {children}
    </label>
  )
}
