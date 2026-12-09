'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { COLORS } from '@/lib/colors'
import { TYPE } from '@/lib/type'
import { autonomyStore, turnLabel } from '@/lib/autonomy'
import {
  closeTerm, noteOutput, sendInput, sendResize, streamUrl, termStore, uploadFile, type TermInfo,
} from '@/lib/term/store'

/**
 * Claude Code itself, in a panel.
 *
 * Each tab is a real interactive `claude` on a pseudo-terminal held by the
 * tare API, drawn here. It is the real program, so everything it does works:
 * slash commands, plugins, permission prompts, plan mode, image paste.
 *
 * Two things a browser gets in the way of are handled here. A dropped or
 * pasted file arrives as bytes with no path, so it is saved by the API and
 * its path is typed into the session. And every terminal stays mounted while
 * another tab is showing: unmounting one would drop its screen.
 */
export function TerminalDock({ wide, onToggleWide }: { wide: boolean; onToggleWide: () => void }) {
  const { terms, active, busy, unseen } = useSyncExternalStore(termStore.subscribe, termStore.get, termStore.get)
  const autonomy = useSyncExternalStore(autonomyStore.subscribe, autonomyStore.get, () => null)
  const turnOf = (id: string) => autonomy?.sessions.find(s => s.term_id === id) ?? null
  const [note, setNote] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const attach = useCallback(async (files: File[]) => {
    const id = termStore.get().active
    if (!id || files.length === 0) return
    setNote(`adding ${files.length} file${files.length === 1 ? '' : 's'}…`)
    const paths: string[] = []
    for (const file of files) {
      const saved = await uploadFile(file)
      if (!saved.path) { setNote(`${file.name}: ${saved.detail}`); return }
      paths.push(saved.path)
    }
    // Typed, not sent: the paths land in the prompt you are writing, and
    // you press Enter when the message is the one you mean.
    await sendInput(id, paths.join(' ') + ' ')
    setNote('')
  }, [])

  return (
    <div
      className="h-full flex flex-col font-mono"
      style={{ background: '#070b18', borderLeft: `1px solid ${COLORS.holoBg10}` }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={e => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        void attach([...e.dataTransfer.files])
      }}
      // Capture: an image on the clipboard is taken before the terminal sees
      // the paste. Pasted text is left to the terminal, which handles it.
      onPasteCapture={e => {
        const files = [...e.clipboardData.files]
        if (files.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        void attach(files)
      }}
    >
      <div
        className={`${TYPE.small} flex items-center gap-1 px-2 py-1 flex-shrink-0`}
        style={{ borderBottom: `1px solid ${COLORS.holoBg10}` }}
      >
        <div className="flex gap-1 flex-1 overflow-x-auto scrollbar-hide" style={{ minWidth: 0 }}>
          {terms.map(term => {
            const selected = term.id === active
            const working = term.alive && !!busy[term.id]
            const ready = term.alive && !!unseen[term.id]
            // tare's own account of the turn, when it has one: it knows a
            // stop the supervisor handed back from one it is carrying on.
            const turn = term.alive ? turnOf(term.id) : null
            const said = turn ? turnLabel(turn) : null
            const state = !term.alive ? 'ended'
              : said ? `${said.text}${turn?.why ? `: ${turn.why}` : ''}`
              : working ? 'working' : ready ? 'stopped: finished, or waiting for you' : 'waiting for you'
            return (
              <span
                key={term.id}
                className="flex items-center rounded flex-shrink-0"
                style={{
                  background: selected ? COLORS.tabSelectedBg : 'transparent',
                  border: `1px solid ${selected ? COLORS.tabSelectedBorder : ready ? COLORS.complete : COLORS.holoBg10}`,
                }}
              >
                <button
                  onClick={() => termStore.activate(term.id)}
                  title={`${term.cwd} · ${state}`}
                  className="px-2 py-0.5"
                  style={{
                    background: 'transparent', border: 'none', cursor: 'pointer',
                    color: selected ? COLORS.holoBright : COLORS.textMuted,
                  }}
                >
                  <span
                    className={working ? 'tare-working' : undefined}
                    style={{ color: !term.alive ? COLORS.textFaintest : working ? COLORS.tool_calling : COLORS.complete }}
                  >● </span>
                  {term.title}{term.alive ? '' : ' (ended)'}
                  {working && <span className="sr-only"> (working)</span>}
                  {said
                    ? <span style={{ color: said.color }}> · {said.text}</span>
                    : ready && <span style={{ color: COLORS.complete }}> · ready</span>}
                </button>
                <button
                  onClick={() => void closeTerm(term.id)}
                  aria-label={`close ${term.title}`}
                  title="Close. The conversation stays resumable."
                  className="pr-1.5"
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: COLORS.textMuted }}
                >
                  ✕
                </button>
              </span>
            )
          })}
        </div>
        {note && <span className={TYPE.micro} style={{ color: COLORS.waiting_permission }}>{note}</span>}
        <input
          ref={fileRef} type="file" multiple hidden
          onChange={e => { void attach([...(e.target.files ?? [])]); e.target.value = '' }}
        />
        <button onClick={() => fileRef.current?.click()} style={headerButton} title="Add files to the message you are writing. You can also drop or paste them here.">
          attach
        </button>
        <button onClick={onToggleWide} style={headerButton} title={wide ? 'Share the window with the canvas' : 'Use the whole window'}>
          {wide ? 'split' : 'full'}
        </button>
        <button onClick={() => termStore.setOpen(false)} style={headerButton} title="Hide the panel. Sessions keep running.">
          hide
        </button>
      </div>

      {(() => {
        // Why the tab in front stopped, when the supervisor said: otherwise
        // it is in the session's own scrollback, above whatever came after.
        const turn = active ? turnOf(active) : null
        const said = turn ? turnLabel(turn) : null
        if (!turn || !said || (!turn.why && turn.state !== 'working')) return null
        return (
          <div
            role="status"
            className={`${TYPE.small} px-3 py-1 flex-shrink-0`}
            style={{ borderBottom: `1px solid ${COLORS.holoBg10}`, color: COLORS.textMuted }}
          >
            <span style={{ color: said.color }}>● {said.text}</span>
            {turn.state === 'working'
              ? ' · the supervisor asked for this turn, not you. Type to take it back.'
              : ` · ${turn.why}`}
          </div>
        )
      })()}

      <div className="flex-1 relative" style={{ minHeight: 0 }}>
        {terms.map(term => (
          <div
            key={term.id}
            className="absolute inset-0"
            style={{ display: term.id === active ? 'block' : 'none', padding: '6px 4px 4px 8px' }}
          >
            <TermView term={term} visible={term.id === active} />
          </div>
        ))}
      </div>
    </div>
  )
}

