import { useEffect, useSyncExternalStore, type RefObject } from 'react'

/**
 * Room the panels around the canvas have asked for.
 *
 * Panels used to float over the canvas, so opening one covered whatever
 * shapes were underneath it. Now each open panel says how far it reaches in
 * from its edge, and the canvas is laid out in what is left: a panel sits
 * beside the shapes, never on them.
 */

export type Side = 'left' | 'right' | 'bottom'
export interface Insets { left: number; right: number; bottom: number }

const claims = new Map<string, { side: Side; size: number }>()
let snapshot: Insets = { left: 0, right: 0, bottom: 0 }
const listeners = new Set<() => void>()

function recompute(): void {
  const next: Insets = { left: 0, right: 0, bottom: 0 }
  for (const { side, size } of claims.values()) next[side] = Math.max(next[side], size)
  if (next.left === snapshot.left && next.right === snapshot.right && next.bottom === snapshot.bottom) return
  snapshot = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const get = () => snapshot

export const useCanvasInsets = (): Insets => useSyncExternalStore(subscribe, get, get)

/**
 * Claim room for a panel while it is showing: its own measured size plus
 * `offset`, the gap between it and the edge it hangs from.
 */
export function useReserve(
  key: string, side: Side | undefined, visible: boolean,
  ref: RefObject<HTMLElement | null>, offset = 0,
): void {
  useEffect(() => {
    const el = ref.current
    if (!side || !visible || !el) return
    const measure = () => {
      const size = side === 'bottom' ? el.offsetHeight : el.offsetWidth
      if (size > 0) { claims.set(key, { side, size: Math.ceil(size + offset) }); recompute() }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => { observer.disconnect(); claims.delete(key); recompute() }
  }, [key, side, visible, ref, offset])
}
