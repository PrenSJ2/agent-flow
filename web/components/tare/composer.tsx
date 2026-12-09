'use client'

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { COLORS } from '@/lib/colors'
import { TYPE } from '@/lib/type'
import { submitPrompt } from '@/hooks/use-routing'
import { loadProjects, type ProjectChoice, type PromptOutcome, type PromptRequest } from '@/lib/routing/api'
import { chooseDirectory, openTerm, termStore, uploadFile, type TermPlace } from '@/lib/term/store'
import { describeRoute } from '@/lib/routing/route-path'
import { routingStore } from '@/lib/routing/store'
import { showRouting } from '@/lib/tare-bus'
import { AUTONOMY, WAITING_COLOR, autonomyNotes, autonomyStore, setAutonomy, waitingOnYou, type AutonomyLevel } from '@/lib/autonomy'
import { TONE_COLOR } from '../agent-visualizer/routing/route-detail'

/**
 * The prompt bar: where a conversation with Claude Code is started.
 *
 * Docked under every tab. Type what you want and the router picks the
 * project -- or pick one from the list, or choose any folder -- and a real
 * Claude Code session opens there, in the terminal panel, with your prompt
 * as its first message. From then on you are talking to Claude Code itself.
 *
 * With a project chosen and nothing typed, it just opens the project: a new
 * conversation with nothing said yet.
 *
 * Files and images can be pasted, dropped or attached, as in Claude Code.
 * A browser hands over a file's contents and never its path, so each one is
 * saved by the API and its path goes at the end of the message.
 *
 * "autonomy" is how far the sessions carry on without you: one dial for
 * every Claude Code tab, coloured by where it is set so it cannot be left up
 * unnoticed. tare holds it, so it is the same in every window.
 *
 * "route only" is the opt-out: it shows where a prompt would go and starts
 * nothing. The choice is remembered.
 */

const LAUNCH_KEY = 'tare.launch'
const CHOOSE = '__choose__'
const CHOSEN = '__chosen__'

function storedLaunch(): boolean {
  try { return window.localStorage.getItem(LAUNCH_KEY) !== 'off' } catch { return true }
}

