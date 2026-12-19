import { CONSOLE_URL } from './routing/api'

/**
 * Files sent along with a message to a session or an orchestrator.
 *
 * A browser hands over a file's contents and never its path, so each file is
 * saved on this Mac by tare (`POST /v1/attachments`, the same call the phone
 * makes) and the session is told where it is. Claude Code reads a file by
 * path, images included.
 */

/** tare's limits, checked here first so the answer is quick and plain. */
export const MAX_BYTES = 6 * 1024 * 1024
export const MAX_PER_MESSAGE = 10

export interface Attached {
  id: string
  name: string
  /** Where tare saved it on this Mac. */
  path: string
  size: number
}

export function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** A name for what was pasted: a clipboard image is always called "image.png". */
export function nameOf(file: File, at = new Date()): string {
  if (file.name && !/^image\.(png|jpe?g|gif|webp|tiff?)$/i.test(file.name)) return file.name
  const stamp = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const ext = /\/(png|jpe?g|gif|webp|tiff?)$/i.exec(file.type)?.[1]?.replace('jpeg', 'jpg') ?? 'png'
  return `pasted-${stamp}.${ext}`
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export async function uploadAttachment(file: File): Promise<{ file: Attached | null; detail: string }> {
  const name = nameOf(file)
  if (file.size === 0) return { file: null, detail: `${name} is empty.` }
  if (file.size > MAX_BYTES) return { file: null, detail: `${name} is ${sizeText(file.size)}; the limit is 6 MB.` }
  try {
    const data = base64(new Uint8Array(await file.arrayBuffer()))
    const r = await fetch(`${CONSOLE_URL}/v1/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, data }),
    })
    const body = await r.json().catch(() => ({})) as Partial<Attached> & { error?: { message?: string } }
    if (!r.ok || !body.id || !body.path) {
      return { file: null, detail: `${name}: ${body.error?.message ?? `tare said ${r.status}`}` }
    }
    return { file: { id: body.id, name: body.name ?? name, path: body.path, size: body.size ?? file.size }, detail: '' }
  } catch {
    return { file: null, detail: 'tare could not be reached' }
  }
}

/**
 * Which of what was pasted to attach. A screenshot has no text with it, so it
 * is attached. Any other text is what was meant (Excel, Numbers and Word put
 * a picture of the selection beside it), so it is pasted as text. The one
 * exception is text that is only the files' names, which is how Finder
 * offers a copied file.
 */
export function pastedFiles(files: File[], text: string): File[] {
  if (files.length === 0) return []
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length === 0) return files
  const names = new Set(files.map(f => f.name))
  return lines.every(l => names.has(l)) ? files : []
}
