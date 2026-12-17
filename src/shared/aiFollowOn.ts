import { fallenView } from './aiWorld'
import type { FallenSaid } from './remains'
import type { AfterActionReport } from './afterAction'
import type { AiRequest } from './aiJobs'
import type { IntelReport, MissionItem, NewMissionItem } from './briefing'
import type { PlanStep } from './campaignPlan'
import { choiceLabel, type BriefingGuidance, type GuidanceChoice } from './guidance'
import { ideasView } from './ideas'
import { mapLabel } from './maps'
import { formatGameTime, operatingArea, type Mission } from './mission'
import type { CampaignProfile } from './profiles'
import prompts from './prompts.json'
import { offerableTargets, targetKind } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { isPlayerTask, playerTask } from './tasks'
import { find, nameOf, type WorldState } from './world'

// Follow-ons (the user's choices of 8 December 2026; docs/CAMPAIGN_PLAN_PROPOSAL.md step 5). While a team remains
// overnight in the field, the briefing officer's staff judge whether to give it a new task for the next day of the same
// mission, sent with a FRAGO: the campaign plan's step marked for this night out must be given; otherwise one now and
// then, about one night out in `oneIn` (guidance/<profile>.json `followOn`), when the intel since the order points at
// something the team could do in a day near where it is. It is the BLUFOR TOC's job, so its request is the players' own
// picture only: the team's order, tasks and what the game confirmed of them, BLUFOR beliefs and entities, intel reports.
// No enemy entity, enemy belief, placement, guidance, concept or director's note is put in it (tests/followOns.test.ts).

export interface FollowOnInput {
  campaign: { name: string; gameTime: string }
  profile: CampaignProfile
  guidance: BriefingGuidance
  // The next day of the mission, as the night left it.
  mission: Mission
  state: WorldState
  reports: IntelReport[]
  // The team's leads and taskings.
  items: MissionItem[]
  // The mission types the enemy can be given (missionTypesFor), and the factions' assets their target kinds are
  // offered from (offerableTargets).
  offered: GuidanceChoice[]
  assets?: readonly { unusedSystems: string[] }[]
  // What the game confirmed of the team's tasks so far (the after action report of the day before).
  yesterday?: Pick<AfterActionReport, 'tasks'>
  nights: number
  given: number
  // The campaign plan's step due during this night out: it must be given.
  step?: PlanStep
  rules: string[]
  ideas?: string[]
  // The unit's fallen left in the field on this map, by the team's word (remains.ts): a recovery may be given for them.
  fallen?: FallenSaid[]
}

export interface FollowOnReply {
  give: boolean
  missionType: string
  // One of the type's target kinds (recipes.ts), read by the app; empty in answers recorded before.
  targetKind: string
  target: string
  grid: string
  summary: string
  basedOn: string[]
  reason: string
}

// Plain required fields: the mission type is plain text the app checks against the types it offered.
export function followOnSchema(): Record<string, unknown> {
  const str = { type: 'string' }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['give', 'missionType', 'targetKind', 'target', 'grid', 'summary', 'basedOn', 'reason'],
    properties: { give: { type: 'boolean' }, missionType: str, targetKind: { type: 'string', description: 'What it is about: the kind of one of the targetKinds listed under its type in missionTypesYouMayGive. Empty only with give false.' }, target: str, grid: str, summary: str, basedOn: { type: 'array', items: str }, reason: str }
  }
}

// The newest reports, by ref, as the staff see them elsewhere (R12).
const newestReports = (reports: IntelReport[], n: number) => [...reports].sort((a, b) => b.id - a.id).slice(0, n)

