import type { ProfileId } from './profiles'
import type { ExportDocument } from './rw2/exportDocument'
import { baseProblem, type BaseZone } from './homeBases'
import { normalizeGrid } from './rw2/contract'
import { parseSqf } from './sqf/codec'
import { warning, type Issue } from './rw2/issues'
import { systemFor, type SettingValue } from './rw2/registry'
import { countryLabel, countryOf, mapLabel } from './maps'
import data from './rules.json'
import missionCatalog from './missionCatalog.json'
import { isPlayerTask } from './tasks'

// The campaign author's rules for the AI. Three roles, each a different seat at the table:
//
//   gameMaster      the game master: drafts missions, sets up and advances the world, evaluates results
//   bluforToc       the players' own staff: intel reports, leads and taskings, the mission brief
//   opforCommander  the enemy commander: decides what the enemy does between missions
//
// A rule applies overall or to one BLUFOR profile. Every rule's text is handed to the AI playing that role. A
// rule with an `enforce` block is also checked by the app, so it holds for a mission built by hand and is seen
// when the AI gets it wrong. A broken rule is a warning, not a bar: the author may overrule their own rules.

export const RULE_ROLES = ['gameMaster', 'bluforToc', 'opforCommander'] as const
export type RuleRole = (typeof RULE_ROLES)[number]

export const ROLE_LABELS: Record<RuleRole, string> = { gameMaster: 'Game Master', bluforToc: 'BLUFOR TOC', opforCommander: 'OPFOR Commander' }

export type RuleScope = 'overall' | ProfileId
export const SCOPE_LABELS: Record<RuleScope, string> = { overall: 'Overall', sog: 'MACV-SOG', seal: 'SEAL Teams' }

// When and where a rule or idea holds (the user, 2026-12-04): all three optional, and one with none always holds.
export interface InForce {
  // The first day it holds, as YYYY-MM-DD on the campaign's clock. (Not `from`: an idea's `from` is its source.)
  since?: string
  // The last day it holds, as YYYY-MM-DD.
  until?: string
  // The countries (countries.json) whose maps it holds on.
  countries?: string[]
}

// The date and maps a request is about, for choosing the rules and ideas that hold. A dated rule needs the date, and
// a country's rule a map in that country: without them neither is given, so a screen or check that knows no date
// sees only the rules that always hold.
export interface RuleContext {
  // The game time the request is about (the mission's own clock, or the campaign's); its date part is used.
  time?: string
  // The maps the request is about.
  maps?: string[]
}

// The enemy's assets with what the author's rules forbid at this date and on these maps marked unused (an SR-71 before
// 1968), so no mission type that needs it is offered. A system waiting on the team being detected is not.
export function fieldedAt<T extends { unusedSystems: string[] }>(assets: readonly T[] | undefined, profileId: ProfileId, when: RuleContext | undefined): T[] | undefined {
  if (!assets) return undefined
  const forbidden = forbiddenSystems(profileId, { playersDetected: true, ...(when ? { when } : {}) })
  return assets.map((f) => ({ ...f, unusedSystems: [...new Set([...f.unusedSystems, ...forbidden])] }))
}

export const ruleContext = (time: string | undefined, maps: readonly string[] | undefined): RuleContext => ({ ...(time ? { time } : {}), ...(maps?.length ? { maps: [...maps] } : {}) })

// Whether a rule or idea holds at this date and on these maps.
export function holds(item: InForce, when: RuleContext | undefined): boolean {
  const date = when?.time?.slice(0, 10)
  if (item.since || item.until) {
    if (!date) return false
    if (item.since && date < item.since) return false
    if (item.until && date > item.until) return false
  }
  if (item.countries?.length) {
    const here = (when?.maps ?? []).map(countryOf)
    if (!item.countries.some((c) => here.includes(c))) return false
  }
  return true
}

// The words a rule or idea is given to the AI in: as written, and a country's one marked with its country and the
// request's maps in it, so a request about maps in two countries applies it on the right ones.
export function inForceText(item: InForce & { text: string }, when: RuleContext | undefined): string {
  if (!item.countries?.length) return item.text
  const maps = (when?.maps ?? []).filter((m) => item.countries!.includes(countryOf(m) ?? ''))
  return `Only in ${item.countries.map(countryLabel).join(' or ')} (${maps.map(mapLabel).join(', ')}): ${item.text}`
}

