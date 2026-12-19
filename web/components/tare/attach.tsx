'use client'

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react'
import { IOS } from '@/lib/ios'
import {
  MAX_PER_MESSAGE, pastedFiles, uploadAttachment, type Attached,
} from '@/lib/attachments'

/**
 * Pasting, dropping and picking files for a message, shared by the places you
 * talk to Claude Code from: a session's reply bar and a project's
 * orchestrator. Each file is saved by tare as soon as it is added and waits
 * here, with a preview if it is an image, until the message goes.
 */

export interface Held extends Attached {
  /** An object URL for an image, to show it. */
  preview?: string
}

export function useAttachments() {
  const [files, setFiles] = useState<Held[]>([])
  const [adding, setAdding] = useState(0)
  const [problem, setProblem] = useState('')
  /** Files held or being added: counted as they are asked for, not as they render. */
  const used = useRef(0)
  const alive = useRef(true)
  const previews = useRef(new Set<string>())

  // Object URLs are released when the files go and when this view does.
  useEffect(() => {
    alive.current = true
    const urls = previews.current
    return () => { alive.current = false; urls.forEach(u => URL.revokeObjectURL(u)); urls.clear() }
  }, [])

  const add = useCallback(async (picked: File[]) => {
    if (picked.length === 0) return
    const problems: string[] = []
    const take = picked.slice(0, Math.max(0, MAX_PER_MESSAGE - used.current))
    if (take.length < picked.length) problems.push(`At most ${MAX_PER_MESSAGE} files go in one message.`)
    used.current += take.length
    setProblem(problems.join(' '))
    setAdding(n => n + take.length)
    for (const file of take) {
      const saved = await uploadAttachment(file)
      if (!alive.current) return
      setAdding(n => n - 1)
      if (saved.file) {
        let preview: string | undefined
        if (file.type.startsWith('image/')) {
          preview = URL.createObjectURL(file)
          previews.current.add(preview)
        }
        const held = { ...saved.file, preview }
        setFiles(list => [...list, held])
      } else {
        used.current -= 1
        problems.push(saved.detail)
        setProblem(problems.join(' '))
      }
    }
  }, [])

  const remove = useCallback((id: string) => {
    used.current = Math.max(0, used.current - 1)
    setFiles(list => {
      const gone = list.find(f => f.id === id)
      if (gone?.preview) { URL.revokeObjectURL(gone.preview); previews.current.delete(gone.preview) }
      return list.filter(f => f.id !== id)
    })
  }, [])

  /** Drop what was sent (by id), or everything. Files added meanwhile stay. */
  const clear = useCallback((ids?: string[]) => {
    setFiles(list => {
      const gone = list.filter(f => !ids || ids.includes(f.id))
      for (const f of gone) {
        if (f.preview) { URL.revokeObjectURL(f.preview); previews.current.delete(f.preview) }
      }
      used.current = Math.max(0, used.current - gone.length)
      return list.filter(f => !gone.includes(f))
    })
    setProblem('')
  }, [])

  /** For the field you type in: a pasted image is attached, text is pasted. */
  const onPaste = useCallback((e: ClipboardEvent) => {
    const take = pastedFiles([...e.clipboardData.files], e.clipboardData.getData('text/plain'))
    if (take.length === 0) return
    e.preventDefault()
    void add(take)
  }, [add])

  /** For the area around it: dropping files on it attaches them. */
  const drop = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() },
    onDrop: (e: DragEvent) => {
      if (e.dataTransfer.files.length === 0) return
      e.preventDefault()
      void add([...e.dataTransfer.files])
    },
  }

  return { files, adding, problem, add, remove, clear, onPaste, drop, full: files.length + adding >= MAX_PER_MESSAGE }
}

export type Attachments = ReturnType<typeof useAttachments>

/** The paperclip: opens the file dialog. */
export function AttachButton({ attach, disabled }: { attach: Attachments; disabled?: boolean }) {
  const picker = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={picker} type="file" multiple hidden
        onChange={e => { void attach.add([...(e.target.files ?? [])]); e.target.value = '' }}
      />
      <button
        type="button"
        onClick={() => picker.current?.click()}
        disabled={disabled || attach.full}
        aria-label="Attach files"
        title="Add files or images to the message. You can also paste or drop them here."
        className="tare-tool flex items-center justify-center flex-shrink-0"
        style={{ width: 28, height: 28, color: IOS.secondaryText }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M13 7.5 8.2 12.3a3.2 3.2 0 0 1-4.5-4.5l5-5a2.1 2.1 0 0 1 3 3l-5 5a1 1 0 0 1-1.5-1.5L9.8 4.7" />
        </svg>
      </button>
    </>
  )
}

/** What is attached so far, each removable; and what went wrong, if anything. */
export function AttachTray({ attach }: { attach: Attachments }): ReactNode {
  if (attach.files.length === 0 && attach.adding === 0 && !attach.problem) return null
  return (
    <div className="flex flex-col gap-1.5">
      {(attach.files.length > 0 || attach.adding > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {attach.files.map(file => (
            <span
              key={file.id}
              title={file.path}
              className="relative flex items-center gap-1.5"
              style={{
                background: IOS.surfaceSecondary, borderRadius: 10, overflow: 'hidden',
                padding: file.preview ? 0 : '5px 8px', fontSize: 12, color: IOS.text,
              }}
            >
              {file.preview
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={file.preview} alt={file.name} style={{ height: 52, maxWidth: 120, objectFit: 'cover', display: 'block' }} />
                : file.name}
              <button
                type="button"
                onClick={() => attach.remove(file.id)}
                aria-label={`Remove ${file.name}`}
                className="flex items-center justify-center"
                style={file.preview
                  ? { position: 'absolute', top: 3, right: 3, width: 16, height: 16, borderRadius: 8, border: 'none',
                      background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 9, cursor: 'pointer', padding: 0 }
                  : { background: 'transparent', border: 'none', padding: 0, color: IOS.secondaryText, cursor: 'pointer' }}
              >
                ✕
              </button>
            </span>
          ))}
          {attach.adding > 0 && (
            <span style={{ fontSize: 12, color: IOS.secondaryText }}>
              adding {attach.adding} file{attach.adding === 1 ? '' : 's'}…
            </span>
          )}
        </div>
      )}
      {attach.problem && (
        <div role="status" style={{ fontSize: 12.5, color: IOS.destructive }}>{attach.problem}</div>
      )}
    </div>
  )
}
