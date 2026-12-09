import type { CampaignAssets } from './assets/campaign'
import { isActive, type MissionItem } from './briefing'
import { getGuidance } from './guidance'
import { getProfile, type ProfileId } from './profiles'
import type { Rule } from './rules'
import { normalizeGrid } from './rw2/contract'
import { systemFor, type SettingValue } from './rw2/registry'

// The campaign plan (docs/CAMPAIGN_PLAN_PROPOSAL.md): an optional, per-campaign list of what should happen, with
// directions and system settings for this campaign alone. A campaign without one runs exactly as before. It is the
// game master's side: it says what is coming and what the enemy will do, so it never reaches a player view, a board,
// the order or the enemy commander.
//
// Progress is never stored. A step is tied to the lead or tasking issued for it (`MissionItem.planStep`), and what
// became of that says where the step stands.

// One tasking the team should be given. Steps are taken in order.
export interface PlanStep {
  // Given by cleanPlan, never reused within a plan.
  id: number
  // A mission type the briefing officer may give: never a patrol (noLead) or a call-out type (callOutOnly).
  missionType: string
  // What it is about, in words: handed to the staff and the planner.
  about: string
  // Optionally where: one of the campaign's maps, and a grid on it.
  map?: string
  grid?: string
  // Not before this session (1 is the first). Sessions before it are run from the intel, as without a plan.
  session?: number
  // Taken out of the plan by hand: passed over as if settled.
  dropped?: boolean
  // Given to the team in the field as a follow-on during the night out of the step before it (a FRAGO for the next
  // day), when that step's mission remains overnight; otherwise it comes due as the next session's, as any step.
  duringRon?: boolean
}

// A direction for this campaign alone, to the game master. It may carry an app check, as an author's rule may.
export interface PlanRule {
  id: number
  text: string
  enforce?: Rule['enforce']
}

export interface CampaignPlan {
  // The highest step id ever given in this campaign, so a removed step's id is never given to a new one (its old
  // lead or tasking would make the new step look done).
  stepsMade?: number
  // How many sessions the campaign runs. A session is one mission day that went out, whichever team played it.
  sessions?: { min: number; max: number }
  steps: PlanStep[]
  rules: PlanRule[]
  // Settings laid on the author's for each system (guidance/systems.json `settings`), by instruction type.
  settings: Record<string, Record<string, SettingValue>>
  // What the world must hold for the steps to make sense, in words: for the game master's world jobs.
  world: string
}

export const PLAN_LIMITS = { steps: 20, rules: 20, about: 600, rule: 600, world: 2000, sessions: 99 } as const

export const EMPTY_PLAN: CampaignPlan = { steps: [], rules: [], settings: {}, world: '' }

// A plan with nothing in it is no plan (stepsMade is bookkeeping, not content).
export const isEmptyPlan = (plan: CampaignPlan | undefined): boolean =>
  !plan || (plan.steps.length === 0 && plan.rules.length === 0 && Object.keys(plan.settings).length === 0 && plan.world.trim() === '' && !plan.sessions)

type Checked<T> = { value: T } | { problem: string }

const record = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const wholeNumber = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined)
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.map((x) => x.trim()).filter(Boolean) : undefined)

// A system an app check may name: any instruction type the mod has.
const isInstruction = (id: string) => systemFor('instruction', id) !== undefined

