'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { IOS } from '@/lib/ios'
import { termStore } from '@/lib/term/store'
import { byState, useSessions } from '@/lib/sessions-v1'

export type View = 'now' | 'agents' | 'sessions' | 'skills' | 'memory'

const VIEWS: { id: View; label: string; key: string; icon: ReactNode }[] = [
  {
    id: 'now', label: 'Now', key: '⌘1',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <circle cx="8" cy="8" r="6.2" /><path d="M8 4.6V8l2.4 1.6" />
      </svg>
    ),
  },
  {
    id: 'agents', label: 'Map', key: '⌘2',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <circle cx="8" cy="3.2" r="1.8" /><circle cx="3" cy="12.5" r="1.5" /><circle cx="8" cy="12.5" r="1.5" /><circle cx="13" cy="12.5" r="1.5" />
        <path d="M7.2 4.8 3.6 11M8 5v6M8.8 4.8l3.6 6.2" />
      </svg>
    ),
  },
  {
    id: 'sessions', label: 'Sessions', key: '⌘3',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" /><path d="m4.5 6.5 2 1.6-2 1.6M8.5 10h3" />
      </svg>
    ),
  },
  {
    id: 'skills', label: 'Skills', key: '⌘4',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M9 1.8 3.5 9h4L7 14.2 12.5 7h-4z" />
      </svg>
    ),
  },
  {
    id: 'memory', label: 'Memory', key: '⌘5',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <ellipse cx="8" cy="3.8" rx="5.2" ry="2" /><path d="M2.8 3.8v8.4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V3.8M2.8 8c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2" />
      </svg>
    ),
  },
]

/**
 * The source list down the left of the window, as Mac apps have: the views,
 * the sessions that need you (as the iPhone's Now lists them), then the
 * Claude Code terminals open here with what each is doing.
 *
 * `inset` leaves room at the top for the window's traffic lights, which the
 * Mac app draws over the page.
 */
export function Sidebar({ view, onView, inset, openSession, onOpenSession }: {
  view: View; onView: (v: View) => void; inset: boolean
  openSession: string | null; onOpenSession: (id: string) => void
}) {
  const { terms, active, open, busy, unseen } = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)
  const { sessions } = useSessions()
  const { waiting, working } = byState(sessions)

  return (
    <nav
      aria-label="tare"
      className="tare-chrome flex flex-col flex-shrink-0 select-none"
      style={{ width: 220, background: IOS.side, borderRight: `1px solid ${IOS.separator}`, color: IOS.text }}
    >
      <div data-tauri-drag-region style={{ height: inset ? 52 : 12, flexShrink: 0 }} />

      <div className="px-2.5 flex flex-col gap-[2px]">
        {VIEWS.map(item => {
          const selected = item.id === view && !(item.id === 'now' && openSession)
          const badge = item.id === 'now' ? waiting.length : 0
          return (
            <button
              key={item.id}
              onClick={() => onView(item.id)}
              aria-current={selected ? 'page' : undefined}
              title={`${item.label} (${item.key})`}
              className="tare-side-item ios-side flex items-center gap-2.5 px-2.5 rounded-lg text-left"
              data-selected={selected || undefined}
              style={{ height: 30, color: selected ? IOS.text : '#C4C9D4' }}
            >
              <span style={{ color: selected ? IOS.accent : IOS.secondaryText, display: 'flex' }}>{item.icon}</span>
              <span className="flex-1 text-[13px]">{item.label}</span>
              {badge > 0 && (
                <span className="text-[11px] font-semibold" style={{
                  minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', display: 'flex', alignItems: 'center',
                  justifyContent: 'center', background: IOS.needsYou, color: '#2A1D00',
                }}>{badge}</span>
              )}
              {item.id === 'now' && badge === 0 && working.length > 0 && (
                <span className="text-[11.5px]" style={{ color: IOS.secondaryText }}>{working.length}</span>
              )}
            </button>
          )
        })}
      </div>

      <div className="overflow-y-auto min-h-0 flex-1 pb-3">
        {waiting.length > 0 && (
          <>
            <SideHeading>Needs you</SideHeading>
            <div className="px-2.5 flex flex-col gap-[2px]">
              {waiting.map(s => {
                const selected = view === 'now' && openSession === s.id
                return (
                  <button
                    key={s.id}
                    onClick={() => onOpenSession(s.id)}
                    className="tare-side-item ios-side flex items-center gap-2 px-2.5 rounded-lg text-left"
                    data-selected={selected || undefined}
                    title={s.title || s.project}
                    style={{ height: 28, color: selected ? IOS.text : '#C4C9D4' }}
                  >
                    <span style={{ width: 7, height: 7, borderRadius: 4, background: IOS.needsYou, flexShrink: 0, marginLeft: 3, marginRight: 3 }} />
                    <span className="flex-1 truncate text-[12.5px]">{s.title || s.project}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}

        {terms.length > 0 && (
          <>
            <SideHeading>Claude Code</SideHeading>
            <div className="px-2.5 flex flex-col gap-[2px]">
              {terms.map(term => {
                const selected = open && term.id === active
                const state = !term.alive ? 'ended' : busy[term.id] ? 'working' : unseen[term.id] ? 'ready' : 'idle'
                const dot = { ended: IOS.quiet, working: IOS.accent, ready: IOS.needsYou, idle: 'transparent' }[state]
                return (
                  <button
                    key={term.id}
                    onClick={() => (selected ? termStore.setOpen(false) : termStore.activate(term.id))}
                    className="tare-side-item ios-side flex items-center gap-2 px-2.5 rounded-lg text-left"
                    data-selected={selected || undefined}
                    title={`${term.title || term.cwd} — ${state}`}
                    style={{ height: 28, color: term.alive ? '#C4C9D4' : IOS.tertiaryText }}
                  >
                    <span
                      className={state === 'working' ? 'tare-pulse' : undefined}
                      style={{
                        width: 7, height: 7, borderRadius: 4, background: dot, flexShrink: 0, marginLeft: 3, marginRight: 3,
                        border: state === 'idle' ? `1.5px solid ${IOS.quiet}` : 'none',
                      }}
                    />
                    <span className="flex-1 truncate text-[12.5px]">{term.title || term.cwd.split('/').pop()}</span>
                    {state === 'ready' && <span className="text-[11px]" style={{ color: IOS.needsYou }}>ready</span>}
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    </nav>
  )
}

function SideHeading({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 pt-5 pb-1.5 text-[11px] font-semibold" style={{ color: IOS.tertiaryText }}>
      {children}
    </div>
  )
}
