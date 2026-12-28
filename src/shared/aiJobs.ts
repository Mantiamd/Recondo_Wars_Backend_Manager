import type { ReconView } from './reconPhotos'
import { habitsView, type TeamHabits } from './habits'
import { landingsView } from './landings'
import { strikesView } from './strikes'
import type { AiModelId } from './ai'
import type { Autonomy } from './autonomy'
import type { NewIntelReport, NewMissionItem } from './briefing'
import { beliefsHeld, learnedOn } from './beliefs'
import { backgroundStirred, type Mission, type ResultRow } from './mission'
import { entityBaseProblem } from './homeBases'
import { joined } from './mapSets'
import { ideasView } from './ideas'
import prompts from './prompts.json'
import { APP_ENTITY_KINDS, applyChange, isGoal, NOT_PROPOSED_KINDS, ChangeRefused, find, nameOf, STRENGTHS, WORLD, type Change, type FieldValue, type WorldData, type WorldState } from './world'

// AI jobs: what the model is asked, what it may answer, and how an answer becomes changes to the campaign.
//
// The model never writes to the campaign. A job hands it one view of the campaign and a fixed answer shape; the
// app checks every proposed change against the same rules a person's edit goes through, and holds it for
// approval. Everything here is free of storage and of the network, so tests run it against recorded replies.

export const AI_JOBS = ['evaluateResults', 'draftMission', 'opforTurn', 'advanceWorld', 'findOpportunities', 'writeOpord', 'setupCampaign', 'writeBackstory', 'writeDigest', 'writeJournal', 'callOut', 'draftPlan', 'followOn', 'writeFrago', 'writeEnding', 'writeEndingRecord', 'writeOtherSide'] as const
export type AiJob = (typeof AI_JOBS)[number]
// A proposal comes from an AI job, or from a player's report sent from their team board (Player Access), which the
// app turns into a proposal like any other.
export const PLAYER_REPORT = 'playerReport'
export type ProposalJob = AiJob | typeof PLAYER_REPORT

export const JOB_LABELS: Record<AiJob, string> = {
  evaluateResults: 'Evaluate results',
  draftMission: 'Draft mission',
  opforTurn: 'Enemy turn',
  advanceWorld: 'Advance world',
  findOpportunities: 'Intel and leads',
  writeOpord: 'Mission brief',
  setupCampaign: 'Set up the world',
  writeBackstory: 'Campaign background',
  writeDigest: 'Mission digest',
  writeJournal: 'Unit journal',
  callOut: 'Call-out',
  draftPlan: 'Campaign plan',
  followOn: 'Follow-on',
  writeFrago: 'FRAGO',
  writeEnding: 'Final chapter',
  writeEndingRecord: 'Final chapter, game master’s',
  writeOtherSide: 'The Other Side'
}

// --- Cost --------------------------------------------------------------------------------------------------------

// US dollars per million tokens. Cache writes cost 1.25 times the input price. These are list prices as of
// 2026-11 and are used for the estimate shown in the app; the bill from Anthropic is the real figure.
export const MODEL_PRICES: Record<AiModelId, { input: number; output: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 }
}

export interface AiUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export function estimateCost(model: string, usage: AiUsage): number {
  const price = MODEL_PRICES[model as AiModelId] ?? MODEL_PRICES['claude-opus-5-5']
  const dollars =
    (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.input * 1.25) / 1_000_000
  return Math.round(dollars * 10_000) / 10_000
}

export const formatCost = (dollars: number): string => (dollars < 0.01 && dollars > 0 ? '<$0.01' : `$${dollars.toFixed(2)}`)

// What the campaign has spent, counted from the runs kept: in all, cycle by cycle (newest first) and job by job
// (dearest first). The average is over the cycles that spent anything, so it answers "what does a cycle cost me".
export interface CostSummary {
  total: number
  calls: number
  perCycle: number
  byCycle: { cycle: number; cost: number; calls: number }[]
  byJob: { job: AiJob; cost: number; calls: number }[]
}

