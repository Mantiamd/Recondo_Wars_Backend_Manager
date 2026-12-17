import { callOutOf, followOnFor, forTeam, isLiveItem, isOrdinary, onMap, type MissionItem } from './briefing'
import { getGuidance } from './guidance'
import { dayOf, firstCycleOf, type Mission, type MissionInstruction } from './mission'
import type { ProfileId } from './profiles'
import { targetKind, type MissionTarget } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { systemFor, type SettingValue } from './rw2/registry'

// The lead's target (docs/MISSION_RECIPES_PROPOSAL.md section 4.2, build step 3). A mission built to a lead, tasking,
// call-out or follow-on whose target kind has systems must hold one instruction of those systems near the lead's grid:
// the thing the team is sent against. The app finds it after the plan is drafted, and again on every save (so one the
// game master places by hand counts), marks it `MissionInstruction.leadTarget` with the item's id, and lays the
// recipe's settings and documents over it at that moment only, so a later edit is never undone. The planner's answer
// gains no field for it: its schema is at the grammar limit.

// The item id a single mission's own target is marked with: it has no lead (Mission.targetKind).
export const OWN_TARGET = 0

// A target a mission should hold: which item it is for, where (the lead's grid; none for a call-out, whose target may
// be anywhere it was placed), the recipe, and whether the plan is still owed it.
export interface WantedTarget {
  item: number
  missionType: string
  kind: string
  target: MissionTarget
  grid?: string
  // A follow-on's target is drafted on its own day, among the instructions new that day.
  followOn: boolean
  // What it was asked for, for the game master's words.
  label: string
}

// The recipe target of a type's kind in a profile.
export function recipeTarget(profileId: ProfileId, missionType: string, kind: string | undefined): MissionTarget | undefined {
  if (!kind) return undefined
  return getGuidance(profileId).missionTypes.find((t) => t.id === missionType)?.targets?.find((t) => t.kind === kind)
}

// The items a mission's plan is built to and whose target it must hold now. The mission's own: the call-out it answers,
// else the team's selected lead or accepted tasking, else its only live one on this map (a tasking planned before it
// was accepted); a single mission its own type and kind. Only on day 1, and only when no earlier day of the mission
// marked one (a party wiped out on day 1 is left off day 2). Then the follow-on given for this day. An item with no
// kind (older leads), or whose kind has no system to place (an area, the fallen), wants none.
export function wantedTargets(profileId: ProfileId, mission: Mission, items: readonly MissionItem[], markedBefore: ReadonlySet<number> = new Set()): WantedTarget[] {
  const wanted: WantedTarget[] = []
  const add = (item: number, missionType: string, kind: string | undefined, grid: string | undefined, followOn: boolean, label: string) => {
    const target = recipeTarget(profileId, missionType, kind)
    if (!target || target.systems.length === 0 || markedBefore.has(item)) return
    wanted.push({ item, missionType, kind: kind!, target, ...(grid ? { grid } : {}), followOn, label })
  }
  if (dayOf(mission) === 1) {
    if (mission.callOut !== undefined) {
      const callOut = callOutOf([...items], mission)
      if (callOut) add(callOut.id, callOut.missionType, callOut.targetKind, undefined, false, callOut.target)
    } else if (mission.missionType) {
      // A mission of its own type (a single mission, or a patrol, which has no target) is never built to a lead.
      add(OWN_TARGET, mission.missionType, mission.targetKind, undefined, false, mission.title || mission.missionType)
    } else {
      const own = itemBuiltTo(mission, items)
      if (own) add(own.id, own.missionType, own.targetKind, own.grid, false, own.target)
    }
  }
  const follow = dayOf(mission) > 1 ? followOnFor([...items], mission) : undefined
  if (follow) add(follow.id, follow.missionType, follow.targetKind, follow.grid, true, follow.target)
  return wanted
}

// The one lead or tasking of the team's on the mission's map it is built to: the one accepted, else its only live one
// (a tasking planned before it was accepted). Undefined when none or several.
export function itemBuiltTo(mission: Mission, items: readonly MissionItem[]): MissionItem | undefined {
  const mine = items.filter((m) => isOrdinary(m) && forTeam(m, mission.team) && onMap(m, mission.map))
  const accepted = mine.filter((m) => m.status === 'accepted')
  if (accepted.length > 0) return accepted.length === 1 ? accepted[0] : undefined
  const live = mine.filter((m) => isLiveItem(m, firstCycleOf(mission)))
  return live.length === 1 ? live[0] : undefined
}

