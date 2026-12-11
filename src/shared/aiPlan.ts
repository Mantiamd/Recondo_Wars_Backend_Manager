import type { AiRequest } from './aiJobs'
import { draftableFor } from './aiDraft'
import type { CampaignAssets } from './assets/campaign'
import { cleanPlan, gmPlanView, PLAN_LIMITS, type CampaignPlan, type PlanContext, type PlanProgress, type PlanStep, type StepStatus } from './campaignPlan'
import { getGuidance, missionTypesFor } from './guidance'
import { countryOf, mapLabel } from './maps'
import type { ProfileId } from './profiles'
import prompts from './prompts.json'
import { normalizeGrid } from './rw2/contract'
import { systemFor, type RegistrySetting, type SettingValue } from './rw2/registry'
import { guidanceFor } from './systemGuidance'

// Words to a campaign plan (docs/CAMPAIGN_PLAN_PROPOSAL.md, build step 3): the game master job `draftPlan` is given the
// user's own description of the campaign they want and answers a plan. The app checks every part of it, keeps what
// holds, and lists the rest as not possible: nothing is ever left out quietly. The draft is shown for the user to
// change and accept on the Campaign Plan screen; it is never used until they save it. Like the plan, it is the game
// master's side: never in a player view or the enemy commander's.

export const MAX_PLAN_WORDS = 4000

export interface DraftPlanInput {
  campaign: { name: string; gameTime: string; blufor: string; enemy: string; endsOn?: string }
  profileId: ProfileId
  maps: string[]
  assets: CampaignAssets
  words: string
  rules: string[]
  // The plan the campaign has now, with where it stands, when it has one.
  current?: { plan: CampaignPlan; progress?: PlanProgress }
}

export interface DraftPlanReply {
  summary: string
  sessionsMin: number
  sessionsMax: number
  steps: { id: number; missionType: string; about: string; map: string; grid: string; session: number; duringRon: boolean }[]
  directions: { text: string; forbidSystems: string[] }[]
  settings: { system: string; setting: string; value: string }[]
  world: string
  notPossible: string[]
}

// What a draft gives the screen: the plan, checked, and everything it could not hold.
export interface PlanDraft {
  plan: CampaignPlan
  notPossible: string[]
  summary: string
  words: string
  at: string
}

// The settings a plan may lay on a system: those a person could type (on or off, a number, a word), never the
// classname lists the enemy's assets fill.
const plannable = (s: RegistrySetting) => s.key !== 'debug' && (s.type === 'bool' || s.type === 'number' || s.type === 'text')

// The systems a plan may set: those the planner may draft in this campaign (less the author's forbidden ones) that
// some faction of the enemy fields. One the author allows only once the team has been detected counts: a plan is
// written for the whole campaign, and what happens on detection is much of what plans ask for.
export function planSystems(profileId: ProfileId, assets: CampaignAssets): string[] {
  const fielded = (id: string) => assets.length === 0 || assets.some((f) => !f.unusedSystems.includes(id))
  return draftableFor(profileId, { playersDetected: true, otherTeams: [] }).map((s) => s.id).filter((id) => systemFor('instruction', id) !== undefined && fielded(id))
}

export function draftPlanSchema(): Record<string, unknown> {
  const str = { type: 'string' }
  const int = { type: 'integer' }
  const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
  return obj({
    summary: str,
    sessionsMin: int,
    sessionsMax: int,
    steps: { type: 'array', items: obj({ id: int, missionType: str, about: str, map: str, grid: str, session: int, duringRon: { type: 'boolean' } }) },
    directions: { type: 'array', items: obj({ text: str, forbidSystems: { type: 'array', items: str } }) },
    settings: { type: 'array', items: obj({ system: str, setting: str, value: str }) },
    world: str,
    notPossible: { type: 'array', items: str }
  })
}

