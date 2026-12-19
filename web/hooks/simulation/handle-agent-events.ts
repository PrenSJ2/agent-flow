import {
  type Agent,
  type ToolCallNode,
  type TimelineEntry,
  emptyContextBreakdown,
} from '@/lib/agent-types'
import { COLORS } from '@/lib/colors'
import { ROOT_SPACING } from '@/lib/canvas-constants'
import { pushTimelineBlock, type ProcessEventContext, type MutableEventState } from './process-event'
import { edgeId, asString, asBoolean } from './types'
import { compareRootsByProject } from '@/lib/routing/scene'
import { layoutFleets, positionsOf, carryToolCalls } from '@/lib/fleet-layout'
import { routingStore } from '@/lib/routing/store'

/**
 * Lay the whole canvas out again: session roots in rows, each one's agents
 * fanned out beneath it (see `layoutFleets`).
 *
 * Called whenever an agent appears or leaves, because every column's width
 * depends on what is under it. Roots are ordered by project first, so one
 * project's sessions sit side by side, and the order is stable, so an
 * arriving root does not permute the ones already placed.
 *
 * On the ALL view the roots go in project columns, each as wide as what the
 * project shows: its sessions, their bubble lanes, and its closed sessions,
 * which the routing view knows about and the simulation does not.
 */
export function respaceRoots(state: { agents: Map<string, Agent>; toolCalls?: Map<string, ToolCallNode> }): void {
  const before = positionsOf(state.agents.values())
  const roots = []
  for (const a of state.agents.values()) if (!a.parentId || !state.agents.has(a.parentId)) roots.push(a)
  roots.sort(compareRootsByProject)
  layoutFleets(state.agents.values(), roots, ROOT_SPACING, routingStore.columns() ?? undefined)
  if (state.toolCalls) carryToolCalls(before, state.agents, state.toolCalls)
}

export function handleAgentSpawn(
  payload: Record<string, unknown>,
  currentTime: number,
  state: MutableEventState,
  ctx: ProcessEventContext,
): void {
  const name = asString(payload.name)
  const parentId = typeof payload.parent === 'string' ? payload.parent : undefined
  const isMain = asBoolean(payload.isMain)
  const task = typeof payload.task === 'string' ? payload.task : undefined
  const model = typeof payload.model === 'string' ? payload.model : undefined
  const runtime = payload.runtime === 'codex' ? 'codex' as const : undefined
  const workflow = typeof payload.workflow === 'string' && payload.workflow ? payload.workflow : undefined
  const wt = payload.worktree as { branch?: unknown; repo?: unknown } | undefined
  const worktree = wt && typeof wt === 'object' && typeof wt.branch === 'string'
    ? { branch: wt.branch, repo: typeof wt.repo === 'string' ? wt.repo : '' } : undefined

  // If the agent already exists (e.g. session resuming after inactivity),
  // reactivate it instead of replacing — preserves accumulated stats.
  const existing = state.agents.get(name)
  // Not a spawn: more about an agent already drawn (where it works, which
  // workflow started it), learned after it appeared.
  if (payload.annotate === true) {
    if (existing && (worktree || workflow)) {
      state.agents.set(name, { ...existing, ...(worktree ? { worktree } : {}), ...(workflow ? { workflow } : {}) })
    }
    return
  }
  if (existing) {
    state.agents.set(name, {
      ...existing,
      state: 'idle',
      ...(task ? { task } : {}),
      ...(model ? { model, tokensMax: ctx.getContextWindowSize(model) } : {}),
      ...(runtime ? { runtime } : {}),
      ...(worktree ? { worktree } : {}),
      ...(workflow ? { workflow } : {}),
    })
    return
  }

  // Where it goes is decided by `respaceRoots` below, once it is in the map:
  // a new agent widens its parent's column, which moves its neighbours. It
  // starts at its parent so it is seen to come out of it.
  const origin = parentId ? state.agents.get(parentId) : undefined
  const x = origin?.x ?? 0, y = origin?.y ?? 0

  // Derived once from the parent rather than walked at draw time: the parent
  // is already in hand here, and a walk would run for every agent on every
  // frame.
  const depth = parentId ? ((state.agents.get(parentId)?.depth ?? 0) + 1) : 0

  const agent: Agent = {
    id: name, name, state: 'idle',
    parentId: parentId || null,
    depth,
    tokensUsed: 0, tokensMax: ctx.getContextWindowSize(model),
    contextBreakdown: emptyContextBreakdown(),
    toolCalls: 0, timeAlive: 0,
    x, y, vx: 0, vy: 0,
    pinned: false, isMain,
    ...(runtime ? { runtime } : {}),
    ...(model ? { model } : {}),
    ...(worktree ? { worktree } : {}),
    ...(workflow ? { workflow } : {}),
    task,
    spawnTime: currentTime,
    opacity: 0, scale: 0.3,
    messageBubbles: [],
  }
  state.agents.set(name, agent)

  respaceRoots(state)

  if (parentId) {
    state.edges.push({ id: edgeId(parentId, name), from: parentId, to: name, type: 'parent-child', opacity: 0 })
  }

  const timelineEntry: TimelineEntry = {
    id: `timeline-${name}`,
    agentId: name,
    agentName: name,
    startTime: currentTime,
    blocks: [],
  }
  pushTimelineBlock(timelineEntry, currentTime, { type: 'idle', label: 'Starting', color: COLORS.idle }, ctx)
  state.timelineEntries.set(name, timelineEntry)

  state.conversations.set(name, [])

  if (!ctx.skipForceSync) {
    setTimeout(() => ctx.syncForceSimulation(state.agents, state.edges), 0)
  }
}

