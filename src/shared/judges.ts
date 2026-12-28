import { wipedOut, type JudgedLine, type MissionInstruction } from './mission'
import type { Judge, MissionTarget } from './recipes'
import { detectedIn } from './rules'
import { systemFor } from './rw2/registry'
import type { SqfValue } from './sqf/codec'

// The judges (docs/MISSION_RECIPES_PROPOSAL.md section 5, build step 5): how a mission built to a lead, tasking,
// call-out or follow-on with a target kind is judged at close. Each kind's recipe names its judges (recipes.ts JUDGES);
// a mission is complete only when every one is met, or when one of its side tasks was done. The app gathers the facts
// (MissionService.close: the marked target's row on each of the mission's days, the after action report, the team's
// photo-confirmed reports); this file only decides. An item with no kind is judged as before (afterAction.ts
// taskingOutcome).

export interface JudgeFacts {
  // The marked target (leadTarget.ts) as it stood on its last day, and its row in each day's export that had one. A
  // party wiped out on day 1 is left off day 2 (nextDay), so it is found on the days that had it.
  target?: MissionInstruction
  rows: ReadonlyMap<string, SqfValue>[]
  // The marked target's own player task confirmed done, over all the mission's days. With no mark: every player task
  // of the mission done, as before (taskingOutcome).
  taskDone: boolean
  // One of the recipe's side tasks confirmed done (SOG's area recon: a photograph or a sample also completes it).
  sideTaskDone: boolean
  prisoners: number
  roundsPlanted: number
  remainsHome: number
  // The team's own reports in the lead's box (the lead's 1 km square and the eight around it, or anywhere when it has
  // no grid) that a recon photo confirmed (reconPhotos.ts): their source carries CONFIRMED_BY_PHOTO.
  confirmedNear: number
  // Whether the team called an air strike in on the marked target itself, within STRIKE_REACH of where it stood, on any
  // of the mission's days (strikes.ts). Never whether it hit.
  targetStruck: boolean
  // The strikes a bomb damage assessment is of, and how many of those places the team photographed.
  strikes: { called: number; photographed: number }
}

const text = (v: SqfValue | undefined) => (typeof v === 'string' ? v.trim().toLowerCase() : '')
const num = (v: SqfValue | undefined) => (typeof v === 'number' ? v : 0)

// The boats a Boat Route sends: its own setting, else RW_2's default (fn_brParseSettings: at least one).
function boatCount(target: MissionInstruction | undefined): number {
  const own = target?.overrides.boatCount
  const fallback = systemFor('instruction', 'boatRoute')?.settings.find((s) => s.key === 'boatCount')?.default
  const n = typeof own === 'number' ? own : typeof fallback === 'number' ? fallback : 1
  return Math.max(1, Math.round(n))
}

// The judges that read the marked target's own row: without a mark they cannot be met.
const NEEDS_MARK: readonly Judge[] = ['hvtAlive', 'hvtEither', 'partyKilled', 'boatsDestroyed', 'undetected', 'sourceMet']

const MET: Record<Judge, (f: JudgeFacts) => boolean> = {
  task: (f) => f.taskDone,
  hvtAlive: (f) => f.rows.some((r) => text(r.get('hvtState')) === 'extracted'),
  // Decided E: a dead HVT counts for "capture or kill", whoever killed him.
  hvtEither: (f) => f.rows.some((r) => ['extracted', 'dead'].includes(text(r.get('hvtState')))),
  partyKilled: (f) => f.rows.some((r) => wipedOut(r)),
  boatsDestroyed: (f) => f.rows.some((r) => num(r.get('boatsLost')) >= boatCount(f.target)),
  photoConfirmed: (f) => f.confirmedNear > 0,
  // Decided F: only the watched traffic itself detecting the team fails it.
  undetected: (f) => !f.rows.some((r) => detectedIn(r)),
  // A line bought from the source (RW_2's Kit Carson `heard`; only the count is read, never who bought it).
  sourceMet: (f) => f.rows.some((r) => Array.isArray(r.get('heard')) && (r.get('heard') as SqfValue[]).length > 0),
  prisoners: (f) => f.prisoners > 0,
  roundsPlanted: (f) => f.roundsPlanted > 0,
  remainsHome: (f) => f.remainsHome > 0,
  destroyedOrStruck: (f) => f.taskDone || f.targetStruck,
  strikePhotographed: (f) => f.strikes.called > 0 && f.strikes.photographed >= f.strikes.called
}

