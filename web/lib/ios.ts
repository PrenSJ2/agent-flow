/**
 * The tare apps' palette, the same one the iPhone and Watch apps use
 * (TareUI/Theme.swift): one dark ground, one surface, one accent. Amber is
 * only ever the small "needs you" mark.
 *
 * The Mac app's chrome and its own views (Now, the sidebar, the composer)
 * use these; the map keeps its holographic palette, which is the map's look
 * on the phone too.
 */
export const IOS = {
  ground: '#0A0C12',
  /** The sidebar: a step off the ground, as a Mac source list is. */
  side: '#0E1118',
  surface: '#151923',
  surfaceSecondary: '#232838',
  surfaceHover: '#1B2030',
  text: '#F2F4F8',
  secondaryText: '#8A91A3',
  tertiaryText: '#5A6173',
  accent: '#5EEAD4',
  onAccent: '#062520',
  needsYou: '#F5B942',
  destructive: '#F2777A',
  quiet: '#2C3346',
  separator: 'rgba(255, 255, 255, 0.07)',
} as const

/** "1 needs you · 2 working", or "All quiet · 3 idle", or "Nothing running". */
export function statusLine(waiting: number, working: number, idle = 0): string {
  const parts: string[] = []
  if (waiting > 0) parts.push(`${waiting} need${waiting === 1 ? 's' : ''} you`)
  if (working > 0) parts.push(`${working} working`)
  if (parts.length === 0) return idle > 0 ? `All quiet · ${idle} idle` : 'Nothing running'
  return parts.join(' · ')
}

/** "now", "4m", "2h", "3d". */
export function ageShort(seconds: number | null | undefined): string {
  if (seconds == null) return ''
  if (seconds < 60) return 'now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}
