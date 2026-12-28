import data from './targetKinds.json'
import type { GuidanceChoice } from './guidance'
import { systemFor } from './rw2/registry'

// Mission recipes (docs/MISSION_RECIPES_PROPOSAL.md, the user's decisions of 16 December 2026). Every mission type in
// guidance/<profile>.json lists the target kinds it may be about (`targets`); each kind is described once, for both
// profiles, in targetKinds.json. A lead names its type and its kind, and each step of the chain is held to the
// recipe: the staff offer only what the enemy can build where it can be built, the planner places the kind's system,
// the order keeps to the kind's words, and the mission is judged by the kind's judges.
//
// Built so far (docs/MISSION_RECIPES_PROPOSAL.md section 11): the data (step 1); the staff (step 2: each lead names its
// target kind, checked here and in AiService, stored as MissionItem.targetKind and shown to the team in its words).

// What must hold on the mission's map before a kind is offered (targetKinds.json's note says why each one). A Home
// Base and an Intel Turn-In are always assumed (the user, 16 December 2026), so `homeBase` and `turnIn` never hold a
// kind back; `wreck` is a struck site within STRIKE_REACH (strikes.ts), with the strike the game master records;
// `strike` a strike the team itself called in there, hit or not.
export const NEEDS = ['homeBase', 'turnIn', 'trail', 'waterway', 'wreck', 'strike'] as const
export type Need = (typeof NEEDS)[number]

// How a mission built to a kind is judged at close; a target with several is complete only when all hold.
//   task            the lead's target task confirmed done by the game, as today
//   hvtAlive        the HVT brought back alive (hvtState extracted)
//   hvtEither       the HVT brought back alive or dead, whoever killed him
//   partyKilled     every man of the marked Foot Patrol killed on one day (kia reaching groupSize, or status wiped)
//   boatsDestroyed  every boat of the marked column destroyed on one day (boatsLost reaching boatCount)
//   photoConfirmed  one of the team's reports inside the lead's square and the eight around it confirmed by a recon photo
//   undetected      the watched traffic itself never reported the team detected
//   sourceMet       a line bought from the Kit Carson informant
//   prisoners       a prisoner brought back (the prisoner snatch, as today)
//   roundsPlanted   rigged rounds planted (Eldest Son, as today)
//   remainsHome     remains brought home (the recovery of the fallen, as today)
//   destroyedOrStruck  the lead's target task done, or an air strike the team called in on the target itself (within
//                   STRIKE_REACH of where it really stood), hit or not: finding it and passing it to air is the team's work
//   strikePhotographed  every strike the assessment is of photographed: a recon photo of the place turned in, or a
//                   photograph task done there
export const JUDGES = ['task', 'hvtAlive', 'hvtEither', 'partyKilled', 'boatsDestroyed', 'photoConfirmed', 'undetected', 'sourceMet', 'prisoners', 'roundsPlanted', 'remainsHome', 'destroyedOrStruck', 'strikePhotographed'] as const
export type Judge = (typeof JUDGES)[number]

export interface TargetKind {
  label: string
  // For the briefing officer's staff, when they write a lead of this kind.
  forStaff: string
  // Shown to the team beside the mission type.
  forPlayers: string
  // What the order and the FRAGO must never promise.
  orderNever: string
  needs: Need[]
  // false: the kind needs no grid of its own (the fallen lie where the game keeps them). Every other kind needs one.
  grid?: false
  // The kinds of world entity a campaign objective of this kind may be (objective.ts): an HVT is a character, a
  // site a camp or an installation. Absent: the kind never finishes a campaign.
  objectiveEntities?: string[]
}

// One target kind of a mission type's recipe, with what builds and judges it in that profile.
export interface MissionTarget {
  kind: string
  // The RW_2 systems that build it, any one of them. Empty: whatever the enemy has there (an area to reconnoitre),
  // or nothing the planner places (the fallen).
  systems: string[]
  // Player-task systems the lead may add as well; one of them done completes the mission too (SOG's area recon).
  sideTasks?: string[]
  // RW_2 settings laid over the lead's target instruction only, after every other source of settings.
  settings?: Record<string, boolean | number | string | string[]>
  // Documents the target carries, a bonus to turn in: on the party's leader (`intelCarriers` with his classname until
  // RW_2 has docs/RW2_LEADER_INTEL_REQUEST.md), or in one boat's cargo (`cargoItems`). The item must be one no other
  // instruction of the mission carries, since a turn-in does not say where an item came from.
  documents?: { items: string[]; on: 'leader' | 'cargo' }
  // The team's task in words. Empty: the task's words come from elsewhere (the mortar hunt's hunted tasks).
  task: string
  judges: Judge[]
  // A setting key RW_2 must have before the kind is offered (a target that waits on an RW_2 request).
  needsRegistry?: string
}