export function handleAgentComplete(
  payload: Record<string, unknown>,
  currentTime: number,
  state: MutableEventState,
  ctx: ProcessEventContext,
): void {
  const name = asString(payload.name)
  const agent = state.agents.get(name)
  if (agent && agent.state !== 'complete') {
    state.agents.set(name, { ...agent, state: 'complete', completeTime: currentTime })

    const entry = state.timelineEntries.get(name)
    if (entry) {
      pushTimelineBlock(entry, currentTime, { type: 'complete', label: 'Done', color: COLORS.complete, endTime: currentTime }, ctx)
      entry.endTime = currentTime
    }

    const agentsToComplete = [name]
    for (const [childId, childAgent] of state.agents) {
      if (childAgent.parentId === name && childAgent.state !== 'complete') {
        state.agents.set(childId, { ...childAgent, state: 'complete', completeTime: currentTime })
        agentsToComplete.push(childId)
        const childEntry = state.timelineEntries.get(childId)
        if (childEntry) {
          pushTimelineBlock(childEntry, currentTime, { type: 'complete', label: 'Done', color: COLORS.complete, endTime: currentTime }, ctx)
          childEntry.endTime = currentTime
        }
      }
    }

    for (const [tcId, tc] of state.toolCalls) {
      if (agentsToComplete.includes(tc.agentId) && tc.state === 'running') {
        state.toolCalls.set(tcId, { ...tc, state: 'complete', completeTime: currentTime })
      }
    }
  }
}

export function handlePermissionRequested(
  payload: Record<string, unknown>,
  currentTime: number,
  state: MutableEventState,
  ctx: ProcessEventContext,
): void {
  const agentName = asString(payload.agent, 'Orchestrator')
  const agent = state.agents.get(agentName)
  if (agent && agent.state !== 'complete') {
    state.agents.set(agentName, {
      ...agent,
      state: 'waiting_permission',
    })

    const entry = state.timelineEntries.get(agentName)
    if (entry) {
      pushTimelineBlock(entry, currentTime, { type: 'idle', label: 'Permission', color: COLORS.waiting_permission }, ctx)
    }
  }
}

export function handleAgentIdle(
  payload: Record<string, unknown>,
  state: MutableEventState,
): void {
  const idleName = asString(payload.name)
  const idleAgent = state.agents.get(idleName)
  if (idleAgent && (idleAgent.state === 'tool_calling' || idleAgent.state === 'waiting_permission')) {
    state.agents.set(idleName, { ...idleAgent, state: 'thinking', currentTool: undefined })
  }
}

export function handleModelDetected(
  payload: Record<string, unknown>,
  state: MutableEventState,
  ctx: ProcessEventContext,
): void {
  const agentName = asString(payload.agent)
  const model = asString(payload.model)
  const agent = state.agents.get(agentName)
  if (agent) {
    state.agents.set(agentName, {
      ...agent,
      model,
      tokensMax: ctx.getContextWindowSize(model),
    })
  }
}
