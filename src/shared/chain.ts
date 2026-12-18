import type { MissionItem } from './briefing'
import type { BriefingGuidance } from './guidance'
import prompts from './prompts.json'
import { finishLabel, objectiveTarget, type CampaignObjective, type ObjectiveSetting } from './objective'
import { offerableTargets, targetKind } from './recipes'
import type { WorldState } from './world'

// The campaign chain (docs/CAMPAIGN_CHAIN_PROPOSAL.md, build step 2): a campaign with an objective works toward it in
// three stages, find, fix and finish. Each lead or tasking the staff give while it runs belongs to the stage it was
// given in (MissionItem.stage, stamped by the app). Like the plan's progress, where the chain stands is never stored:
// chainStage works it out from the leads and taskings.
//
// A campaign whose chain is not running (no objective, switched off, its target not in the world or gone) runs exactly
// as before: no stage, and the guidance's own limit on leads.

export const STAGES = ['find', 'fix', 'finish'] as const
export type Stage = (typeof STAGES)[number]
export const isStage = (value: unknown): value is Stage => typeof value === 'string' && (STAGES as readonly string[]).includes(value)

// The objective while the chain runs: switched on, with an objective whose target is in the world and still standing.
export function runningObjective(setting: ObjectiveSetting | undefined, state: WorldState): CampaignObjective | undefined {
  if (!setting?.on || !setting.objective) return undefined
  const target = objectiveTarget(setting.objective, state)
  if (!target || target.values.status === 'destroyed' || target.values.status === 'withdrawn') return undefined
  return setting.objective
}

// Where the chain stands, worked out from every team's leads and taskings (one chain per campaign).
// For now (step 2) a stage passes when a lead or tasking of that stage closes complete, taken in the order they
// closed; step 3 of the proposal puts the yields in place of that for the find stage. 'done' once the finish passed.
// Only the leads given since the objective's target was set count (`since`), so a new target starts a new chain.
export function chainStage(items: readonly MissionItem[], since?: string): Stage | 'done' {
  let stage: Stage | 'done' = 'find'
  const closed = items.filter((m) => m.stage !== undefined && m.status === 'complete' && (since === undefined || m.createdAt >= since)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id - b.id)
  for (const item of closed) {
    if (stage === 'done' || item.stage !== stage) continue
    stage = stage === 'find' ? 'fix' : stage === 'fix' ? 'finish' : 'done'
  }
  return stage
}

export interface StageWay {
  missionType: string
  targetKinds: string[]
}

// What may be offered at a stage: the guidance's ways for find and fix, the objective's own finish for the finish.
export function stageWays(guidance: BriefingGuidance, stage: Stage, objective: CampaignObjective): StageWay[] {
  if (stage === 'finish') return [{ missionType: objective.finish.missionType, targetKinds: [objective.finish.targetKind] }]
  return guidance.chain?.stages[stage] ?? []
}

// The open leads and taskings (not yet selected) of a stage the chain has passed, or of an earlier chain, which are no
// longer the next step toward the objective: the app withdraws them. None while no chain runs.
export function passedLeads(setting: ObjectiveSetting | undefined, state: WorldState, items: readonly MissionItem[]): MissionItem[] {
  const objective = runningObjective(setting, state)
  if (!objective) return []
  const stage = chainStage(items, objective.since)
  const since = objective.since
  return items.filter((m) => m.status === 'open' && m.stage !== undefined && (m.stage !== stage || (since !== undefined && m.createdAt < since)))
}

// The ways of a stage the enemy can be given now (recipes.ts offerableTargets): each with only its offerable kinds.
export function offerableWays(guidance: BriefingGuidance, ways: readonly StageWay[], assets?: readonly { unusedSystems: string[] }[]): StageWay[] {
  return ways.flatMap((w) => {
    const type = guidance.missionTypes.find((t) => t.id === w.missionType)
    const kinds = type ? offerableTargets(type, assets).map((k) => k.kind).filter((k) => w.targetKinds.includes(k)) : []
    return kinds.length > 0 ? [{ missionType: w.missionType, targetKinds: kinds }] : []
  })
}

// A type offered at any stage, apart from the chain (a recovery of the fallen, a BDA).
export const isOutsideChain = (guidance: BriefingGuidance, missionType: string): boolean => (guidance.chain?.outside ?? []).includes(missionType)

// The chain as it stands now, for the staff and the limit on leads. Undefined when it is not running or is done.
export interface ChainNow {
  objective: CampaignObjective
  stage: Stage
  ways: StageWay[]
  // The live leads or taskings a team may have.
  limit: number
}

export function chainNow(guidance: BriefingGuidance, setting: ObjectiveSetting | undefined, state: WorldState, items: readonly MissionItem[]): ChainNow | undefined {
  const objective = runningObjective(setting, state)
  if (!objective || !guidance.chain) return undefined
  const stage = chainStage(items, objective.since)
  if (stage === 'done') return undefined
  return { objective, stage, ways: stageWays(guidance, stage, objective), limit: guidance.chain.maxActive }
}

// Why a lead of that type and kind cannot be offered at the stage the chain is at, or undefined when it can (a type
// outside the chain always can). `offerable` are the ways the enemy can be given now; with none, nothing is held back,
// so a chain whose stage the enemy cannot be given never stops the staff (the Campaign Plan screen says so).
export function stageProblem(guidance: BriefingGuidance, chain: ChainNow, offerable: readonly StageWay[], missionType: string, kind: string | undefined): string | undefined {
  if (isOutsideChain(guidance, missionType) || offerable.length === 0) return undefined
  const fits = offerable.some((w) => w.missionType === missionType && (kind === undefined || w.targetKinds.includes(kind)))
  if (fits) return undefined
  return `The campaign is at the ${chain.stage} stage, which offers only: ${waysText(guidance, offerable)}.`
}

export function waysText(guidance: BriefingGuidance, ways: readonly StageWay[]): string {
  return ways
    .map((w) => {
      const type = guidance.missionTypes.find((t) => t.id === w.missionType)?.label ?? w.missionType
      return `${type} (${w.targetKinds.map((k) => targetKind(k)?.label ?? k).join(', ')})`
    })
    .join('; ')
}

// What the staff are told while the chain runs: the goal in the players' words and the stage, never where the
// target is (the objective's entity, its grid, the game master's notes).
export function staffChainView(guidance: BriefingGuidance, chain: ChainNow, words: string) {
  return {
    theGoalAsHigherGivesIt: words,
    stageNow: chain.stage,
    whatThisStageIs: prompts.findOpportunities.chainStages[chain.stage],
    ...(chain.stage === 'finish' ? { theFinish: finishLabel(chain.objective.finish, guidance) } : {}),
    howToUseIt: prompts.findOpportunities.chain
  }
}
