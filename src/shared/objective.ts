import type { BriefingGuidance } from './guidance'
import { offerableTargets, targetKind } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { blurGrids } from './squares'
import { find, type WorldRecord, type WorldState } from './world'

// The campaign objective (docs/CAMPAIGN_CHAIN_PROPOSAL.md, build step 1; the user's decisions of 18 December 2026):
// the one target a whole campaign works toward, through the stages find, fix and finish. The game master AI proposes
// it with the campaign's background (writeBackstory), and the game master may change it on the Campaign Plan screen.
//
// It is kept in the campaign file's `setting` table under OBJECTIVE_KEY. A campaign with no such setting, or one
// switched off, runs exactly as before. Who sees what:
// - the players: `words` only (playerObjective), on the board, in the S-3 Shop and in the order;
// - the game master's jobs and screen: all of it (gmObjectiveView);
// - the enemy commander: nothing of it, ever.

export const OBJECTIVE_KEY = 'campaign.objective'
// The yields the find stage may ask for (section 3: set per campaign, default 1).
export const MAX_YIELDS = 5
const WORDS_MAX = 500
const NAME_MAX = 200

// The mission type and target kind of the mission that finishes the objective: a raid on an HVT, a cache search.
export interface ObjectiveFinish {
  missionType: string
  targetKind: string
}

export interface CampaignObjective {
  // The world entity that is the target, once it is in the world. The truth (where it is now) stays on the entity.
  entity: number | null
  // Its name as given: the game master AI names a character it proposes in the same answer, which is not in the
  // world until it is approved, so the objective is tied to it by name then (resolveObjective).
  entityName: string
  // The goal in the players' words, written once. Never the entity's grid or the game master's notes.
  words: string
  finish: ObjectiveFinish
  // How many yields the find stage needs before the fix is offered.
  yieldsNeeded: number
  by: 'ai' | 'user'
  // When this target was set (ISO real time): the chain counts only the leads given since (chain.ts), so a new target
  // starts a new chain. An edit to the words or the yields keeps it. None on one kept before it was stamped.
  since?: string
}

// on: the campaign runs a chain toward an objective (a new campaign by default; the wizard may switch it off). The
// objective itself comes later, from the background or the game master.
export interface ObjectiveSetting {
  on: boolean
  objective?: CampaignObjective
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const same = (a: unknown, b: string) => typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()

// The ways a campaign of this profile may be finished, from its guidance (`chain.finish`): only a type the profile
// has, with that kind in its recipe and a kind that can be an objective. With assets, only those the enemy can be given
// now (a raid on an HVT needs the HVT system).
export function finishesFor(guidance: BriefingGuidance, assets?: readonly { unusedSystems: string[] }[]): ObjectiveFinish[] {
  return (guidance.chain?.finish ?? []).filter((f) => {
    const type = guidance.missionTypes.find((t) => t.id === f.missionType)
    if (!type?.targets?.some((t) => t.kind === f.targetKind) || !targetKind(f.targetKind)?.objectiveEntities?.length) return false
    return !assets || offerableTargets(type, assets).some((t) => t.kind === f.targetKind)
  })
}

export const finishId = (f: ObjectiveFinish): string => `${f.missionType}/${f.targetKind}`

// "Raid: a High Value Target (HVT) at a place, to be brought back alive".
export function finishLabel(f: ObjectiveFinish, guidance: BriefingGuidance): string {
  const type = guidance.missionTypes.find((t) => t.id === f.missionType)?.label ?? f.missionType
  const kind = targetKind(f.targetKind)?.forPlayers ?? f.targetKind
  return `${type}: ${kind.charAt(0).toLowerCase()}${kind.slice(1)}`
}

const standing = (e: WorldRecord) => e.values.status !== 'destroyed' && e.values.status !== 'withdrawn'

// Whether a world entity can be the target of that finish: the enemy's, of a kind the target kind allows.
export function fitsFinish(e: WorldRecord, finish: ObjectiveFinish): boolean {
  return e.values.side === 'opfor' && (targetKind(finish.targetKind)?.objectiveEntities ?? []).includes(String(e.values.kind))
}

// The enemy's entities still standing that could be the objective, for any of the finishes given.
export function objectiveCandidates(state: WorldState, finishes: readonly ObjectiveFinish[]): WorldRecord[] {
  return state.entity.filter((e) => standing(e) && finishes.some((f) => fitsFinish(e, f)))
}

function readObjective(v: unknown): CampaignObjective | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const o = v as Record<string, unknown>
  const finish = o.finish as Record<string, unknown> | undefined
  const missionType = text(finish?.missionType, 80)
  const kind = text(finish?.targetKind, 80)
  const words = text(o.words, WORDS_MAX)
  const entityName = text(o.entityName, NAME_MAX)
  const entity = typeof o.entity === 'number' && Number.isInteger(o.entity) && o.entity > 0 ? o.entity : null
  if (!missionType || !kind || !words || (entity === null && !entityName)) return undefined
  const yields = typeof o.yieldsNeeded === 'number' && Number.isInteger(o.yieldsNeeded) ? Math.min(MAX_YIELDS, Math.max(1, o.yieldsNeeded)) : 1
  const since = text(o.since, 40)
  return { entity, entityName, words, finish: { missionType, targetKind: kind }, yieldsNeeded: yields, by: o.by === 'ai' ? 'ai' : 'user', ...(since ? { since } : {}) }
}

