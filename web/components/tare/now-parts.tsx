'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { IOS, ageShort } from '@/lib/ios'
import { displayTitle, type V1Session } from '@/lib/sessions-v1'

/** The pieces Now and the project cards share. */

/** Re-render every so often, so ages keep counting between reads. */
export function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(t)
  }, [every])
  return now
}

export function Section({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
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

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div style={{
      marginTop: 30, padding: '28px 24px', borderRadius: 18, background: IOS.surface,
      color: IOS.secondaryText, fontSize: 14, textAlign: 'center',
    }}>{children}</div>
  )
}

export function List({ children }: { children: ReactNode }) {
  return <div className="ios-list" style={{ background: IOS.surface, borderRadius: 14, overflow: 'hidden' }}>{children}</div>
}

export function Row({ session, age, dot, pulse, onClick, inProject }: {
  session: V1Session; age: number | null; dot?: string; pulse?: boolean; onClick: () => void
  /** Shown under its project's card: the title leads, the project is not said again. */
  inProject?: boolean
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
        <span className="block truncate" style={{ fontSize: 14, color: IOS.text }}>{inProject ? title : session.project}</span>
        {!inProject && title !== session.project && (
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