const cents = (dollars: number) => Math.round(dollars * 10_000) / 10_000

export function costSummary(runs: Pick<AiRun, 'billedCycle' | 'job' | 'cost'>[]): CostSummary {
  const cycles = new Map<number, { cost: number; calls: number }>()
  const jobs = new Map<AiJob, { cost: number; calls: number }>()
  const add = <K>(map: Map<K, { cost: number; calls: number }>, key: K, cost: number) => {
    const have = map.get(key) ?? { cost: 0, calls: 0 }
    map.set(key, { cost: have.cost + cost, calls: have.calls + 1 })
  }
  for (const run of runs) {
    add(cycles, run.billedCycle, run.cost)
    add(jobs, run.job, run.cost)
  }
  const total = cents(runs.reduce((sum, r) => sum + r.cost, 0))
  const spent = [...cycles.values()].filter((c) => c.cost > 0).length
  return {
    total,
    calls: runs.length,
    perCycle: spent === 0 ? 0 : cents(total / spent),
    byCycle: [...cycles.entries()].map(([cycle, v]) => ({ cycle, cost: cents(v.cost), calls: v.calls })).sort((a, b) => b.cycle - a.cycle),
    byJob: [...jobs.entries()].map(([job, v]) => ({ job, cost: cents(v.cost), calls: v.calls })).sort((a, b) => b.cost - a.cost || a.job.localeCompare(b.job))
  }
}

// The most a cycle may spend, or undefined for no limit. A run is refused once the cycle has reached it.
export const MAX_CYCLE_LIMIT = 1000
export function cleanCycleLimit(value: unknown): number | null | undefined {
  if (value === null || value === '') return null
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_CYCLE_LIMIT ? Math.round(value * 100) / 100 : undefined
}

// --- What the model is asked -------------------------------------------------------------------------------------

export interface AiRequest {
  job: AiJob
  system: string
  // The task and the campaign view, as one message.
  user: string
  // The JSON schema the answer must follow.
  schema: Record<string, unknown>
  // Read-only tools the model may call while it works. The app runs them; none of them changes anything.
  tools?: AiTool[]
}

// The API's limits on structured outputs, counted across the answer schema and every strict tool of one request: at
// most 16 fields that may hold more than one type (anyOf, or a type list such as a field that may be null) and at most
// 24 optional fields (left out of `required`). Past either, the request is refused before the model runs.
export const SCHEMA_LIMITS = { unions: 16, optional: 24 } as const

export function schemaComplexity(request: Pick<AiRequest, 'schema' | 'tools'>): { unions: number; optional: number } {
  let unions = 0
  let optional = 0
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (node === null || typeof node !== 'object') return
    const o = node as Record<string, unknown>
    if (o.properties !== null && typeof o.properties === 'object') {
      const required = new Set(Array.isArray(o.required) ? o.required : [])
      for (const [key, value] of Object.entries(o.properties as Record<string, Record<string, unknown>>)) {
        if (Array.isArray(value.anyOf) || Array.isArray(value.type)) unions++
        if (!required.has(key)) optional++
      }
    }
    for (const value of Object.values(o)) walk(value)
  }
  walk(request.schema)
  for (const tool of request.tools ?? []) if (tool.strict !== false) walk(tool.schema)
  return { unions, optional }
}

export interface AiTool {
  name: string
  description: string
  // JSON schema of the tool's input.
  schema: Record<string, unknown>
  // false: the API does not hold the model to the schema, and the tool is left out of the grammar it compiles for the
  // request (the answer schema and every strict tool together must stay under a size the API does not state). The tool
  // must then take any input and say what is wrong with it. Strict when not given.
  strict?: boolean
}

// One tool call the model made during a run, kept for the history.
export interface AiToolCall {
  name: string
  input: unknown
  output: string
}