export function Composer({ onShowCanvas }: { onShowCanvas: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [launch, setLaunchState] = useState(true)
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<{ outcome: PromptOutcome; request: PromptRequest } | null>(null)
  const [note, setNote] = useState('')
  const [projects, setProjects] = useState<ProjectChoice[]>([])
  const [target, setTarget] = useState('')
  /** A folder picked with "other": used when `target` is CHOSEN. */
  const [folder, setFolder] = useState('')
  /** Files pasted, dropped or attached, saved and waiting to be sent. */
  const [files, setFiles] = useState<{ name: string; path: string }[]>([])
  const [adding, setAdding] = useState(0)
  const autonomy = useSyncExternalStore(autonomyStore.subscribe, autonomyStore.get, () => null)
  const inputId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const attach = useCallback(async (picked: File[]) => {
    if (picked.length === 0) return
    setNote('')
    setAdding(n => n + picked.length)
    for (const file of picked) {
      const saved = await uploadFile(file)
      setAdding(n => n - 1)
      if (saved.path) setFiles(held => [...held, { name: file.name || 'pasted image', path: saved.path! }])
      else setNote(`${file.name || 'the pasted file'}: ${saved.detail || 'could not be added'}`)
    }
    inputRef.current?.focus()
  }, [])

  useEffect(() => { setLaunchState(storedLaunch()) }, [])
  const setLaunch = useCallback((next: boolean) => {
    setLaunchState(next)
    try { window.localStorage.setItem(LAUNCH_KEY, next ? 'on' : 'off') } catch { /* private mode */ }
  }, [])

  const turnAutonomy = useCallback(async (level: AutonomyLevel) => {
    const out = await setAutonomy(level)
    if (out.state) autonomyStore.set(out.state)
    // Said here when it did not take, or when a session will not follow it.
    const notes = out.state ? autonomyNotes(out.state) : []
    setNote(!out.ok ? out.detail || 'The autonomy level could not be changed.' : notes.join(' · '))
  }, [])

  const refreshProjects = useCallback(() => {
    void loadProjects((input, init) => fetch(input, init)).then(found => {
      if (found.length) setProjects(found)
    })
  }, [])
  useEffect(refreshProjects, [refreshProjects])

  const pick = useCallback(async (value: string) => {
    if (value !== CHOOSE) { setTarget(value); return }
    setNote('choose a folder in the dialog that just opened…')
    const chosen = await chooseDirectory()
    // No dialog on this system, or it failed: the path can still be typed.
    const path = chosen.path
      ?? (chosen.detail.includes('no folder was chosen') ? null : window.prompt('Folder to open (the whole path):')?.trim() || null)
    setNote('')
    if (path) { setFolder(path); setTarget(CHOSEN) }
    inputRef.current?.focus()
  }, [])

  const reveal = useCallback((routeId: string) => {
    // Selected first: the panel opens on whatever is selected when the
    // routing view becomes the one on screen.
    routingStore.select({ type: 'route', id: routeId })
    onShowCanvas()
    showRouting()
  }, [onShowCanvas])

  /** Open Claude Code somewhere, and say so here if it could not be. */
  const open = useCallback(async (place: TermPlace) => {
    const opened = await openTerm(place)
    if (opened.ok) { setPrompt(''); setFiles([]) }
    else setNote(opened.detail || 'Claude Code could not be started.')
    return opened.ok
  }, [])

  const send = useCallback(async (text: string, where: string) => {
    if (sending) return
    setAnswer(null)
    setNote('')
    const named = where && where !== CHOSEN ? where : undefined
    // What the session is told: the words, then where the files are.
    const full = [text, files.map(f => f.path).join(' ')].filter(Boolean).join('\n\n')
    if (where === CHOSEN) {
      // A folder you chose yourself: there is nothing for the router to decide.
      if (!folder) return
      setSending(true)
      await open({ path: folder, prompt: full })
    } else if (!text) {
      // Nothing typed and a project picked: open it, with nothing said yet
      // (or with just the files).
      if (!named) {
        if (files.length) setNote('Say what you want done with it, or pick a project to open it in.')
        return
      }
      setSending(true)
      await open({ station: 'project', project: named, prompt: full })
    } else if (launch) {
      // Every node is a Claude Code session. A prompt goes to the router's,
      // which answers it or hands it to a project; one you addressed to a
      // project yourself goes straight to that project's orchestrator.
      setSending(true)
      await open(named
        ? { station: 'project', project: named, prompt: full }
        : { station: 'router', prompt: full })
      routingStore.select(null)
    } else {
      setSending(true)
      const request: PromptRequest = { prompt: text, target: named, launch: false }
      const outcome = await submitPrompt(request)
      const route = outcome.state === 'unreachable' ? null : outcome.route
      const placed = outcome.state === 'routed' && route !== null
        && (route.kind === 'project' || route.kind === 'new')
      if (placed && route && launch) {
        // Routed to a project: Claude Code opens there with the prompt.
        await open({ route: route.id, prompt: full })
        // The conversation is in the terminal panel now; the routes panel is
        // not opened over what is left of the canvas. The route is still
        // drawn there, and one click on it opens the detail.
        routingStore.select(null)
        showRouting()
      } else {
        // Route only, or no project settled on: say where it went, or ask.
        if (outcome.state === 'routed' && placed) setPrompt('')
        setAnswer({ outcome, request })
        if (route) { routingStore.select({ type: 'route', id: route.id }); showRouting() }
      }
    }
    setSending(false)
  }, [sending, folder, launch, open, files])

  // "/" focuses the bar from anywhere that is not already a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    const focus = () => inputRef.current?.focus()
    window.addEventListener('keydown', onKey)
    window.addEventListener('tare:focus-prompt', focus)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('tare:focus-prompt', focus)
    }
  }, [])

  const text = prompt.trim()
  const submit = () => send(text, target)
  const idle = sending || adding > 0 || (!text && !target && files.length === 0)
  const accent = launch ? COLORS.holoBase : COLORS.textMuted
  const dial = AUTONOMY[autonomy?.level ?? 'normal']
  const armed = autonomy !== null && autonomy.level !== 'normal'
  const dialTitle = !autonomy ? 'Autonomy needs a newer tare: update it and run `tare up` again.'
    : !autonomy.available ? autonomy.detail
    : [`Autonomy ${dial.label}, for every Claude Code tab. ${dial.means}`, ...autonomyNotes(autonomy)].join('\n')
  const waiting = waitingOnYou(autonomy)
  const folderName = folder.replace(/\/+$/, '').split('/').pop() || folder

  return (
    <div
      className="flex-shrink-0 font-mono"
      style={{ borderTop: `1px solid ${COLORS.holoBg10}`, background: COLORS.panelBg }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={e => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        void attach([...e.dataTransfer.files])
      }}
    >
      <div className="mx-auto flex flex-col gap-2 px-3 py-2" style={{ maxWidth: 980 }}>
        {note && (
          <div role="status" className={`${TYPE.small} px-1`} style={{ color: COLORS.waiting_permission }}>
            {note}
          </div>
        )}

        {waiting.length > 0 && (
          <div role="status" className={`${TYPE.small} flex items-center gap-2 px-1 truncate`} style={{ color: COLORS.textMuted }}>
            <span style={{ color: WAITING_COLOR }}>● waiting on you</span>
            {waiting.map(s => (
              <button
                key={s.session_id}
                onClick={() => { if (s.term_id) termStore.activate(s.term_id) }}
                title={s.why ? `${s.why}\n\nOpen this tab.` : 'It stopped and the next move is yours. Open this tab.'}
                style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', color: COLORS.textPrimary }}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}

        {(files.length > 0 || adding > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            {files.map(file => (
              <span
                key={file.path}
                title={file.path}
                className={`${TYPE.micro} flex items-center gap-1 px-1.5 py-0.5 rounded`}
                style={{ border: `1px solid ${COLORS.holoBorder12}`, color: COLORS.textPrimary }}
              >
                {file.name}
                <button
                  onClick={() => setFiles(held => held.filter(f => f.path !== file.path))}
                  aria-label={`remove ${file.name}`}
                  style={{ background: 'transparent', border: 'none', padding: 0, color: COLORS.textMuted, cursor: 'pointer' }}
                >
                  ✕
                </button>
              </span>
            ))}
            {adding > 0 && (
              <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>
                adding {adding} file{adding === 1 ? '' : 's'}…
              </span>
            )}
          </div>
        )}

        {answer && (
          <Answer
            outcome={answer.outcome}
            launch={launch}
            onDismiss={() => setAnswer(null)}
            onReveal={reveal}
            // A candidate is an answer to "which project?": the same prompt
            // again with the project named.
            onTarget={name => void send(answer.request.prompt, name)}
          />
        )}

        <div
          className="tare-composer flex items-end gap-2 rounded-md px-2 py-1.5"
          style={{ background: COLORS.holoBg05, border: `1px solid ${armed ? dial.color : COLORS.holoBorder12}` }}
        >
          <select
            value={target}
            onChange={e => void pick(e.target.value)}
            onFocus={refreshProjects}
            disabled={sending}
            aria-label="Project"
            title={target === CHOSEN ? folder : 'Where the conversation starts. Leave it on auto and tare picks.'}
            className={`${TYPE.small} px-1.5 py-1 rounded flex-shrink-0`}
            style={{
              background: 'transparent', color: target ? COLORS.holoBright : COLORS.textMuted,
              border: `1px solid ${COLORS.holoBg10}`, maxWidth: 190, cursor: 'pointer',
            }}
          >
            <option value="">auto: tare picks</option>
            {folder && <option value={CHOSEN}>{folderName} (folder)</option>}
            <option value={CHOOSE}>other: choose a folder…</option>
            {projects.some(p => p.live_sessions) && (
              <optgroup label="Open now">
                {projects.filter(p => p.live_sessions).map(project => (
                  <option key={project.name} value={project.name}>
                    {project.name} ({project.live_sessions} open)
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Projects">
              {projects.filter(p => !p.live_sessions).map(project => (
                <option key={project.name} value={project.name}>{project.name}</option>
              ))}
            </optgroup>
          </select>
          <label htmlFor={inputId} className={`${TYPE.body} pb-1 select-none`} style={{ color: accent }} aria-label="Prompt for tare">
            ›
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            value={prompt}
            rows={Math.min(6, Math.max(1, prompt.split('\n').length))}
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => {
              // Enter sends, Shift+Enter breaks the line -- and not while an
              // input method is composing, where Enter confirms a character.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!idle) void submit()
              }
            }}
            disabled={sending}
            onPaste={e => {
              // An image or file on the clipboard is attached; text is pasted as text.
              const pasted = [...e.clipboardData.files]
              if (pasted.length === 0) return
              e.preventDefault()
              void attach(pasted)
            }}
            placeholder={target
              ? 'Say what you want, or press Enter to just open it'
              : 'Say what you want; tare picks the project'}
            title="Enter sends, Shift+Enter breaks the line. Cmd+K or / comes here from anywhere."
            className={`${TYPE.body} flex-1 py-1`}
            style={{
              resize: 'none', minWidth: 0, background: 'transparent', border: 'none',
              color: COLORS.textPrimary, outline: 'none',
            }}
          />
          <input
            ref={fileRef} type="file" multiple hidden
            onChange={e => { void attach([...(e.target.files ?? [])]); e.target.value = '' }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={sending}
            title="Add files or images to the message. You can also paste or drop them here."
            className={`${TYPE.small} px-2 py-1 rounded flex-shrink-0`}
            style={{ background: 'transparent', border: `1px solid ${COLORS.holoBg10}`, color: COLORS.textMuted, cursor: 'pointer' }}
          >
            attach
          </button>
          <select
            value={autonomy?.level ?? 'normal'}
            onChange={e => void turnAutonomy(e.target.value as AutonomyLevel)}
            disabled={!autonomy?.available}
            aria-label="Autonomy"
            title={dialTitle}
            className={`${TYPE.small} px-1.5 py-1 rounded flex-shrink-0`}
            style={{
              background: dial.tint, color: dial.color, border: `1px solid ${armed ? dial.color : COLORS.holoBg10}`,
              cursor: autonomy?.available ? 'pointer' : 'not-allowed', fontWeight: armed ? 600 : 400,
            }}
          >
            <option value="normal">autonomy: off</option>
            <option value="medium">autonomy: medium</option>
            <option value="high">autonomy: high</option>
          </select>
          <button
            type="button"
            onClick={() => setLaunch(!launch)}
            aria-pressed={!launch}
            disabled={sending}
            title={launch
              ? 'Sending opens Claude Code in the project. Click to only see where a prompt would go.'
              : 'Route only: shows where the prompt would go and starts nothing. Click to open sessions again.'}
            className={`${TYPE.small} px-2 py-1 rounded flex-shrink-0`}
            style={{
              background: launch ? 'transparent' : 'rgba(255, 170, 51, 0.14)',
              border: `1px solid ${launch ? COLORS.holoBg10 : COLORS.waiting_permission}`,
              color: launch ? COLORS.textMuted : COLORS.waiting_permission,
              cursor: 'pointer',
            }}
          >
            {launch ? 'route only: off' : 'route only: on'}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={idle}
            className={`${TYPE.small} px-3 py-1 rounded flex-shrink-0`}
            style={{
              background: COLORS.playBtnBg, border: `1px solid ${COLORS.playBtnBorder}`,
              color: COLORS.holoBright, cursor: idle ? 'default' : 'pointer', opacity: idle ? 0.5 : 1,
            }}
          >
            {sending ? 'opening…' : !text && target ? 'open ↵' : launch || target === CHOSEN ? 'send ↵' : 'route ↵'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Answer({ outcome, launch, onDismiss, onTarget, onReveal }: {
  outcome: PromptOutcome
  /** The launch switch as it stands, which is what a candidate click sends. */
  launch: boolean
  onDismiss: () => void
  onTarget: (project: string) => void
  onReveal: (routeId: string) => void
}) {
  const route = outcome.state === 'unreachable' ? null : outcome.route
  const path = route ? describeRoute(route) : null

  let headline: string
  let color: string
  if (outcome.state === 'unreachable') {
    headline = outcome.message
    color = COLORS.waiting_permission
  } else if (outcome.state === 'declined' && !path) {
    headline = outcome.routerMissing
      ? 'The router is not installed in this tare, so the prompt was not routed.'
      : outcome.detail || 'tare did not route this prompt.'
    color = COLORS.error
  } else if (path) {
    // Declined with a route in hand: it was routed and something after that
    // failed. The route says how far it got; the reason says what failed.
    headline = path.outcome
    color = outcome.state === 'declined' ? COLORS.error : TONE_COLOR[path.tone]
  } else {
    headline = 'tare accepted the prompt and returned no route.'
    color = COLORS.textDim
  }
  headline = headline.charAt(0).toUpperCase() + headline.slice(1)

  // One reason, the most specific there is: what the project's orchestrator
  // decided if it got that far, otherwise why the router sent or stopped it.
  const reason = route && path
    ? (path.stoppedAt !== 'router' && route.dispatch?.reason) || path.hops[0]?.reason || path.stopReason || ''
    : ''
  const knowledge = route?.knowledge ?? []
  const ambiguous = route?.kind === 'ambiguous' && route.candidates.length > 0

  return (
    <div role="status" className={`${TYPE.small} flex flex-col gap-1.5 px-1`}>
      <div className="flex items-baseline gap-3">
        <span className="flex-shrink-0" style={{ color }}>{headline}</span>
        <span className="flex-1 truncate" style={{ color: COLORS.textMuted, minWidth: 0 }} title={reason}>
          {reason}
        </span>
        {route && (
          <button
            onClick={() => onReveal(route.id)}
            className={`${TYPE.micro} flex-shrink-0`}
            style={{ background: 'transparent', border: 'none', padding: 0, color: COLORS.holoBase, cursor: 'pointer' }}
          >
            show on canvas
          </button>
        )}
        <button
          onClick={onDismiss}
          aria-label="dismiss the answer"
          className={`${TYPE.micro} flex-shrink-0`}
          style={{ background: 'transparent', border: 'none', color: COLORS.textMuted, cursor: 'pointer' }}
        >
          ✕
        </button>
      </div>

      {(knowledge.length > 0 || ambiguous) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {knowledge.length > 0 && (
            <>
              <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>using what you saved</span>
              {knowledge.map(k => (
                <span
                  key={k.name}
                  title={k.reason}
                  className={`${TYPE.micro} px-1.5 py-0.5 rounded`}
                  style={{ border: `1px solid ${COLORS.resultBorder}`, background: COLORS.resultBg, color: COLORS.complete }}
                >
                  {k.name}
                </span>
              ))}
            </>
          )}
          {/* An ambiguous route is a question back, and the candidates are its
              answers: one click resends the same prompt with the target named,
              which the router does not second-guess. */}
          {ambiguous && route && (
            <>
              <span className={TYPE.micro} style={{ color: COLORS.textMuted }}>
                which project?
              </span>
              {route.candidates.map(candidate => (
                <button
                  key={candidate.name}
                  onClick={() => onTarget(candidate.name)}
                  title={candidate.why}
                  aria-label={launch
                    ? `route it to ${candidate.name} and launch a session`
                    : `route it to ${candidate.name}, starting nothing`}
                  className={`${TYPE.micro} px-1.5 py-0.5 rounded`}
                  style={{
                    background: 'transparent', color: COLORS.textPrimary,
                    border: `1px solid ${COLORS.holoBorder12}`, cursor: 'pointer',
                  }}
                >
                  {candidate.name}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
