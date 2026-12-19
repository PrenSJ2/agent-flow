'use client'

import { IOS, ageShort } from '@/lib/ios'
import { rollup, type Master } from '@/lib/orchestrators'
import { Chevron } from './now-parts'

/**
 * A project's master orchestrator, as one row on Now.
 *
 * Every project has one: the standing session that stands for the project,
 * which tare opens (or resumes) on demand and which starts workers of its own.
 * The row says what is going on in the project and opens its page, where the
 * orchestrator is told things and its workers are listed.
 */
export function MasterRow({ master, now, onOpen }: { master: Master; now: number; onOpen: () => void }) {
  const { project, term } = master
  const busy = master.working.length > 0 || master.state === 'working'
  const dot = master.needsYou > 0 ? IOS.needsYou : busy ? IOS.accent : undefined
  const since = project.last_active ? Math.max(0, Math.round((now - Date.parse(project.last_active)) / 1000)) : null

  return (
    <button
      className="ios-row flex items-center gap-3 w-full text-left"
      style={{ padding: '11px 16px', minHeight: 56 }}
      onClick={onOpen}
      aria-label={`${project.name} orchestrator`}
    >
      <span
        className={busy && master.needsYou === 0 ? 'tare-pulse' : undefined}
        style={{
          width: 9, height: 9, borderRadius: 5, flexShrink: 0, background: dot ?? 'transparent',
          border: dot ? 'none' : `1.5px solid ${term ? IOS.secondaryText : IOS.quiet}`,
        }}
      />
      <span className="flex-1 min-w-0">
        <span className="block truncate" style={{ fontSize: 14.5, fontWeight: 600, color: IOS.text }}>{project.name}</span>
        <span className="block truncate" style={{ fontSize: 12.5, marginTop: 1, color: master.needsYou > 0 ? IOS.needsYou : IOS.secondaryText }}>
          {rollup(master)}
        </span>
      </span>
      {since != null && <span style={{ fontSize: 12.5, color: IOS.secondaryText, minWidth: 28, textAlign: 'right' }}>{ageShort(since)}</span>}
      <Chevron />
    </button>
  )
}
