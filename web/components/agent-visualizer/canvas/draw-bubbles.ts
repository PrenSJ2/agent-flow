import { Agent, NODE, type MessageBubble, type ToolCallNode } from '@/lib/agent-types'
import { COLORS, withAlpha } from '@/lib/colors'
import { BUBBLE_MAX_W, BUBBLE_GAP, BUBBLE_MAX_LINES, AGENT_DRAW, BUBBLE_DRAW } from '@/lib/canvas-constants'
import { bubbleAlpha } from './bubble-utils'
import { measureTextCached } from './render-cache'
import { FLEET, TOOL_STACK, agentRect, bubbleLane, type Rect } from '@/lib/fleet-layout'
import { routingRects } from '@/lib/routing/layout'
import { routingStore } from '@/lib/routing/store'

/** The most bubbles one agent shows at once: the newest that fit. */
const MAX_SHOWN = 3
/** A lane narrower than this is not worth a bubble; none is drawn. */
const MIN_LANE_W = 110

/**
 * World-space bubbles attached to agents (used when zoomed in).
 *
 * Each agent's bubbles go in a lane right of its node, and the lane stops at
 * the first thing in the way -- another agent and its labels, a tool card, a
 * hub, a closed session. The newest bubbles that fit are drawn and older ones
 * are left out; where there is no room at all, none are. They used to be
 * drawn 220 wide and as many as had arrived, whatever was there, which on
 * the ALL view put them over the next project's sessions.
 */
export function drawMessageBubblesWorld(
  ctx: CanvasRenderingContext2D,
  agents: Map<string, Agent>,
  time: number,
  toolCalls?: Map<string, ToolCallNode>,
) {
  const fleet = routingStore.get().active
  let obstacles: (Rect & { owner: string | null })[] | null = null

  for (const agent of agents.values()) {
    if (agent.messageBubbles.length === 0) continue

    const visible = agent.messageBubbles.filter(bubble => bubbleAlpha(time - bubble.time, agent.opacity) >= 0.01)
    for (const bubble of agent.messageBubbles) bubble._drawnRect = null
    if (visible.length === 0) continue

    if (!obstacles) {
      obstacles = []
      for (const other of agents.values()) {
        if (other.opacity < 0.05) continue
        obstacles.push({ ...agentRect(other), owner: other.id })
      }
      if (toolCalls) {
        for (const tc of toolCalls.values()) {
          if (tc.opacity < 0.05) continue
          obstacles.push({ x1: tc.x - TOOL_STACK.cardW / 2, y1: tc.y - TOOL_STACK.cardH / 2, x2: tc.x + TOOL_STACK.cardW / 2, y2: tc.y + TOOL_STACK.cardH / 2, owner: null })
        }
      }
      if (fleet) for (const rect of routingRects(routingStore.placed())) obstacles.push({ ...rect, owner: null })
    }

    const radius = agent.isMain ? NODE.radiusMain : NODE.radiusSub
    const anchorX = agent.x + radius + AGENT_DRAW.bubbleAnchorOffset
    const top = agent.y + AGENT_DRAW.bubbleCursorY
    const maxW = fleet ? FLEET.bubbleLane : BUBBLE_MAX_W
    const others = obstacles.filter(o => o.owner !== agent.id)
    const lane = bubbleLane(anchorX, top, maxW, MIN_LANE_W, FLEET.rootDrop - 40, others)
    if (!lane) continue

    // Measure, newest first, until the lane is full.
    type Laid = { bubble: MessageBubble; lines: string[]; truncated: boolean; w: number; h: number }
    const laid: Laid[] = []
    let used = 0
    for (let i = visible.length - 1; i >= 0 && laid.length < MAX_SHOWN; i--) {
      const bubble = visible[i]
      const style = bubble.role === 'thinking' ? BUBBLE_DRAW.thinking : BUBBLE_DRAW.normal
      const font = `${style.fontSize}px monospace`
      ctx.font = font
      const wrapW = lane.width - style.padding * 2 - 4
      const cacheKey = `${font}@${Math.round(wrapW)}`
      let allLines: string[]
      if (bubble._cachedWrappedLines && bubble._cachedWrappedFont === cacheKey) {
        allLines = bubble._cachedWrappedLines
      } else {
        allLines = wrapText(ctx, bubble.text, wrapW)
        bubble._cachedWrappedLines = allLines
        bubble._cachedWrappedFont = cacheKey
      }
      const room = lane.bottom - top - used - (laid.length ? BUBBLE_GAP : 0)
      const fit = Math.floor((room - style.headerH - style.padding - style.lineH * 0.8) / style.lineH)
      const maxLines = Math.min(BUBBLE_MAX_LINES, fit)
      if (maxLines < 1) break
      const truncated = allLines.length > maxLines
      const lines = truncated ? allLines.slice(0, maxLines) : allLines
      const w = Math.min(lane.width, Math.max(...lines.map(l => measureTextCached(ctx, l))) + style.padding * 2 + 4)
      const h = style.headerH + lines.length * style.lineH + style.padding + (truncated ? style.lineH * 0.8 : 0)
      laid.push({ bubble, lines, truncated, w, h })
      used += h + (laid.length > 1 ? BUBBLE_GAP : 0)
    }
    laid.reverse()

    let cursorY = top
    let firstVisible = true

    for (const { bubble, lines, truncated, w: bubbleW, h: bubbleH } of laid) {
      const alpha = bubbleAlpha(time - bubble.time, agent.opacity)
      const { role } = bubble

      const isThinking = role === 'thinking'
      const bgColor = isThinking ? COLORS.bubbleThinkingBase : role === 'user' ? COLORS.bubbleUserBase : COLORS.bubbleAssistantBase
      const textColor = isThinking ? COLORS.roleThinkingText : role === 'user' ? COLORS.roleUserText : COLORS.roleAssistantText
      const assistantLabel = agent.runtime === 'codex' ? 'CODEX' : 'CLAUDE'
      const label = isThinking ? '\uD83D\uDCAD THINKING' : role === 'user' ? 'USER' : assistantLabel

      // Thinking bubbles: smaller font, tighter spacing, more translucent
      const style = isThinking ? BUBBLE_DRAW.thinking : BUBBLE_DRAW.normal

      // Cache dimensions so hit-detection can use exact same values
      bubble._cachedW = bubbleW
      bubble._cachedH = bubbleH
      bubble._cachedLines = lines.length
      bubble._drawnRect = { x: anchorX, y: cursorY, w: bubbleW, h: bubbleH }

      ctx.save()
      ctx.globalAlpha = isThinking ? alpha * 0.7 : alpha

      if (firstVisible) {
        const triY = cursorY + bubbleH / 2
        ctx.beginPath()
        ctx.moveTo(anchorX, triY - BUBBLE_DRAW.triOffset)
        ctx.lineTo(anchorX - BUBBLE_DRAW.triWidth, triY)
        ctx.lineTo(anchorX, triY + BUBBLE_DRAW.triOffset)
        ctx.fillStyle = withAlpha(bgColor, 0.12)
        ctx.fill()
        firstVisible = false
      }

      ctx.beginPath()
      ctx.roundRect(anchorX, cursorY, bubbleW, bubbleH, BUBBLE_DRAW.borderRadius)
      // Opaque enough to read over a link that runs behind it.
      ctx.fillStyle = COLORS.cardBgDark
      ctx.fill()
      ctx.fillStyle = withAlpha(bgColor, isThinking ? 0.08 : 0.12)
      ctx.fill()
      ctx.strokeStyle = withAlpha(bgColor, isThinking ? 0.15 : 0.25)
      ctx.lineWidth = 0.5
      ctx.stroke()

      ctx.font = `${style.labelSize}px monospace`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = textColor + (isThinking ? '60' : '80')
      ctx.fillText(label, anchorX + style.padding, cursorY + 3)

      ctx.font = `italic ${style.fontSize}px monospace`
      ctx.fillStyle = textColor + (isThinking ? 'b0' : '')
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], anchorX + style.padding, cursorY + style.headerH + i * style.lineH)
      }
      if (truncated) {
        ctx.fillStyle = textColor + '80'
        ctx.fillText('...', anchorX + style.padding, cursorY + style.headerH + lines.length * style.lineH)
      }

      ctx.restore()

      cursorY += bubbleH + BUBBLE_GAP
    }
  }
}