// A grid as metres east and north, and its 1 km square.
const at = (grid: string): [number, number] | undefined => {
  const d = normalizeGrid(grid)
  return d ? [Number(d.slice(0, 4)) * 10, Number(d.slice(4)) * 10] : undefined
}

// Whether a grid lies in the lead's 1 km square or one of the eight around it.
export function inLeadBox(grid: string, leadGrid: string): boolean {
  const [p, q] = [at(grid), at(leadGrid)]
  if (!p || !q) return false
  return Math.abs(Math.floor(p[0] / 1000) - Math.floor(q[0] / 1000)) <= 1 && Math.abs(Math.floor(p[1] / 1000) - Math.floor(q[1] / 1000)) <= 1
}

// Every place an instruction passes: its grid, and for a route (a patrol's start and end, a convoy's or a boat's
// waypoints, a supply line's stages) every grid along it, since the app moves a route's ends (edgeEnds, roadChain) and
// a lead names where the team may meet it, not where it sets off.
const ROUTE_FIELDS = ['waypointGrids', 'poiGrid', 'stages'] as const
export function pointsOf(i: MissionInstruction): string[] {
  const ends = (['startGrid', 'endGrid'] as const).map((k) => i.overrides[k]).filter((v): v is string => typeof v === 'string')
  const along = ROUTE_FIELDS.flatMap((k) => (i.extra[k] ?? '').match(/\d{8}|\d{4} \d{4}/g) ?? [])
  return [i.grid, ...ends, ...along].filter((g) => at(g) !== undefined)
}

// The instruction that is a wanted target: one of the kind's systems, not the app's background villages or scenery,
// and of the right day (a follow-on's among those new today, the mission's own among the rest); passing through the
// lead's box when the lead has a grid, the nearest to it. Never one already marked for an item still wanted.
export function findTarget(mission: Mission, wanted: WantedTarget, newToday: ReadonlySet<string> = new Set(), others: ReadonlySet<number> = new Set()): MissionInstruction | undefined {
  const lead = wanted.grid ? at(wanted.grid) : undefined
  const candidates = mission.instructions.filter(
    (i) =>
      wanted.target.systems.includes(i.type) &&
      !i.background &&
      !i.scenery &&
      (i.leadTarget === undefined || i.leadTarget === wanted.item || !others.has(i.leadTarget)) &&
      (wanted.followOn ? newToday.has(i.id) || i.followOn === wanted.item : i.followOn === undefined) &&
      (!wanted.grid || pointsOf(i).some((g) => inLeadBox(g, wanted.grid!)))
  )
  const distance = (i: MissionInstruction) => {
    if (!lead) return 0
    return Math.min(...pointsOf(i).map((g) => at(g)!).map((p) => Math.hypot(p[0] - lead[0], p[1] - lead[1])))
  }
  return [...candidates].sort((a, b) => distance(a) - distance(b))[0]
}

// The recipe laid over the target: its settings, then its documents. On the leader (`intelCarriers`: the party's first
// classname, which RW_2 makes its leader, at 100%) until RW_2 has docs/RW2_LEADER_INTEL_REQUEST.md, or in a boat's
// cargo (`cargoItems`). Other instructions may still carry the same item by their own chance (not held yet).
export function withRecipe(instruction: MissionInstruction, target: MissionTarget): MissionInstruction {
  const overrides: Record<string, SettingValue> = { ...instruction.overrides, ...(target.settings ?? {}) }
  const documents = target.documents
  if (documents?.on === 'leader') {
    const own = overrides.unitClassnames
    const fallback = systemFor('instruction', instruction.type)?.settings.find((s) => s.key === 'unitClassnames')?.default
    const men = Array.isArray(own) && own.length > 0 ? own : Array.isArray(fallback) ? fallback : []
    if (men.length > 0) Object.assign(overrides, { intelCarriers: [men[0]!], intelChance: 100, intelItems: [...documents.items] })
  } else if (documents?.on === 'cargo') {
    overrides.cargoItems = [...documents.items]
  }
  return { ...instruction, overrides }
}

