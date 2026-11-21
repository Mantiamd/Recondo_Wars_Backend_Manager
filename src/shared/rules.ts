import type { ProfileId } from './profiles'
import type { ExportDocument } from './rw2/exportDocument'
import { normalizeGrid } from './rw2/contract'
import { warning, type Issue } from './rw2/issues'
import { systemFor } from './rw2/registry'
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
    // These systems must lie within this distance of an objective, when the mission has one.
    near?: { systems: string[]; withinMetres: number }
    // Every objective must have one of these systems within this distance.
    cover?: { systems: string[]; withinMetres: number }
    // Instruction types allowed only once a player team has been detected in an earlier mission.
    onlyAfterDetected?: string[]
    // The least distance between this team's objectives, or its tasking, and where another team is working.
    apart?: { minMetres: number }
  }
}

// What the campaign's past says, for the rules that depend on it. Left out where it is not known, and a rule
// that needs it is then not judged.
export interface RuleHistory {
  // A player team was detected in an earlier mission's results.
  playersDetected: boolean
  // Where other teams are working: the objective grids of their missions and the grids of their taskings.
  otherTeams?: string[]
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

function pointOf(grid: string): [number, number] | undefined {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

// Which of the author's rules a mission breaks, in plain words.
export function ruleIssues(instructions: { type: string; id: string; label: string; grid: string }[], profileId: ProfileId, history?: RuleHistory): Issue[] {
  const issues: Issue[] = []
  const name = (i: { id: string; label: string }) => i.label || i.id
  const objectives = instructions.filter((i) => isObjective(i.type))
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
    const near = rule.enforce?.near
    if (near) {
      const objectives = instructions
        .filter((i) => isObjective(i.type))
        .map((i) => pointOf(i.grid))
        .filter((p) => p !== undefined)
      // With no objective in the mission there is nothing to measure from, so the rule cannot be judged.
      if (objectives.length === 0) continue
      for (const i of instructions.filter((x) => near.systems.includes(x.type))) {
        const at = pointOf(i.grid)
        if (!at) continue
        const nearest = Math.round(Math.min(...objectives.map((o) => Math.hypot(o[0] - at[0], o[1] - at[1]))))
        if (nearest > near.withinMetres) issues.push(warning(`${name(i)}: it is ${nearest} m from the nearest objective. Rule: "${rule.text}"`))
      }
    }
  }
  return issues
}
