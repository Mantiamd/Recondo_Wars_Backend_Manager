import seal from './seal.json'
import sog from './sog.json'
import type { ProfileId } from '../profiles'
import { offerableTargets, type MissionTarget } from '../recipes'
import type { StrikeGuidance } from '../strikes'

// Briefing guidance: the rules for how a profile's briefing officer (NILO or Ops Officer) develops intel and hands
// out missions. Kept as data, not code, so the rules can be rewritten without touching the app. The same files will
// drive the AI prompts later (AI roadmap step B).
//
//   intelSources  where a report can come from (the report form's choices)
//   missionTypes  what a lead or tasking can be
//   rules         maxActive: open + accepted leads/taskings allowed at once
//                 leadLifetimeCycles: cycles before an untaken lead goes stale (null = never; taskings don't expire)
//                 minOnOffer: live leads the team should have to choose from (leads only)
//   guidance      free-text rules and narrative direction, in order. Empty until the campaign author writes them.
//   order         the form of the order given to the team: MACV-SOG and the SEAL Teams wrote theirs differently

export interface GuidanceChoice {
  id: string
  label: string
  // A mission type only: the RW_2 systems it needs, any one of them (a prisoner snatch needs a party of enemy
  // soldiers the team can take a man from: a foot patrol, an area patrol, supply carriers). A type
  // whose systems every enemy faction in the campaign switches off is not offered (missionTypesFor).
  needsSystems?: string[]
  // A mission type only: one with no lead or tasking behind it (a patrol). It is never offered by the briefing officer
  // as a lead or tasking; the team chooses it itself in the S-3 Shop, or a single mission is made of it.
  noLead?: boolean
  // A mission type only: one that comes only as a call-out (a mortar hunt), never offered as a lead or tasking.
  callOutOnly?: boolean
  // A mission type only: one offered only while the unit's fallen lie in the field (remains.ts, the recovery of the
  // fallen). missionTypesFor leaves it out unless it is told the maps they lie on, and prepareMission, prepareCallOut
  // and the follow-on types check the map.
  needsFallen?: boolean
  // A mission type only: its recipe (recipes.ts, docs/MISSION_RECIPES_PROPOSAL.md), the target kinds it may be about
  // and what builds and judges each. The staff choose one for each lead (step 2); the rest of the chain follows in
  // later steps.
  targets?: MissionTarget[]
}

// A call-out (the user's choice of 4 December 2026): an emergency that replaces the team's planned mission. The game
// master AI judges after each finished mission whether one comes, about one in `oneIn`. Its mission type's
// `needsSystems` must be fielded by the enemy; `nearBase` ones (the SEALs' mortar hunt) need a friendly base on the map.
export interface CallOutGuidance {
  about: string
  missionType: string
  oneIn: number
  nearBase: boolean
  // What the call-out is, told to the game master who writes it.
  situation: string
  // MACV-SOG: a Bright Light may instead be sent for the remains of the unit's own fallen (remains.ts). The mission type
  // it is then, and what it is, told to the game master.
  recoveryType?: string
  recoverySituation?: string
}

// Follow-ons (the user's choice of 8 December 2026): a new task given to a team in the field during a night out, for
// the next day of the same mission, with a FRAGO. Besides a plan step or the game master's hand, the staff give one now
// and then, about one night out in `oneIn` (a tendency the AI judges), within `withinKm` of the team's tasks (checked
// by the app).
export interface FollowOnGuidance {
  about: string
  oneIn: number
  withinKm: number
}

// A patrol with no lead or tasking behind it (the user, 2026-12-04): the team goes out to look at an area, and the
// game master places what the team may come upon, to be observed and reported in the debrief.
export const PATROL = 'patrol'
export const isPatrol = (mission: { missionType?: string }): boolean => mission.missionType === PATROL

// The recovery of the unit's fallen (remains.ts): judged by the remains brought home, with no task of its own.
export const RECOVERY = 'recover-remains'