// The campaign's story as a job is given it (shared/aiStory.ts), so the model has a memory of the campaign without
// being sent its whole history. The game master's version is the truth and goes only to game master jobs; the
// players' version is their own journal and goes to the order writer. The enemy commander is given neither.
export interface GmStory {
  background?: string
  campaignSoFar?: string
  // The last few missions, oldest first.
  recentMissions: { cycle: number; title: string; text: string }[]
}

// The enemy commander's own record: what it wrote on its earlier turns. It was written from the enemy's view
// alone, so handing it back gives the enemy nothing it did not already know.
export interface OpforStory {
  standingPlan?: string
  // Its last few assessments, oldest first.
  earlierTurns: { cycle: number; text: string }[]
}

export interface PlayerStory {
  background?: string
  // The last entries of the unit's journal, oldest first.
  journal: { title: string; text: string }[]
}

// The part of a game master's request that carries the story. Nothing when there is no story yet.
export const storyView = (story: GmStory | undefined): { theCampaignSoFar?: Record<string, unknown> } =>
  story
    ? { theCampaignSoFar: { ...(story.background ? { yourBackground: story.background } : {}), ...(story.campaignSoFar ? { runningAccount: story.campaignSoFar } : {}), ...(story.recentMissions.length > 0 ? { recentMissions: story.recentMissions } : {}) } }
    : {}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })
const ENTITY = WORLD.entity.fields
const choices = (key: string) => ENTITY.find((f) => f.key === key)!.choices as readonly string[]
// The kinds of entity the AI may propose: not the ones the app makes itself (wreck sites).
export const AI_ENTITY_KINDS: readonly string[] = choices('kind').filter((k) => !NOT_PROPOSED_KINDS.includes(k))
const BELIEF_STATUSES = ['confirmed', 'reported', 'estimated', 'assumed'] as const

// One proposed change. Every field is always present; the ones an action does not use are null. A flat shape
// keeps the answer schema simple enough for the API to enforce.
export interface ProposedChange {
  action: 'update_entity' | 'add_entity' | 'add_belief'
  // update_entity: the entity to change. add_belief: the entity the belief is about, if any.
  entityId: number | null
  // add_entity: what it is and where. areaId and grid on update_entity move an entity that exists. grid on
  // add_belief is the place the belief is about.
  name: string | null
  kind: string | null
  areaId: number | null
  grid: string | null
  // The map the grid is on, when the campaign's maps join (mapSets.ts): one of them by world name, or "" for the map
  // this job is about. Older answers have none.
  map?: string
  description: string | null
  // update_entity and add_entity.
  status: string | null
  strength: string | null
  number: number | null
  // add_entity: the id of the result that revealed it, so the new entity remembers which instruction it was.
  resultId: string | null
  // add_belief only.
  side: 'opfor' | 'blufor' | null
  belief: string | null
  beliefStatus: string | null
  source: string | null
  // Why, naming the result it rests on.
  reason: string
}

export interface EvaluationReply {
  summary: string
  changes: ProposedChange[]
}

