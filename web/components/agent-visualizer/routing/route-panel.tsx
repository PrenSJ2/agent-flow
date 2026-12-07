'use client'

import { useEffect, useRef, useState } from 'react'
import { Z } from '@/lib/agent-types'
import { COLORS } from '@/lib/colors'
import { LEADING, TYPE } from '@/lib/type'
import { statusHelp, statusLabel } from '@/lib/routing/api'
import { routingStore, type RoutingSnapshot } from '@/lib/routing/store'
import { PanelHeader, SlidingPanel } from '../shared-ui'
import { RouteDetail, TONE_COLOR, clockTime } from './route-detail'

/** Which routes the list shows: every one, or one project's. */
type Scope = { type: 'router' } | { type: 'project'; name: string }

/**
 * The routes behind whatever is selected on the canvas.
 *
 * Opened by selecting: the router lists every recent route, a project hub
 * lists that project's, and a route -- picked here, or by sending a prompt --
 * opens to its hops. The list keeps its scope while a route inside it is open,
 * so reading one route and moving to the next does not throw the list away.
 */
export function RoutePanel({ routing }: { routing: RoutingSnapshot }) {
  const { selection, scene, status, routes } = routing
  const [scope, setScope] = useState<Scope>({ type: 'router' })
  const openRowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (selection?.type === 'router') setScope({ type: 'router' })
    else if (selection?.type === 'project') setScope({ type: 'project', name: selection.name })
    // A route selected from outside this list (a prompt just sent, or a click
    // on a session marker) may not be in the scope that was showing.
    else if (selection?.type === 'route') {
      setScope(current => {
        if (current.type !== 'project') return current
        const inScope = scene.routes.some(r => r.route.id === selection.id && r.path.project === current.name)
        return inScope ? current : { type: 'router' }
      })
    }
  }, [selection, scene])

  const openId = selection?.type === 'route' ? selection.id : null
  useEffect(() => {
    openRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [openId])

  const visible = routing.active && selection !== null
  const listed = scope.type === 'router'
    ? scene.routes
    : scene.routes.filter(r => r.path.project === scope.name)
  const help = statusHelp(status)

  return (
    <SlidingPanel
      visible={visible}
      position={{ top: 48, right: 12 }}
      reserve="right"
      zIndex={Z.sidePanel}
      width={380}
    >
      {/* `inert` while closed: the panel only fades out, it stays mounted, and
          without this its rows remain reachable by Tab and by a screen reader
          after it has visibly gone. */}
      <div
        className="glass-card flex flex-col"
        style={{ maxHeight: 'calc(100vh - 260px)' }}
        inert={!visible}
      >
        <PanelHeader onClose={() => routingStore.select(null)} className="mb-2 flex-shrink-0">
          <span className={`${TYPE.body} font-mono`} style={{ color: COLORS.textPrimary }}>
            {scope.type === 'router' ? 'Routes' : `Routes to ${scope.name || 'no project'}`}
          </span>
          <span className={`${TYPE.micro} font-mono`} style={{ color: COLORS.textMuted }}>
            {scope.type === 'router' ? statusLabel(status, routes.length) : `${listed.length} of ${routes.length}`}
          </span>
        </PanelHeader>

        {help && (
          <div
            className={`${TYPE.small} font-mono ${LEADING} mb-2 flex-shrink-0`}
            style={{ color: COLORS.waiting_permission }}
          >
            {help}
          </div>
        )}

        <div className="overflow-y-auto flex flex-col gap-1" style={{ minHeight: 0 }}>
          {listed.length === 0 && !help && (
            <div className={`${TYPE.small} font-mono ${LEADING}`} style={{ color: COLORS.textMuted }}>
              {scope.type === 'router'
                ? 'No prompts have been routed yet. Send one from the bar at the bottom.'
                : 'No prompt has been routed to this project. Its sessions were started some other way.'}
            </div>
          )}
          {listed.map(({ route, path }) => {
            const open = route.id === openId
            return (
              <div
                key={route.id}
                ref={open ? openRowRef : undefined}
                className="rounded"
                style={{
                  background: open ? COLORS.holoBg05 : 'transparent',
                  border: `1px solid ${open ? COLORS.holoBorder12 : 'transparent'}`,
                }}
              >
                <button
                  onClick={() => routingStore.select(open ? scope : { type: 'route', id: route.id })}
                  aria-expanded={open}
                  className="w-full text-left px-2 py-1.5 font-mono"
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer' }}
                >
                  <div className={`${TYPE.small} flex gap-2`} style={{ color: COLORS.textPrimary }}>
                    <span className="flex-shrink-0" style={{ color: COLORS.textMuted }}>{clockTime(route.at)}</span>
                    <span className={open ? '' : 'truncate'} style={{ minWidth: 0 }}>
                      {open ? 'route ' + route.id : route.prompt}
                    </span>
                  </div>
                  <div className={`${TYPE.micro}`} style={{ color: TONE_COLOR[path.tone] }}>
                    {path.outcome}
                  </div>
                </button>
                {open && (
                  <div className="px-2 pb-2">
                    <RouteDetail route={route} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </SlidingPanel>
  )
}