// Why a judge was not met, in words the players may read (the lead's response, the after action report).
const UNMET: Record<Judge, string> = {
  task: 'the game confirmed it not done',
  hvtAlive: 'the man was not brought back alive',
  hvtEither: 'the man was neither taken nor killed',
  partyKilled: 'not every man of the party was killed',
  boatsDestroyed: 'not every boat of the column was destroyed',
  photoConfirmed: 'no report of the team’s there was confirmed by a recon photo turned in',
  undetected: 'the team was detected by what it was watching',
  sourceMet: 'the team heard nothing from the source',
  prisoners: 'no prisoner was brought back',
  roundsPlanted: 'no rigged rounds were counted in the enemy’s supplies',
  remainsHome: 'no remains were brought home',
  destroyedOrStruck: 'the target was neither destroyed nor struck from the air',
  strikePhotographed: 'not every place that was struck was photographed and the photos turned in'
}

export const isJudged = (judge: string): judge is Judge => judge in MET

export interface Verdict {
  judge: Judge
  met: boolean
  // Why not, when not met.
  why?: string
}

export function verdict(judge: Judge, facts: JudgeFacts): Verdict {
  if (NEEDS_MARK.includes(judge) && !facts.target) return { judge, met: false, why: 'the game holds no record of the target the team was sent against' }
  const met = MET[judge](facts)
  return met ? { judge, met } : { judge, met, why: UNMET[judge] }
}

export interface RecipeOutcome {
  complete: boolean
  // One line a judge not met, for the players: "Kill every man of the party in grid square 0418: not every man …".
  unfinished: string[]
  verdicts: Verdict[]
  // Complete only because the team called a strike in on its target: whether it was destroyed is not known, so it never
  // finishes a campaign's objective.
  onStrikeAlone?: boolean
}

// A mission built to a target of this recipe: complete when every judge is met, or a side task was done. `where` is the
// lead's square as the players have it (squares.ts), or '' for none.
export function recipeOutcome(recipe: MissionTarget, facts: JudgeFacts, where: string): RecipeOutcome {
  const verdicts = recipe.judges.filter(isJudged).map((j) => verdict(j, facts))
  const complete = facts.sideTaskDone || (verdicts.length > 0 && verdicts.every((v) => v.met))
  const onStrikeAlone = complete && !facts.sideTaskDone && !facts.taskDone && recipe.judges.includes('destroyedOrStruck')
  const task = recipe.task || 'The task'
  const at = where ? ` in grid square ${where}` : ''
  return { complete, verdicts, unfinished: complete ? [] : verdicts.filter((v) => !v.met).map((v) => `${task}${at}: ${v.why}.`), ...(onStrikeAlone ? { onStrikeAlone } : {}) }
}

// Whether a recipe's mission is judged without a player task of its own (the rule every-mission-has-a-task does not
// ask for one): every judge but `task`, `destroyedOrStruck` and the HVT's own, which read a player task.
export const judgedWithoutTask = (recipe: Pick<MissionTarget, 'judges'>): boolean => recipe.judges.length > 0 && recipe.judges.every((j) => !['task', 'destroyedOrStruck', 'hvtAlive', 'hvtEither'].includes(j))

// Whether a follow-on of this recipe is played with nothing placed for it: judged without a task, by nothing that
// reads a marked target (a snatch by the prisoners, an area by a photo-confirmed report, Eldest Son by the rounds, a strike the team called
// in by the photos of the place).
export const playsWithNothingPlaced = (recipe: Pick<MissionTarget, 'judges'>): boolean => judgedWithoutTask(recipe) && !recipe.judges.some((j) => NEEDS_MARK.includes(j as Judge))

export const judgedWithoutTaskOf = (recipe: Pick<MissionTarget, 'judges'> | undefined): boolean => recipe !== undefined && judgedWithoutTask(recipe)

// The after action report with the judged targets in it (Mission.judged): a target that is a player task gets its
// judged outcome; one that is not is added as a line of its own. Nothing else of the judging reaches the report.
export function withJudged<R extends { tasks: { task: string; name: string; grid: string; outcome: string; outcomeText: string; details: string[] }[] }>(report: R, lines: readonly JudgedLine[] | undefined): R {
  if (!lines || lines.length === 0) return report
  const tasks = report.tasks.map((t) => ({ ...t }))
  for (const line of lines) {
    const own = line.replaces ? tasks.find((t) => t.name === line.replaces!.name && t.grid === line.replaces!.grid) : undefined
    if (own) Object.assign(own, line.keepOutcome ? { name: line.name } : { name: line.name, outcome: line.outcome, outcomeText: line.outcomeText })
    else tasks.push({ task: line.task, name: line.name, grid: line.grid, outcome: line.outcome, outcomeText: line.outcomeText, details: [] })
  }
  return { ...report, tasks }
}