// The mission types a campaign's briefing officer may offer: those whose needed systems some enemy faction in the
// campaign fields. With no assets known, every type. Never a type with no lead behind it (a patrol), and the recovery
// of the fallen only when `fallenOn` names a map where the unit's fallen lie in the field.
export function missionTypesFor(guidance: BriefingGuidance, assets: readonly { unusedSystems: string[] }[] | undefined, fallenOn: readonly string[] = []): GuidanceChoice[] {
  // A type with a recipe needs one target kind that can be offered now (offerableTargets).
  const offered = guidance.missionTypes.filter((t) => !t.noLead && !t.callOutOnly && (!t.needsFallen || fallenOn.length > 0) && (!t.targets || offerableTargets(t, assets).length > 0))
  if (!assets || assets.length === 0) return offered
  const fielded = (system: string) => assets.some((f) => !f.unusedSystems.includes(system))
  return offered.filter((t) => !t.needsSystems || t.needsSystems.length === 0 || t.needsSystems.some(fielded))
}

export interface BriefingGuidance {
  profileId: ProfileId
  // 'placeholder' until real guidance replaces the starter content.
  status: 'placeholder' | 'active'
  summary: string
  intelSources: GuidanceChoice[]
  // The intel sources that are enablers: people supporting the team who are not out with it (a Covey FAC, a
  // relay site) and report back to base while the team is in the field. A person writes these reports.
  enablers: string[]
  missionTypes: GuidanceChoice[]
  // minOnOffer (leads only): how many live leads the briefing officer tries to have on the mission's map when the team
  // comes to choose, so the choice is a real one. The staff are asked again when fewer come in.
  rules: { maxActive: number; leadLifetimeCycles: number | null; minOnOffer?: number }
  guidance: string[]
  // The form of the order the team is given before a mission, as that unit wrote it in the period.
  // The order, and the FRAGO sent with a follow-on, which gives only what changed.
  order: OrderFormat & { frago?: OrderFormat }
  callOut?: CallOutGuidance
  // Strikes from the air the game master may record between missions, and the report the team hears of one
  // (strikes.ts). Only a profile with a bomb damage assessment to make of them has it.
  strikes?: StrikeGuidance
  followOn?: FollowOnGuidance
  // The campaign chain (objective.ts): the mission types and target kinds that may finish a campaign objective.
  chain?: ChainGuidance
}

export interface YieldReportWords {
  reliability: string
  credibility: number
  subject: string
  // {area} is where it points, in words.
  body: string
}

export interface ChainGuidance {
  about: string
  finish: { missionType: string; targetKind: string }[]
  // The live leads or taskings a team may have while the chain runs (in place of rules.maxActive).
  maxActive: number
  // What the staff may offer at find and at fix: each mission type with the target kinds it may be about then, and at
  // find the source of the report a mission judged complete yields (chain.ts yieldReport).
  stages: Record<'find' | 'fix', { missionType: string; targetKinds: string[]; source?: string }[]>
  // The report the app files for a yield: by what came home, documents and prisoner with their own source.
  yieldReports: Record<'documents' | 'prisoner', YieldReportWords & { source: string }> & { complete: YieldReportWords }
  // Mission types offered at any stage, apart from the chain (no stage of their own).
  outside: string[]
}

export interface OrderFormat {
  // What the document is called, e.g. "Operation Order" or "Patrol Leader's Order".
  document: string
  // Who issues it and to whom.
  issuedBy: string
  // How it is headed.
  heading: string
  // Its paragraphs in order, each with what it covers.
  paragraphs: { key: string; heading: string; covers: string }[]
  // How it is written: the voice, the terms and what must not be made up.
  style: string[]
}

const GUIDANCE: readonly BriefingGuidance[] = [sog as BriefingGuidance, seal as BriefingGuidance]

export function getGuidance(profileId: ProfileId): BriefingGuidance {
  const guidance = GUIDANCE.find((g) => g.profileId === profileId)
  if (!guidance) throw new Error(`No briefing guidance for profile '${profileId}'`)
  return guidance
}

// A choice's label; one no longer listed (River patrol support, retired with the mission recipes) in readable words, so
// an old lead in a campaign file still reads properly.
export function choiceLabel(choices: GuidanceChoice[], id: string): string {
  const words = id.replace(/-/g, ' ')
  return choices.find((c) => c.id === id)?.label ?? (words.charAt(0).toUpperCase() + words.slice(1))
}
