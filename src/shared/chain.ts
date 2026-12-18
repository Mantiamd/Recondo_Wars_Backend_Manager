import type { MissionItem, NewIntelReport } from './briefing'
import type { BriefingGuidance } from './guidance'
import prompts from './prompts.json'
import { finishLabel, objectiveTarget, type CampaignObjective, type ObjectiveSetting } from './objective'
import { offerableTargets, targetKind } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { blockOf, gridWords, squareOf } from './squares'
import type { WorldRecord, WorldState } from './world'

// The campaign chain (docs/CAMPAIGN_CHAIN_PROPOSAL.md, build step 2): a campaign with an objective works toward it in
// three stages, find, fix and finish. Each lead or tasking the staff give while it runs belongs to the stage it was
// given in (MissionItem.stage, stamped by the app). Like the plan's progress, where the chain stands is never stored:
// chainStage works it out from what each closed mission built to a staged lead brought (Mission.chainStep, kept at close
// as Mission.judged is, build step 3).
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

// What came home from a find mission (one yield however much it brought): documents turned in, a prisoner brought
// back, or the mission judged complete (a source met, a cache found, a line tapped, a road watched).
export type YieldFrom = 'documents' | 'prisoner' | 'complete'

// What one closed mission did for the chain, kept on it at close (Mission.chainStep). `since` is the objective's as it
// was then, so a mission for an earlier target never counts for a new one.
export interface ChainStep {
  item: number
  stage: Stage
  since?: string
  yielded?: YieldFrom
  // At fix: a report of the team's, confirmed by a recon photo, within FIX_METRES of the objective's place.
  fixed?: boolean
  // At finish: the lead or tasking judged complete.
  finished?: boolean
  // The yield report the app filed for it.
  report?: number
}

// How near the objective's place a photo-confirmed report fixes it (proposal section 4.2).
export const FIX_METRES = 300

export interface ClosedStep {
  closedAt?: string
  chainStep?: ChainStep
}

// Where the chain stands, worked out from the closed missions' steps in the order they closed (one chain per campaign,
// every team's missions): find passes once the objective's yieldsNeeded yields have come home, fix on a fix confirmed,
// finish on the finish judged complete. Only steps of this target count (`since`). `yields` are those counted at find.
export function chainProgress(missions: readonly ClosedStep[], objective: Pick<CampaignObjective, 'since' | 'yieldsNeeded'>): { stage: Stage | 'done'; yields: number; reports: number[] } {
  let stage: Stage | 'done' = 'find'
  let yields = 0
  const reports: number[] = []
  const steps = missions.filter((m) => m.chainStep && m.closedAt && m.chainStep.since === objective.since).sort((a, b) => a.closedAt!.localeCompare(b.closedAt!))
  for (const { chainStep: step } of steps) {
    if (!step || stage === 'done' || step.stage !== stage) continue
    if (stage === 'find' && step.yielded) {
      yields++
      if (step.report !== undefined) reports.push(step.report)
      if (yields >= objective.yieldsNeeded) stage = 'fix'
    } else if (stage === 'fix' && step.fixed) stage = 'finish'
    else if (stage === 'finish' && step.finished) stage = 'done'
  }
  return { stage, yields, reports }
}

export const chainStage = (missions: readonly ClosedStep[], objective: Pick<CampaignObjective, 'since' | 'yieldsNeeded'>): Stage | 'done' => chainProgress(missions, objective).stage

export interface StageWay {
  missionType: string
  targetKinds: string[]
  source?: string
}

// What may be offered at a stage: the guidance's ways for find and fix, the objective's own finish for the finish.
export function stageWays(guidance: BriefingGuidance, stage: Stage, objective: CampaignObjective): StageWay[] {
  if (stage === 'finish') return [{ missionType: objective.finish.missionType, targetKinds: [objective.finish.targetKind] }]
  return guidance.chain?.stages[stage] ?? []
}

// The open leads and taskings (not yet selected) of a stage the chain has passed, or of an earlier chain, which are no
// longer the next step toward the objective: the app withdraws them. None while no chain runs.
export function passedLeads(setting: ObjectiveSetting | undefined, state: WorldState, items: readonly MissionItem[], missions: readonly ClosedStep[]): MissionItem[] {
  const objective = runningObjective(setting, state)
  if (!objective) return []
  const stage = chainStage(missions, objective)
  const since = objective.since
  return items.filter((m) => m.status === 'open' && m.stage !== undefined && (m.stage !== stage || (since !== undefined && m.createdAt < since)))
}

// The classes a profile's recipes put on a party or in a cargo as documents (a ledger): turned in, they are a yield.
export function documentClasses(guidance: BriefingGuidance): string[] {
  return [...new Set(guidance.missionTypes.flatMap((t) => (t.targets ?? []).flatMap((k) => k.documents?.items ?? [])))]
}

// What a find mission brought home, as one yield: documents first, then a prisoner, then the mission judged complete.
export function yieldOf(facts: { documents: number; prisoners: number; complete: boolean }): YieldFrom | undefined {
  return facts.documents > 0 ? 'documents' : facts.prisoners > 0 ? 'prisoner' : facts.complete ? 'complete' : undefined
}

