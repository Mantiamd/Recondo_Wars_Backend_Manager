import type { ConnectionChecks } from './connections'
import type { BoardsStatus, PlayerAccessView, ScheduleStatus } from './playerAccess'

// The Player Access setup wizard (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 3): the steps as data, each step's
// state worked out from what the app already keeps, never from a click alone. Like the guide, it stores nothing but
// the level the Game Master chose and whether they saw the board work themselves.

export const SETUP_LEVELS = ['basic', 'standard', 'full'] as const
export type SetupLevel = (typeof SETUP_LEVELS)[number]

export const LEVELS: Record<SetupLevel, { label: string; what: string; accounts: string; minutes: number }> = {
  basic: { label: 'Basic', what: 'Each team’s board on the web, opened with a code.', accounts: 'GitHub', minutes: 10 },
  standard: { label: 'Standard', what: 'Plus spot reports, map notes and lines, and debriefs sent from the board.', accounts: 'GitHub and Cloudflare (free)', minutes: 20 },
  full: { label: 'Full', what: 'Plus Discord: headlines in each team’s channel, receipts, and /board, /status, /spotrep.', accounts: 'GitHub, Cloudflare and a Discord server you manage', minutes: 35 }
}

export type StepId = 'site' | 'codes' | 'seen' | 'inbox' | 'report' | 'channels' | 'commands' | 'schedule'
export type StepState = 'done' | 'next' | 'later' | 'optional' | 'attention'

export interface SetupStep {
  id: StepId
  n: number
  title: string
  // Why the step is there, in a sentence (the ?).
  why: string
  // What "done" means, shown under the title until it is.
  doneWhen: string
  // The least level the step belongs to; the hourly run belongs to every level and is never required.
  level: SetupLevel
  optional?: true
}

export const STEPS: SetupStep[] = [
  { id: 'site', n: 1, title: 'The team boards site', level: 'basic', why: 'The boards are put on a free GitHub Pages site, encrypted so only each team’s codes open its own.', doneWhen: 'the first Publish has reached GitHub' },
  { id: 'codes', n: 2, title: 'Invite your players', level: 'basic', why: 'Each player signs in with a code of their own, sent to them by Discord message or handed over.', doneWhen: 'everyone who can play has a code' },
  { id: 'seen', n: 3, title: 'See it work', level: 'basic', why: 'Open the board on your own phone, so you know what your players see.', doneWhen: 'a board has been opened with a code' },
  { id: 'inbox', n: 4, title: 'The inbox', level: 'standard', why: 'Players’ spot reports, map marks and debriefs go to a small inbox on Cloudflare’s free plan until this app takes them in.', doneWhen: 'the inbox answers and the boards carry its address' },
  { id: 'report', n: 5, title: 'Send a report from your phone', level: 'standard', why: 'One spot report from your phone shows the whole way works: board, inbox, this app.', doneWhen: 'a report from the boards has been taken in' },
  { id: 'channels', n: 6, title: 'Discord channels', level: 'full', why: 'Each team’s channel is told when something is new on its board, and when a report it sent has arrived.', doneWhen: 'every team has a channel Discord still knows' },
  { id: 'commands', n: 7, title: 'Slash commands', level: 'full', why: '/board, /status and /spotrep answer in Discord, even while this PC is off.', doneWhen: 'Discord has the commands and the endpoint is this inbox’s' },
  { id: 'schedule', n: 8, title: 'While the app is closed', level: 'basic', optional: true, why: 'Windows can start the app every hour with no window, to take in what players sent and publish.', doneWhen: 'the hourly run is on' }
]

const ORDER: SetupLevel[] = ['basic', 'standard', 'full']
export const stepsFor = (level: SetupLevel): SetupStep[] => STEPS.filter((s) => ORDER.indexOf(s.level) <= ORDER.indexOf(level))

export interface SetupInput {
  level: SetupLevel
  boards: BoardsStatus
  view: PlayerAccessView
  schedule: ScheduleStatus
  checks?: ConnectionChecks
  // When a board was first opened with a code (the page tells the inbox), or the Game Master said they saw it.
  seenAt?: string
}

export interface SetupStepView extends SetupStep {
  state: StepState
  // What is wrong, for a step that needs attention.
  problem?: string
}

export interface SetupView {
  level?: SetupLevel
  steps: SetupStepView[]
  // Every required step of the level is done.
  complete: boolean
}

const PLAYING = ['active', 'wounded']

// Whether each step is done, and what is wrong with one that needs attention.
function stepDone(id: StepId, input: SetupInput): { done: boolean; problem?: string } {
  const { boards, view, schedule, checks } = input
  switch (id) {
    case 'site': {
      if (checks?.github && !checks.github.ok) return { done: false, problem: checks.github.message }
      if (boards.lastPublish && !boards.lastPublish.ok) return { done: false, problem: `the last Publish failed: ${boards.lastPublish.message}` }
      return { done: boards.configured && boards.version > 0 }
    }
    case 'codes': {
      const teams = new Set(view.discord.teams.map((t) => t.id))
      const players = view.people.filter((p) => p.team !== undefined && teams.has(p.team) && PLAYING.includes(p.status))
      return { done: players.length > 0 && players.every((p) => p.issuedAt !== undefined) }
    }
    case 'seen':
      return { done: input.seenAt !== undefined }
    case 'inbox': {
      if (!view.inbox) return { done: false }
      if (checks?.inbox && !checks.inbox.ok) return { done: false, problem: checks.inbox.message }
      // The boards carry the inbox's address once they have been published since it was set up.
      return { done: boards.version > 0 && boards.upToDate }
    }
    case 'report':
      return { done: view.lastBrought !== undefined }
    case 'channels': {
      const missing = view.discord.teams.filter((t) => !t.webhook)
      const gone = view.discord.teams.filter((t) => checks?.webhooks?.[String(t.id)] && !checks.webhooks[String(t.id)]!.ok)
      if (gone.length > 0) return { done: false, problem: `${gone.map((t) => t.name).join(', ')}: webhook deleted in Discord` }
      return { done: view.discord.teams.length > 0 && missing.length === 0 }
    }
    case 'commands':
      if (checks?.commands && !checks.commands.ok) return { done: false, problem: checks.commands.message }
      return { done: view.discord.commands?.endpoint !== undefined && (checks?.commands?.ok ?? false) }
    case 'schedule':
      if (checks?.schedule && !checks.schedule.ok) return { done: false, problem: checks.schedule.message }
      return { done: schedule.on }
  }
}

// The steps of the chosen level, in order: done, needs attention, the next one, or later. The hourly run is
// optional and never the next step.
export function setupSteps(input: SetupInput): SetupView {
  const steps = stepsFor(input.level)
  let nextGiven = false
  const out: SetupStepView[] = steps.map((step) => {
    const { done, problem } = stepDone(step.id, input)
    if (problem) return { ...step, state: 'attention' as const, problem }
    if (done) return { ...step, state: 'done' as const }
    if (step.optional) return { ...step, state: 'optional' as const }
    if (!nextGiven) {
      nextGiven = true
      return { ...step, state: 'next' as const }
    }
    return { ...step, state: 'later' as const }
  })
  return { level: input.level, steps: out, complete: out.every((s) => s.state === 'done' || s.state === 'optional') }
}