const headerButton: React.CSSProperties = {
  background: 'transparent', border: `1px solid ${COLORS.holoBg10}`, borderRadius: 4,
  color: COLORS.textDim, cursor: 'pointer', padding: '1px 8px', whiteSpace: 'nowrap', flexShrink: 0,
}

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function TermView({ term, visible }: { term: TermInfo; visible: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const fitRef = useRef<(() => void) | null>(null)
  const xtermRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const xterm = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 8000,
      macOptionIsMeta: true,
      theme: {
        background: '#070b18', foreground: '#d6f2ff', cursor: '#66ccff',
        selectionBackground: 'rgba(102, 204, 255, 0.3)',
      },
    })
    const fitter = new FitAddon()
    xterm.loadAddon(fitter)
    xterm.open(host)
    xtermRef.current = xterm

    // Keystrokes go out in order: each send waits for the one before it.
    let outbox = ''
    let sending: Promise<unknown> = Promise.resolve()
    const flush = () => {
      if (!outbox) return
      const data = outbox
      outbox = ''
      sending = sending.then(() => sendInput(term.id, data))
    }
    const typed = xterm.onData(data => { outbox += data; queueMicrotask(flush) })

    let cols = 0, rows = 0
    const fit = () => {
      // Hidden behind another tab it measures nothing, and fitting to
      // nothing would tell the session its window is a few cells wide.
      if (host.offsetWidth === 0 || host.offsetHeight === 0) return
      fitter.fit()
      if (xterm.cols !== cols || xterm.rows !== rows) {
        cols = xterm.cols
        rows = xterm.rows
        void sendResize(term.id, cols, rows)
      }
    }
    fitRef.current = fit
    const observer = new ResizeObserver(() => fit())
    observer.observe(host)
    fit()
    // A terminal has one size, and the last window to set it wins. When this
    // window is the one being used again, it says its size again, so a second
    // window (or anything else that resized the session) does not leave this
    // one drawing a screen laid out for another.
    const reassert = () => {
      if (document.visibilityState !== 'visible') return
      cols = 0
      rows = 0
      fit()
    }
    window.addEventListener('focus', reassert)
    document.addEventListener('visibilitychange', reassert)

    const stream = new EventSource(streamUrl(term.id))
    stream.onmessage = event => { xterm.write(bytesOf(event.data)); noteOutput(term.id) }
    stream.addEventListener('exit', () => {
      stream.close()
      termStore.ended(term.id)
      xterm.write('\r\n\x1b[2m[the session ended; it can be resumed from Sessions or with claude --resume]\x1b[0m\r\n')
    })
    stream.onerror = () => {
      // The browser retries by itself while the API is there. When it is
      // gone for good the terminal is too.
      if (stream.readyState === EventSource.CLOSED) termStore.ended(term.id)
    }

    return () => {
      stream.close()
      window.removeEventListener('focus', reassert)
      document.removeEventListener('visibilitychange', reassert)
      observer.disconnect()
      typed.dispose()
      xterm.dispose()
      xtermRef.current = null
    }
  }, [term.id])

  useEffect(() => {
    if (!visible) return
    fitRef.current?.()
    xtermRef.current?.focus()
  }, [visible])

  return <div ref={hostRef} className="w-full h-full" />
}