export function draftPlanRequest(input: DraftPlanInput): AiRequest {
  const guidance = getGuidance(input.profileId)
  const label = (id: string) => guidance.missionTypes.find((t) => t.id === id)?.label ?? id
  const offered = missionTypesFor(guidance, input.assets)
  const notNow = guidance.missionTypes.filter((t) => !t.noLead && !t.callOutOnly && !t.needsFallen && !offered.some((o) => o.id === t.id))
  const systems = planSystems(input.profileId, input.assets).map((id) => {
    const system = systemFor('instruction', id)!
    return {
      system: id,
      name: system.label,
      ...guidanceFor(id, input.profileId),
      // One line a setting, to keep the request short: its key, what it takes, its default and the mod's own name for it.
      settings: system.settings.filter(plannable).map((s) => `${s.key}: ${s.allowed ? `one of ${s.allowed.join(' | ')}` : s.type}, default ${JSON.stringify(s.default)}${s.label ? `. ${s.label}` : ''}`)
    }
  })
  // The plan so far, with its directions and settings too, so a redraft can keep what the user did not ask to change.
  const so = input.current
  const current = so ? { ...gmPlanView(so.plan, so.progress, label), directions: so.plan.rules.map((r) => ({ text: r.text, forbidSystems: r.enforce?.forbidSystems ?? [] })), settings: Object.entries(so.plan.settings).flatMap(([system, values]) => Object.entries(values).map(([setting, value]) => ({ system, setting, value: String(value) }))) } : undefined
  const view = {
    campaign: { ...input.campaign, profile: input.campaign.blufor, ...(input.campaign.endsOn ? { campaignEndsOn: input.campaign.endsOn } : {}) },
    theirWords: input.words,
    maps: input.maps.map((m) => ({ worldName: m, name: mapLabel(m), ...(countryOf(m) ? { country: countryOf(m) } : {}) })),
    missionTypes: offered.map((t) => ({ id: t.id, label: t.label })),
    ...(notNow.length > 0 ? { missionTypesTheEnemyCannotBeGivenNow: notNow.map((t) => ({ id: t.id, label: t.label, why: 'The enemy does not field what it needs (Enemy Assets).' })) } : {}),
    systems,
    ...(current ? { thePlanSoFar: current } : {}),
    limits: { steps: PLAN_LIMITS.steps, directions: PLAN_LIMITS.rules, sessions: PLAN_LIMITS.sessions, charactersInAStepsAbout: PLAN_LIMITS.about, charactersInADirection: PLAN_LIMITS.rule, charactersInWorld: PLAN_LIMITS.world },
    rulesFromTheCampaignAuthor: input.rules
  }
  return {
    job: 'draftPlan',
    system: prompts.draftPlan.system.join('\n'),
    user: `Turn their words into a campaign plan.\n\n${JSON.stringify(view, null, 1)}`,
    schema: draftPlanSchema()
  }
}

export function readPlanDraft(text: string): DraftPlanReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<DraftPlanReply>
    const isStr = (x: unknown): x is string => typeof x === 'string'
    const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x)
    if (!v || !isStr(v.summary) || !isInt(v.sessionsMin) || !isInt(v.sessionsMax) || !isStr(v.world)) return undefined
    if (!Array.isArray(v.steps) || !Array.isArray(v.directions) || !Array.isArray(v.settings) || !Array.isArray(v.notPossible)) return undefined
    if (!v.steps.every((s) => s && isInt(s.id) && isStr(s.missionType) && isStr(s.about) && isStr(s.map) && isStr(s.grid) && isInt(s.session) && typeof s.duringRon === 'boolean')) return undefined
    if (!v.directions.every((d) => d && isStr(d.text) && Array.isArray(d.forbidSystems) && d.forbidSystems.every(isStr))) return undefined
    if (!v.settings.every((s) => s && isStr(s.system) && isStr(s.setting) && isStr(s.value))) return undefined
    if (!v.notPossible.every(isStr)) return undefined
    return v as DraftPlanReply
  } catch {
    return undefined
  }
}

// A setting's value as the model wrote it, as text, turned into the setting's own type. Undefined when it does not
// read as that type.
export function settingValue(setting: RegistrySetting, text: string): SettingValue | undefined {
  const t = text.trim()
  if (setting.type === 'bool') {
    if (/^(true|on|yes|1)$/i.test(t)) return true
    if (/^(false|off|no|0)$/i.test(t)) return false
    return undefined
  }
  if (setting.type === 'number') {
    const n = Number(t)
    return t !== '' && Number.isFinite(n) ? n : undefined
  }
  if (setting.type === 'text') {
    if (t === '') return undefined
    // One of the allowed values, in the registry's own spelling, when the setting has a list.
    return setting.allowed ? setting.allowed.find((a) => a.toLowerCase() === t.toLowerCase()) : t
  }
  return undefined
}

