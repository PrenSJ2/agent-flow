'use client'

import { COLORS } from '@/lib/colors'
import { ALL_SESSIONS } from '@/lib/session-namespace'

/**
 * The ALL tab, for when the session strip would not offer one.
 *
 * The strip only shows ALL once there are two sessions, which was right when
 * ALL meant "several sessions on one canvas" and nothing else. It now also
 * holds the router and the prompt box, and those matter most exactly when
 * nothing is running yet: the first prompt of the day is typed with no
 * session open. So with one session or none, this stands in for the strip's
 * own button, styled the same, in the same place.
 *
 * A second component rather than a changed condition in the strip, because
 * the strip is being edited elsewhere at the moment and a one-token change
 * there is a merge conflict waiting; when that settles the two can be folded
 * together.
 */
/**
 * Whether to offer it at all: only where the page talks to a live relay.
 *
 * In the demo build the canvas is replaying a scripted scenario with no
 * sessions behind it, and an ALL tab there would open a router on top of the
 * demo's own agents.
 */
export const ALL_TAB_ALWAYS = process.env.NEXT_PUBLIC_DEMO === '0'

export function AllTab({ selected, count, onSelect }: {
  selected: boolean
  count: number
  onSelect: (id: string) => void
}) {
  return (
    <button
      onClick={() => onSelect(ALL_SESSIONS)}
      className="px-1.5 py-0.5 rounded transition-all flex items-center gap-1"
      style={{
        flexShrink: 0,
        whiteSpace: 'nowrap',
        background: selected ? COLORS.tabSelectedBg : COLORS.tabInactiveBg,
        border: `1px solid ${selected ? COLORS.holoBright : COLORS.holoBg10}`,
        opacity: selected ? 1 : 0.82,
        color: selected ? COLORS.holoBright : COLORS.textMuted,
      }}
      title="the router, and every session's agents, on one canvas"
    >
      ALL
      <span style={{ opacity: 0.6 }}>{count}</span>
    </button>
  )
}