// The app checks a plan's rule may carry: those that judge the mission on its own. The ones that need the campaign's
// own records (other teams, bases, detections) stay the author's.
function cleanEnforce(value: unknown): Checked<Rule['enforce'] | undefined> {
  if (value === undefined || value === null) return { value: undefined }
  const v = record(value)
  if (!v) return { problem: 'An app check must be an object.' }
  const out: NonNullable<Rule['enforce']> = {}
  const systems = (field: unknown, what: string): Checked<string[]> => {
    const list = strings(field)
    if (!list || list.length === 0) return { problem: `${what} must name one or more systems.` }
    const unknown = list.find((s) => !isInstruction(s))
    return unknown ? { problem: `${what}: '${unknown}' is not an RW_2 instruction type.` } : { value: list }
  }
  for (const key of Object.keys(v)) {
    const field = v[key]
    if (key === 'forbidSystems' || key === 'alone') {
      const list = systems(field, key)
      if ('problem' in list) return list
      out[key] = list.value
    } else if (key === 'cover') {
      const c = record(field)
      const list = systems(c?.systems, 'cover')
      if ('problem' in list) return list
      const within = wholeNumber(c?.withinMetres, 1, 50000)
      if (within === undefined) return { problem: 'cover needs withinMetres, a whole number of metres.' }
      out.cover = { systems: list.value, withinMetres: within }
    } else if (key === 'near') {
      const n = record(field)
      const list = systems(n?.systems, 'near')
      if ('problem' in list) return list
      const within = n?.withinMetres === undefined ? undefined : wholeNumber(n.withinMetres, 1, 50000)
      const min = n?.minMetres === undefined ? undefined : wholeNumber(n.minMetres, 0, 50000)
      if ((n?.withinMetres !== undefined && within === undefined) || (n?.minMetres !== undefined && min === undefined) || (within === undefined && min === undefined)) {
        return { problem: 'near needs withinMetres or minMetres, whole numbers of metres.' }
      }
      out.near = { systems: list.value, ...(within !== undefined ? { withinMetres: within } : {}), ...(min !== undefined ? { minMetres: min } : {}) }
    } else if (key === 'maxCount') {
      const m = record(field)
      const list = systems(m?.systems, 'maxCount')
      if ('problem' in list) return list
      const max = wholeNumber(m?.max, 0, 999)
      if (max === undefined) return { problem: 'maxCount needs max, a whole number.' }
      out.maxCount = { systems: list.value, max }
    } else {
      return { problem: `'${key}' is not an app check a campaign plan may use (forbidSystems, alone, cover, near, maxCount).` }
    }
  }
  return { value: Object.keys(out).length > 0 ? out : undefined }
}

function cleanSetting(type: string, key: string, value: unknown): Checked<SettingValue> {
  const setting = systemFor('instruction', type)?.settings.find((s) => s.key === key)
  const label = `${systemFor('instruction', type)?.label ?? type}: ${key}`
  if (!setting) return { problem: `${label} is not one of that system's settings.` }
  switch (setting.type) {
    case 'bool':
      return typeof value === 'boolean' ? { value } : { problem: `${label} must be on or off.` }
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? { value } : { problem: `${label} must be a number.` }
    case 'list': {
      const list = strings(value)
      return list ? { value: list } : { problem: `${label} must be a list of text.` }
    }
    case 'text': {
      if (typeof value !== 'string') return { problem: `${label} must be text.` }
      const wanted = setting.allowed?.find((a) => a.toLowerCase() === value.trim().toLowerCase())
      if (setting.allowed && !wanted) return { problem: `${label} must be one of ${setting.allowed.join(', ')}.` }
      return { value: wanted ?? value.trim() }
    }
    default:
      return { problem: `${label} cannot be set from a plan.` }
  }
}

export interface PlanContext {
  profileId: ProfileId
  maps: string[]
  assets?: CampaignAssets
  kind?: 'single'
  // The highest step id any lead or tasking carries, so a new step never takes an id one of them points at.
  usedStepIds?: number
}

// The mission types a plan's step may name: those the briefing officer may give at all. One whose systems the enemy
// does not field now is kept, and marked unavailable in the progress until it does.
const planTypes = (profileId: ProfileId) => getGuidance(profileId).missionTypes.filter((t) => !t.noLead && !t.callOutOnly)