export const EVALUATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'changes'],
  properties: {
    summary: { type: 'string', description: 'After-action account for the commander: three to six sentences of plain prose.' },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'entityId', 'name', 'kind', 'areaId', 'grid', 'map', 'description', 'status', 'strength', 'number', 'resultId', 'side', 'belief', 'beliefStatus', 'source', 'reason'],
        properties: {
          action: { type: 'string', enum: ['update_entity', 'add_entity', 'add_belief'] },
          entityId: nullable({ type: 'integer', description: 'An id from the world entities given. Required for update_entity; optional subject for add_belief.' }),
          name: nullable({ type: 'string', description: 'add_entity: a short name.' }),
          kind: nullable({ type: 'string', enum: [...AI_ENTITY_KINDS] }),
          areaId: nullable({ type: 'integer', description: 'An id from the areas given. add_entity: the area it lies in. update_entity: the area it moves to.' }),
          grid: nullable({ type: 'string', description: '8-digit grid. add_entity: where it is. update_entity: where it moves to. add_belief: the place the belief is about, when it is about one.' }),
          map: { type: 'string', description: 'The map the grid is on: the world name of one of the joined maps given, when the campaign has them; "" for the map this job is about.' },
          description: nullable({ type: 'string' }),
          status: nullable({ type: 'string', enum: [...choices('status')] }),
          strength: nullable({ type: 'string', enum: [...STRENGTHS] }),
          number: nullable({ type: 'integer', description: 'Rough head count, if one can be given.' }),
          resultId: nullable({ type: 'string', description: 'add_entity: the id of the result this entity was met as, when it is the thing that result reports on.' }),
          side: nullable({ type: 'string', enum: ['opfor', 'blufor'], description: 'add_belief: whose belief. opfor is the enemy, blufor the players.' }),
          belief: nullable({ type: 'string', description: 'add_belief: what that side now thinks, in one or two sentences.' }),
          beliefStatus: nullable({ type: 'string', enum: [...BELIEF_STATUSES] }),
          source: nullable({ type: 'string', description: 'add_belief: how that side came to know it, e.g. "patrol report".' }),
          reason: { type: 'string', description: 'Why, naming the result it rests on. One or two sentences for the human who approves it.' }
        }
      }
    }
  }
} as const

export interface EvaluationInput {
  // `theater` is given when the campaign has more than one: the request then holds that theater's part of the world.
  campaign: { name: string; cycle: number; gameTime: string; blufor: string; enemy: string; theater?: string }
  // How the campaign's maps join (mapLayout.ts joinedMapsView), when they do, so a change can name the map it is on.
  joinedMaps?: unknown
  mission: Mission
  results: ResultRow[]
  // Reports written by people supporting the team from outside it, for this mission.
  enablerReports?: { source: string; grade: string; grid?: string; subject: string; body: string }[]
  state: WorldState
  // The game master's rules from the campaign's author.
  rules?: string[]
  // The author's ideas for this role (ideas.json): inspiration, never rules.
  ideas?: string[]
  // The game master's record of the campaign so far.
  story?: GmStory
  // The players' habits over the unit's last missions (habits.ts), to decide what the enemy noticed.
  teamHabits?: TeamHabits
  // What the team's recon photos showed and which of its reports they confirmed (reconPhotos.ts).
  recon?: ReconView
}

// The enemy's goals as an AI job is shown them (world.ts GOAL): the game master's and the enemy commander's only.
export const goalsView = (state: WorldState) =>
  state.entity
    .filter((e) => isGoal(e) && e.values.side === 'opfor')
    .map((e) => ({
      id: e.id,
      goal: e.values.description || e.values.name,
      counting: e.values.measure ?? '',
      soFar: typeof e.values.number === 'number' ? e.values.number : 0,
      target: e.values.target ?? null,
      by: e.values.byTime ?? null,
      status: e.values.status
    }))

const entityView = (state: WorldState) =>
  state.entity.filter((e) => !isGoal(e)).map((e) => ({
    id: e.id,
    name: e.values.name,
    kind: e.values.kind,
    side: e.values.side,
    areaId: e.values.area,
    map: e.values.map,
    grid: e.values.grid,
    status: e.values.status,
    strength: e.values.strength,
    number: e.values.number,
    description: e.values.description
  }))

// The game master's view: the whole truth and both sides' beliefs. Roles that must not see everything (the enemy
// commander, later) get their own builders; fog of war comes from what is put in the prompt.
// What RW_2's spawn lines say an instruction put on the ground (Mission.spawns), when the results were read from the
// host's log: men and vehicles made, still there at the end, and why the rest went (RW_2's own reason words).
function onTheGround(mission: Mission, id: string): { onTheGround?: { menAndVehiclesMade: number; stillThereAtTheEnd: number; gone: Record<string, number> } | 'nothing' } {
  if (!mission.spawns) return {}
  const s = mission.spawns.instructions.find((x) => x.id === id)
  return { onTheGround: s ? { menAndVehiclesMade: s.spawned, stillThereAtTheEnd: s.remaining, gone: s.reasons } : 'nothing' }
}

