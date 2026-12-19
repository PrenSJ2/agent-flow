'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AgentVisualizer } from '../agent-visualizer'
import { SkillsPage } from './skills-page'
import { MemoryPage } from './memory-page'
import { SessionsPage } from './sessions-page'
import { Composer } from './composer'
import { TerminalDock } from './terminal-dock'
import { syncRunning, tellWorking, termStore } from '@/lib/term/store'
import { autonomyStore } from '@/lib/autonomy'
import { useRoutesPolling } from '@/hooks/use-routing'
import { commandForKey, isMacApp, onMenu, type MenuCommand } from '@/lib/mac'
import { Sidebar, type View } from './sidebar'
import { NowPage } from './now-page'
import { SessionPage } from './session-page'
import { ProjectPage } from './project-page'
import { IOS } from '@/lib/ios'

const TITLES: Record<View, string> = { now: 'Now', agents: 'Map', sessions: 'Sessions', skills: 'Skills', memory: 'Memory' }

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
  // Now is home, as on the iPhone; the window opens where it was left.
  const [view, setViewState] = useState<View>('now')
  // The session open over Now, as the iPhone pushes one onto its stack.
  const [session, setSession] = useState<string | null>(null)
  // The project open over Now: its master orchestrator's page. A worker
  // opened from it goes back to it.
  const [project, setProject] = useState<string | null>(null)
  useEffect(() => {
    const saved = window.localStorage.getItem('tare.view') as View | null
    if (saved && saved in TITLES) setViewState(saved)
  }, [])
  const setView = useCallback((next: View) => {
    setViewState(next)
    setSession(null)
    setProject(null)
    try { window.localStorage.setItem('tare.view', next) } catch { /* private mode */ }
  }, [])
  const openSession = useCallback((id: string) => {
    setViewState('now')
    setProject(null)
    setSession(id)
  }, [])
  const openProject = useCallback((name: string) => {
    setViewState('now')
    setSession(null)
    setProject(name)
  }, [])
  // A worker opened from a project's page, which Back returns to.
  const openWorker = useCallback((id: string) => setSession(id), [])
  const showCanvas = useCallback(() => setView('agents'), [setView])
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

  // The sidebar can be hidden (Cmd+\), and stays as it was left.
  const [sidebar, setSidebar] = useState(true)
  useEffect(() => {
    if (window.localStorage.getItem('tare.sidebar') === '0') setSidebar(false)
  }, [])
  const toggleSidebar = useCallback(() => {
    setSidebar(v => {
      try { window.localStorage.setItem('tare.sidebar', v ? '0' : '1') } catch { /* private mode */ }
      return !v
    })
  }, [])
  const mac = useMemo(() => isMacApp(), [])

  // One set of commands, from the Mac app's menu bar or, in a browser, from
  // the keyboard. They work from anywhere, the terminal included (it would
  // otherwise take the keys).
  useEffect(() => {
    const run = (command: MenuCommand) => {
      switch (command) {
        case 'view:now': setView('now'); break
        case 'view:agents': setView('agents'); break
        case 'view:sessions': setView('sessions'); break
        case 'view:skills': setView('skills'); break
        case 'view:memory': setView('memory'); break
        case 'toggle:sidebar': toggleSidebar(); break
        case 'toggle:dock': {
          const now = termStore.get()
          if (now.terms.length > 0) termStore.setOpen(!now.open)
          break
        }
        case 'focus:prompt': window.dispatchEvent(new Event('tare:focus-prompt')); break
      }
    }
    const offMenu = onMenu(run)
    // The Mac app's menu bar lists the sessions waiting for you; picking one
    // opens its tab.
    const openTerm = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      if (termStore.get().terms.some(t => t.id === id)) termStore.activate(id)
    }
    window.addEventListener('tare:open-term', openTerm)
    const openSessionEvent = (e: Event) => openSession((e as CustomEvent<string>).detail)
    window.addEventListener('tare:open-session', openSessionEvent)
    const onKey = (e: KeyboardEvent) => {
      const command = commandForKey(e)
      // In the app the menu bar has these keys; handling them here as well
      // would run each twice. Ctrl+` is not on the menu, so it stays.
      if (!command || (mac && !e.ctrlKey)) return
      e.preventDefault()
      e.stopPropagation()
      run(command)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      offMenu()
      window.removeEventListener('tare:open-term', openTerm)
      window.removeEventListener('tare:open-session', openSessionEvent)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [mac, toggleSidebar, setView, openSession])

  return (
    <div className="w-full h-full flex overflow-hidden" style={{ background: IOS.ground }}>
      {sidebar && <Sidebar view={view} onView={setView} inset={mac} project={project} onOpenProject={openProject} openSession={session} />}
      <div className="flex-1 min-w-0 flex flex-col">
      {/* The toolbar. In the Mac app it is the title bar too: it drags the
          window, and with the sidebar hidden it leaves the traffic lights
          their corner. */}
      <div
        data-tauri-drag-region
        className="tare-chrome flex items-center gap-2 pr-3 flex-shrink-0 select-none"
        style={{
          height: mac ? 52 : 40,
          paddingLeft: mac && !sidebar ? 84 : 12,
          background: IOS.ground,
          borderBottom: `1px solid ${IOS.separator}`,
        }}
      >
        <button
          onClick={toggleSidebar}
          className="tare-tool flex items-center justify-center"
          style={{ width: 28, height: 26, color: IOS.secondaryText }}
          aria-label={sidebar ? 'Hide the sidebar' : 'Show the sidebar'}
          title={`${sidebar ? 'Hide' : 'Show'} the sidebar (⌘\\)`}
        >
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.3">
            <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" /><path d="M6 2.8v10.4" />
          </svg>
        </button>
        <h1 data-tauri-drag-region className="text-[13px] font-semibold m-0" style={{ color: IOS.text }}>
          {TITLES[view]}
        </h1>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        {terminals.terms.length > 0 && (
          <button
            onClick={() => termStore.setOpen(!terminals.open)}
            aria-pressed={terminals.open}
            className="tare-tool flex items-center gap-2 px-2 text-[12.5px]"
            style={{ height: 26, color: terminals.open ? IOS.text : IOS.secondaryText }}
            title="The Claude Code sessions you have open here (⌘J)"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3">
              <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" /><path d="M10 2.8v10.4" />
            </svg>
            Claude Code
            <span style={{ color: IOS.tertiaryText }}>{terminals.terms.length}</span>
            {working > 0 && <span style={{ color: IOS.accent }}>· {working} working</span>}
            {ready > 0 && <span style={{ color: IOS.needsYou }}>· {ready} ready</span>}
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
          {view === 'now' && !session && !project && <NowPage onOpen={openSession} onOpenProject={openProject} onMap={showCanvas} />}
          {view === 'now' && !session && project && (
            <ProjectPage key={project} name={project} onBack={() => setProject(null)} onOpenSession={openWorker} />
          )}
          {view === 'now' && session && (
            <SessionPage key={session} id={session} backLabel={project ?? 'Now'} onBack={() => setSession(null)} />
          )}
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
    </div>
  )
}
