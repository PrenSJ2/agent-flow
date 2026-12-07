'use client'

import { useMemo, useState } from 'react'
import { COLORS } from '@/lib/colors'
import { HEADING } from '@/lib/type'
import { useHarness } from '@/hooks/use-harness'
import { Stats, Unreachable } from './skills-page'
import { Preferences } from './preferences'

/**
 * What the tooling has learned about itself.
 *
 * Machine-wide, not session-scoped — which is why this is a page rather than a
 * panel beside the agent canvas. It is also deliberately NOT project facts:
 * those belong in a project's own CLAUDE.md, where they sit beside the code
 * they describe and go stale visibly. This is usage — searches that found
 * nothing, shelving decisions that turned out wrong, and what each project
 * actually leans on.
 */
export function MemoryPage() {
  const { data, reachable, reload } = useHarness()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()

  // Filtering is computed, never destructive: the counts above always describe
  // the whole record, so a search narrows what you read without quietly
  // changing what the numbers mean.
  const matches = useMemo(() => {
    if (!data) return null
    const hit = (...parts: (string | undefined)[]) =>
      !needle || parts.some(p => (p ?? '').toLowerCase().includes(needle))
    return {
      learned: data.memory.learned.filter(l => hit(l.kind, l.subject, l.detail, ...l.evidence)),
      projects: Object.entries(data.memory.projects).filter(([name, uses]) =>
        hit(name, ...uses.map(([capability]) => capability))),
      instructions: data.memory.instructions.filter(i => hit(i.proj, i.file)),
      findings: (data.memory.findings?.items ?? []).filter(f =>
        hit(f.n, f.s, f.sc, ...f.t, ...f.p)),
    }
  }, [data, needle])

  if (reachable === false) return <Unreachable />
  if (!data) {
    return <div className="p-6 text-[14px] font-mono" style={{ color: COLORS.textMuted }}>reading…</div>
  }

  const { index_tokens: indexTokens, event_counts: counts } = data.memory
  const { learned, projects: projectPairs, instructions, findings } = matches!
  const findingCounts = data.memory.findings?.counts ?? {}
  const totalFindings = (data.memory.findings?.items ?? []).length
  const projects = Object.fromEntries(projectPairs)

  // Deliberately from the UNFILTERED record. These are totals, and a total
  // that shrinks as you type reads as a match count -- so the frame of
  // reference stays fixed while the lists below narrow.
  const gaps = data.memory.learned.filter(l => l.kind === 'gap').length
  const totalProjects = Object.keys(data.memory.projects).length
  const totalInstructions = data.memory.instructions.length

  const weights = [
    { label: 'capability index (all projects)', tok: indexTokens, own: true },
    ...instructions.slice(0, 6).map(i => ({ label: `${i.proj}/${i.file}`, tok: i.tok, own: false })),
  ]
  const maxWeight = Math.max(...weights.map(w => w.tok), 1)

  const ranked = Object.entries(projects)
    .map(([name, uses]) => ({ name, uses, total: uses.reduce((s, [, c]) => s + c, 0) }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8)

  const shortProj = (n: string) =>
    n.replace(/^-Users-[^-]+-/, '').replace(/^Documents-Code-?/, '') || 'Code'

  return (
    <div className="p-4 h-full flex flex-col gap-5 overflow-auto">
      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="search choices, findings, projects, capabilities, files…"
        className="px-2 py-1 rounded text-[14px] font-mono w-full max-w-md"
        style={{
          background: 'transparent', color: COLORS.textPrimary,
          border: `1px solid ${COLORS.holoBg10}`,
        }}
        // `outline: none` with nothing in its place is how a keyboard user
        // loses track of where they are on the page entirely.
        onFocus={e => { e.currentTarget.style.outline = `2px solid ${COLORS.holoBright}`
                        e.currentTarget.style.outlineOffset = '1px' }}
        onBlur={e => { e.currentTarget.style.outline = 'none' }}
      />

      <Stats items={[
        ['standing choices', String((data.memory.preferences?.items ?? []).length)],
        ['findings', String(totalFindings)],
        ['searches', String(counts.lookup ?? 0)],
        ['invocations mined', String(counts.invocation ?? 0)],
        ['usage gaps', String(gaps)],
        ['projects', String(totalProjects)],
        ['instruction files', String(totalInstructions)],
      ]} />
      {needle && (
        <div className="text-[13px] font-mono -mt-3" style={{ color: COLORS.textMuted }}>
          {/* "finding" belongs to the knowledge base. What `learned` holds is
              what USAGE taught the tool about itself — calling both findings
              made this line report "0 finding(s)" with a finding on screen
              directly beneath it. */}
          showing {findings.length} finding(s), {learned.length} usage signal(s),
          {' '}{projectPairs.length} project(s), {instructions.length} instruction
          {' '}file(s) matching &quot;{query}&quot;
        </div>
      )}

      {/* What was decided, above what was learned: these are the ones that
          change what a new prompt is given. */}
      <Preferences
        items={data.memory.preferences?.items ?? []}
        injections={data.memory.preferences?.injections ?? 0}
        needle={needle}
        onChanged={reload}
      />

      {/* The knowledge base. Above "learned from use" deliberately: this is
          what was learned about the systems being built, which is the half
          someone actually comes here for. */}
      <section>
        <Heading>Findings — what has been learned</Heading>
        <div className="text-[12px] font-mono mb-2" style={{ color: COLORS.textMuted }}>
          {Object.entries(findingCounts).map(([k, v]) => `${v} ${k}`).join(' · ') || 'none yet'}
          {' · '}search with <span style={{ color: COLORS.textPrimary }}>tare recall</span>
          {' · '}harvest more with <span style={{ color: COLORS.textPrimary }}>tare harvest</span>
        </div>
        {findings.length === 0 ? (
          <div className="text-[13px] font-mono" style={{ color: COLORS.textMuted }}>
            {needle ? `nothing matching "${query}"` : 'nothing harvested yet — try `tare harvest --repo .`'}
          </div>
        ) : (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
            {findings.map(f => (
              <div key={f.n} className="p-2 rounded" style={{
                border: `1px solid ${COLORS.holoBg10}`,
                // Reach is the property worth seeing at a glance: a universal
                // finding applies here whatever you are working on.
                borderLeft: `2px solid ${SCOPE_COLOR[f.sc] ?? COLORS.textMuted}`,
                opacity: f.sup ? 0.6 : 1,
              }}>
                <div className="text-[13px] font-mono truncate" style={{ color: COLORS.textPrimary }}>
                  {f.n}
                </div>
                <div className="text-[12px] font-mono mb-1" style={{ color: SCOPE_COLOR[f.sc] ?? COLORS.textMuted }}>
                  {f.sc}
                  {f.c !== 'verified' && ` · ${f.c}`}
                  {f.sup && ` · superseded by ${f.sup}`}
                  {f.p.length > 0 && ` · ${f.p.join(', ')}`}
                </div>
                <div className="text-[13px]" style={{ color: COLORS.textMuted }}>{f.s}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <Heading>Learned from use</Heading>
        {learned.length === 0 ? (
          <div className="text-[13px] font-mono" style={{ color: COLORS.textMuted }}>
            {needle ? `nothing matching "${query}"` : 'nothing yet — it learns from lookups and activations'}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {learned.map((item, i) => (
              <div key={`${item.kind}-${i}`} className="pl-2"
                   style={{ borderLeft: `2px solid ${COLORS.complete}` }}>
                <div className="text-[14px] font-mono" style={{ color: COLORS.textPrimary }}>
                  [{item.kind}] {item.subject}
                </div>
                <div className="text-[13px]" style={{ color: COLORS.textMuted }}>{item.detail}</div>
                {item.evidence.slice(0, 3).map((e, j) => (
                  <div key={j} className="text-[12px] font-mono" style={{ color: COLORS.textMuted }}>· {e}</div>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <Heading>Loaded every turn</Heading>
        <div className="flex flex-col gap-1">
          {weights.map(w => (
            <div key={w.label} className="flex items-center gap-3">
              <div className="text-[13px] font-mono truncate" style={{ width: 240, color: w.own ? COLORS.textPrimary : COLORS.textMuted }}>
                {w.label}
              </div>
              <div className="flex-1 h-3 rounded overflow-hidden" style={{ background: COLORS.holoBg10 }}>
                <div style={{
                  width: `${(100 * w.tok) / maxWeight}%`, height: '100%',
                  background: w.own ? COLORS.complete : COLORS.tool,
                }} />
              </div>
              <div className="text-[13px] font-mono" style={{ color: COLORS.textMuted, width: 70, textAlign: 'right' }}>
                {w.tok.toLocaleString()}
              </div>
            </div>
          ))}
        </div>
        <div className="text-[12px] font-mono mt-1" style={{ color: COLORS.textMuted }}>
          a project&apos;s instruction file loads on every turn in that project, exactly like the index above
        </div>
      </section>

      <section>
        <Heading>What each project leans on</Heading>
        {ranked.length === 0 && (
          <div className="text-[13px] font-mono mb-2" style={{ color: COLORS.textMuted }}>
            no project matching &quot;{query}&quot;
          </div>
        )}
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
          {ranked.map(p => (
            <div key={p.name} className="p-2 rounded" style={{ border: `1px solid ${COLORS.holoBg10}` }}>
              <div className="text-[13px] font-mono mb-1 truncate" style={{ color: COLORS.textPrimary }}>
                {shortProj(p.name)}
              </div>
              {p.uses.slice(0, 5).map(([n, c]) => (
                <div key={n} className="flex justify-between text-[13px]" style={{ color: COLORS.textMuted }}>
                  <span className="truncate mr-2">{n.replace(/^superpowers:/, '')}</span>
                  <span className="font-mono">{c}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

/** Reach, as a colour: universal applies everywhere, project only at home. */
const SCOPE_COLOR: Record<string, string> = {
  universal: COLORS.complete,
  tool: COLORS.tool,
  project: COLORS.holoBase,
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    // Sentence case, no tracking, and a real heading element.
    //
    // This component used to uppercase every section title with
    // `tracking-wider`, which put a small tracked eyebrow above FINDINGS,
    // LEARNED FROM USE and LOADED EVERY TURN — the 2023 kicker trope,
    // generated BY A COMPONENT so it appeared on every section by
    // construction. Size and colour separate sections perfectly well without
    // shouting, and `h2` gives the page a heading outline it never had.
    <h2 className={`${HEADING} mb-2`} style={{ color: COLORS.textPrimary }}>
      {children}
    </h2>
  )
}