// Checks a plan from the window or an AI job and returns it cleaned, with ids given to new steps and rules, or the
// first problem. A plan that holds nothing is returned empty. `lenient` is for a stored plan and an AI's draft: a
// part that does not read (a setting the mod renamed, a map taken out of the campaign) is left out on its own, never
// the whole plan, and what was left out is said in `left`, when given, so nothing goes quietly.
export function cleanPlan(value: unknown, ctx: PlanContext, lenient = false, left?: string[]): Checked<CampaignPlan> {
  if (ctx.kind === 'single') return { problem: 'A single mission has no campaign plan.' }
  const v = record(value)
  if (!v) return { problem: 'No plan was given.' }
  // In lenient mode a problem leaves the part out and is noted; otherwise it is the answer.
  const skip = (problem: string): boolean => {
    if (lenient) left?.push(problem)
    return lenient
  }

  let sessions: CampaignPlan['sessions']
  if (v.sessions !== undefined && v.sessions !== null) {
    const s = record(v.sessions)
    const min = wholeNumber(s?.min, 1, PLAN_LIMITS.sessions)
    const max = wholeNumber(s?.max, 1, PLAN_LIMITS.sessions)
    const problem = `Give the length as sessions from 1 to ${PLAN_LIMITS.sessions}, the fewest no more than the most.`
    if (min === undefined || max === undefined || min > max) {
      if (!skip(`The length: ${problem}`)) return { problem }
    } else sessions = { min, max }
  }

  const types = planTypes(ctx.profileId)
  let rawSteps = Array.isArray(v.steps) ? v.steps : []
  if (rawSteps.length > PLAN_LIMITS.steps) {
    if (!skip(`A plan holds at most ${PLAN_LIMITS.steps} steps: the ${rawSteps.length - PLAN_LIMITS.steps} after them were left out.`)) return { problem: `A plan holds at most ${PLAN_LIMITS.steps} steps.` }
    rawSteps = rawSteps.slice(0, PLAN_LIMITS.steps)
  }
  const steps: PlanStep[] = []
  let nextStep = Math.max(0, wholeNumber(v.stepsMade, 0, 1e6) ?? 0, ctx.usedStepIds ?? 0, ...rawSteps.map((s) => wholeNumber(record(s)?.id, 1, 1e6) ?? 0)) + 1
  for (const [n, raw] of rawSteps.entries()) {
    const step = cleanStep(raw, n)
    if ('problem' in step) {
      if (skip(step.problem)) continue
      return step
    }
    const given = wholeNumber(record(raw)?.id, 1, 1e6)
    const id = given !== undefined && !steps.some((x) => x.id === given) ? given : nextStep++
    steps.push({ id, ...step.value })
  }
  function cleanStep(raw: unknown, n: number): Checked<Omit<PlanStep, 'id'>> {
    const s = record(raw)
    const where = `Step ${n + 1}`
    if (!s) return { problem: `${where} could not be read.` }
    const type = types.find((t) => t.id === s.missionType)
    if (!type) return { problem: `${where}: choose a mission type the ${getProfile(ctx.profileId).briefer.title} can give.` }
    const about = text(s.about)
    if (!about) return { problem: `${where}: say what it is about.` }
    if (about.length > PLAN_LIMITS.about) return { problem: `${where}: what it is about is too long (${PLAN_LIMITS.about} characters at most).` }
    let map: string | undefined
    if (text(s.map)) {
      map = ctx.maps.find((m) => m.toLowerCase() === text(s.map).toLowerCase())
      if (!map) return { problem: `${where}: the map must be one of the campaign's.` }
    }
    let grid: string | undefined
    if (text(s.grid)) {
      grid = normalizeGrid(text(s.grid))
      if (!grid) return { problem: `${where}: the grid must be 8 digits, for example 0345 1290.` }
    }
    const session = s.session === undefined || s.session === null || s.session === '' ? undefined : wholeNumber(s.session, 1, PLAN_LIMITS.sessions)
    if (s.session !== undefined && s.session !== null && s.session !== '' && session === undefined) return { problem: `${where}: the session must be a whole number from 1 to ${PLAN_LIMITS.sessions}.` }
    return { value: { missionType: type.id, about, ...(map ? { map } : {}), ...(grid ? { grid } : {}), ...(session !== undefined ? { session } : {}), ...(s.dropped === true ? { dropped: true } : {}), ...(s.duringRon === true ? { duringRon: true } : {}) } }
  }

  let rawRules = Array.isArray(v.rules) ? v.rules : []
  if (rawRules.length > PLAN_LIMITS.rules) {
    if (!skip(`A plan holds at most ${PLAN_LIMITS.rules} directions: the ${rawRules.length - PLAN_LIMITS.rules} after them were left out.`)) return { problem: `A plan holds at most ${PLAN_LIMITS.rules} directions.` }
    rawRules = rawRules.slice(0, PLAN_LIMITS.rules)
  }
  const rules: PlanRule[] = []
  let nextRule = Math.max(0, ...rawRules.map((r) => wholeNumber(record(r)?.id, 1, 1e6) ?? 0)) + 1
  for (const [n, raw] of rawRules.entries()) {
    const r = record(raw)
    const where = `Direction ${n + 1}`
    const ruleText = text(r?.text)
    if (!ruleText || ruleText.length > PLAN_LIMITS.rule) {
      const problem = !ruleText ? `${where}: write it as an instruction to the game master.` : `${where} is too long (${PLAN_LIMITS.rule} characters at most).`
      if (skip(problem)) continue
      return { problem }
    }
    const checked = cleanEnforce(r?.enforce)
    if ('problem' in checked && !skip(`${where}: its app check was left out: ${checked.problem}`)) return { problem: `${where}: ${checked.problem}` }
    const enforce = 'problem' in checked ? { value: undefined } : checked
    const given = wholeNumber(r?.id, 1, 1e6)
    const id = given !== undefined && !rules.some((x) => x.id === given) ? given : nextRule++
    rules.push({ id, text: ruleText, ...(enforce.value ? { enforce: enforce.value } : {}) })
  }

  const settings: CampaignPlan['settings'] = {}
  const rawSettings = v.settings === undefined || v.settings === null ? {} : record(v.settings)
  if (!rawSettings && !skip('System settings could not be read.')) return { problem: 'System settings could not be read.' }
  for (const [type, values] of Object.entries(rawSettings ?? {})) {
    const each = record(values)
    if (!isInstruction(type) || !each) {
      const problem = !isInstruction(type) ? `'${type}' is not an RW_2 instruction type.` : `The settings for ${type} could not be read.`
      if (skip(problem)) continue
      return { problem }
    }
    for (const [key, value] of Object.entries(each)) {
      const cleaned = cleanSetting(type, key, value)
      if ('problem' in cleaned) {
        if (skip(cleaned.problem)) continue
        return cleaned
      }
      ;(settings[type] ??= {})[key] = cleaned.value
    }
  }

  let world = text(v.world)
  if (world.length > PLAN_LIMITS.world) {
    const problem = `What the world must hold is too long (${PLAN_LIMITS.world} characters at most).`
    if (!skip(`${problem} It was cut short.`)) return { problem }
    world = world.slice(0, PLAN_LIMITS.world)
  }

  const stepsMade = Math.max(nextStep - 1, ...steps.map((s) => s.id), 0)
  return { value: { ...(stepsMade > 0 ? { stepsMade } : {}), ...(sessions ? { sessions } : {}), steps, rules, settings, world } }
}

