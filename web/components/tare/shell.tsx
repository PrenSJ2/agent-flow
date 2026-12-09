'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AgentVisualizer } from '../agent-visualizer'
import { COLORS } from '@/lib/colors'
import { SkillsPage } from './skills-page'
import { MemoryPage } from './memory-page'
import { SessionsPage } from './sessions-page'
import { Composer } from './composer'
import { TerminalDock } from './terminal-dock'
import { syncRunning, tellWorking, termStore } from '@/lib/term/store'
import { autonomyStore } from '@/lib/autonomy'
import { useRoutesPolling } from '@/hooks/use-routing'

type View = 'agents' | 'sessions' | 'skills' | 'memory'

/**
 * Top-level view switch.
 *
 * Skills and Memory are separate views rather than panels inside the agent
 * canvas because they are not scoped to a session. Files, Chat and Timeline
 * describe the agents in the selected session; the capability graph and the
 * usage memory are properties of the machine, true whether or not anything is
 * running. Docking them next to session-scoped panels implied a relationship
 * that does not exist.
 *
 * The prompt bar is under all of them. Asking for something is not part of
 * one view, and it is the reason the page exists: everything else here is
 * for seeing what happened to what was asked.
 *
 * The agent view stays MOUNTED when another view is shown, only hidden. It
 * holds a live event stream and a running simulation; unmounting it would drop
 * the connection and lose in-flight state every time someone glanced at the
 * capability graph.
 */
export function TareShell() {
  const [view, setView] = useState<View>('agents')
  const showCanvas = useCallback(() => setView('agents'), [])
  // Routes are kept current whatever tab is showing: the prompt bar can send
  // from any of them, and the canvas should already know when it is returned to.
  useRoutesPolling(true)

  // Claude Code sessions open in the UI. They belong to the API, not to this
  // page, so a reload picks back up whatever is still running.
  const terminals = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)
  const [wide, setWide] = useState(false)
  // How much of the window the Claude Code panel takes, as a fraction. Set
  // by dragging the divider, and remembered.
  const [dock, setDock] = useState(0.52)
  useEffect(() => {
    const saved = Number(window.localStorage.getItem('tare.dock'))
    if (saved >= 0.25 && saved <= 0.75) setDock(saved)
  }, [])
  const rowRef = useRef<HTMLDivElement>(null)
  const drag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const row = rowRef.current
    if (!row || e.buttons !== 1) return
    const box = row.getBoundingClientRect()
    const next = Math.min(0.75, Math.max(0.25, 1 - (e.clientX - box.left) / box.width))
    setDock(next)
    try { window.localStorage.setItem('tare.dock', next.toFixed(3)) } catch { /* private mode */ }
  }, [])
  // Kept in step with the API: its terminals outlive this page, and a
  // restarted API reopens its sessions under new ids.
  useEffect(() => {
    void syncRunning(true)
    const timer = window.setInterval(() => void syncRunning(), 4000)
    const looked = () => termStore.looked()
    document.addEventListener('visibilitychange', looked)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', looked) }
  }, [])
  // Whether a session is mid-turn is taken from tare, not from its printing.
  useEffect(() => {
    const tell = () => {
      const sessions = autonomyStore.get()?.sessions ?? []
      tellWorking(Object.fromEntries(
        sessions.filter(s => s.term_id && s.state).map(s => [s.term_id as string, s.state === 'working'])))
    }
    tell()
    return autonomyStore.subscribe(tell)
  }, [])
  const docked = terminals.open && terminals.terms.length > 0
  const working = terminals.terms.filter(t => t.alive && terminals.busy[t.id]).length
  const ready = terminals.terms.filter(t => t.alive && terminals.unseen[t.id]).length

  // A session that stopped while you were elsewhere is said in the browser
  // tab too, which is what is visible from another window.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '')
    document.title = ready > 0 ? `(${ready}) ${base}` : base
  }, [ready])

  // Keys that work from anywhere, the terminal included (it would otherwise
  // take them): Ctrl+` shows or hides Claude Code, Cmd+K goes to the prompt bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') {
        const now = termStore.get()
        if (now.terms.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        termStore.setOpen(!now.open)
      } else if (e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        window.dispatchEvent(new Event('tare:focus-prompt'))
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const tab = (id: View, label: string) => (
    <button
      key={id}
      onClick={() => setView(id)}
      className="px-3 py-1 text-[14px] font-mono tracking-wider transition-colors"
      style={{
        background: view === id ? COLORS.holoBright : 'transparent',
        color: view === id ? COLORS.void : COLORS.textMuted,
        border: 'none',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  )

  return (
    <div className="w-full h-full flex flex-col overflow-hidden" style={{ background: COLORS.void }}>
      <div
        className="flex items-center gap-1 px-2 py-1 flex-shrink-0"
        style={{ borderBottom: `1px solid ${COLORS.holoBg10}` }}
      >
        <span className="text-[14px] font-mono mr-2 tracking-widest" style={{ color: COLORS.textMuted }}>
          tare
        </span>
        {tab('agents', 'AGENTS')}
        {tab('sessions', 'SESSIONS')}
        {tab('skills', 'SKILLS')}
        {tab('memory', 'MEMORY')}
        <span className="flex-1" />
        {terminals.terms.length > 0 && (
          <button
            onClick={() => termStore.setOpen(!terminals.open)}
            aria-pressed={terminals.open}
            className="px-3 py-1 text-[14px] font-mono tracking-wider"
            style={{
              background: terminals.open ? COLORS.tabSelectedBg : 'transparent',
              color: terminals.open ? COLORS.holoBright : COLORS.textMuted,
              border: `1px solid ${terminals.open ? COLORS.tabSelectedBorder : COLORS.holoBg10}`,
              borderRadius: 4, cursor: 'pointer',
            }}
            title="The Claude Code sessions you have open here. Ctrl+` shows or hides them."
          >
            CLAUDE CODE {terminals.terms.length}
            {working > 0 && <span style={{ color: COLORS.tool_calling }}> · {working} working</span>}
            {ready > 0 && <span style={{ color: COLORS.complete }}> · {ready} ready</span>}
          </button>
        )}
      </div>

      <div ref={rowRef} className="flex-1 min-h-0 flex">
        {/* Hidden, not unmounted, when a session has the whole window: the
            canvas holds a live event stream. */}
        <div
          className="relative overflow-hidden"
          style={{ flex: '1 1 0', minWidth: 0, display: docked && wide ? 'none' : 'block' }}
        >
          <div style={{ display: view === 'agents' ? 'block' : 'none', width: '100%', height: '100%' }}>
            <AgentVisualizer />
          </div>
          {view === 'sessions' && <SessionsPage />}
          {view === 'skills' && <SkillsPage />}
          {view === 'memory' && <MemoryPage />}
        </div>
        {/* Mounted while any session exists, so hiding the panel keeps every
            terminal's screen. */}
        {docked && !wide && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the Claude Code panel"
            title="Drag to resize"
            onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={drag}
            className="tare-divider flex-shrink-0"
            style={{ width: 6, cursor: 'col-resize', touchAction: 'none' }}
          />
        )}
        {terminals.terms.length > 0 && (
          <div style={{ display: docked ? 'block' : 'none', flex: wide ? '1 1 100%' : `0 0 ${(dock * 100).toFixed(2)}%`, minWidth: 0 }}>
            <TerminalDock wide={wide} onToggleWide={() => setWide(v => !v)} />
          </div>
        )}
      </div>

      <Composer onShowCanvas={showCanvas} />
    </div>
  )
}
