import type { ProfileId } from './profiles'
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
  }
}

export const RULES = data.rules as Rule[]

// The rules in force for a campaign of this profile, overall ones first.
export function rulesFor(profileId: ProfileId, role?: RuleRole): Rule[] {
  const applies = RULES.filter((r) => (r.scope === 'overall' || r.scope === profileId) && (role === undefined || r.role === role))
  return [...applies.filter((r) => r.scope === 'overall'), ...applies.filter((r) => r.scope !== 'overall')]
}

// The rule texts for one role, as they are handed to the AI.
export const ruleTexts = (profileId: ProfileId, role: RuleRole): string[] => rulesFor(profileId, role).map((r) => r.text)

// Instruction types no mission of this profile should hold.
export function forbiddenSystems(profileId: ProfileId): string[] {
  return [...new Set(rulesFor(profileId).flatMap((r) => r.enforce?.forbidSystems ?? []))]
}

// An objective, for the rules, is anything in the mod's own Objectives group: a camp, a target, a convoy.
export const isObjective = (type: string): boolean => systemFor('instruction', type)?.category === 'Objectives'

const pointOf = (grid: string): [number, number] | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

// Which of the author's rules a mission breaks, in plain words.
export function ruleIssues(instructions: { type: string; id: string; label: string; grid: string }[], profileId: ProfileId): Issue[] {
  const issues: Issue[] = []
  const name = (i: { id: string; label: string }) => i.label || i.id
  for (const rule of rulesFor(profileId)) {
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