export function evaluateResultsRequest(input: EvaluationInput): AiRequest {
  const { mission, state } = input
  // The villages the app peopled across the map: only those where something happened are shown, the rest counted.
  const background = new Set(mission.instructions.filter((i) => i.background).map((i) => i.id))
  const stirred = new Set(input.results.filter((r) => background.has(r.id) && backgroundStirred(r.fields)).map((r) => r.id))
  const shown = (id: string) => !background.has(id) || stirred.has(id)
  const view = {
    campaign: input.campaign,
    rulesFromTheCampaignAuthor: input.rules ?? [],
    ...ideasView(input.ideas),
    ...storyView(input.story),
    ...(input.joinedMaps ? { joinedMaps: input.joinedMaps } : {}),
    mission: {
      title: mission.title,
      map: mission.map,
      whatTheUserWanted: mission.guidance,
      debriefNotesFromTheUser: mission.notes,
      // The team's answers to the debrief's questions: its own account, which may be wrong.
      ...((mission.debriefAnswers ?? []).length > 0 ? { theTeamsDebrief: mission.debriefAnswers!.map(({ section, question, answer }) => ({ section, question, answer })) } : {}),
      ...(mission.ron ? { theTeamRemainsInTheField: true, dayOfTheMission: mission.day ?? 1 } : {}),
      ...((input.enablerReports ?? []).length > 0 ? { reportsFromEnablers: input.enablerReports } : {}),
      ...(input.recon ? { reconPhotos: input.recon } : {}),
      ...landingsView(mission),
      ...strikesView(mission),
      // The players' own people as the debrief left them: who came back in what state.
      ...(mission.team !== undefined && find(state, 'team', mission.team) ? { theTeamThatWentOut: nameOf('team', find(state, 'team', mission.team)!.values) } : {}),
      rosterAfterTheDebrief: state.person.map((p) => ({ name: nameOf('person', p.values), rank: p.values.rank, status: p.values.status, ...(mission.party ? { wentOnTheMission: mission.party.includes(p.id) } : {}), ...(mission.support?.includes(p.id) ? { inSupportOfTheMission: true } : {}) })),
      ...(background.size > 0 ? { quietVillagesPlacedByTheApp: background.size - stirred.size } : {}),
      instructions: mission.instructions.filter((i) => shown(i.id)).map((i) => ({
        id: i.id,
        system: i.type,
        name: i.label,
        grid: i.grid,
        troops: [i.faction, i.tier].filter(Boolean).join(' '),
        standsForEntityId: i.entity,
        ...onTheGround(mission, i.id)
      }))
    },
    results: input.results.filter((r) => shown(r.id)).map((r) => ({ id: r.id, fromThisMission: r.known, standsForEntityId: r.entity, fields: Object.fromEntries(r.fields) })),
    ...habitsView(input.teamHabits),
    world: {
      areas: state.area.map((a) => ({ id: a.id, name: a.values.name, map: a.values.map, southWest: a.values.sw, northEast: a.values.ne })),
      entities: entityView(state),
      ...(goalsView(state).length > 0 ? { enemyGoals: goalsView(state) } : {}),
      enemyBeliefs: beliefsHeld(state, 'opfor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), aboutEntityId: k.values.subject, status: k.values.status })),
      playerBeliefs: beliefsHeld(state, 'blufor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), aboutEntityId: k.values.subject, status: k.values.status }))
    }
  }
  return {
    job: 'evaluateResults',
    system: prompts.evaluateResults.system.join('\n'),
    user: `Evaluate the results of the mission for cycle ${mission.cycle}.\n\n${JSON.stringify(view, null, 1)}`,
    schema: EVALUATION_SCHEMA
  }
}

// --- What an answer becomes --------------------------------------------------------------------------------------

// Reads the model's answer. Returns undefined when it is not the shape asked for.
export function readEvaluation(text: string): EvaluationReply | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const v = parsed as { summary?: unknown; changes?: unknown }
  if (typeof v?.summary !== 'string' || !Array.isArray(v.changes)) return undefined
  const ok = v.changes.every((c) => typeof c === 'object' && c !== null && typeof (c as ProposedChange).action === 'string' && typeof (c as ProposedChange).reason === 'string')
  return ok ? { summary: v.summary, changes: v.changes as ProposedChange[] } : undefined
}

export interface CheckedProposal {
  // The change to the world this proposal stands for.
  change: Change
  // One line for the approvals list.
  summary: string
  reason: string
  // Why the app will not apply it as it stands. A proposal with a problem can only be rejected.
  problem?: string
}

const defined = <T extends Record<string, unknown>>(values: T) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== ''))

