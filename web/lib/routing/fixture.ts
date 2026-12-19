import { normaliseRoutes, type RouteRecord } from './types'

/**
 * Sample merged route records, in exactly the shape `GET /api/routes` returns.
 *
 * The routing view was built before the API existed on any running console,
 * so there had to be something to draw. These are that, and they are kept
 * because they are also the specification the tests read against: one record
 * for each way a prompt's journey can end.
 *
 *   continued      router -> tare -> a session that is already running
 *   started        router -> tare -> a new session, in its own worktree
 *   planned        router -> homelab -> a session that was NOT launched
 *   routed only    router -> homelab, and left there (launch was off)
 *   new project    router -> a project that does not exist yet
 *   ambiguous      stopped at the router, two candidates
 *   none           stopped at the router, nothing fits
 *   refused        stopped at the project's orchestrator
 *
 * Shown on the canvas only when the page is opened with `?routes=fixture`.
 * Written as the raw wire objects and passed through the same normaliser as a
 * live response, so the fixture cannot drift into a shape the API never sends.
 */

const KNOWLEDGE_SST = {
  name: 'websites-on-sst',
  kind: 'preference',
  text: 'Websites and landing pages are deployed with SST on AWS.\n\n**Why:** one deploy path, already paid for.\n\n**How to apply:** scaffold with `sst init`; no Vercel, no Netlify.',
  reason: 'the prompt mentions "landing page"',
  path: '/Users/you/.claude/brain/preferences/websites-on-sst.md',
}

const KNOWLEDGE_HOOKS = {
  name: 'hooks-fail-open',
  kind: 'finding',
  text: 'A Claude Code hook that exits non-zero blocks the prompt. Every tare hook fails open and silent.',
  reason: 'the prompt mentions "hook"',
  path: '/Users/you/.claude/brain/findings/hooks-fail-open.md',
}

