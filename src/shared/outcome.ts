import type { AfterActionReport, TaskReport } from './afterAction'
import type { StoryEntry } from './aiStory'
import { prisonersTaken } from './afterAction'
import { goalsView } from './aiJobs'
import { countAnswered } from './debrief'
import { withJudged } from './judges'
import { firstCycleOf, type Mission } from './mission'
import { deathsOf, timesBecame } from './personnel'
import type { RemainsStore } from './remains'
import { normalizeGrid } from './rw2/contract'
import { isPlayerTask } from './tasks'
import { operationsOf } from './tocMap'
import { nameOf, type WorldEvent, type WorldRecord, type WorldState } from './world'

// How an ended campaign came out (docs/CAMPAIGN_ENDING_PROPOSAL.md section 5), worked out from its record each time it
// is asked for, so a correction changes it: no AI judges who won, and only the game master's verdict is stored.
//
// Two halves, kept apart. The players' half holds only what they may already read elsewhere: the after action reports,
// their objective, their people. The enemy's half is the truth, and the verdict gives that away: both are the game
// master's alone (EndingService hands them out in Dev mode only).

export const VERDICT_KEY = 'campaign.verdict'
export const VERDICT_MAX = 120

export interface PlayersOutcome {
  // The objective in the players' words. Undefined for a campaign with none: "End of tour".
  objective?: { words: string; met: boolean }
  // Missions that went out, and the tasks they were given.
  missions: number
  tasks: { given: number; done: number }
  // Days in the field over every team, and nights spent out.
  days: number
  nights: number
  enemyKilled: number
  prisoners: number
  civiliansKilled: number
  // Times one of the unit was wounded or killed. A player who comes back and falls again counts again, as on The Wall.
  wounded: number
  killed: number
  // Those missing now, less those the team said it left in the field: they are under `fallen`.
  missing: string[]
  // Those the team left in the field, and whether they were brought home.
  fallen: { name: string; home: boolean }[]
}

export interface OutcomeFacts {
  // The players' words for the objective and whether it is finished; undefined when the campaign has none.
  objective?: { words: string; met: boolean }
  // Every day of every mission kept, and each mission's after action report by its first cycle.
  missions: readonly Mission[]
  reports: ReadonlyMap<number, AfterActionReport>
  state: WorldState
  events: readonly WorldEvent[]
  remains: RemainsStore
}

const GONE_OUT = new Set<Mission['status']>(['issued', 'results', 'closed'])
const fullName = (values: WorldRecord['values']): string => [values.rank, nameOf('person', values)].filter((v) => typeof v === 'string' && v !== '').join(' ')

export function playersOutcome(facts: OutcomeFacts): PlayersOutcome {
  const days = facts.missions.filter((m) => GONE_OUT.has(m.status))
  const missions = operationsOf([...days])
  const reports = missions.flatMap((m) => facts.reports.get(firstCycleOf(m)) ?? [])
  const sum = (of: (r: AfterActionReport) => number) => reports.reduce((n, r) => n + of(r), 0)
  // As a mission is judged at its close: the game's count or the team's own word, whichever is more.
  const prisoners = missions.reduce((n, m) => n + Math.max(countAnswered(m.debriefAnswers, 'prisoners', 'brought'), prisonersTaken(facts.reports.get(firstCycleOf(m)))), 0)
  // A mission closed with no results was still given its tasks, and its targets judged on the team's word (judges.ts).
  const tasks = missions.flatMap((m): TaskReport[] => {
    const report = facts.reports.get(firstCycleOf(m))
    if (report) return report.tasks
    const given: TaskReport[] = m.instructions.filter(isPlayerTask).map((i) => ({ task: '', name: i.label, grid: normalizeGrid(i.grid) ?? i.grid, outcome: 'notDone', outcomeText: '', details: [] }))
    return withJudged({ tasks: given }, m.judged).tasks
  })
  const people = [...new Set(facts.events.filter((e) => e.table === 'person').map((e) => e.recordId))]
  const events = [...facts.events]
  const out = new Set(facts.remains.fallen.filter((f) => !f.recovered).map((f) => f.person))
  const name = (id: number) => {
    const person = facts.state.person.find((p) => p.id === id)
    return person ? fullName(person.values) : 'One of the unit'
  }
  return {
    ...(facts.objective ? { objective: facts.objective } : {}),
    missions: missions.length,
    tasks: { given: tasks.length, done: tasks.filter((t) => t.outcome === 'done').length },
    days: days.length,
    nights: days.filter((m) => m.ron).length,
    enemyKilled: sum((r) => r.enemyKilled),
    prisoners,
    civiliansKilled: sum((r) => r.civiliansKilled),
    wounded: people.reduce((n, id) => n + timesBecame(events, id, 'wounded'), 0),
    killed: people.reduce((n, id) => n + deathsOf(events, id), 0),
    missing: facts.state.person.filter((p) => p.values.status === 'MIA' && !out.has(p.id)).map((p) => fullName(p.values)),
    fallen: facts.remains.fallen.map((f) => ({ name: name(f.person), home: f.recovered !== undefined }))
  }
}

