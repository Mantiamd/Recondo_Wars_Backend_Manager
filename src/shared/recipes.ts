import data from './targetKinds.json'

// Mission recipes (docs/MISSION_RECIPES_PROPOSAL.md, the user's decisions of 16 December 2026). Every mission type in
// guidance/<profile>.json lists the target kinds it may be about (`targets`); each kind is described once, for both
// profiles, in targetKinds.json. A lead names its type and its kind, and each step of the chain is held to the
// recipe: the staff offer only what the enemy can build where it can be built, the planner places the kind's system,
// the order keeps to the kind's words, and the mission is judged by the kind's judges.
//
// Build step 1: the data and its tests only. Nothing in the app reads a recipe yet.

// What must hold on the mission's map before a kind is offered (targetKinds.json's note says why each one).
export const NEEDS = ['homeBase', 'turnIn', 'trail', 'waterway', 'wreck'] as const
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
export const JUDGES = ['task', 'hvtAlive', 'hvtEither', 'partyKilled', 'boatsDestroyed', 'photoConfirmed', 'undetected', 'sourceMet', 'prisoners', 'roundsPlanted', 'remainsHome'] as const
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