/** Word-wrap text into lines that fit within maxW pixels, preserving newlines.
 *  Force-breaks long unbroken tokens (paths, URLs) that exceed maxW. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = []
  // Split on explicit newlines first to preserve line breaks
  const paragraphs = text.split('\n')
  for (const para of paragraphs) {
    if (para.trim() === '') {
      lines.push('') // preserve blank lines
      continue
    }
    // Word-wrap within each paragraph, preserving leading whitespace
    const leadingMatch = para.match(/^(\s*)/)
    const leading = leadingMatch ? leadingMatch[1] : ''
    const words = para.trimStart().split(/\s+/)
    let currentLine = leading
    for (const word of words) {
      const test = currentLine.trimStart() ? `${currentLine} ${word}` : `${currentLine}${word}`
      if (measureTextCached(ctx, test) > maxW && currentLine.trimStart()) {
        lines.push(currentLine)
        currentLine = leading + word
      } else {
        currentLine = test
      }
      // Force-break if a single token still exceeds maxW
      while (measureTextCached(ctx, currentLine) > maxW && currentLine.length > 1) {
        let breakAt = currentLine.length - 1
        while (breakAt > 1 && measureTextCached(ctx, currentLine.slice(0, breakAt)) > maxW) { breakAt-- }
        lines.push(currentLine.slice(0, breakAt))
        currentLine = leading + currentLine.slice(breakAt)
      }
    }
    if (currentLine) lines.push(currentLine)
  }
  return lines.length > 0 ? lines : ['']
}