// Turns one proposed change into a change the change service understands, and tries it against the world without
// keeping the result. The rules are the same ones a person's edit goes through, plus the limits on what the
// model may touch.
// `hours`, when given, is how much game time the change covers: strength may then move one band per full day.
export function checkProposal(
  proposed: ProposedChange,
  data: WorldData,
  campaign: { maps: string[]; cycle: number },
  map: string,
  resultIds: string[] = [],
  hours?: number
): CheckedProposal {
  const { state } = data
  let change: Change
  let problem: string | undefined
  // The map a grid is on: the one the model names, which must be a map of the campaign joined to the one the
  // change is about (mapSets.ts), or this job's map.
  const named = typeof proposed.map === 'string' ? proposed.map.trim() : ''
  const target = named === '' ? map : campaign.maps.find((m) => m.toLowerCase() === named.toLowerCase())
  const own = proposed.action === 'update_entity' ? find(state, 'entity', proposed.entityId)?.values.map : undefined
  const anchors = [map, ...(typeof own === 'string' && own !== '' ? [own] : [])]
  if (named !== '' && (!target || !anchors.some((a) => joined(target, a)))) problem = `It names the map "${named}", which is not one of this campaign's maps joined to ${map}.`
  const onTarget = target ?? map
  if (proposed.action === 'update_entity') {
    const entity = find(state, 'entity', proposed.entityId)
    change = {
      op: 'update',
      table: 'entity',
      id: proposed.entityId ?? 0,
      values: defined({ status: proposed.status, strength: proposed.strength, number: proposed.number, description: proposed.description, area: proposed.areaId, grid: proposed.grid })
    }
    // A move to a grid puts the entity on the map named, or on the job's map if it had none. A move to another map
    // is only to one joined to the map it is on.
    const from = typeof entity?.values.map === 'string' ? entity.values.map : ''
    if (proposed.grid && entity && (from === '' || (named !== '' && from.toLowerCase() !== onTarget.toLowerCase()))) change.values.map = onTarget
    if (entity && named !== '' && from !== '' && from.toLowerCase() !== onTarget.toLowerCase()) {
      if (!proposed.grid) problem ??= 'It moves an entity to another map without saying where on it.'
      else if (!joined(from, onTarget)) problem ??= `It moves an entity from ${from} to ${onTarget}, maps that do not join.`
    }
    if (problem) {
      // Kept as it is: the map's problem is the one to report.
    } else if (!entity) problem = 'It names a world entity that does not exist.'
    else if (entity.values.side === 'blufor') problem = 'It would change something of your own side, which only you do, in the debrief.'
    else if (entity.values.kind === 'wreck') problem = 'It would change a wreck site. Wrecks stay as they are; the app keeps them.'
    else if (isGoal(entity) && Object.keys(change.values).some((k) => k !== 'number' && k !== 'status')) problem = 'It would change an enemy goal other than by its count or its status. Give only the new count (number), or withdrawn when the enemy gives it up.'
    else if (entity.values.status === 'destroyed' && proposed.status && proposed.status !== 'destroyed') problem = 'It would bring back something that was destroyed.'
    else if (Object.keys(change.values).length === 0) problem = 'It changes nothing.'
    else if (hours !== undefined && proposed.strength && typeof entity.values.strength === 'string' && entity.values.strength !== '') {
      const bands = STRENGTHS as readonly string[]
      const moved = Math.abs(bands.indexOf(proposed.strength) - bands.indexOf(entity.values.strength))
      const allowed = Math.max(1, Math.floor(hours / 24))
      if (bands.includes(proposed.strength) && moved > allowed) problem = `It moves strength ${moved} bands in ${hours} hours; one band a day is the most.`
    }
    // Nothing of the enemy moves into one of the players' bases.
    if (entity && proposed.grid) problem ??= entityBaseProblem({ side: entity.values.side, map: change.values.map ?? entity.values.map, grid: proposed.grid }, state, campaign.maps.length)
  } else if (proposed.action === 'add_entity') {
    const theater = find(state, 'area', proposed.areaId)?.values.theater ?? state.theater[0]?.id ?? null
    change = {
      op: 'create',
      table: 'entity',
      values: defined({ name: proposed.name, kind: proposed.kind, side: 'opfor', theater, area: proposed.areaId, map: onTarget, grid: proposed.grid, status: proposed.status ?? 'active', strength: proposed.strength, number: proposed.number, description: proposed.description, instructionId: proposed.resultId && resultIds.includes(proposed.resultId) ? proposed.resultId : null })
    }
    if (proposed.kind && APP_ENTITY_KINDS.includes(proposed.kind)) problem ??= `A ${proposed.kind} is kept by the app from the results, never proposed.`
    if (proposed.kind === 'goal') problem ??= 'An enemy goal is written by the game master, never proposed.'
    problem ??= entityBaseProblem(change.values, state, campaign.maps.length)
  } else if (proposed.action === 'add_belief') {
    change = {
      op: 'create',
      table: 'knowledge',
      values: defined({ side: proposed.side, belief: proposed.belief, subject: proposed.entityId, status: proposed.beliefStatus ?? 'reported', source: proposed.source, ...(proposed.grid ? { grid: proposed.grid, map: onTarget } : {}) })
    }
  } else {
    return { change: { op: 'create', table: 'knowledge', values: {} }, summary: 'An unknown kind of change.', reason: proposed.reason, problem: 'The app does not know this kind of change.' }
  }

  let summary = ''
  try {
    summary = applyChange(data, campaign, change, { actor: 'llm' }, new Date(0)).event.summary
  } catch (e) {
    if (!(e instanceof ChangeRefused)) throw e
    problem ??= e.message
    summary = change.op === 'update' ? `Change to world entity #${change.id}` : `New ${WORLD[change.table].label.toLowerCase()}`
  }
  return { change, summary, reason: proposed.reason.trim(), ...(problem ? { problem } : {}) }
}

