/**
 * Every terminal's output over one connection to tare.
 *
 * A browser keeps about six connections open to one host. With one stream
 * per terminal, six tabs used them all, and everything else the page asked
 * tare (the tab list, whose turn it is, a link to open) waited for ever.
 * What each terminal printed is kept here too, so a terminal view that is
 * drawn again later starts from all of it.
 */
import { CONSOLE_URL } from '../routing/api'

interface Viewer { data: (bytes: Uint8Array) => void; exit: () => void }

const KEEP = 2 * 1024 * 1024
const seen = new Map<string, { at: number; chunks: Uint8Array[]; size: number; ended: boolean }>()
const viewers = new Map<string, Viewer>()
let source: EventSource | null = null
let retry: ReturnType<typeof setTimeout> | null = null

function bytesOf(base64: string): Uint8Array {
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function connect(): void {
  if (source || typeof EventSource === 'undefined') return
  const from = [...seen].map(([id, s]) => `${id}:${s.at}`).join(',')
  source = new EventSource(`${CONSOLE_URL}/api/term/streams${from ? `?from=${encodeURIComponent(from)}` : ''}`)
  source.onmessage = event => {
    let msg: { id?: string; b?: string; at?: number }
    try { msg = JSON.parse(event.data) } catch { return }
    if (!msg.id || !msg.b) return
    const bytes = bytesOf(msg.b)
    const kept = seen.get(msg.id) ?? { at: 0, chunks: [], size: 0, ended: false }
    kept.at = msg.at ?? kept.at + bytes.length
    kept.chunks.push(bytes)
    kept.size += bytes.length
    while (kept.size > KEEP && kept.chunks.length > 1) kept.size -= kept.chunks.shift()!.length
    seen.set(msg.id, kept)
    viewers.get(msg.id)?.data(bytes)
  }
  source.addEventListener('exit', event => {
    let msg: { id?: string }
    try { msg = JSON.parse((event as MessageEvent).data) } catch { return }
    if (!msg.id) return
    const kept = seen.get(msg.id) ?? { at: 0, chunks: [], size: 0, ended: false }
    kept.ended = true
    seen.set(msg.id, kept)
    viewers.get(msg.id)?.exit()
  })
  source.onerror = () => {
    // Reconnected by hand, so it asks only for what it has not had.
    source?.close()
    source = null
    if (!retry && viewers.size) retry = setTimeout(() => { retry = null; connect() }, 1500)
  }
}

/** Show one terminal's output: all of it so far, then as it comes. */
export function watchTerm(id: string, viewer: Viewer): () => void {
  viewers.set(id, viewer)
  const kept = seen.get(id)
  if (kept) {
    for (const chunk of kept.chunks) viewer.data(chunk)
    if (kept.ended) viewer.exit()
  }
  connect()
  return () => {
    if (viewers.get(id) === viewer) viewers.delete(id)
  }
}

/** A terminal that is gone for good: forget what it printed. */
export function forgetTerm(id: string): void {
  seen.delete(id)
}
