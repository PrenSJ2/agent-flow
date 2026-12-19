'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { COLORS } from '@/lib/colors'
import { termStore } from '@/lib/term/store'

export type View = 'agents' | 'sessions' | 'skills' | 'memory'

const VIEWS: { id: View; label: string; key: string; icon: ReactNode }[] = [
  {
    id: 'agents', label: 'Agents', key: '⌘1',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <circle cx="8" cy="3.2" r="1.8" /><circle cx="3" cy="12.5" r="1.5" /><circle cx="8" cy="12.5" r="1.5" /><circle cx="13" cy="12.5" r="1.5" />
        <path d="M7.2 4.8 3.6 11M8 5v6M8.8 4.8l3.6 6.2" />
      </svg>
    ),
  },
  {
    id: 'sessions', label: 'Sessions', key: '⌘2',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" /><path d="m4.5 6.5 2 1.6-2 1.6M8.5 10h3" />
      </svg>
    ),
  },
  {
    id: 'skills', label: 'Skills', key: '⌘3',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M9 1.8 3.5 9h4L7 14.2 12.5 7h-4z" />
      </svg>
    ),
  },
  {
    id: 'memory', label: 'Memory', key: '⌘4',
    icon: (
      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <ellipse cx="8" cy="3.8" rx="5.2" ry="2" /><path d="M2.8 3.8v8.4c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2V3.8M2.8 8c0 1.1 2.3 2 5.2 2s5.2-.9 5.2-2" />
      </svg>
    ),
  },
]

/**
 * The source list down the left of the window, as Mac apps have: the four
 * views, then the Claude Code sessions open here with what each is doing.
 *
 * `inset` leaves room at the top for the window's traffic lights, which the
 * Mac app draws over the page.
 */
export function Sidebar({ view, onView, inset }: { view: View; onView: (v: View) => void; inset: boolean }) {
  const { terms, active, open, busy, unseen } = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)

  return (
    <nav
      aria-label="tare"
      className="tare-chrome flex flex-col flex-shrink-0 select-none"
      style={{ width: 216, background: COLORS.sidebarBg, borderRight: `1px solid ${COLORS.holoBorder08}` }}
    >
      <div data-tauri-drag-region style={{ height: inset ? 52 : 12, flexShrink: 0 }} />

      <div className="px-2 flex flex-col gap-[2px]">
        {VIEWS.map(item => {
          const selected = item.id === view
          return (
            <button
              key={item.id}
              onClick={() => onView(item.id)}
              aria-current={selected ? 'page' : undefined}
              title={`${item.label} (${item.key})`}
              className="tare-side-item flex items-center gap-2 px-2 rounded-md text-left"
              data-selected={selected || undefined}
              style={{ height: 28, color: selected ? COLORS.textPrimary : COLORS.textDim }}
            >
              <span style={{ color: selected ? COLORS.holoBright : COLORS.textMuted, display: 'flex' }}>{item.icon}</span>
              <span className="flex-1 text-[13px]">{item.label}</span>
            </button>
          )
        })}
      </div>

      {terms.length > 0 && (
        <>
          <div className="px-4 pt-5 pb-1 text-[11px] font-semibold" style={{ color: COLORS.textFaintest }}>
            Claude Code
          </div>
          <div className="px-2 flex flex-col gap-[2px] overflow-y-auto min-h-0 flex-1">
            {terms.map(term => {
              const selected = open && term.id === active
              const state = !term.alive ? 'ended' : busy[term.id] ? 'working' : unseen[term.id] ? 'ready' : 'idle'
              const dot = { ended: COLORS.paused, working: COLORS.tool_calling, ready: COLORS.complete, idle: COLORS.textFaintest }[state]
              return (
                <button
                  key={term.id}
                  onClick={() => (selected ? termStore.setOpen(false) : termStore.activate(term.id))}
                  className="tare-side-item flex items-center gap-2 px-2 rounded-md text-left"
                  data-selected={selected || undefined}
                  title={`${term.title || term.cwd} — ${state}`}
                  style={{ height: 26, color: term.alive ? COLORS.textDim : COLORS.textFaintest }}
                >
                  <span
                    className={state === 'working' ? 'tare-pulse' : undefined}
                    style={{ width: 7, height: 7, borderRadius: 4, background: dot, flexShrink: 0, marginLeft: 4, marginRight: 2 }}
                  />
                  <span className="flex-1 truncate text-[12.5px]">{term.title || term.cwd.split('/').pop()}</span>
                  {state === 'ready' && <span className="text-[11px]" style={{ color: COLORS.complete }}>ready</span>}
                </button>
              )
            })}
          </div>
        </>
      )}
      {terms.length === 0 && <div className="flex-1" />}
    </nav>
  )
}
