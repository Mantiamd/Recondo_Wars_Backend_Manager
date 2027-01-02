import type { MissionView } from './api'
import { isPatrol } from './guidance'
import { dayOf } from './mission'

// Home (docs/EASE_OF_USE_PROPOSAL.md): the whole mission loop on one page, in four steps that go round. Which step the
// page is on is worked out here from the mission in hand every time, so it is right however a step was done: on Home, on
// one of the older screens, or by the agent.

export const HOME_STEPS = [
  { title: 'Report In', purpose: 'Get the next mission' },
  { title: 'Issue the Order', purpose: 'To the team and the game' },
  { title: 'Launch', purpose: 'Put it on the server and play' },
  { title: 'Debrief', purpose: 'Bring the results back' }
] as const

export type HomeStep = 1 | 2 | 3 | 4

export type HomePhase =
  // Who is going, under what callsign; or a mission whose planning broke off, to be finished.
  | 'who'
  // The leads are in and the team picks one (SEAL Teams).
  | 'leads'
  // The order is ready to read and issue.
  | 'order'
  // Issued: packed, played, and its results brought in.
  | 'play'
  // The results are in.
  | 'debrief'
  // Closed: the after action report, until the next mission is asked for.
  | 'report'

export const STEP_OF: Record<HomePhase, HomeStep> = { who: 1, leads: 1, order: 2, play: 3, debrief: 4, report: 4 }

// What the app remembers of Home on this PC and nobody else needs (homeKept.ts).
export interface HomeMemory {
  // The cycles whose after action report has been read and put away. Several teams' missions end in any order.
  reportsRead: readonly number[]
  // The day in play is debriefed without results: there were none to bring in.
  noResults: boolean
}

// Nothing has been planned for the mission in hand yet.
export const isUnplanned = ({ mission: m }: Pick<MissionView, 'mission'>): boolean => m.status === 'draft' && dayOf(m) === 1 && m.instructions.length === 0 && m.brief === undefined

// The mission in hand can go out: planned, with nothing wrong in it, and with its order. Without the AI a mission built
// by hand has no order to wait for.
export const isReady = (view: Pick<MissionView, 'mission' | 'issues'>, aiReady: boolean): boolean =>
  view.mission.instructions.length > 0 && !view.issues.some((i) => i.level === 'error') && (view.mission.brief !== undefined || !aiReady)

export function homePhase(view: MissionView, aiReady: boolean, memory: HomeMemory): HomePhase {
  const m = view.mission
  if (m.status === 'results') return 'debrief'
  if (m.status === 'issued') return memory.noResults ? 'debrief' : 'play'
  // The team is in the field: the next day is made ready and only has to go out.
  if (dayOf(m) > 1) return 'order'
  if (!isUnplanned(view)) return isReady(view, aiReady) ? 'order' : 'who'
  if (view.afterAction && !memory.reportsRead.includes(view.afterAction.cycle)) return 'report'
  // The team has reported in, so what is left is to pick its lead. A patrol and a call-out have none.
  const reportedIn = m.team !== undefined && (m.party ?? []).length > 0
  return reportedIn && !isPatrol(m) && !view.callOut && view.choice !== undefined && view.choice.live > 0 ? 'leads' : 'who'
}