// --- Stored records ----------------------------------------------------------------------------------------------

export type RunStatus = 'ok' | 'failed' | 'refused'

// One call to the model, kept in full.
export interface AiRun {
  id: number
  at: string
  // The cycle it is about, and the one the campaign was in when it was paid for, which the spending limit counts.
  cycle: number
  billedCycle: number
  job: AiJob
  model: string
  effort: string
  status: RunStatus
  usage: AiUsage
  // Estimated from list prices.
  cost: number
  durationMs: number
  // What was sent and what came back, word for word. The API key is never part of either.
  prompt: string
  reply: string
  // The model's own account, where the job produces one.
  summary: string
  error: string
}

// A run as the lists have it: all but the exchange itself, which is long and is asked for one run at a time.
export type AiRunLine = Omit<AiRun, 'prompt' | 'reply'>

export type ProposalStatus = 'pending' | 'approved' | 'rejected'

// What an approved proposal does: a change to the world, or a new item on the briefing officer's screens.
// A new entity may name its area by name (areaName) when that area is itself only proposed.
export type ProposalChange = (Change & { areaName?: string }) | { op: 'report'; report: NewIntelReport } | {
      op: 'lead'
      item: NewMissionItem
      // Reports of the same answer the lead rests on, by subject and text: tied to the lead by id when it is approved.
      newBasis?: { subject: string; body: string }[]
      // The open lead or tasking this one takes the place of: withdrawn when this is approved, if still open then.
      replaces?: number
    }