// The stored setting, read leniently: an objective that no longer reads is left out, never the switch.
export function readObjectiveSetting(stored: string | undefined): ObjectiveSetting | undefined {
  if (!stored) return undefined
  try {
    const v = JSON.parse(stored) as Record<string, unknown>
    if (typeof v !== 'object' || v === null) return undefined
    const objective = readObjective(v.objective)
    return { on: v.on === true, ...(objective ? { objective } : {}) }
  } catch {
    return undefined
  }
}

export interface ObjectiveContext {
  guidance: BriefingGuidance
  state: WorldState
}

// The setting as the game master sends it from the Campaign Plan screen (or the wizard's switch): checked against the
// profile's finishes and the world. A target must be an enemy entity of a kind the finish allows. Switching off keeps
// the objective, so switching on again brings it back.
export function cleanObjectiveSetting(value: unknown, ctx: ObjectiveContext): { value: ObjectiveSetting } | { problem: string } {
  if (typeof value !== 'object' || value === null) return { problem: 'The campaign objective could not be read.' }
  const v = value as Record<string, unknown>
  const on = v.on === true
  if (v.objective === undefined || v.objective === null) return { value: { on } }
  const o = v.objective as Record<string, unknown>
  const finish = finishesFor(ctx.guidance).find((f) => same(f.missionType, text((o.finish as Record<string, unknown> | undefined)?.missionType, 80)) && same(f.targetKind, text((o.finish as Record<string, unknown> | undefined)?.targetKind, 80)))
  if (!finish) return { problem: 'Choose how the objective is finished: one of the ways this unit can finish a campaign.' }
  const words = text(o.words, WORDS_MAX)
  if (!words) return { problem: 'Write the objective in the players’ words: what higher wants done.' }
  const target = typeof o.entity === 'number' ? find(ctx.state, 'entity', o.entity) : undefined
  if (!target) return { problem: 'Choose the objective’s target from the enemy’s people and sites.' }
  if (!fitsFinish(target, finish)) return { problem: `${String(target.values.name)} cannot be finished that way: ${finishLabel(finish, ctx.guidance)} needs ${(targetKind(finish.targetKind)?.objectiveEntities ?? []).join(' or ')}.` }
  const yields = Number(o.yieldsNeeded ?? 1)
  if (!Number.isInteger(yields) || yields < 1 || yields > MAX_YIELDS) return { problem: `The yields the find stage needs are a whole number from 1 to ${MAX_YIELDS}.` }
  return { value: { on, objective: { entity: target.id, entityName: String(target.values.name), words, finish, yieldsNeeded: yields, by: o.by === 'ai' ? 'ai' : 'user' } } }
}

// The objective tied to its entity: one the game master AI named before it was in the world is tied by name once an
// enemy entity of that name and a fitting kind is there. Unchanged when there is none yet.
export function resolveObjective(objective: CampaignObjective, state: WorldState): CampaignObjective {
  if (objective.entity !== null) return objective
  const target = state.entity.find((e) => same(e.values.name, objective.entityName) && fitsFinish(e, objective.finish))
  return target ? { ...objective, entity: target.id } : objective
}

export const objectiveTarget = (objective: CampaignObjective, state: WorldState): WorldRecord | undefined => (objective.entity === null ? undefined : find(state, 'entity', objective.entity))

// What the players are told: the words only, with any grid cut to its square, and only while the chain is on.
export function playerObjective(setting: ObjectiveSetting | undefined): string | undefined {
  return setting?.on && setting.objective ? blurGrids(setting.objective.words) : undefined
}

