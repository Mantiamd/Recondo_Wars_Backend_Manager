import type { RwbmApi } from './api'
import type { CampaignSummary } from './campaign'
import { getGuidance, type GuidanceChoice } from './guidance'
import { MAX_GUIDANCE } from './mission'
import type { ProfileId } from './profiles'
import { offerableTargets, targetKind, type MissionTarget } from './recipes'

// A single mission: one mission and its order on one map, with no campaign behind it. It is kept in a file of the
// same kind as a campaign (CampaignSummary.kind 'single'), so the mission planner, the order writer, the enemy's
// assets and the export to the game are the campaign's own, unchanged. What it leaves out is everything between
// missions: there is no world laid out, no reports or tasking, no results, debrief or story.
//
// The Single Mission wizard collects the usual name, profiles, enemy assets and one map, and this on top.
export interface SingleSetup {
  // An id from the profile's mission types, or '' to leave the type to the planner.
  missionType: string
  // What a type with a recipe is about (docs/MISSION_RECIPES_PROPOSAL.md): a target kind of that type the enemy can be
  // given. '' takes the first (singleKind).
  targetKind?: string
  // Anything else the user wants in it, in their own words. It goes to the planner only, never into the order.
  notes: string
  // The team going out, and its people, one name each. The people are optional.
  team: string
  members: string[]
  // Who goes, picked from the roster (docs/ROSTER_PROPOSAL.md): roster member ids. When there are any, the team is
  // theirs from the roster and `team` is not needed; names typed in `members` go with them and join the roster.
  rosterMembers?: string[]
}

export const MAX_SINGLE_MEMBERS = 12

type Fielded = readonly { unusedSystems: string[] }[]

// The types a single mission may be: never the recovery of the fallen (it has none), and a type with a recipe only
// while one of its target kinds is one the enemy can be given.
export function singleTypes(profileId: ProfileId, assets?: Fielded): GuidanceChoice[] {
  return getGuidance(profileId).missionTypes.filter((t) => !t.needsFallen && (!t.targets || offerableTargets(t, assets).length > 0))
}

// The target kinds a single mission of a type may be about.
export function singleKinds(profileId: ProfileId, missionType: string, assets?: Fielded): MissionTarget[] {
  const type = getGuidance(profileId).missionTypes.find((t) => t.id === missionType)
  // One about a strike the team called in on an earlier mission has nothing to be about in a mission of its own.
  return type ? offerableTargets(type, assets).filter((t) => !targetKind(t.kind)?.needs.includes('strike')) : []
}

// The kind a single mission of a type is about: the one chosen while the enemy can be given it, else the first.
// Undefined for a type with no recipe (a patrol) or none chosen.
export function singleKind(profileId: ProfileId, missionType: string, chosen: string | undefined, assets?: Fielded): string | undefined {
  const kinds = singleKinds(profileId, missionType, assets)
  return kinds.find((k) => k.kind === chosen)?.kind ?? kinds[0]?.kind
}

// The names typed one to a line, tidied.
export function membersFrom(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' ').slice(0, 60))
    .filter((line) => line !== '')
    .slice(0, MAX_SINGLE_MEMBERS)
}

export function singleSetupProblem(setup: SingleSetup): string | undefined {
  if (setup.team.trim() === '' && (setup.rosterMembers ?? []).length === 0) return 'Name the team going out, or pick who goes from the roster.'
  if (setup.team.trim().length > 60) return 'The team’s name is too long.'
  if (setup.notes.length > MAX_GUIDANCE) return `Keep the notes under ${MAX_GUIDANCE} characters.`
  return undefined
}

// Puts what the wizard collected into a single mission just created: the team and its people in the task
// organization, and the type and notes on the mission in hand. Everything goes through the app's ordinary calls,
// so the world is written by the change service like any other change.
export async function setUpSingle(
  api: Pick<RwbmApi, 'world' | 'changeWorld' | 'mission' | 'saveMission' | 'setMissionParty' | 'addFromRoster'>,
  campaign: CampaignSummary,
  setup: SingleSetup
): Promise<{ ok: true } | { ok: false; message: string }> {
  const problem = singleSetupProblem(setup)
  if (problem) return { ok: false, message: problem }
  // Reading the world first gives it its theater.
  if (!(await api.world(campaign.id))) return { ok: false, message: 'That mission was not found.' }

  let teamId: number
  const people: number[] = []
  const picked = setup.rosterMembers ?? []
  if (picked.length > 0) {
    // From the roster: the first one's team is the mission's, and the rest go out with them.
    const brought = await api.addFromRoster(campaign.id, picked, 'first')
    if (!brought.ok) return brought
    const records = picked.map((id) => brought.state.person.find((p) => p.values.member === id)).filter((p) => p !== undefined)
    people.push(...records.map((p) => p.id))
    const first = records.find((p) => typeof p.values.team === 'number')
    if (first) teamId = first.values.team as number
    else {
      const team = await api.changeWorld(campaign.id, { op: 'create', table: 'team', values: { name: setup.team.trim() || 'Team', status: 'active' } })
      if (!team.ok) return team
      teamId = Math.max(...team.state.team.map((t) => t.id))
    }
  } else {
    const team = await api.changeWorld(campaign.id, { op: 'create', table: 'team', values: { name: setup.team.trim(), status: 'active' } })
    if (!team.ok) return team
    teamId = Math.max(...team.state.team.map((t) => t.id))
  }
  for (const name of setup.members) {
    const person = await api.changeWorld(campaign.id, { op: 'create', table: 'person', values: { name, team: teamId, status: 'active' } })
    if (!person.ok) return person
    people.push(Math.max(...person.state.person.map((p) => p.id)))
  }

  const view = await api.mission(campaign.id)
  if (!view) return { ok: false, message: 'That mission was not found.' }
  const { missionType: _old, targetKind: _oldKind, ...mission } = view.mission
  const kind = setup.missionType ? singleKind(campaign.profileId, setup.missionType, setup.targetKind) : undefined
  const saved = await api.saveMission(campaign.id, { ...mission, guidance: setup.notes.trim(), ...(setup.missionType ? { missionType: setup.missionType } : {}), ...(kind ? { targetKind: kind } : {}) })
  if (!saved.ok) return saved
  if (people.length > 0) {
    const party = await api.setMissionParty(campaign.id, teamId, people)
    if (!party.ok) return party
  }
  return { ok: true }
}