// Each wanted target found, marked and given its recipe; one marked before keeps its own settings. A follow-on's target
// is not marked `followOn` here: a player task new that day already is (MissionService.withFollowOnTasks), and a target
// that is no task (an ambush's party) is judged from step 5 on, by its mark.
// A mark for an item no longer wanted (a lead replaced or put back on offer after planning) does not keep its
// instruction from being the new item's target: it is marked over.
export function markTargets(mission: Mission, wanted: readonly WantedTarget[], newToday: ReadonlySet<string> = new Set()): Mission {
  let instructions = mission.instructions
  const items = new Set(wanted.map((w) => w.item))
  for (const w of wanted) {
    if (instructions.some((i) => i.leadTarget === w.item)) continue
    const found = findTarget({ ...mission, instructions }, w, newToday, items)
    if (!found) continue
    const marked = { ...withRecipe(found, w.target), leadTarget: w.item }
    instructions = instructions.map((i) => (i.id === found.id ? marked : i))
  }
  return instructions === mission.instructions ? mission : { ...mission, instructions }
}

// The mark on an instruction, when it still holds: the item it names is still the team's (not withdrawn or replaced
// while the mission is a draft; a mission in play or closed keeps its items as they ended), or for a single mission
// its own type and kind as they stand; and the instruction is of a system that builds that kind. A mark that no longer
// holds (the lead withdrawn after planning, a single mission's type changed back) is treated as no mark, so nothing
// of it reaches the order, the photos or the players. Undefined otherwise.
export function markHolds(profileId: ProfileId, mission: Mission, i: MissionInstruction, items: readonly MissionItem[]): { item?: MissionItem; missionType: string; kind: string; target: MissionTarget } | undefined {
  if (i.leadTarget === undefined) return undefined
  if (i.leadTarget === OWN_TARGET) {
    if (mission.callOut !== undefined || !mission.missionType || !mission.targetKind) return undefined
    const target = recipeTarget(profileId, mission.missionType, mission.targetKind)
    return target && target.systems.includes(i.type) ? { missionType: mission.missionType, kind: mission.targetKind, target } : undefined
  }
  const item = items.find((m) => m.id === i.leadTarget)
  if (!item || !item.targetKind || (item.status === 'cancelled' && mission.status === 'draft')) return undefined
  const target = recipeTarget(profileId, item.missionType, item.targetKind)
  return target && target.systems.includes(i.type) ? { item, missionType: item.missionType, kind: item.targetKind, target } : undefined
}

// Whether anything was placed for a follow-on: a task drafted for it (MissionInstruction.followOn) or its target.
export const placedFor = (item: number, instructions: readonly MissionInstruction[]): boolean => instructions.some((i) => i.followOn === item || i.leadTarget === item)

// The wanted targets the mission does not hold.
export const missingTargets = (mission: Mission, wanted: readonly WantedTarget[]): WantedTarget[] => wanted.filter((w) => !mission.instructions.some((i) => i.leadTarget === w.item))

const systemsWords = (systems: readonly string[]) => systems.map((s) => systemFor('instruction', s)?.label ?? s).join(' or ')

// The game master's words for a missing target (the mission check, the planner asked again).
export function missingText(w: WantedTarget): string {
  const kind = targetKind(w.kind)?.label ?? w.kind
  const where = w.grid ? ` in the 1 km square of ${normalizeGrid(w.grid) ?? w.grid} or one of the eight around it` : ''
  return `“${w.label}” is about ${kind.toLowerCase()}, but the plan holds no ${systemsWords(w.target.systems)}${where}${w.followOn ? ' among today’s new instructions' : ''}. Without it the mission cannot be judged on it.`
}

// What the planner is told of a lead's target: the kind, what to build it with (only systems it may draft), the team's
// task and where. Undefined for an item with no kind or nothing to place.
export function targetForPlanner(profileId: ProfileId, item: { missionType: string; targetKind?: string; grid?: string }, draftable: readonly string[]): Record<string, unknown> | undefined {
  const target = recipeTarget(profileId, item.missionType, item.targetKind)
  if (!target) return undefined
  const kind = targetKind(target.kind)
  const build = target.systems.filter((s) => draftable.includes(s))
  return {
    kind: kind?.label ?? target.kind,
    about: kind?.forStaff ?? '',
    ...(build.length > 0
      ? { buildItWith: build, placeIt: item.grid ? 'In the 1 km square of the lead’s grid or one of the eight around it.' : 'Where the call-out or the mission says.' }
      : { buildItWith: [], placeIt: target.systems.length > 0 ? 'Nothing that builds it may be placed now: build the enemy that is there.' : 'Nothing of its own: whatever the enemy has there.' }),
    ...(target.task ? { theTeamsTask: target.task } : {}),
    ...(kind?.orderNever ? { neverMakeItMore: kind.orderNever } : {})
  }
}
