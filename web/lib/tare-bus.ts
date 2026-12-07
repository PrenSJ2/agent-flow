/**
 * The few things one part of the shell asks of another.
 *
 * The prompt bar sits under every tab; the canvas it wants to point at is one
 * tab's content, mounted elsewhere in the tree and owning its own session
 * selection. A window event is the smallest honest wire between them: there
 * is one of each, and neither needs the other to exist.
 */
const SHOW_ROUTING = 'tare:show-routing'

/** Ask for the canvas, on the view that has the router on it. */
export function showRouting(): void {
  window.dispatchEvent(new Event(SHOW_ROUTING))
}

export function onShowRouting(handler: () => void): () => void {
  window.addEventListener(SHOW_ROUTING, handler)
  return () => window.removeEventListener(SHOW_ROUTING, handler)
}
