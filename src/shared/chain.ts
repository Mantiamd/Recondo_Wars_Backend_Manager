import type { MissionItem, NewIntelReport } from './briefing'
import type { BriefingGuidance } from './guidance'
import prompts from './prompts.json'
import { finishLabel, objectiveTarget, type CampaignObjective, type ObjectiveSetting } from './objective'
import { offerableTargets, targetKind } from './recipes'
import { normalizeGrid } from './rw2/contract'
import { blockOf, gridWords, squareOf } from './squares'
import type { ExportDocument } from './rw2/exportDocument'
import { detectedIn } from './rules'
import type { WorldEvent, WorldRecord, WorldState } from './world'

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
  // At fix or finish, not passed: the objective was no longer within FIX_METRES of where the chain's last report
  // placed it (the enemy moved it). The chain goes back to find.
  moved?: boolean
  // The yield report the app filed for it, or for a step counted by hand the report it rests on.
  report?: number
  // Counted by the game master's word (HandStep), not from a mission's results.
  byHand?: boolean
}

// --- Steps counted by the game master's word ---------------------------------------------------------------------------
// Where the game missed something (a photo its camera check lost) or a campaign was played before its chain existed,
// the game master counts a step by hand (the user, 18 December 2026). Kept in setting HAND_KEY, each for the stage the
// chain was at and the target it was counted for (`since`), and read into chainProgress like a closed mission's step.
export const HAND_KEY = 'campaign.chainByHand'
export const HAND_RESULTS = ['yield', 'fixed', 'finished', 'moved'] as const
export type HandResult = (typeof HAND_RESULTS)[number]

export interface HandStep {
  id: number
  stage: Stage
  result: HandResult
  at: string
  note: string
  since?: string
  report?: number
}

// Which results the game master may count at a stage.
export const handResultsAt = (stage: Stage): HandResult[] => (stage === 'find' ? ['yield'] : stage === 'fix' ? ['fixed', 'moved'] : ['finished', 'moved'])

export function readHandSteps(text: string | undefined): HandStep[] {
  if (!text) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((v): HandStep[] => {
    const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
    if (typeof o.id !== 'number' || !isStage(o.stage) || !(HAND_RESULTS as readonly string[]).includes(String(o.result)) || typeof o.at !== 'string') return []
    return [{ id: o.id, stage: o.stage, result: o.result as HandResult, at: o.at, note: typeof o.note === 'string' ? o.note.slice(0, 500) : '', ...(typeof o.since === 'string' ? { since: o.since } : {}), ...(typeof o.report === 'number' ? { report: o.report } : {}) }]
  })
}

// Hand steps as closed missions' steps, for chainProgress.
export function handClosed(steps: readonly HandStep[]): ClosedStep[] {
  return steps.map((h) => ({
    closedAt: h.at,
    chainStep: {
      item: 0,
      stage: h.stage,
      byHand: true,
      ...(h.since ? { since: h.since } : {}),
      ...(h.report !== undefined ? { report: h.report } : {}),
      ...(h.result === 'yield' ? { yielded: 'complete' as const } : h.result === 'fixed' ? { fixed: true } : h.result === 'finished' ? { finished: true } : { moved: true })
    }
  }))
}

// Whether the objective has left a lead's place: it no longer stands in the lead's 1 km square or the eight around it
// (the box a lead's target is looked for in, leadTarget.ts inLeadBox), or on its map.
export function goneFromLead(item: { map?: string; grid?: string }, target: WorldRecord): boolean {
  const lead = normalizeGrid(String(item.grid ?? ''))
  const at = normalizeGrid(String(target.values.grid ?? ''))
  if (!lead || !at) return false
  if (item.map && target.values.map && String(target.values.map).toLowerCase() !== item.map.toLowerCase()) return true
  const square = (g: string) => [Math.floor(Number(g.slice(0, 4)) / 100), Math.floor(Number(g.slice(4)) / 100)]
  const [a, b] = [square(lead), square(at)]
  return Math.abs(a[0]! - b[0]!) > 1 || Math.abs(a[1]! - b[1]!) > 1
}

// How near the objective's place a photo-confirmed report fixes it (proposal section 4.2).
export const FIX_METRES = 300

export interface ClosedStep {
  closedAt?: string
  chainStep?: ChainStep
}