// The report the app files for a yield (proposal section 4.3): the source by what came home (a mission judged complete
// uses its way's), the grade and words from the guidance, pointing at the objective's place as the world has it now.
// The last yield the find needs gives its 1 km square (the report's grid is the place, so every player view gives the
// square); an earlier one only the 2 x 2 block around it, in words, with no grid. None when the target has no place.
export function yieldReport(guidance: BriefingGuidance, from: YieldFrom, missionType: string, target: WorldRecord, last: boolean): NewIntelReport | undefined {
  const words = guidance.chain?.yieldReports
  const grid = normalizeGrid(String(target.values.grid ?? ''))
  const map = String(target.values.map ?? '')
  if (!words || !grid || !map) return undefined
  const way = guidance.chain?.stages.find.find((w) => w.missionType === missionType)
  const source = from === 'complete' ? way?.source : words[from].source
  if (!source || !guidance.intelSources.some((s) => s.id === source)) return undefined
  const w = from === 'complete' ? words.complete : words[from]
  const area = last ? `grid square ${squareOf(grid)}` : gridWords(blockOf(grid)!.text)
  return { source, reliability: w.reliability as NewIntelReport['reliability'], credibility: w.credibility as NewIntelReport['credibility'], map, ...(last ? { grid } : {}), subject: w.subject, body: w.body.replace('{area}', area) }
}

// The sources only a yield files: the staff may not file them while the chain runs.
export function yieldSources(guidance: BriefingGuidance): string[] {
  const chain = guidance.chain
  if (!chain) return []
  return [...new Set([chain.yieldReports.documents.source, chain.yieldReports.prisoner.source])]
}

// Whether a report of the team's lies within FIX_METRES of the objective's place on its map.
export function fixesObjective(report: { map?: unknown; grid?: unknown }, target: WorldRecord): boolean {
  const a = normalizeGrid(String(report.grid ?? ''))
  const b = normalizeGrid(String(target.values.grid ?? ''))
  if (!a || !b) return false
  const map = String(target.values.map ?? '').toLowerCase()
  if (typeof report.map === 'string' && report.map !== '' && report.map.toLowerCase() !== map) return false
  const point = (g: string) => [Number(g.slice(0, 4)) * 10, Number(g.slice(4)) * 10]
  const [ax, ay] = point(a)
  const [bx, by] = point(b)
  return Math.hypot(ax! - bx!, ay! - by!) <= FIX_METRES
}

// Between missions the objective stays in the world and standing: the team finishes it, never the game master's turn
// (a strike from the air, a site withdrawn). A proposal that would destroy, withdraw or remove it is refused; one that
// gives it a place or moves it is left to the usual checks.
export function sparesObjective<T extends { change: { op: string; table?: string; id?: number; values?: Record<string, unknown> }; problem?: string }>(checked: T[], objective: CampaignObjective | undefined): T[] {
  const id = objective?.entity
  if (id === null || id === undefined) return checked
  return checked.map((p) => {
    const c = p.change
    if (p.problem || c.table !== 'entity' || c.id !== id) return p
    const ends = c.op === 'remove' || (c.op === 'update' && (c.values?.status === 'destroyed' || c.values?.status === 'withdrawn'))
    return ends ? { ...p, problem: 'It would end the campaign objective between missions; the team finishes it.' } : p
  })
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
  // The yields counted at find so far, and the reports the app filed for them.
  yields: number
  reports: number[]
  ways: StageWay[]
  // The live leads or taskings a team may have.
  limit: number
}

export function chainNow(guidance: BriefingGuidance, setting: ObjectiveSetting | undefined, state: WorldState, missions: readonly ClosedStep[]): ChainNow | undefined {
  const objective = runningObjective(setting, state)
  if (!objective || !guidance.chain) return undefined
  const { stage, yields, reports } = chainProgress(missions, objective)
  if (stage === 'done') return undefined
  return { objective, stage, yields, reports, ways: stageWays(guidance, stage, objective), limit: guidance.chain.maxActive }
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
// target is (the objective's entity, its grid, the game master's notes). Past find, the reports the yields filed, by
// ref, as far as the request shows them (`shown`, the ids in recentReports): a fix rests on them.
export function staffChainView(guidance: BriefingGuidance, chain: ChainNow, words: string, shown?: ReadonlySet<number>) {
  const refs = chain.stage === 'find' ? [] : chain.reports.filter((id) => !shown || shown.has(id)).map((id) => `R${id}`)
  return {
    theGoalAsHigherGivesIt: words,
    stageNow: chain.stage,
    ...(refs.length > 0 ? { whatTheTeamBroughtHome: refs } : {}),
    whatThisStageIs: prompts.findOpportunities.chainStages[chain.stage],
    ...(chain.stage === 'finish' ? { theFinish: finishLabel(chain.objective.finish, guidance) } : {}),
    howToUseIt: prompts.findOpportunities.chain
  }
}