// The objective as the game master's jobs and screen see it: the target as it stands in the world now.
export function gmObjectiveView(setting: ObjectiveSetting | undefined, state: WorldState, guidance: BriefingGuidance) {
  if (!setting?.on || !setting.objective) return undefined
  const o = setting.objective
  const target = objectiveTarget(o, state)
  return {
    target: target ? String(target.values.name) : o.entityName,
    ...(target ? { entityId: target.id, kind: target.values.kind, map: target.values.map, grid: target.values.grid, status: target.values.status } : { notYetInTheWorld: true }),
    finish: finishLabel(o.finish, guidance),
    thePlayersAreTold: o.words,
    yieldsNeeded: o.yieldsNeeded
  }
}

// For the game master's screen: why the objective cannot be worked to now, if it cannot.
export function objectiveProblem(setting: ObjectiveSetting | undefined, state: WorldState): string | undefined {
  if (!setting?.on) return undefined
  if (!setting.objective) return 'The chain is on but the campaign has no objective yet. The game master proposes one with the campaign’s background, or choose one here.'
  const target = objectiveTarget(setting.objective, state)
  if (!target) return `The objective’s target “${setting.objective.entityName}” is not in the world yet. Approve it under Approvals, or choose another here.`
  if (!standing(target)) return `The objective’s target “${String(target.values.name)}” is ${String(target.values.status)}. Choose another, or switch the chain off.`
  if (!normalizeGrid(String(target.values.grid ?? '')) || !String(target.values.map ?? '')) return `The objective’s target “${String(target.values.name)}” has no place on the map yet, so what the team brings home cannot point to it. The game master AI gives it one on the next turn of the world, or give it a map and grid on the Aggressor screen.`
  return undefined
}

// --- The game master AI's proposal, with the background ---------------------------------------------------------------

// What the backstory answer holds when an objective is asked for: the target's exact name (an enemy entity of the
// world or a character of the same answer), the finish as "type/kind", and the players' words.
export interface ObjectiveAnswer {
  target: string
  finish: string
  words: string
}

// `ways` are the finishes' ids (finishId).
export function objectiveSchema(ways: readonly string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['target', 'finish', 'words'],
    properties: {
      target: { type: 'string', description: 'The exact name of the enemy person or site the campaign works toward: a character in your answer or an enemy entity of theTrueWorld.' },
      finish: { type: 'string', enum: [...ways], description: 'How it is finished: mission type / target kind.' },
      words: { type: 'string', description: 'The objective as higher gives it to the unit, one or two sentences in the players’ words, with no grid.' }
    }
  } as const
}

// The proposal held to the world: its target must be a standing enemy entity, or an enemy character proposed in the
// same answer that the app accepted (`characters`: name, side and kind of each, problem ones left out), of a kind the
// finish allows. The name is taken as the world or the character spells it. A problem when it is neither, since an
// objective that can never be tied to its target would tell the players of a goal no mission could reach.
export function checkObjectiveTarget(
  objective: CampaignObjective,
  state: WorldState,
  characters: readonly { name: string; side: string; kind: string }[]
): { value: CampaignObjective } | { problem: string } {
  const kinds = targetKind(objective.finish.targetKind)?.objectiveEntities ?? []
  const entity = state.entity.find((e) => same(e.values.name, objective.entityName) && standing(e))
  if (entity) {
    return fitsFinish(entity, objective.finish)
      ? { value: { ...objective, entity: entity.id, entityName: String(entity.values.name) } }
      : { problem: `${String(entity.values.name)} (${String(entity.values.side)} ${String(entity.values.kind)}) cannot be the objective of that finish, which needs an enemy ${kinds.join(' or ')}.` }
  }
  const character = characters.find((c) => same(c.name, objective.entityName))
  if (character && character.side === 'opfor' && kinds.includes(character.kind)) return { value: { ...objective, entityName: character.name } }
  return { problem: `The objective “${objective.entityName}” is neither an enemy person or site in the world nor an enemy character the background proposed.` }
}

// The proposal as an objective, or undefined when it names a finish this campaign cannot use or says nothing.
export function objectiveFromAnswer(answer: unknown, finishes: readonly ObjectiveFinish[]): CampaignObjective | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined
  const a = answer as Partial<ObjectiveAnswer>
  const finish = finishes.find((f) => finishId(f) === text(a.finish, 120))
  const target = text(a.target, NAME_MAX)
  const words = text(a.words, WORDS_MAX)
  if (!finish || !target || !words) return undefined
  return { entity: null, entityName: target, words, finish, yieldsNeeded: 1, by: 'ai' }
}