// Steps whose story has begun: their ids are what the leads, taskings and missions point at, so a redraft keeps them
// exactly as they are.
const SETTLED: readonly StepStatus[] = ['done', 'notFinished', 'inHand']

// The model's answer as a plan for the screen: every part checked as a person's would be (cleanPlan), and every part
// that could not be held named in notPossible beside what the model itself said it could not do. `ctx` is the plan
// context with `usedStepIds`, as setPlan builds it.
export function planFromDraft(reply: DraftPlanReply, ctx: PlanContext, current?: { plan: CampaignPlan; progress?: PlanProgress }): { plan: CampaignPlan; notPossible: string[] } {
  const notPossible = reply.notPossible.map((t) => t.trim()).filter(Boolean)
  const guidance = getGuidance(ctx.profileId)
  const label = (id: string) => guidance.missionTypes.find((t) => t.id === id)?.label ?? id
  const offered = missionTypesFor(guidance, ctx.assets).map((t) => t.id)
  const quote = (about: string) => (about.length > 80 ? `${about.slice(0, 77)}…` : about)

  // Steps. An id is honoured only when it is a step of the plan the campaign has now, and only once.
  const known = new Map((current?.plan.steps ?? []).map((s) => [s.id, s]))
  const statusOf = (id: number) => current?.progress?.steps.find((s) => s.step.id === id)?.status
  const settled = (current?.plan.steps ?? []).filter((s) => SETTLED.includes(statusOf(s.id) ?? 'waiting'))
  const used = new Set<number>()
  const steps: Partial<PlanStep>[] = []
  for (const s of reply.steps) {
    const about = s.about.trim()
    const type = guidance.missionTypes.find((t) => t.id === s.missionType.trim() || t.label.toLowerCase() === s.missionType.trim().toLowerCase())
    if (!type || type.noLead || type.callOutOnly) {
      notPossible.push(`A step "${quote(about || s.missionType)}": ${type ? `“${type.label}” cannot be a step of a plan (${type.noLead ? 'it is the team’s own choice' : 'it comes when the game master judges'})` : `'${s.missionType}' is not a mission type the app has`}, so it was left out.`)
      continue
    }
    if (!offered.includes(type.id)) notPossible.push(`The ${type.label} step "${quote(about)}": the enemy does not field what it needs now (Enemy Assets). It is kept, and passed over until the enemy does.`)
    const map = s.map.trim() === '' ? undefined : ctx.maps.find((m) => m.toLowerCase() === s.map.trim().toLowerCase() || mapLabel(m).toLowerCase() === s.map.trim().toLowerCase())
    if (s.map.trim() !== '' && !map) notPossible.push(`The ${type.label} step "${quote(about)}": ${s.map} is not one of the campaign's maps, so it may be on any.`)
    // A field that does not hold is left off the step, never the whole step.
    const named = `The ${type.label} step "${quote(about)}"`
    const grid = s.grid.trim() === '' ? undefined : normalizeGrid(s.grid.trim())
    if (s.grid.trim() !== '' && !grid) notPossible.push(`${named}: ${s.grid} is not an 8-digit grid, so it has none.`)
    const session = s.session > 0 && s.session <= PLAN_LIMITS.sessions ? s.session : undefined
    if (s.session > PLAN_LIMITS.sessions) notPossible.push(`${named}: session ${s.session} is past the most a plan may have (${PLAN_LIMITS.sessions}), so it may come at any session.`)
    if (about.length > PLAN_LIMITS.about) notPossible.push(`${named}: what it is about was cut to ${PLAN_LIMITS.about} characters.`)
    // Given during the night out of the step before it: the first step has none before it.
    const duringRon = s.duringRon && steps.length > 0
    if (s.duringRon && !duringRon) notPossible.push(`${named}: the first step has no step before it to be given during the night out of, so it comes as a session's mission.`)
    const id = known.has(s.id) && !used.has(s.id) ? s.id : undefined
    if (id !== undefined) used.add(id)
    const kept = id !== undefined ? settled.find((x) => x.id === id) : undefined
    // A settled step stays as it was, whatever the answer says of it; a dropped one stays dropped.
    const wasDropped = id !== undefined && known.get(id)?.dropped === true
    steps.push(kept ?? { ...(id !== undefined ? { id } : {}), missionType: type.id, about: about.slice(0, PLAN_LIMITS.about) || type.label, ...(map ? { map } : {}), ...(grid ? { grid } : {}), ...(session !== undefined ? { session } : {}), ...(wasDropped ? { dropped: true } : {}), ...(duringRon ? { duringRon: true } : {}) })
  }
  // A settled step the answer left out is kept, in its old place among the settled ones: before the rest.
  const missing = settled.filter((x) => !used.has(x.id))
  if (missing.length > 0) notPossible.push(`${missing.length === 1 ? 'A step already given to the team was' : `${missing.length} steps already given to the team were`} kept as ${missing.length === 1 ? 'it was' : 'they were'}: ${missing.map((x) => label(x.missionType)).join(', ')}.`)

  // Settings: only on the systems a plan may set in this campaign, each in its own type.
  const systems = planSystems(ctx.profileId, ctx.assets ?? [])
  const settings: Record<string, Record<string, SettingValue>> = {}
  for (const s of reply.settings) {
    const system = systemFor('instruction', s.system.trim())
    const setting = system?.settings.find((x) => x.key === s.setting.trim())
    const name = system ? `${system.label}: ${s.setting}` : s.system
    if (!system || !systems.includes(system.id)) {
      notPossible.push(`The setting ${name} = ${s.value}: ${system ? `${system.label} is not used in this campaign's missions` : `'${s.system}' is not a system the app can place`}, so it was left out.`)
      continue
    }
    if (!setting || !plannable(setting)) {
      notPossible.push(`The setting ${name} = ${s.value}: ${setting ? 'it cannot be set from a plan' : `${system.label} has no such setting`}, so it was left out.`)
      continue
    }
    const value = settingValue(setting, s.value)
    if (value === undefined) {
      notPossible.push(`The setting ${name} = ${s.value}: that is not ${setting.type === 'bool' ? 'on or off' : setting.type === 'number' ? 'a number' : setting.allowed ? `one of ${setting.allowed.join(', ')}` : 'a value it takes'}, so it was left out.`)
      continue
    }
    ;(settings[system.id] ??= {})[setting.key] = value
  }

  const rules = reply.directions
    .filter((d) => d.text.trim() !== '')
    .map((d) => {
      const text = d.text.trim()
      if (text.length > PLAN_LIMITS.rule) notPossible.push(`The direction "${quote(text)}" was cut to ${PLAN_LIMITS.rule} characters.`)
      const forbid = d.forbidSystems.map((x) => x.trim()).filter(Boolean)
      const unknown = forbid.filter((x) => !systemFor('instruction', x))
      if (unknown.length > 0) notPossible.push(`The direction "${quote(text)}": ${unknown.join(', ')} ${unknown.length === 1 ? 'is not a system' : 'are not systems'} the app knows, so the app does not check ${unknown.length === 1 ? 'it' : 'them'}.`)
      const known = forbid.filter((x) => systemFor('instruction', x))
      return { text: text.slice(0, PLAN_LIMITS.rule), ...(known.length > 0 ? { enforce: { forbidSystems: known } } : {}) }
    })

  const min = Math.max(0, reply.sessionsMin)
  const max = Math.max(0, reply.sessionsMax)
  const sessions = min === 0 && max === 0 ? undefined : { min: min || max, max: max || min }

  const left: string[] = []
  const raw = {
    ...(current?.plan.stepsMade ? { stepsMade: current.plan.stepsMade } : {}),
    ...(sessions ? { sessions } : {}),
    steps: [...missing, ...steps],
    rules,
    settings,
    world: reply.world
  }
  const cleaned = cleanPlan(raw, ctx, true, left)
  const plan = 'value' in cleaned ? cleaned.value : { steps: [], rules: [], settings: {}, world: '' }
  if ('problem' in cleaned) left.push(cleaned.problem)
  return { plan, notPossible: [...notPossible, ...left] }
}