const RAW = {
  routes: [
    {
      id: 'a41c09e2', at: '2026-12-06T10:42:10Z', stage: 'routed',
      prompt: 'the prompt hook is slow on large repos, profile it and fix the worst part',
      kind: 'project', project: 'tare', path: '/Users/you/Documents/Code/tare',
      candidates: [
        { name: 'tare', path: '/Users/you/Documents/Code/tare', why: 'the prompt names "prompt hook", which tare owns' },
        { name: 'swarm', path: '/Users/you/Documents/Code/swarm', why: 'has hooks of its own' },
      ],
      reason: 'the prompt names the prompt hook, which lives in tare',
      knowledge: [KNOWLEDGE_HOOKS],
      forced: false,
      approach: 'tdd',
      approach_why: 'a slow path with a clear baseline: pin it with a timing test before changing it',
      dispatch: {
        id: 'a41c09e2', at: '2026-12-06T10:42:11Z', stage: 'dispatched',
        action: 'continue', project: 'tare', path: '/Users/you/Documents/Code/tare',
        session_id: '7f3a1c22-9d4e-4b0a-8c11-5e2f6a7b8c9d', worktree: null, pid: 48211,
        reason: 'a live session is already working on the prompt hook; this continues it, as a fork',
        command: ['claude', '--resume', '7f3a1c22-9d4e-4b0a-8c11-5e2f6a7b8c9d', '--fork-session', '-p', '<prompt>'],
        applied: true,
      },
      session: {
        id: 'a41c09e2', at: '2026-12-06T10:42:14Z', stage: 'session',
        session_id: 'c90d2b17-3e5f-4a61-b7d8-0f1e2d3c4b5a',
        transcript: '/Users/you/.claude/projects/-Users-you-Documents-Code-tare/c90d2b17-3e5f-4a61-b7d8-0f1e2d3c4b5a.jsonl',
      },
    },
    {
      id: 'b7e2d410', at: '2026-12-06T10:39:02Z', stage: 'routed',
      prompt: '@tare add a --json flag to tare applies',
      kind: 'project', project: 'tare', path: '/Users/you/Documents/Code/tare',
      candidates: [{ name: 'tare', path: '/Users/you/Documents/Code/tare', why: 'named with @tare' }],
      reason: 'you named the target with @tare',
      knowledge: [],
      forced: true,
      approach: 'worktree+learn',
      approach_why: 'touches shared config, so it works apart from the live checkout and keeps what it learns',
      dispatch: {
        id: 'b7e2d410', at: '2026-12-06T10:39:03Z', stage: 'dispatched',
        action: 'start', project: 'tare', path: '/Users/you/Documents/Code/tare',
        session_id: '2e8b6f90-1a2b-4c3d-9e8f-7a6b5c4d3e2f',
        worktree: '/Users/you/Documents/Code/tare-worktrees/applies-json', pid: 48102,
        reason: 'a session is live in tare on unrelated work, so this starts in its own worktree',
        command: ['claude', '-p', '<prompt>'],
        applied: true,
      },
      session: {
        id: 'b7e2d410', at: '2026-12-06T10:39:06Z', stage: 'session',
        session_id: '2e8b6f90-1a2b-4c3d-9e8f-7a6b5c4d3e2f',
        transcript: '/Users/you/.claude/projects/-Users-you-Documents-Code-tare-worktrees-applies-json/2e8b6f90-1a2b-4c3d-9e8f-7a6b5c4d3e2f.jsonl',
      },
    },
    {
      id: 'c0513aa7', at: '2026-12-06T10:31:44Z', stage: 'routed',
      prompt: 'why did the backup job on the NAS skip last night',
      kind: 'project', project: 'homelab', path: '/Users/you/Documents/Code/homelab',
      candidates: [{ name: 'homelab', path: '/Users/you/Documents/Code/homelab', why: 'the prompt names "NAS" and "backup job"' }],
      reason: 'the prompt names the NAS backup job, which homelab runs',
      knowledge: [],
      forced: false,
      approach: '', approach_why: '',
      dispatch: {
        id: 'c0513aa7', at: '2026-12-06T10:31:45Z', stage: 'dispatched',
        action: 'start', project: 'homelab', path: '/Users/you/Documents/Code/homelab',
        session_id: null, worktree: null, pid: null,
        reason: 'no session is live in homelab, so this would start one in the repository',
        command: ['claude', '-p', '<prompt>'],
        applied: false,
      },
      session: null,
    },
    {
      id: 'd96f0e3b', at: '2026-12-06T10:24:19Z', stage: 'routed',
      prompt: 'rotate the wireguard keys',
      kind: 'project', project: 'homelab', path: '/Users/you/Documents/Code/homelab',
      candidates: [{ name: 'homelab', path: '/Users/you/Documents/Code/homelab', why: 'the prompt names "wireguard"' }],
      reason: 'the prompt names wireguard, which homelab configures',
      knowledge: [],
      forced: false,
      approach: '', approach_why: '',
      dispatch: null,
      session: null,
    },
    {
      id: 'e2a7c5d8', at: '2026-12-06T10:18:55Z', stage: 'routed',
      prompt: 'make a landing page for the bakery, one page, with a contact form',
      kind: 'new', project: 'bakery-site', path: '/Users/you/Documents/Code/bakery-site',
      candidates: [],
      reason: 'fits no known project and reads as starting something new',
      knowledge: [KNOWLEDGE_SST],
      forced: false,
      approach: '', approach_why: '',
      dispatch: null,
      session: null,
    },
    {
      id: 'f18b4c6e', at: '2026-12-06T10:11:30Z', stage: 'routed',
      prompt: 'fix the failing test',
      kind: 'ambiguous', project: null, path: null,
      candidates: [
        { name: 'tare', path: '/Users/you/Documents/Code/tare', why: 'has a session live right now' },
        { name: 'swarm', path: '/Users/you/Documents/Code/swarm', why: 'last active four minutes ago' },
      ],
      reason: 'two projects could own a failing test and the prompt names neither',
      knowledge: [],
      forced: false,
      approach: '', approach_why: '',
      dispatch: {
        id: 'f18b4c6e', at: '2026-12-06T10:11:31Z', stage: 'dispatched',
        action: 'refuse', project: null, path: null,
        session_id: null, worktree: null, pid: null,
        reason: 'the route is ambiguous; nothing is started on a guess',
        command: [],
        applied: false,
      },
      session: null,
    },
    {
      id: '0a93e7f1', at: '2026-12-06T10:05:12Z', stage: 'routed',
      prompt: 'what is the capital of Australia',
      kind: 'none', project: null, path: null,
      candidates: [],
      reason: 'a question, not work for any project, and not the start of one',
      knowledge: [],
      forced: false,
      approach: '', approach_why: '',
      dispatch: null,
      session: null,
    },
    {
      id: '1c4d8a25', at: '2026-12-06T09:58:47Z', stage: 'routed',
      prompt: '@swarm delete the old state directory',
      kind: 'project', project: 'swarm', path: '/Users/you/Documents/Code/swarm',
      candidates: [{ name: 'swarm', path: '/Users/you/Documents/Code/swarm', why: 'named with @swarm' }],
      reason: 'you named the target with @swarm',
      knowledge: [],
      forced: true,
      approach: '', approach_why: '',
      dispatch: {
        id: '1c4d8a25', at: '2026-12-06T09:58:48Z', stage: 'dispatched',
        action: 'refuse', project: 'swarm', path: '/Users/you/Documents/Code/swarm',
        session_id: null, worktree: null, pid: null,
        reason: 'the repository path no longer exists on disk',
        command: [],
        applied: false,
      },
      session: null,
    },
  ],
}

/** The raw body, as the wire would carry it. */
export const FIXTURE_BODY: unknown = RAW

export const FIXTURE_ROUTES: RouteRecord[] = normaliseRoutes(RAW)

/** True when the page was opened with `?routes=fixture`. Read once. */
export const FIXTURE_REQUESTED = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('routes') === 'fixture'