// When and where, in words, for the screens.
export function inForceWords(item: InForce): string | undefined {
  const parts = [
    item.since && item.until ? `from ${item.since} to ${item.until}` : item.since ? `from ${item.since}` : item.until ? `until ${item.until}` : '',
    item.countries?.length ? `in ${item.countries.map(countryLabel).join(' or ')}` : ''
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : undefined
}

export interface Rule extends InForce {
  id: string
  scope: RuleScope
  role: RuleRole
  // Given to the AI as written.
  text: string
  enforce?: {
    // Instruction types that must not appear in a mission.
    forbidSystems?: string[]
    // These systems must lie within this distance of an objective, and no closer than minMetres to any, when the
    // mission has an objective. An objective is never measured against itself. With `when`, only instructions whose
    // settings are these (as set on the instruction, or the mod's default) are measured: Static Defense guns that
    // appear on detection, for one.
    near?: { systems: string[]; withinMetres?: number; minMetres?: number; when?: Record<string, SettingValue> }
    // At most this many of these systems in one mission, all together.
    maxCount?: { systems: string[]; max: number }
    // A mission holding one of these must have no other objective.
    alone?: string[]
    // Every objective must have one of these systems within this distance.
    cover?: { systems: string[]; withinMetres: number }
    // Instruction types allowed only once a player team has been detected in an earlier mission.
    onlyAfterDetected?: string[]
    // Missions where onlyAfterDetected does not wait: a single mission, or one built to these mission types (the
    // user, 2026-12-09: trackers in the Single Mission Generator and on a Bright Light).
    detectionNotNeeded?: { singleMission?: boolean; missionTypes?: string[] }
    // The least distance between this team's objectives, or its tasking, and where another team is working.
    apart?: { minMetres: number }
    // No system within this distance of a base of the players (homeBases.ts), except these systems and categories.
    clearOfBases?: { minMetres: number; exceptSystems: string[]; exceptCategories: string[] }
    // A mission must give the team at least one task of its own (`playerTasks` in missionCatalog.json), or the
    // tasking it was built to can never be judged complete.
    needsTask?: boolean
  }
}

// What the campaign's past says, for the rules that depend on it. Left out where it is not known, and a rule
// that needs it is then not judged.
export interface RuleHistory {
  // A player team was detected in an earlier mission's results.
  playersDetected: boolean
  // Where other teams are working: the objective grids of their missions and the grids of their taskings.
  otherTeams?: string[]
  // The players' bases on the mission's map (homeBases.ts), which the enemy keeps away from.
  bases?: BaseZone[]
  // The mission is a patrol with no lead behind it: observing and reporting is the team's task (the user, 2026-12-04).
  patrol?: boolean
  // The mission is built to a target whose recipe is judged without a player task of its own (judges.ts
  // judgedWithoutTask: an ambush by the party killed, a recon or road watch by a photo-confirmed report, a snatch by the
  // prisoners, a recovery by the remains brought home). A lead from before the recipes reads as its type's first kind.
  judgedWithoutTask?: boolean
  // The mission is a single mission (the Single Mission Generator), with no campaign behind it.
  single?: boolean
  // The mission type the mission is built to (missionBuiltTo in briefing.ts), when it is known.
  builtTo?: string
  // The mission's date and map, for the rules that hold at a date or in a country.
  when?: RuleContext
  // The campaign plan's own directions (campaignPlan.ts, planRules), held beside the author's for this campaign only.
  campaignRules?: Rule[]
}

// How close a grid is to where another team is working, when that is closer than the author's rules allow.
export function tooCloseToOtherTeams(grid: string | undefined, others: string[], profileId: ProfileId, role: RuleRole, when?: RuleContext): { metres: number; rule: Rule } | undefined {
  const at = grid ? pointOf(grid) : undefined
  const rule = rulesFor(profileId, role, when).find((r) => r.enforce?.apart)
  const points = others.map(pointOf).filter((p) => p !== undefined)
  if (!at || !rule || points.length === 0) return undefined
  const metres = Math.round(Math.min(...points.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1]))))
  return metres < rule.enforce!.apart!.minMetres ? { metres, rule } : undefined
}

// Whether the game reported, anywhere in one mission's results, that a player team was spotted.
export function playersDetectedIn(doc: ExportDocument): boolean {
  for (const fields of doc.results.values()) if (detectedIn(fields)) return true
  return false
}

// Whether one instruction's result shows the players detected by it: `detected`, or a contact of kind `detected`.
// RW_2's Foot Patrol, Area Patrol, Logistics Route and others write it; a Convoy or Boat Route records only losses.
export function detectedIn(fields: ReadonlyMap<string, unknown>): boolean {
  if (fields.get('detected') === true) return true
  const contacts = fields.get('contacts')
  return Array.isArray(contacts) && contacts.some((c) => Array.isArray(c) && c.some((pair) => Array.isArray(pair) && pair[0] === 'kind' && pair[1] === 'detected'))
}