export function followOnRequest(input: FollowOnInput): AiRequest {
  const { mission, state, profile, guidance } = input
  const f = guidance.followOn!
  const onMap = (map: unknown) => typeof map !== 'string' || map === '' || map.toLowerCase() === mission.map.toLowerCase()
  const team = mission.team !== undefined ? find(state, 'team', mission.team) : undefined
  const done = (name: string, grid: string) => input.yesterday?.tasks.find((t) => t.name === name && t.grid === grid)
  const view = {
    unit: { name: profile.terms.force, team: profile.terms.team, base: profile.terms.base, briefingOfficer: profile.briefer.fullTitle },
    campaign: input.campaign.name,
    dateAndTime: formatGameTime(input.campaign.gameTime),
    map: mapLabel(mission.map),
    theFollowOn: {
      about: f.about,
      rate: `About one night out in ${f.oneIn}.`,
      nightsOutSoFar: input.nights,
      followOnsGivenSoFar: input.given,
      withinKmOfTheTeamsTasks: f.withinKm,
      ...(input.step ? { theCampaignPlanStepDueTonight: { type: choiceLabel(guidance.missionTypes, input.step.missionType), missionType: input.step.missionType, about: input.step.about, ...(input.step.grid ? { grid: input.step.grid } : {}) } } : {})
    },
    theTeamInTheField: {
      ...(team ? { team: nameOf('team', team.values) } : {}),
      tomorrowIsDay: mission.day ?? 2,
      theOrderItWentOutWith: mission.brief ? { title: mission.brief.title, sections: mission.brief.sections } : 'not written',
      ...(mission.fragos?.length ? { fragosSentSince: mission.fragos.map((x) => ({ title: x.brief.title, sections: x.brief.sections })) } : {}),
      operatingArea: operatingArea(mission) ?? 'not set',
      itsTasks: mission.instructions.filter(isPlayerTask).map((i) => {
        const grid = i.hunted ? '' : (normalizeGrid(i.grid) ?? '')
        const result = done(i.label, grid)
        return { task: playerTask(i)!, name: i.label, grid, ...(result ? { gameConfirmedSoFar: result.outcomeText } : {}) }
      }),
      [profile.briefer.itemPlural]: input.items.filter((m) => m.status === 'accepted').map((m) => ({ type: choiceLabel(guidance.missionTypes, m.missionType), target: m.target, grid: m.grid, summary: m.summary, ...(m.followOn ? { aFollowOnGivenOnDay: m.followOn.day } : {}) }))
    },
    // Each with the target kinds it may be about, in the staff's words: never what builds them.
    missionTypesYouMayGive: input.offered.map((t) => ({ missionType: t.id, label: t.label, ...(t.targets ? { targetKinds: offerableTargets(t, input.assets).map((k) => ({ kind: k.kind, about: targetKind(k.kind)?.forStaff ?? k.kind })) } : {}) })),
    ...fallenView(input.fallen, undefined, false),
    whatWeBelieve: state.knowledge
      .filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded' && onMap(k.values.map))
      .map((k) => ({ belief: k.values.belief, status: k.values.status, source: k.values.source, ...(k.values.grid ? { grid: k.values.grid } : {}) })),
    friendlyBasesAndAssets: state.entity.filter((e) => e.values.side === 'blufor' && onMap(e.values.map)).map((e) => ({ name: e.values.name, kind: e.values.kind, grid: e.values.grid })),
    intelReports: newestReports(input.reports.filter((r) => onMap(r.map)), 12).map((r) => ({ ref: `R${r.id}`, ...(r.gameTime ? { filed: formatGameTime(r.gameTime) } : {}), source: choiceLabel(guidance.intelSources, r.source), grade: `${r.reliability}-${r.credibility}`, grid: r.grid, subject: r.subject, body: r.body })),
    rulesFromTheCampaignAuthor: [...guidance.guidance, ...input.rules],
    ...ideasView(input.ideas)
  }
  return {
    job: 'followOn',
    system: prompts.followOn.system.join('\n'),
    user: `Judge whether the team in the field is given a follow-on for tomorrow.\n\n${JSON.stringify(view, null, 1)}`,
    schema: followOnSchema()
  }
}

