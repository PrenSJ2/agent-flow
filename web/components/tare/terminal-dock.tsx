'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { COLORS } from '@/lib/colors'
import { TYPE } from '@/lib/type'
import { autonomyStore, turnLabel } from '@/lib/autonomy'
import { dismiss, findUrls, linkStore, openIn, ordered } from '@/lib/term/links'
import { watchTerm } from '@/lib/term/streams'
import {
  closeTerm, noteOutput, sendInput, sendResize, termStore, uploadFile, type TermInfo,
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
                    style={{ color: !term.alive ? COLORS.textFaintest : working ? COLORS.tool_calling : said ? said.color : COLORS.complete }}
                  >● </span>
                  {term.title}{term.alive ? '' : ' (ended)'}
                  {working && <span className="sr-only"> (working)</span>}
                  {said
                    ? <span className="sr-only"> ({said.text})</span>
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

      <LinkMenu />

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

/** Where to open a link from a terminal: each browser and Chrome profile. */
function LinkMenu() {
  const link = useSyncExternalStore(linkStore.subscribe, linkStore.get, () => null)
  const list = useSyncExternalStore(linkStore.subscribe, linkStore.browsers, () => null)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    setFailed('')
    if (!link) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(link) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [link])
  if (!link) return null
  const choices = [...ordered(list ?? [], link.url, link.title), { id: 'here', label: 'this browser', profile: '' }]
  const asked = link.x < 0
  const left = asked ? undefined : Math.max(8, Math.min(link.x, window.innerWidth - 330))
  const top = asked ? undefined : Math.max(8, Math.min(link.y + 12, window.innerHeight - 40 - choices.length * 24))
  return (
    <>
      <div className="fixed inset-0" style={{ zIndex: 60 }} onClick={() => dismiss(link)} />
      <div
        role="menu"
        aria-label="open the link in"
        className={`${TYPE.small} fixed flex flex-col rounded py-1`}
        style={{
          zIndex: 61, left, top, width: 320, maxHeight: '70vh', overflowY: 'auto',
          ...(asked ? { right: 16, top: 56 } : {}),
          background: '#0b1224', border: `1px solid ${COLORS.holoBorder12}`, boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
        }}
      >
        <div className="px-3 pb-1 truncate" style={{ color: COLORS.textMuted }} title={link.url}>
          {asked ? `${link.title} wants to open ` : 'open '}<span style={{ color: COLORS.textPrimary }}>{link.url.replace(/^https?:\/\//, '')}</span>
        </div>
        {list === null && <div className="px-3 py-1" style={{ color: COLORS.textMuted }}>finding browsers…</div>}
        {choices.map((b, i) => (
          <button
            key={b.id}
            role="menuitem"
            autoFocus={i === 0}
            onClick={() => void openIn(link, b.id).then(ok => { if (!ok) setFailed(b.label) })}
            className="text-left px-3 py-0.5"
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: i === 0 ? COLORS.holoBright : COLORS.textPrimary }}
          >
            {b.label}
          </button>
        ))}
        <button
          role="menuitem"
          onClick={() => { void navigator.clipboard?.writeText(link.url); dismiss(link) }}
          className="text-left px-3 py-0.5"
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: COLORS.textMuted }}
        >
          copy the link
        </button>
        {failed && <div className="px-3 pt-1" style={{ color: COLORS.waiting_permission }}>could not open it in {failed}</div>}
      </div>
    </>
  )
}

const headerButton: React.CSSProperties = {
  background: 'transparent', border: `1px solid ${COLORS.holoBg10}`, borderRadius: 4,
  color: COLORS.textDim, cursor: 'pointer', padding: '1px 8px', whiteSpace: 'nowrap', flexShrink: 0,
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
      // A link Claude Code marks as one: you choose the browser and profile.
      linkHandler: {
        activate: (event, url) => linkStore.ask({ url, term: term.id, title: term.title, x: event.clientX, y: event.clientY }),
      },
    })
    // A bare address printed by any program (`gcloud auth login` prints one
    // across several rows): the same choice.
    const links = xterm.registerLinkProvider({
      provideLinks(y, done) {
        const buffer = xterm.buffer.active
        const cols = xterm.cols
        let first = y - 1
        while (first > 0 && buffer.getLine(first)?.isWrapped) first -= 1
        let last = y - 1
        while (buffer.getLine(last + 1)?.isWrapped) last += 1
        let text = ''
        for (let row = first; row <= last; row++) text += buffer.getLine(row)?.translateToString(row === last) ?? ''
        const at = (offset: number) => ({ x: (offset % cols) + 1, y: first + Math.floor(offset / cols) + 1 })
        const found = findUrls(text).map(({ url, start, end }) => ({
          text: url,
          range: { start: at(start), end: at(end - 1) },
          decorations: { underline: true, pointerCursor: true },
          activate: (event: MouseEvent) => linkStore.ask({ url, term: term.id, title: term.title, x: event.clientX, y: event.clientY }),
        })).filter(link => link.range.start.y <= y && link.range.end.y >= y)
        done(found.length ? found : undefined)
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
    let hidden = false
    let asserted = 0
    let drawn = false
    const fit = () => {
      // Hidden behind another tab it measures nothing, and fitting to
      // nothing would tell the session its window is a few cells wide.
      if (host.offsetWidth === 0 || host.offsetHeight === 0) { hidden = true; return }
      // Shown again: another window may have resized the session meanwhile,
      // so this one's size is said again even though it has not changed.
      if (hidden) { hidden = false; cols = 0; rows = 0 }
      fitter.fit()
      if (xterm.cols !== cols || xterm.rows !== rows) {
        cols = xterm.cols
        rows = xterm.rows
        asserted = Date.now()
        // The first size this window sends also asks for a redraw, so the
        // replayed history is replaced by a screen drawn for this width.
        void sendResize(term.id, cols, rows, !drawn)
        drawn = true
      }
    }
    fitRef.current = () => { cols = 0; rows = 0; fit() }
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
    // Focus alone is not enough: a window that never lost focus never hears
    // that another one (the phone, a second browser) took the size, and goes
    // on drawing at that size. Clicking or typing in a terminal is using it,
    // so it says its size again then -- at most once a second while typing.
    // Setting a terminal to the size it already has changes nothing.
    // Keys and pastes, not `onData`: xterm also answers the program's own
    // queries through `onData`, and a window nobody is using would answer
    // too and take the size back.
    let claimed = 0
    function claim() {
      const now = Date.now()
      if (now - claimed < 1000) return
      claimed = now
      reassert()
    }
    host.addEventListener('pointerdown', claim)
    host.addEventListener('wheel', claim, { passive: true })
    host.addEventListener('paste', claim, true)
    const keyed = xterm.onKey(() => claim())

    const stopWatching = watchTerm(term.id, {
      data: bytes => { xterm.write(bytes); noteOutput(term.id) },
      exit: () => {
        termStore.ended(term.id)
        xterm.write('\r\n\x1b[2m[the session ended; it can be resumed from Sessions or with claude --resume]\x1b[0m\r\n')
      },
    })

    return () => {
      stopWatching()
      window.removeEventListener('focus', reassert)
      document.removeEventListener('visibilitychange', reassert)
      host.removeEventListener('pointerdown', claim)
      host.removeEventListener('wheel', claim)
      host.removeEventListener('paste', claim, true)
      keyed.dispose()
      observer.disconnect()
      typed.dispose()
      links.dispose()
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
