import type { ProfileId } from './profiles'
import type { ExportDocument } from './rw2/exportDocument'
import { baseProblem, type BaseZone } from './homeBases'
import { normalizeGrid } from './rw2/contract'
import { parseSqf } from './sqf/codec'
import { warning, type Issue } from './rw2/issues'
import { systemFor, type SettingValue } from './rw2/registry'
import catalog from './missionCatalog.json'
import data from './rules.json'

// The campaign author's rules for the AI. Three roles, each a different seat at the table:
//
//   gameMaster      the White Cell: drafts missions, sets up and advances the world, evaluates results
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

export interface Rule {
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
  // The mission is built to a prisoner snatch: bringing back a prisoner is the team's task (the user, 2026-12-04).
  snatch?: boolean
  // The mission is a patrol with no lead behind it: observing and reporting is the team's task (the user, 2026-12-04).
  patrol?: boolean
}

// How close a grid is to where another team is working, when that is closer than the author's rules allow.
export function tooCloseToOtherTeams(grid: string | undefined, others: string[], profileId: ProfileId, role: RuleRole): { metres: number; rule: Rule } | undefined {
  const at = grid ? pointOf(grid) : undefined
  const rule = rulesFor(profileId, role).find((r) => r.enforce?.apart)
  const points = others.map(pointOf).filter((p) => p !== undefined)
  if (!at || !rule || points.length === 0) return undefined
  const metres = Math.round(Math.min(...points.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1]))))
  return metres < rule.enforce!.apart!.minMetres ? { metres, rule } : undefined
}

// Whether the game reported, anywhere in one mission's results, that a player team was spotted.
export function playersDetectedIn(doc: ExportDocument): boolean {
  for (const fields of doc.results.values()) {
    if (fields.get('detected') === true) return true
    const contacts = fields.get('contacts')
    if (Array.isArray(contacts) && contacts.some((c) => Array.isArray(c) && c.some((pair) => Array.isArray(pair) && pair[0] === 'kind' && pair[1] === 'detected'))) return true
  }
  return false
}

export const RULES = data.rules as Rule[]

// The rules in force for a campaign of this profile, overall ones first.
export function rulesFor(profileId: ProfileId, role?: RuleRole): Rule[] {
  const applies = RULES.filter((r) => (r.scope === 'overall' || r.scope === profileId) && (role === undefined || r.role === role))
  return [...applies.filter((r) => r.scope === 'overall'), ...applies.filter((r) => r.scope !== 'overall')]
}

// The rule texts for one role, as they are handed to the AI.
export const ruleTexts = (profileId: ProfileId, role: RuleRole): string[] => rulesFor(profileId, role).map((r) => r.text)

// Instruction types no mission of this profile should hold now. Without the campaign's history, a system that
// waits on a detection is held back too, since it cannot be shown to be allowed.
export function forbiddenSystems(profileId: ProfileId, history?: RuleHistory): string[] {
  const waiting = history?.playersDetected ? [] : rulesFor(profileId).flatMap((r) => r.enforce?.onlyAfterDetected ?? [])
  return [...new Set([...rulesFor(profileId).flatMap((r) => r.enforce?.forbidSystems ?? []), ...waiting])]
}

// An objective, for the rules, is anything in the mod's own Objectives group: a camp, a target, a convoy.
export const isObjective = (type: string): boolean => systemFor('instruction', type)?.category === 'Objectives'

// The system an instruction counts as when asking what is an objective or what the team was sent to do. A Generic
// Composition (`scenery`) is sent to the game as an objective but is neither: it counts as nothing.
// The tasks the team can be given and the game can confirm (afterAction.ts judges a tasking by them).
const PLAYER_TASKS: Record<string, string> = catalog.playerTasks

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
export function ruleIssues(instructions: RuledInstruction[], profileId: ProfileId, history?: RuleHistory): Issue[] {
  const issues: Issue[] = []
  const name = (i: { id: string; label: string }) => i.label || i.id
  const objectives = instructions.filter((i) => isObjective(taskType(i)))
  for (const rule of rulesFor(profileId)) {
    if (history && !history.playersDetected) {
      for (const waiting of rule.enforce?.onlyAfterDetected ?? []) {
        for (const i of instructions.filter((x) => x.type === waiting)) {
          issues.push(warning(`${name(i)}: no recon team has been detected in an earlier mission yet. Rule: "${rule.text}"`))
        }
      }
    }
    if (rule.enforce?.apart && rule.role === 'gameMaster' && history?.otherTeams) {
      for (const o of objectives) {
        const close = tooCloseToOtherTeams(o.grid, history.otherTeams, profileId, 'gameMaster')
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
    if (rule.enforce?.needsTask && !history?.snatch && !history?.patrol && instructions.length > 0 && !instructions.some((i) => taskType(i) in PLAYER_TASKS)) {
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
