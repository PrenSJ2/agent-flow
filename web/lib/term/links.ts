/**
 * Where a link from a terminal opens. The page is one browser profile; a
 * sign-in often belongs in another, so a link is offered as a choice of
 * tare's list of browsers and Chrome profiles, and the OS opens it there.
 */
import { CONSOLE_URL } from '../routing/api'

export interface Browser { id: string; label: string; profile: string }
export interface LinkAsk { url: string; term: string; title: string; x: number; y: number }

let asking: LinkAsk | null = null
let browsers: Browser[] | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(fn => fn())

export const linkStore = {
  get: (): LinkAsk | null => asking,
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn) } },
  ask(link: LinkAsk): void { asking = link; emit(); void loadBrowsers() },
  close(): void { asking = null; emit() },
  browsers: (): Browser[] | null => browsers,
}

async function loadBrowsers(): Promise<void> {
  if (browsers) return
  try {
    const res = await fetch(`${CONSOLE_URL}/api/browsers`, { cache: 'no-store' })
    const body = res.ok ? await res.json() as { browsers?: Browser[] } : {}
    browsers = Array.isArray(body.browsers) ? body.browsers : []
  } catch { browsers = [] }
  emit()
}

const LAST_KEY = 'tare.link-browser'

function hostOf(url: string): string {
  try { return new URL(url).host } catch { return '' }
}

/** The browser last used for this site, else for anything. */
export function lastChoice(url: string): string {
  try {
    const all = JSON.parse(window.localStorage.getItem(LAST_KEY) || '{}') as Record<string, string>
    return all[hostOf(url)] || all['*'] || ''
  } catch { return '' }
}

function remember(url: string, browser: string): void {
  try {
    const all = JSON.parse(window.localStorage.getItem(LAST_KEY) || '{}') as Record<string, string>
    all[hostOf(url)] = browser
    all['*'] = browser
    window.localStorage.setItem(LAST_KEY, JSON.stringify(all))
  } catch { /* private mode */ }
}

/**
 * The order to offer them in: last used for this site, then a Chrome
 * profile named like the session's project, then the rest as listed.
 */
export function ordered(list: Browser[], url: string, title: string): Browser[] {
  const last = lastChoice(url)
  const project = title.toLowerCase()
  const rank = (b: Browser) => (b.id === last ? 0
    : project && b.profile && (b.profile.toLowerCase().includes(project) || project.includes(b.profile.toLowerCase())) ? 1
      : 2)
  return [...list].sort((a, b) => rank(a) - rank(b))
}

async function post(body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`${CONSOLE_URL}/api/term/link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return res.ok && (await res.json() as { ok?: boolean }).ok === true
  } catch { return false }
}

export async function openIn(link: LinkAsk, browser: string): Promise<boolean> {
  linkStore.close()
  if (browser === 'here') {
    window.open(link.url, '_blank', 'noopener')
    void post({ url: link.url, term: link.term, dismiss: true })
    remember(link.url, browser)
    return true
  }
  const ok = await post({ url: link.url, term: link.term, browser })
  if (ok) remember(link.url, browser)
  return ok
}

export function dismiss(link: LinkAsk): void {
  linkStore.close()
  void post({ url: link.url, term: link.term, dismiss: true })
}

/** Links a program in a terminal asked to open, each offered once. */
const offered = new Set<string>()
export function offerAsked(terms: { id: string; title: string; link: string }[]): void {
  for (const t of terms) {
    if (!t.link || offered.has(`${t.id} ${t.link}`)) continue
    offered.add(`${t.id} ${t.link}`)
    linkStore.ask({ url: t.link, term: t.id, title: t.title, x: -1, y: -1 })
    return
  }
}

const URL_RE = /https?:\/\/[^\s"'<>`\]\)]+[^\s"'<>`\]\).,;:!?]/g

/** The http(s) links in a line of text, as [start, end) offsets. */
export function findUrls(text: string): { url: string; start: number; end: number }[] {
  return [...text.matchAll(URL_RE)].map(m => ({ url: m[0], start: m.index!, end: m.index! + m[0].length }))
}