// Where the chain stands, worked out from the closed missions' steps in the order they closed (one chain per campaign,
// every team's missions): find passes once the objective's yieldsNeeded yields have come home, fix on a fix confirmed,
// finish on the finish judged complete. A fix or finish that found the objective gone from where the intel placed it
// (`moved`) sends the chain back to find, which then needs one yield (the user, 18 December 2026); one that failed
// with the objective still there leaves the stage as it is, for another try. Only steps of this target count
// (`since`). `yields` and `reports` are those of the find now or last passed; `counted` every yield, with whether it
// completed its find (its report gives the square); `moved` that the chain is back at find because it moved.
export interface ChainProgress {
  stage: Stage | 'done'
  yields: number
  needed: number
  reports: number[]
  counted: { step: ClosedStep; last: boolean }[]
  moved: boolean
}

export function chainProgress(missions: readonly ClosedStep[], objective: Pick<CampaignObjective, 'since' | 'yieldsNeeded'>): ChainProgress {
  let stage: Stage | 'done' = 'find'
  let yields = 0
  let needed = objective.yieldsNeeded
  let reports: number[] = []
  let moved = false
  const counted: ChainProgress['counted'] = []
  const steps = missions.filter((m) => m.chainStep && m.closedAt && m.chainStep.since === objective.since).sort((a, b) => a.closedAt!.localeCompare(b.closedAt!))
  const backToFind = () => {
    stage = 'find'
    yields = 0
    needed = 1
    reports = []
    moved = true
  }
  for (const closed of steps) {
    const step = closed.chainStep!
    if (stage === 'done') continue
    // The objective's finish judged complete ends the chain whatever the stage: a plan's last step is the finish
    // (the user, 18 December 2026: Co Chien's session 4 raid, wherever the chain stands).
    if (step.stage === 'finish' && step.finished) {
      stage = 'done'
      continue
    }
    if (step.stage !== stage) continue
    if (stage === 'find' && step.yielded) {
      yields++
      moved = false
      if (step.report !== undefined) reports.push(step.report)
      const last = yields >= needed
      counted.push({ step: closed, last })
      if (last) stage = 'fix'
    } else if (stage === 'fix') {
      if (step.fixed) stage = 'finish'
      else if (step.moved) backToFind()
    } else if (stage === 'finish') {
      if (step.finished) stage = 'done'
      else if (step.moved) backToFind()
    }
  }
  return { stage, yields, needed, reports, counted, moved }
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
  // A plan step's lead stays: the plan holds it to its own session (a finish given early waits for it).
  return items.filter((m) => m.status === 'open' && m.stage !== undefined && m.planStep === undefined && (m.stage !== stage || (since !== undefined && m.createdAt < since)))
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

// The enemy may move the objective once per chain, and only after the team was detected within DETECTED_NEAR_METRES of
// it in a mission of this chain (the user, 18 December 2026), so a move is the enemy reacting, not the game dodging.
export const DETECTED_NEAR_METRES = 1000

const metresApart = (a: string, b: string): number | undefined => {
  const x = normalizeGrid(a)
  const y = normalizeGrid(b)
  if (!x || !y) return undefined
  return Math.hypot((Number(x.slice(0, 4)) - Number(y.slice(0, 4))) * 10, (Number(x.slice(4)) - Number(y.slice(4))) * 10)
}

// Whether a day's results show the team detected near a place: an instruction's result marked detected, where the
// contact's own grid or, with none, the instruction's grid (`grids`, by instruction id) lies within `metres`.
export function detectedNear(doc: ExportDocument, grids: ReadonlyMap<string, string>, place: string, metres = DETECTED_NEAR_METRES): boolean {
  for (const [id, fields] of doc.results) {
    if (!detectedIn(fields)) continue
    const contacts = Array.isArray(fields.get('contacts')) ? (fields.get('contacts') as unknown[]) : []
    const at = contacts.flatMap((c) => {
      const pairs = Array.isArray(c) ? (c as unknown[]).filter((p): p is [string, unknown] => Array.isArray(p) && typeof p[0] === 'string') : []
      const kind = pairs.find((p) => p[0] === 'kind')?.[1]
      const grid = pairs.find((p) => p[0] === 'grid')?.[1]
      return kind === 'detected' && typeof grid === 'string' ? [grid] : []
    })
    const where = at.length > 0 ? at : [grids.get(id) ?? '']
    if (where.some((g) => (metresApart(g, place) ?? Infinity) <= metres)) return true
  }
  return false
}

// Whether the AI moved the objective earlier in this chain: an update by the AI of its entity from one grid to
// another, since the chain began, and not corrected. Giving it its first place is no move.
export function movedBefore(events: readonly WorldEvent[], entity: number, since: string | undefined): boolean {
  return events.some((e) => e.kind === 'update' && e.table === 'entity' && e.recordId === entity && e.actor === 'llm' && e.correctedBy === null && (since === undefined || e.at >= since) && isMove(e.before?.grid, e.after?.grid))
}

const isMove = (before: unknown, after: unknown): boolean => {
  const a = normalizeGrid(String(before ?? ''))
  const b = normalizeGrid(String(after ?? ''))
  return a !== undefined && b !== undefined && a !== b
}

// What decides whether the enemy may move the objective now: moved already in this chain, the team detected near it,
// and a mission under way (a team out, or the night after a day): a move is made between missions only.
export interface ObjectiveMoves {
  movedBefore: boolean
  detectedNear: boolean
  underWay: boolean
}

export const mayMoveObjective = (m: ObjectiveMoves, night = false): boolean => !m.movedBefore && m.detectedNear && !m.underWay && !night

// A proposal that would move the objective from its place (to another grid or map), refused unless the enemy may
// move it now, and then only one in the answer. Its first place is not a move.
export function holdsObjectiveMove<T extends { change: { op: string; table?: string; id?: number; values?: Record<string, unknown> }; problem?: string }>(checked: T[], objective: CampaignObjective | undefined, target: WorldRecord | undefined, allowed: ObjectiveMoves, night = false): T[] {
  if (!objective || !target) return checked
  let moves = 0
  return checked.map((p) => {
    const c = p.change
    if (p.problem || c.op !== 'update' || c.table !== 'entity' || c.id !== target.id) return p
    const map = c.values?.map
    const otherMap = typeof map === 'string' && map !== '' && map.toLowerCase() !== String(target.values.map ?? '').toLowerCase() && normalizeGrid(String(target.values.grid ?? '')) !== undefined
    if (!isMove(target.values.grid, c.values?.grid) && !otherMap) return p
    const problem = allowed.movedBefore || moves > 0
      ? 'The campaign objective has already been moved once in this chain.'
      : allowed.underWay || night
        ? 'The campaign objective is moved only between missions, never while a team is out.'
        : !allowed.detectedNear
          ? 'The enemy moves the campaign objective only after the team was detected near it.'
          : undefined
    if (!problem) moves++
    return problem ? { ...p, problem } : p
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
  // The yields counted at find so far and those it needs, the reports the app filed for them, and whether the chain
  // is back at find because the objective moved.
  yields: number
  needed: number
  reports: number[]
  moved: boolean
  ways: StageWay[]
  // The live leads or taskings a team may have.
  limit: number
}

export function chainNow(guidance: BriefingGuidance, setting: ObjectiveSetting | undefined, state: WorldState, missions: readonly ClosedStep[]): ChainNow | undefined {
  const objective = runningObjective(setting, state)
  if (!objective || !guidance.chain) return undefined
  const { stage, yields, needed, reports, moved } = chainProgress(missions, objective)
  if (stage === 'done') return undefined
  return { objective, stage, yields, needed, reports, moved, ways: stageWays(guidance, stage, objective), limit: guidance.chain.maxActive }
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
    ...(chain.moved ? { theObjectiveHasMoved: prompts.findOpportunities.chainMoved } : {}),
    whatThisStageIs: prompts.findOpportunities.chainStages[chain.stage],
    ...(chain.stage === 'finish' ? { theFinish: finishLabel(chain.objective.finish, guidance) } : {}),
    howToUseIt: prompts.findOpportunities.chain
  }
}

// While the chain runs its leads are the whole campaign's (the user, 18 December 2026: teams share what they know):
// a lead with a stage is made for no team, becomes the team's that selects it, and the campaign's again when put back
// on offer. The team a chain lead has once answered so (null: no team's); one with no stage keeps its own.
export function teamOnAnswer(item: Pick<MissionItem, 'stage' | 'team'>, status: string, working: number | undefined): number | null {
  if (item.stage === undefined) return item.team ?? null
  if (status === 'accepted') return item.team ?? working ?? null
  if (status === 'open') return null
  return item.team ?? null
}