export function readFollowOn(text: string): FollowOnReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<FollowOnReply>
    if (typeof v?.give !== 'boolean' || typeof v.reason !== 'string') return undefined
    const s = (x: unknown) => (typeof x === 'string' ? x.trim() : '')
    if (v.give && [v.missionType, v.target, v.summary].some((x) => s(x) === '')) return undefined
    return { give: v.give, missionType: s(v.missionType), targetKind: s(v.targetKind), target: s(v.target), grid: s(v.grid), summary: s(v.summary), basedOn: Array.isArray(v.basedOn) ? v.basedOn.filter((x): x is string => typeof x === 'string') : [], reason: v.reason }
  } catch {
    return undefined
  }
}

// The follow-on as a briefing item for the team's mission, checked by prepareFollowOn when it is given. Only report
// refs it was shown are kept as the intel behind it. Its target kind is kept as given: AiService reads it first
// (kindFrom) and prepareFollowOn checks it.
export function toFollowOn(reply: Pick<FollowOnReply, 'missionType' | 'targetKind' | 'target' | 'grid' | 'summary' | 'basedOn'>, mission: Mission, shown: readonly IntelReport[], step?: PlanStep): NewMissionItem {
  const ids = new Set(shown.map((r) => r.id))
  const basis = reply.basedOn.flatMap((ref) => {
    const n = /^R(\d+)$/.exec(ref.trim())
    return n && ids.has(Number(n[1])) ? [Number(n[1])] : []
  })
  return {
    missionType: reply.missionType,
    ...(reply.targetKind ? { targetKind: reply.targetKind } : {}),
    target: reply.target.slice(0, 200),
    map: mission.map,
    grid: normalizeGrid(reply.grid) ?? '',
    summary: reply.summary.slice(0, 2000),
    ...(basis.length > 0 ? { basis } : {}),
    ...(step ? { planStep: step.id } : {}),
    ...(mission.team !== undefined ? { team: mission.team } : {}),
    followOn: { mission: mission.firstCycle ?? mission.cycle, day: mission.day ?? 2 }
  }
}

// The plan's step given as it stands, when the staff would not give it: its words are the target and the summary.
export const stepAsFollowOn = (step: PlanStep): Pick<FollowOnReply, 'missionType' | 'targetKind' | 'target' | 'grid' | 'summary' | 'basedOn'> => ({
  missionType: step.missionType,
  targetKind: '',
  target: step.about.slice(0, 120),
  grid: step.grid ?? '',
  summary: step.about,
  basedOn: []
})

// How far a grid lies from the nearest of the team's tasks, in metres (an 8-digit grid is a 10 m square). A mission
// with no task of its own (a road watch) is measured from `anchors`, the grids of the team's own tasking. Undefined
// when there is nothing to measure from.
export function metresFromTheTeam(grid: string, mission: Mission, anchors: readonly string[] = []): number | undefined {
  const at = (g: string): [number, number] | undefined => {
    const d = normalizeGrid(g)
    return d ? [Number(d.slice(0, 4)) * 10 + 5, Number(d.slice(4)) * 10 + 5] : undefined
  }
  const p = at(grid)
  const own = mission.instructions.filter((i) => isPlayerTask(i) && !i.hunted).flatMap((i) => (at(i.grid) ? [at(i.grid)!] : []))
  const tasks = own.length > 0 ? own : anchors.flatMap((g) => (at(g) ? [at(g)!] : []))
  if (!p || tasks.length === 0) return undefined
  return Math.min(...tasks.map(([x, y]) => Math.hypot(x - p[0], y - p[1])))
}

export const FOLLOW_ON_REPORTS = 12
export const shownReports = (reports: IntelReport[], map: string): IntelReport[] => newestReports(reports.filter((r) => !r.map || r.map.toLowerCase() === map.toLowerCase()), FOLLOW_ON_REPORTS)
