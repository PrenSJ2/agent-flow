'use client'

import { useEffect, useLayoutEffect } from 'react'
import { useRouting, useRoutesPolling } from '@/hooks/use-routing'
import { routingStore } from '@/lib/routing/store'
import { PromptBox } from './prompt-box'
import { RoutePanel } from './route-panel'

/**
 * Everything the routing view adds around the canvas, behind one mount point.
 *
 * The visualizer's root component gets a single line for this and nothing
 * else: it says whether the ALL view is showing, and the rest -- the poll, the
 * prompt box, the panel, telling the canvas and the layout to draw the router
 * -- happens in here and in the store, so the root stays about agents.
 *
 * The routing view exists only on ALL. A single-session canvas is one
 * session's agents; a router that decides between projects has no place on
 * it, and a prompt box there would read as talking to that session.
 */
export function RoutingLayer({ allView }: { allView: boolean }) {
  // Layout effect, not effect: the store has to know before the canvas paints
  // the first frame of the view it has just switched to.
  useLayoutEffect(() => {
    routingStore.setActive(allView)
  }, [allView])
  useEffect(() => () => routingStore.setActive(false), [])

  useRoutesPolling(allView)
  const routing = useRouting()

  // Escape closes the panel, as it closes every other selection here. Not
  // while typing: in the prompt box Escape is just a key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      routingStore.select(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!allView) return null
  return (
    <>
      <RoutePanel routing={routing} />
      <PromptBox />
    </>
  )
}