// A plan as it was stored. Anything that no longer reads (a mission type since taken out) is dropped rather than
// failing the campaign; a plan that does not read at all is no plan.
export function readPlan(json: string | undefined, ctx: PlanContext): CampaignPlan | undefined {
  if (!json) return undefined
  try {
    const cleaned = cleanPlan(JSON.parse(json), ctx, true)
    return 'value' in cleaned && !isEmptyPlan(cleaned.value) ? cleaned.value : undefined
  } catch {
    return undefined
  }
}

// The plan's directions as rules, to sit beside the author's (rules.ts) for this campaign only. Game master only: a
// TOC rule would reach the players' order, and an enemy commander's would tell the enemy what is coming.
export function planRules(plan: CampaignPlan | undefined): Rule[] {
  return (plan?.rules ?? []).map((r) => ({ id: `campaign-plan-${r.id}`, scope: 'overall', role: 'gameMaster', text: r.text, ...(r.enforce ? { enforce: r.enforce } : {}) }))
}

// The settings the plan lays on one system, over the author's.
export const planSettings = (plan: CampaignPlan | undefined, type: string): Record<string, SettingValue> => plan?.settings[type] ?? {}

// --- Where the plan stands --------------------------------------------------------------------------------------

// done: its tasking was completed. notFinished: a mission went out to it and did not finish it; the game master
// decides whether to follow it up (the user, 2026-12-08). dropped: taken out by hand. inHand: its lead or tasking is
// on offer or accepted. waiting: not yet given, or given and passed over (a SEAL lead not chosen stays due).
// unavailable: the enemy does not field what its mission type needs now (Enemy Assets); passed over until it does.
export type StepStatus = 'done' | 'notFinished' | 'dropped' | 'unavailable' | 'inHand' | 'waiting'

export interface PlanProgress {
  steps: { step: PlanStep; status: StepStatus }[]
  // The step the staff should give now, when one is due.
  due?: PlanStep
  // The last step a mission went out to and did not finish, while the step after it has not been given yet.
  notFinished?: PlanStep
  // Mission days that went out, and the session the next mission will be.
  sessionsGoneOut: number
  nextSession: number
  // The plan's sessions have all been played.
  over: boolean
}

