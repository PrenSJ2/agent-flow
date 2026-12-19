/**
 * The console runs in two places: a browser tab, and the tare Mac app (a
 * Tauri window on this same page, in agent-flow's mac/). The app says so
 * before the page loads, by setting `__TARE_MAC__`, and drives the page
 * from its menu bar by dispatching `tare:menu` events.
 *
 * Shortcuts belong to the menu bar in the app, so the page only handles them
 * itself in a browser: if both did, a toggle would fire twice.
 */

export type MenuCommand =
  | 'view:now' | 'view:agents' | 'view:sessions' | 'view:skills' | 'view:memory'
  | 'toggle:sidebar' | 'toggle:dock' | 'focus:prompt'

declare global {
  interface Window { __TARE_MAC__?: boolean }
}

export function isMacApp(): boolean {
  return typeof window !== 'undefined' && window.__TARE_MAC__ === true
}

export function onMenu(handler: (command: MenuCommand) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<MenuCommand>).detail)
  window.addEventListener('tare:menu', listener)
  return () => window.removeEventListener('tare:menu', listener)
}

/** The same commands from the keyboard, for the browser. Null when the key
 *  is not one of them. */
export function commandForKey(e: KeyboardEvent): MenuCommand | null {
  if (!e.metaKey || e.ctrlKey || e.altKey) {
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') return 'toggle:dock'
    return null
  }
  switch (e.key.toLowerCase()) {
    case '1': return 'view:now'
    case '2': return 'view:agents'
    case '3': return 'view:sessions'
    case '4': return 'view:skills'
    case '5': return 'view:memory'
    case 'j': return 'toggle:dock'
    case 'k': return 'focus:prompt'
    case '\\': return 'toggle:sidebar'
    default: return null
  }
}