export const RULES = data.rules as Rule[]

// The systems a rule holds back until a player team has been detected, for this mission: none once one has, or
// where the rule's detectionNotNeeded covers the mission. Without a history every one waits.
export function waitingOnDetection(rule: Rule, history?: RuleHistory): string[] {
  const systems = rule.enforce?.onlyAfterDetected ?? []
  if (systems.length === 0 || history?.playersDetected) return []
  const free = rule.enforce?.detectionNotNeeded
  if (history && free && ((free.singleMission && history.single) || (history.builtTo !== undefined && free.missionTypes?.includes(history.builtTo)))) return []
  return systems
}

// The rules of this profile, overall ones first, that hold at the date and on the maps given (holds). `rules` is for
// tests; it defaults to rules.json.
export function rulesFor(profileId: ProfileId, role?: RuleRole, when?: RuleContext, rules: readonly Rule[] = RULES): Rule[] {
  const applies = rules.filter((r) => (r.scope === 'overall' || r.scope === profileId) && (role === undefined || r.role === role) && holds(r, when))
  return [...applies.filter((r) => r.scope === 'overall'), ...applies.filter((r) => r.scope !== 'overall')]
}

// The rule texts for one role, as they are handed to the AI.
export const ruleTexts = (profileId: ProfileId, role: RuleRole, when?: RuleContext, rules: readonly Rule[] = RULES): string[] => rulesFor(profileId, role, when, rules).map((r) => inForceText(r, when))

// Instruction types no mission of this profile should hold now. Without the campaign's history, a system that
// waits on a detection is held back too, since it cannot be shown to be allowed. A rule that holds only at a date
// or in a country counts only when the history carries the mission's date and map.
export function forbiddenSystems(profileId: ProfileId, history?: RuleHistory, rules: readonly Rule[] = RULES): string[] {
  const inForce = rulesFor(profileId, undefined, history?.when, [...rules, ...(history?.campaignRules ?? [])])
  const waiting = inForce.flatMap((r) => waitingOnDetection(r, history))
  return [...new Set([...inForce.flatMap((r) => r.enforce?.forbidSystems ?? []), ...waiting])]
}

// An objective, for the rules, is anything in the mod's own Objectives group: a camp, a target, a convoy.
// Mobile AA (missionCatalog notObjectives) is in that group but is an enemy asset, never what a mission is about.
export const isObjective = (type: string): boolean => systemFor('instruction', type)?.category === 'Objectives' && !missionCatalog.notObjectives.includes(type)

// The system an instruction counts as when asking what is an objective or what the team was sent to do. A Generic
// Composition (`scenery`) is sent to the game as an objective but is neither: it counts as nothing.
// The tasks the team can be given and the game can confirm (afterAction.ts judges a tasking by them).

export const taskType = (i: { type: string; scenery?: boolean }): string => (i.scenery ? '' : i.type)