// `items` are the campaign's leads and taskings; `triedSteps` the steps closed missions went out to (Mission.planSteps);
// `sessionsGoneOut` the mission days that went out; `leadCycle` the cycle leads are judged at (isStale).
// `offered` are the mission types the staff may give now (missionTypesFor); every type when not given.
export function planProgress(plan: CampaignPlan, items: MissionItem[], triedSteps: readonly number[], sessionsGoneOut: number, leadCycle: number, offered?: readonly string[]): PlanProgress {
  const statusOf = (step: PlanStep): StepStatus => {
    if (step.dropped) return 'dropped'
    const mine = items.filter((m) => m.planStep === step.id)
    if (mine.some((m) => m.status === 'complete')) return 'done'
    // A follow-up of a step a mission did not finish is in hand again.
    if (mine.some((m) => isActive(m, leadCycle))) return 'inHand'
    if (triedSteps.includes(step.id)) return 'notFinished'
    if (offered && !offered.includes(step.missionType)) return 'unavailable'
    return 'waiting'
  }
  const steps = plan.steps.map((step) => ({ step, status: statusOf(step) }))
  const nextSession = sessionsGoneOut + 1
  // Steps are taken in order: the first that is neither settled nor dropped is the one in play.
  const first = steps.find((s) => s.status === 'inHand' || s.status === 'waiting')
  const due = first && first.status === 'waiting' && (first.step.session === undefined || first.step.session <= nextSession) ? first.step : undefined
  const before = first ? steps.slice(0, steps.indexOf(first)) : steps
  const lastSettled = [...before].reverse().find((s) => s.status !== 'dropped' && s.status !== 'unavailable')
  return {
    steps,
    ...(due ? { due } : {}),
    ...(lastSettled?.status === 'notFinished' && first?.status !== 'inHand' ? { notFinished: lastSettled.step } : {}),
    sessionsGoneOut,
    nextSession,
    over: plan.sessions !== undefined && sessionsGoneOut >= plan.sessions.max
  }
}

// The step to give a team in the field as a follow-on tonight: the step after the latest one its mission went out to
// (by its own tasking or an earlier follow-on), when that one is marked for the night out and still waiting. Steps
// dropped or the enemy cannot be given now are passed over, as in planProgress. Not before its session, and only on the
// map the team is on when it names one: otherwise it comes as a session's mission, as any step.
export function ronStepDue(progress: PlanProgress, stepsInTheField: readonly number[], map: string): PlanStep | undefined {
  const at = progress.steps.reduce((last, s, i) => (stepsInTheField.includes(s.step.id) ? i : last), -1)
  if (at < 0) return undefined
  const next = progress.steps.slice(at + 1).find((s) => s.status !== 'dropped' && s.status !== 'unavailable')
  if (!next || next.status !== 'waiting' || !next.step.duringRon) return undefined
  if (next.step.session !== undefined && next.step.session > progress.nextSession) return undefined
  if (next.step.map && next.step.map.toLowerCase() !== map.toLowerCase()) return undefined
  return next.step
}

// For the planner: what the step behind each lead or tasking is about, by the item's id. Nothing without a plan.
export function planStepsOf(items: readonly Pick<MissionItem, 'id' | 'planStep'>[], plan: CampaignPlan | undefined): { planSteps?: Record<number, string> } {
  const found = items.flatMap((m) => {
    const step = plan?.steps.find((s) => s.id === m.planStep)
    return step ? [[m.id, step.about] as const] : []
  })
  return found.length > 0 ? { planSteps: Object.fromEntries(found) } : {}
}

// --- What each AI job is given ----------------------------------------------------------------------------------

const stepView = (s: PlanStep, label: (type: string) => string) => ({ step: s.id, type: label(s.missionType), about: s.about, ...(s.map ? { map: s.map } : {}), ...(s.grid ? { grid: s.grid } : {}) })

// For the briefing officer's staff: the step due now and, when the last one went unfinished, that one; never the
// steps to come. Undefined when there is nothing for the staff to do about the plan.
export function staffPlanView(progress: PlanProgress | undefined, label: (type: string) => string) {
  if (!progress || (!progress.due && !progress.notFinished)) return undefined
  return {
    ...(progress.due ? { stepDueNow: stepView(progress.due, label) } : {}),
    ...(progress.notFinished ? { lastStepNotFinished: stepView(progress.notFinished, label) } : {})
  }
}

// For the game master's world jobs: the whole plan and where it stands, so the world holds what the steps need in time.
export function gmPlanView(plan: CampaignPlan | undefined, progress: PlanProgress | undefined, label: (type: string) => string) {
  if (!plan || isEmptyPlan(plan)) return undefined
  return {
    ...(plan.sessions ? { sessions: `${plan.sessions.min === plan.sessions.max ? plan.sessions.max : `${plan.sessions.min} to ${plan.sessions.max}`}`, sessionsPlayed: progress?.sessionsGoneOut ?? 0 } : {}),
    ...(plan.world.trim() ? { theWorldMustHold: plan.world } : {}),
    steps: (progress?.steps ?? plan.steps.map((step) => ({ step, status: 'waiting' as StepStatus }))).map(({ step, status }) => ({ ...stepView(step, label), status, ...(step.session ? { notBeforeSession: step.session } : {}), ...(step.duringRon ? { givenInTheFieldDuringTheNightOutOfTheStepBefore: true } : {}) }))
  }
}