export const isWorldChange = (change: ProposalChange): change is Change & { areaName?: string } => change.op === 'create' || change.op === 'update' || change.op === 'remove'

export interface Proposal {
  id: number
  runId: number
  cycle: number
  at: string
  job: ProposalJob
  change: ProposalChange
  summary: string
  reason: string
  problem: string
  status: ProposalStatus
  decidedAt?: string
  // Why it was rejected, if the user said.
  note: string
  // The Duty Log event it became once approved.
  eventId?: number
}

export interface AiView {
  // Whether a run can be started: AI is switched on and a key is saved.
  ready: boolean
  // Game time has passed since the world was last moved on, so the enemy's turn is due before the next mission.
  worldDue: boolean
  // A team in the field whose next day the staff have not yet been asked to give a follow-on for, and a follow-on
  // whose FRAGO is still to be written (runThrough.ts remainOvernight).
  followOnDue?: boolean
  fragoDue?: boolean
  notReady?: string
  model: string
  runs: AiRunLine[]
  proposals: Proposal[]
  // Spend this cycle, and the limit if one is set.
  cycle: number
  cycleCost: number
  cycleLimit: number | null
  // Which responsibilities apply on their own and which are held (shared/autonomy.ts), and how many waiting
  // proposals are held for the game master.
  autonomy?: Autonomy
  held?: number
}

// What a proposal would change, field by field, for the approvals screen.
export function proposalFields(proposal: Proposal, state: WorldState): { label: string; before: string; after: string }[] {
  const { change } = proposal
  if (change.op === 'report') {
    const r = change.report
    return [
      { label: 'Source', before: '', after: r.source },
      { label: 'Grade', before: '', after: `${r.reliability}-${r.credibility}` },
      { label: 'Grid', before: '', after: r.grid ?? '' },
      { label: 'Report', before: '', after: r.body }
    ]
  }
  if (change.op === 'lead') {
    const m = change.item
    return [
      { label: 'Mission type', before: '', after: m.missionType },
      { label: 'Target', before: '', after: m.target },
      { label: 'Grid', before: '', after: m.grid ?? '' },
      { label: 'Summary', before: '', after: m.summary },
      {
        label: 'Rests on',
        before: '',
        after: [...(m.basis ?? []).map((id) => `report #${id}`), ...(change.newBasis ?? []).map((r) => `“${r.subject}” (proposed with it; approve it first)`)].join(', ') || 'no report named'
      },
      ...(change.replaces ? [{ label: 'Replaces', before: '', after: `#${change.replaces}, withdrawn when this is approved` }] : [])
    ]
  }
  if (change.op === 'remove') return []
  const show = (key: string, value: FieldValue | undefined): string => {
    const field = WORLD[change.table].fields.find((f) => f.key === key)
    if (value === undefined || value === null || value === '') return ''
    if (field?.type === 'ref') {
      const record = find(state, field.ref!, value)
      return record ? nameOf(field.ref!, record.values) : `#${String(value)}`
    }
    return Array.isArray(value) ? value.join(', ') : String(value)
  }
  const current = change.op === 'update' ? find(state, change.table, change.id)?.values : undefined
  return Object.entries(change.values).map(([key, value]) => ({
    label: WORLD[change.table].fields.find((f) => f.key === key)?.label ?? key,
    before: show(key, current?.[key]),
    after: show(key, value as FieldValue)
  }))
}