// --- The enemy's half: the game master's alone -------------------------------------------------------------------------

export type Stood = 'standing' | 'destroyed' | 'withdrawn'

export interface EnemyGoal {
  goal: string
  counting: string
  soFar: number
  target: number | null
  // When the enemy meant to reach it, as a game time.
  by: string | null
  // Undefined for a goal with no target, which cannot be judged.
  reached?: boolean
}

export interface EnemyPlace {
  id: number
  name: string
  kind: string
  stood: Stood
  damaged?: true
  strength: string
  map: string
  grid: string
}

export interface EnemyOutcome {
  goals: EnemyGoal[]
  // Its people, forces and sites as they stood on the last day, those still standing first.
  places: EnemyPlace[]
  counts: Record<Stood, number>
}

// What is left of something else, or no thing at all.
const NOT_PLACES = new Set(['goal', 'wreck', 'sensor'])
const STOOD: readonly Stood[] = ['standing', 'withdrawn', 'destroyed']
const stoodOf = (e: WorldRecord): Stood => (e.values.status === 'destroyed' || e.values.status === 'withdrawn' ? e.values.status : 'standing')
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export function enemyOutcome(state: WorldState): EnemyOutcome {
  const goals = goalsView(state).map((g): EnemyGoal => {
    const target = typeof g.target === 'number' && g.target > 0 ? g.target : null
    return { goal: text(g.goal), counting: text(g.counting), soFar: g.soFar, target, by: text(g.by) || null, ...(target !== null ? { reached: g.soFar >= target } : {}) }
  })
  const places = state.entity
    .filter((e) => e.values.side === 'opfor' && !NOT_PLACES.has(String(e.values.kind)))
    .map((e): EnemyPlace => ({ id: e.id, name: nameOf('entity', e.values), kind: String(e.values.kind), stood: stoodOf(e), ...(e.values.status === 'damaged' ? { damaged: true } : {}), strength: text(e.values.strength), map: text(e.values.map), grid: text(e.values.grid) }))
    .sort((a, b) => STOOD.indexOf(a.stood) - STOOD.indexOf(b.stood) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  const counts = { standing: 0, destroyed: 0, withdrawn: 0 }
  for (const p of places) counts[p.stood]++
  return { goals, places, counts }
}

// The verdict the app suggests. None without an objective, or without a goal that can be judged.
export function suggestedVerdict(met: boolean | undefined, goals: readonly Pick<EnemyGoal, 'reached'>[]): string | undefined {
  const judged = goals.filter((g) => g.reached !== undefined)
  if (met === undefined || judged.length === 0) return undefined
  const reached = judged.some((g) => g.reached)
  if (met) return reached ? 'Won, at a price' : 'Mission accomplished'
  return reached ? 'The enemy’s campaign' : 'Unfinished business'
}

// The game master's line above both halves: one line, "" for none. Undefined when it is not text.
export const cleanVerdict = (value: unknown): string | undefined => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, VERDICT_MAX) : undefined)

// What the Ending screen is given: how it came out, and the final chapter once it is written (aiEnding.ts), the unit's own
// and the game master's. `gm` is there in Dev mode only.
export interface OutcomeView {
  players: PlayersOutcome
  chapter?: StoryEntry
  gm?: { enemy: EnemyOutcome; verdict: string; suggested?: string; chapter?: StoryEntry }
}