export const TARGET_KINDS: Readonly<Record<string, TargetKind>> = data.kinds as Record<string, TargetKind>

export const targetKind = (id: string): TargetKind | undefined => TARGET_KINDS[id]

// The systems a mission type's recipe may be built from, over all its target kinds.
export const recipeSystems = (targets: readonly MissionTarget[]): string[] => [...new Set(targets.flatMap((t) => t.systems))]

// The target kinds of a mission type that may be offered now: one whose systems some enemy faction of the campaign
// fields (an empty list: always), and whose `needsRegistry` setting RW_2 has on one of them. With no assets known,
// every kind. A type with no recipe has none.
export function offerableTargets(type: Pick<GuidanceChoice, 'targets'>, assets?: readonly { unusedSystems: string[] }[]): MissionTarget[] {
  const fielded = (system: string) => !assets || assets.length === 0 || assets.some((f) => !f.unusedSystems.includes(system))
  const registryHas = (t: MissionTarget) =>
    !t.needsRegistry || t.systems.some((s) => systemFor('instruction', s)?.settings.some((x) => x.key === t.needsRegistry))
  return (type.targets ?? []).filter((t) => (t.systems.length === 0 || t.systems.some(fielded)) && registryHas(t))
}

// The target kind a lead of this type is about, read leniently from what was given (its id or its label, in any case):
// the only kind there is when the type has one, whatever was given; the first one when nothing was given (an answer
// recorded before kinds were asked for). Undefined when the type has no recipe, or the answer names none of its kinds.
export function kindOf(given: unknown, targets: readonly MissionTarget[]): string | undefined {
  if (targets.length === 0) return undefined
  if (targets.length === 1) return targets[0]!.kind
  if (given === undefined || given === null || given === '') return targets[0]!.kind
  const said = typeof given === 'string' ? given.trim().toLowerCase() : ''
  return targets.find((t) => t.kind.toLowerCase() === said || targetKind(t.kind)?.label.toLowerCase() === said)?.kind
}

// What a lead is about in the team's words (the kind's forPlayers), to follow its type: "Ambush: an enemy party moving on
// foot along a trail". Empty for a lead with no kind.
export function kindWords(kind: string | undefined): string {
  const words = kind ? targetKind(kind)?.forPlayers : undefined
  return words ? words.charAt(0).toLowerCase() + words.slice(1) : ''
}

// The kind the AI's answer names, read against every kind of the type (`all`), so a kind the enemy cannot be given now
// is found as itself and can be refused, never taken for another; with nothing said, the first kind on `offer`.
export function kindFrom(all: readonly MissionTarget[], offer: readonly MissionTarget[], said: unknown): string | undefined {
  const given = typeof said === 'string' && said.trim() !== ''
  return given ? kindOf(said, all) : offer[0]?.kind
}

// Whether a kind needs a grid of its own (every kind but the fallen, who lie where the game keeps them).
export const kindNeedsGrid = (kind: string): boolean => targetKind(kind)?.grid !== false

// What the map must show near a lead's grid for its kind: a trail a Foot Patrol walks, water a Boat Route can come in
// by from the map's edge. Each answers undefined when the map is not in the library, which never refuses a lead.
export interface KindLookups {
  trail: (grid: string) => boolean | undefined
  waterway: (grid: string) => boolean | undefined
  // A struck site near the grid (strikes.ts wreckNear), for a bomb damage assessment.
  wreck?: (grid: string) => boolean | undefined
  // A strike the team called in near the grid, hit or not (strikes.ts calledNear), for the same.
  strike?: (grid: string) => boolean | undefined
}

// Why a lead of this kind at this grid could never be built, or undefined. The grid itself is checked by the briefing
// rules; this is the kind's `needs` only.
export function kindMapProblem(kind: string, grid: string | undefined, lookups: KindLookups): string | undefined {
  const k = targetKind(kind)
  if (!k) return `There is no target kind '${kind}'.`
  if (!grid) return kindNeedsGrid(kind) ? `${k.label} needs a grid.` : undefined
  if (k.needs.includes('trail') && lookups.trail(grid) === false) return `${k.label} needs a trail near its grid, and none is within ${KIND_REACH} m.`
  if (k.needs.includes('waterway') && lookups.waterway(grid) === false) return `${k.label} needs water near its grid that boats can reach from the map's edge, and none is within ${KIND_REACH} m.`
  if (k.needs.includes('wreck') && lookups.wreck?.(grid) === false) return `${k.label} needs a site struck from the air within 300 m of its grid, and none was struck there.`
  if (k.needs.includes('strike') && lookups.strike?.(grid) === false) return `${k.label} needs an air strike called in within 300 m of its grid, and none was called in there.`
  return undefined
}

// How far from a lead's grid its kind's needs are looked for: the planner places the target in the lead's square or
// the eight around it, so about a square either way.
export const KIND_REACH = 1000