function pointOf(grid: string): [number, number] | undefined {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

type RuledInstruction = { type: string; id: string; label: string; grid: string; scenery?: boolean; extra?: Record<string, string>; overrides?: Record<string, SettingValue> }

// Whether an instruction's settings are these: as set on the instruction, or else the mod's default. Text is matched
// in any case, as the mod reads it.
function settingsAre(i: RuledInstruction, when: Record<string, SettingValue>): boolean {
  const system = systemFor('instruction', i.type)
  return Object.entries(when).every(([key, wanted]) => {
    const value = i.overrides?.[key] ?? system?.settings.find((s) => s.key === key)?.default
    return typeof value === 'string' && typeof wanted === 'string' ? value.toLowerCase() === wanted.toLowerCase() : value === wanted
  })
}

// The grids an instruction puts something at. Most systems sit at one grid; Static Defense has no grid of its own
// and carries a `sites` list instead, one [grid, direction, classname?] per gun.
export function placesOf(i: RuledInstruction): string[] {
  const sites = i.extra?.sites
  if (sites?.trim()) {
    try {
      const list = parseSqf(sites)
      if (Array.isArray(list)) return list.map((s) => (Array.isArray(s) ? String(s[0] ?? '') : String(s)))
    } catch {
      return []
    }
  }
  return i.grid ? [i.grid] : []
}

// Which of the author's rules a mission breaks, in plain words.
export function ruleIssues(instructions: RuledInstruction[], profileId: ProfileId, history?: RuleHistory, rules: readonly Rule[] = RULES): Issue[] {
  const issues: Issue[] = []
  const name = (i: { id: string; label: string }) => i.label || i.id
  const objectives = instructions.filter((i) => isObjective(taskType(i)))
  for (const rule of rulesFor(profileId, undefined, history?.when, [...rules, ...(history?.campaignRules ?? [])])) {
    if (history) {
      for (const waiting of waitingOnDetection(rule, history)) {
        for (const i of instructions.filter((x) => x.type === waiting)) {
          issues.push(warning(`${name(i)}: no recon team has been detected in an earlier mission yet. Rule: "${rule.text}"`))
        }
      }
    }
    if (rule.enforce?.apart && rule.role === 'gameMaster' && history?.otherTeams) {
      for (const o of objectives) {
        const close = tooCloseToOtherTeams(o.grid, history.otherTeams, profileId, 'gameMaster', history.when)
        if (close) issues.push(warning(`${name(o)}: it is ${close.metres} m from where another team is working. Rule: "${rule.text}"`))
      }
    }
    if (rule.enforce?.clearOfBases && history?.bases) {
      for (const i of instructions) {
        const problem = baseProblem(i, history.bases)
        if (problem) issues.push(warning(`${name(i)}: ${problem}. Rule: "${rule.text}"`))
      }
    }
    const cover = rule.enforce?.cover
    if (cover) {
      const covering = instructions
        .filter((i) => cover.systems.includes(i.type))
        .map((i) => pointOf(i.grid))
        .filter((p) => p !== undefined)
      for (const o of objectives) {
        const at = pointOf(o.grid)
        if (!at) continue
        const nearest = covering.length === 0 ? Infinity : Math.round(Math.min(...covering.map((c) => Math.hypot(c[0] - at[0], c[1] - at[1]))))
        if (nearest > cover.withinMetres) {
          const what = cover.systems.map((s) => systemFor('instruction', s)?.label ?? s).join(' or ')
          issues.push(warning(`${name(o)}: ${nearest === Infinity ? `the mission has no ${what}` : `the nearest ${what} is ${nearest} m away`}. Rule: "${rule.text}"`))
        }
      }
    }
    for (const forbidden of rule.enforce?.forbidSystems ?? []) {
      for (const i of instructions.filter((x) => x.type === forbidden)) {
        issues.push(warning(`${name(i)}: breaks the rule "${rule.text}"`))
      }
    }
    const count = rule.enforce?.maxCount
    if (count) {
      const held = instructions.filter((i) => count.systems.includes(i.type)).reduce((n, i) => n + (i.extra?.sites?.trim() ? placesOf(i).length : 1), 0)
      if (held > count.max) issues.push(warning(`The mission has ${held} of ${count.systems.map((s) => systemFor('instruction', s)?.label ?? s).join(' or ')}, more than ${count.max}. Rule: "${rule.text}"`))
    }
    if (rule.enforce?.needsTask && !history?.patrol && !history?.judgedWithoutTask && instructions.length > 0 && !instructions.some(isPlayerTask)) {
      issues.push(warning(`The mission gives the team no task of its own${objectives.length ? ` (${objectives.map(name).join(', ')} ${objectives.length === 1 ? 'is' : 'are'} not something the team is sent to do)` : ''}. Rule: "${rule.text}"`))
    }
    for (const lone of rule.enforce?.alone ?? []) {
      for (const i of instructions.filter((x) => x.type === lone)) {
        const others = objectives.filter((o) => o !== i)
        if (others.length > 0) issues.push(warning(`${name(i)}: the mission has other objectives too (${others.map(name).join(', ')}). Rule: "${rule.text}"`))
      }
    }
    const near = rule.enforce?.near
    if (near) {
      for (const i of instructions.filter((x) => near.systems.includes(x.type) && (!near.when || settingsAre(x, near.when)))) {
        const from = objectives.filter((o) => o !== i).map((o) => pointOf(o.grid)).filter((p) => p !== undefined)
        // With no other objective in the mission there is nothing to measure from, so the rule cannot be judged.
        if (from.length === 0) continue
        const places = placesOf(i)
        places.forEach((grid, n) => {
          const at = pointOf(grid)
          if (!at) return
          const what = places.length > 1 ? `${name(i)}, site ${n + 1}` : name(i)
          const nearest = Math.round(Math.min(...from.map((o) => Math.hypot(o[0] - at[0], o[1] - at[1]))))
          if (near.withinMetres !== undefined && nearest > near.withinMetres) issues.push(warning(`${what}: it is ${nearest} m from the nearest objective. Rule: "${rule.text}"`))
          if (near.minMetres !== undefined && nearest < near.minMetres) issues.push(warning(`${what}: it is only ${nearest} m from an objective. Rule: "${rule.text}"`))
        })
      }
    }
  }
  return issues
}
