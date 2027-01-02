import { yieldSources, type StageWay, type staffChainView } from './chain'
import { habitsView, type TeamHabits } from './habits'
import { JOINED_MAP_TOOLS, MAP_TOOLS } from './aiDraft'
import { EVALUATION_SCHEMA, goalsView, storyView, type AiRequest, type GmStory, type OpforStory } from './aiJobs'
import { assetsFor } from './assets'
import type { CampaignAssets } from './assets/campaign'
import { CREDIBILITY, isStale, RELIABILITY, type MissionItem, type IntelReport, type NewIntelReport, type NewMissionItem } from './briefing'
import { missionTypesFor, type BriefingGuidance, type GuidanceChoice } from './guidance'
import type { BrieferRole, ProfileId } from './profiles'
import { beliefsHeld, learnedOn } from './beliefs'
import prompts from './prompts.json'
import { ideasView } from './ideas'
import type { joinedMapsView } from './mapLayout'
import type { RuleRole } from './rules'
import { enemyKnowledge, gmSystemsView } from './systemGuidance'
import type { PastMission } from './variety'
import { isGoal, type WorldState } from './world'
import { SENSOR_SOURCE } from './sensors'
import { remainsView, type FallenSaid, type RemainsTruth } from './remains'
import { mapLabel } from './maps'
import { offerableTargets, targetKind } from './recipes'
import type { gmPlanView, staffPlanView } from './campaignPlan'
import type { gmObjectiveView } from './objective'
import { onlyOnAStrike } from './strikes'

// The sources the briefing officer's staff may cite. A sensor's reports are filed by the app from what it picked up
// (sensors.ts), never written by the staff.
// Never a sensor reading (the app's) or an enabler's report (written by a person on Home's Debrief): both are the unit's
// own and keep their exact grid for the players (squares.ts), so the staff may not file one.
// While the campaign chain runs, the sources only a yield files (captured documents, a prisoner's interrogation) are
// the app's too: a find's yield is what the team brought home, never a report the staff make up (chain.ts).
const staffSources = (guidance: BriefingGuidance, chain = false): GuidanceChoice[] => {
  const held = chain ? yieldSources(guidance) : []
  return guidance.intelSources.filter((s) => s.id !== SENSOR_SOURCE && !guidance.enablers.includes(s.id) && !held.includes(s.id))
}

// The living world: what happens between missions. Three jobs, each given a different view of the campaign.
//
//   opforTurn          The enemy commander. Sees only the enemy's own forces and what the enemy believes, and
//                      says what the enemy intends to do. It is never shown the truth about the players.
//   advanceWorld       The game master. Sees everything, takes the enemy's intentions and the time that has
//                      passed, and proposes what actually changes in the world.
//   findOpportunities  The briefing officer's staff. Sees the truth and what the players already believe, and
//                      proposes the intel reports and leads the players' sources would plausibly produce.
//
// Fog of war comes from what each request contains, not from asking the model to ignore things: the enemy
// commander's request is built without the players' records in it at all.

export interface WorldInput {
  // `theater` is given when the campaign has more than one: `state` is then that theater's part of the world.
  // `campaignEndsOn` is the campaign's end date when the game master set one. The enemy commander is never told it.
  campaign: { name: string; cycle: number; gameTime: string; blufor: string; enemy: string; theater?: string; campaignEndsOn?: string }
  // Game hours since the world was last advanced.
  hours: number
  assets: CampaignAssets
  state: WorldState
  // The BLUFOR profile, for the author's guidance on the RW_2 systems (guidance/systems.json).
  profileId?: ProfileId
  // The author's rules, by the role that must follow them.
  rules?: Partial<Record<RuleRole, string[]>>
  // The author's ideas (ideas.json), by role: inspiration, never rules. The enemy commander gets only its own.
  ideas?: Partial<Record<RuleRole, string[]>>
  // Set when this turn is one team's night in the field: where that was. For the game master only; the enemy
  // commander is never told where a team is.
  night?: { day: number; around: string[] }
  // The game master's record of the campaign so far. For the game master's jobs only: it is the truth, so the
  // enemy commander's request never carries it.
  story?: GmStory
  // The enemy commander's own record of its earlier turns. For the enemy commander's request.
  opforStory?: OpforStory
  // The enemy commander's orders from higher, when the game master has written any (Campaign Record). Given to the
  // commander as its own, and to the game master, who sees everything.
  enemyOrders?: string
  // How the campaign's maps join (mapLayout.ts), when two or more are one stretch of country. Geography only.
  joinedMaps?: ReturnType<typeof joinedMapsView>
  // The players' habits (habits.ts): landing points and times the unit keeps going back to. For the game master only,
  // to decide what the enemy noticed; never in the enemy commander's request.
  teamHabits?: TeamHabits
  // Call-outs the players' unit left to another unit ("not tonight"): the game master decides off screen what came of
  // each. Never given to the enemy commander.
  callOutsHandledElsewhere?: { kind: string; map?: string; grid?: string; target: string; whatTheTocKnew: string; cameIn: string }[]
  // The campaign plan and where it stands (campaignPlan.ts), when the campaign has one. For advanceWorld only: set on
  // the game master's input, never on the input the enemy commander's request is built from.
  gmPlan?: ReturnType<typeof gmPlanView>
  // The campaign objective (objective.ts gmObjectiveView), while the chain runs and its target is on this turn's maps
  // or has no place yet. For advanceWorld only, like gmPlan: never in the enemy commander's request.
  gmObjective?: NonNullable<ReturnType<typeof gmObjectiveView>> & { mayMoveNow?: boolean }
  // The campaign was reopened after its players could read the enemy's side, and the enemy moves first (otherSide.ts). `only`:
  // no game time has passed, so the turn does nothing else. For advanceWorld only: the enemy commander is never told that
  // the campaign ended, or that anything was read.
  enemyFirst?: { only: boolean }
  // The players' fallen left in the field (remains.ts): the team's word and the truth, where the bodies and bags lie
  // and how long. For the game master only, like teamHabits: never in the enemy commander's request, which learns of
  // them only through an enemy belief the game master records.
  remains?: { said: FallenSaid[]; truth: RemainsTruth[] }
}

export const areasOf = (state: WorldState) => state.area.map((a) => ({ id: a.id, name: a.values.name, map: a.values.map, southWest: a.values.sw, northEast: a.values.ne, description: a.values.description }))
export const entityOf = (e: WorldState['entity'][number]) => ({
  id: e.id,
  name: e.values.name,
  kind: e.values.kind,
  areaId: e.values.area,
  map: e.values.map,
  grid: e.values.grid,
  faction: e.values.faction,
  tier: e.values.tier,
  status: e.values.status,
  strength: e.values.strength,
  number: e.values.number,
  description: e.values.description
})
const factionsOf = (assets: CampaignAssets) =>
  assets.map((f) => {
    const source = assetsFor(f.faction)
    return { faction: f.faction, name: source?.label ?? f.faction, tiers: f.tiers.map((t) => ({ tier: t.id, use: source?.tiers.find((s) => s.id === t.id)?.use ?? '' })), doesNotUse: f.unusedSystems }
  })

// --- The enemy's turn --------------------------------------------------------------------------------------------

export const INTENT_ACTIONS = ['hold', 'move', 'reinforce', 'withdraw', 'establish', 'patrol', 'search', 'ambush', 'resupply', 'other'] as const

export interface OpforIntent {
  // The enemy's own entity that acts, when it is one that exists.
  entityId: number | null
  action: string
  areaId: number | null
  nearGrid: string | null
  description: string
  reason: string
}

export interface OpforReply {
  assessment: string
  // The commander's plan over the coming weeks, rewritten each turn. Kept as its memory from turn to turn.
  standingPlan?: string
  intents: OpforIntent[]
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })

const OPFOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['assessment', 'standingPlan', 'intents'],
  properties: {
    assessment: { type: 'string', description: 'The enemy commander’s reading of the situation, three to five sentences, from what the enemy knows.' },
    standingPlan: { type: 'string', description: 'Your plan over the coming weeks, rewritten to take this turn in: what you are trying to achieve, what you expect of your opponent and what you are holding in reserve. At most 150 words. You will be given it back next turn.' },
    intents: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['entityId', 'action', 'areaId', 'nearGrid', 'description', 'reason'],
        properties: {
          entityId: nullable({ type: 'integer', description: 'One of your own entities, by the id given, when it is the one acting.' }),
          action: { type: 'string', enum: [...INTENT_ACTIONS] },
          areaId: nullable({ type: 'integer', description: 'An area by the id given, when the action is about one.' }),
          nearGrid: nullable({ type: 'string', description: 'An 8-digit grid you already know of, when the action is about a place.' }),
          description: { type: 'string', description: 'What is to be done, in one or two sentences.' },
          reason: { type: 'string', description: 'Why, from what you know or believe.' }
        }
      }
    }
  }
} as const

// The enemy commander's view. Nothing of the players' side is in it: not their people, teams, bases or beliefs,
// and not the truth about anything the enemy has not been told. Only the enemy's own records.
export function opforTurnRequest(input: WorldInput): AiRequest {
  const { state } = input
  const view = {
    youCommand: input.campaign.enemy,
    ...(input.campaign.theater ? { yourTheater: input.campaign.theater } : {}),
    rulesFromTheCampaignAuthor: input.rules?.opforCommander ?? [],
    ...ideasView(input.ideas?.opforCommander),
    dateAndTime: input.campaign.gameTime,
    ...(input.joinedMaps ? { theCountry: input.joinedMaps } : {}),
    hoursSinceYouLastTookStock: input.hours,
    yourForces: factionsOf(input.assets),
    // The author's enemyKnows text only: the enemy's own knowledge of its means and of what the Americans come for.
    whatYouKnowOfThisWar: enemyKnowledge(input.profileId, input.assets),
    ...(input.enemyOrders ? { yourOrdersFromHigher: input.enemyOrders } : {}),
    areas: areasOf(state),
    yourEntities: state.entity.filter((e) => e.values.side === 'opfor' && !isGoal(e)).map(entityOf),
    ...(goalsView(state).length > 0 ? { yourGoals: goalsView(state) } : {}),
    whatYouBelieve: beliefsHeld(state, 'opfor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), aboutYourEntityId: k.values.subject, status: k.values.status, source: k.values.source, ...(k.values.grid ? { grid: k.values.grid } : {}) })),
    ...(input.opforStory ? { yourOwnRecord: { ...(input.opforStory.standingPlan ? { standingPlan: input.opforStory.standingPlan } : {}), yourEarlierAssessments: input.opforStory.earlierTurns } } : {})
  }
  return { job: 'opforTurn', system: prompts.opforTurn.system.join('\n'), user: `Decide what your forces do next.\n\n${JSON.stringify(view, null, 1)}`, schema: OPFOR_SCHEMA }
}

export function readOpforTurn(text: string): OpforReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<OpforReply>
    if (typeof v?.assessment !== 'string' || !Array.isArray(v.intents)) return undefined
    return v.intents.every((i) => typeof i === 'object' && i !== null && typeof i.action === 'string' && typeof i.description === 'string') ? (v as OpforReply) : undefined
  } catch {
    return undefined
  }
}

// --- Advancing the world -----------------------------------------------------------------------------------------

// The game master's view: the whole truth, both sides' beliefs, the time that has passed and what the enemy
// intends. Its answer has the same shape as a results evaluation, so the same checks apply to it.
export function advanceWorldRequest(input: WorldInput, opfor: OpforReply): AiRequest {
  const { state } = input
  const view = {
    campaign: input.campaign,
    rulesFromTheCampaignAuthor: input.rules?.gameMaster ?? [],
    ...ideasView(input.ideas?.gameMaster),
    ...storyView(input.story),
    hoursPassing: input.hours,
    ...(input.joinedMaps ? { joinedMaps: input.joinedMaps } : {}),
    ...(input.night ? { theNightAfter: { dayOfTheTeamsMission: input.night.day, theTeamWasWorkingAround: input.night.around } } : {}),
    enemyForces: factionsOf(input.assets),
    rw2Systems: gmSystemsView(input.profileId),
    ...(input.enemyOrders ? { theEnemysOrdersFromHigher: input.enemyOrders } : {}),
    ...habitsView(input.teamHabits),
    ...remainsView(input.remains),
    ...((input.callOutsHandledElsewhere ?? []).length > 0 ? { callOutsHandledElsewhere: input.callOutsHandledElsewhere } : {}),
    ...(input.gmPlan ? { theCampaignPlan: { ...input.gmPlan, howToUseIt: prompts.advanceWorld.campaignPlan } } : {}),
    ...(input.gmObjective ? { theCampaignObjective: { ...input.gmObjective, howToUseIt: prompts.advanceWorld.objective } } : {}),
    ...(input.enemyFirst ? { theEnemyMovesFirst: { noTimeHasPassed: input.enemyFirst.only, howToUseIt: prompts.advanceWorld.enemyMovesFirst } } : {}),
    ...(input.enemyFirst?.only ? {} : { whatTheEnemyIntends: { assessment: opfor.assessment, ...(opfor.standingPlan ? { standingPlan: opfor.standingPlan } : {}), intents: opfor.intents } }),
    world: {
      areas: areasOf(state),
      entities: state.entity.filter((e) => !isGoal(e)).map((e) => ({ ...entityOf(e), side: e.values.side })),
      ...(goalsView(state).length > 0 ? { enemyGoals: goalsView(state) } : {}),
      enemyBeliefs: beliefsHeld(state, 'opfor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), aboutEntityId: k.values.subject, status: k.values.status })),
      playerBeliefs: beliefsHeld(state, 'blufor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), aboutEntityId: k.values.subject, status: k.values.status }))
    }
  }
  return {
    job: 'advanceWorld',
    system: prompts.advanceWorld.system.join('\n'),
    user: `Advance the world by ${input.hours} hours.\n\n${JSON.stringify(view, null, 1)}`,
    schema: EVALUATION_SCHEMA,
    tools: input.joinedMaps ? JOINED_MAP_TOOLS : MAP_TOOLS
  }
}

// --- Opportunities -----------------------------------------------------------------------------------------------

export interface OpportunitiesReply {
  // `map` only when the campaign has several maps (joined maps): the map the grid is on.
  reports: { source: string; reliability: string; credibility: number; map?: string; grid: string | null; subject: string; body: string; reason: string }[]
  // basedOn: the reports a lead or tasking rests on, as refs: "R12" for a report the players hold (as shown in the
  // request), "N1" for the first report of this same answer.
  // replaces: the id of an open lead or tasking of the players' this one takes the place of (a sharper offer on the same
  // target, resting on newer intel), or 0. The app withdraws that one when this is approved.
  // planStep: only when the campaign plan has a step for the staff: the step's number this one is given for, or 0.
  // targetKind: what it is about, one of its type's target kinds (recipes.ts); missing in answers recorded before.
  items: { missionType: string; targetKind?: string; target: string; map?: string; grid: string | null; summary: string; basedOn: string[]; replaces?: number; planStep?: number; reason: string }[]
}

// How many reports the staff are shown, newest first, and so how many a lead can name.
export const REPORTS_SHOWN = 12
const reportRef = (id: number) => `R${id}`

export interface OpportunitiesInput extends WorldInput {
  guidance: BriefingGuidance
  briefer: BrieferRole
  // The map reports and leads are about: the campaign's first map unless the view says otherwise.
  reports: IntelReport[]
  items: MissionItem[]
  // How many more leads or taskings the briefing officer may have open.
  room: number
  // The team has no live lead or tasking on the map of its next mission, which is about to be planned: the staff must
  // offer one (an overnight run of 2026-12-02 planned two missions to nothing when the old leads expired over a RON).
  nothingToWorkTo?: boolean
  // Leads only: the team is about to choose its next mission and has fewer live leads on that map than the guidance
  // wants on offer (minOnOffer), so the staff should offer more to choose from.
  wantChoice?: { live: number; wanted: number }
  // The cycle leads are judged at (isStale in briefing.ts): a lead stale there is shown to the model as stale, not
  // open, or it would take the team to have it still and offer nothing new. The campaign's cycle when not given.
  leadCycle?: number
  // What the last mission left unfinished, for a follow-up.
  unfinished?: { cycle: number; unfinished: string[] }
  // The team these are for, and where the unit's other teams are working or tasked.
  team?: string
  otherTeams?: { team: string; target?: string; grids: string[] }[]
  // The unit's last finished missions, so leads and taskings vary (variety.ts).
  recent?: PastMission[]
  // A campaign of several maps (joined maps): its maps, so each report and lead names the map its grid is on, and
  // the map the team's next mission is on, so there is something to plan there. Every map has its own grid from
  // 0000 0000, so a grid alone does not say where a place is.
  maps?: string[]
  nextMissionMap?: string
  // The campaign plan's step the staff should give now, or the last one left unfinished (staffPlanView). Never the
  // steps to come.
  staffPlan?: ReturnType<typeof staffPlanView>
  // The unit's fallen left in the field, by the team's word (remains.ts): a recovery may be offered on their maps, at
  // the grid the team gave. And the maps where the enemy now uses them for propaganda, which the staff hear of.
  fallen?: FallenSaid[]
  propaganda?: string[]
  // False while nothing has been struck (strikes.ts anyStruck): a bomb damage assessment is not offered then.
  struck?: boolean
  // The campaign chain while it runs (chain.ts): what the staff are told (the goal's words and the stage, never where
  // the target is), the ways the stage may be offered that the enemy can be given now, and the types kept on offer
  // whatever the stage (outside the chain, or the campaign plan's step due). With no way offerable, nothing is held back.
  chain?: { view: ReturnType<typeof staffChainView>; ways: StageWay[]; keep: string[] }
}

// The unit's fallen as the staff and the order may have them: the team's word, and the enemy's propaganda (no grid).
export function fallenView(fallen: readonly FallenSaid[] | undefined, propaganda: readonly string[] | undefined, several: boolean): Record<string, unknown> {
  return {
    ...((fallen ?? []).length > 0
      ? { theUnitsFallenInTheField: fallen!.map((f) => ({ name: f.name, ...(several ? { map: f.map } : {}), ...(f.gridTheTeamGave ? { whereTheTeamLeftThem: f.gridTheTeamGave } : {}), leftOnTheMissionOfCycle: f.leftOnMission })) }
      : {}),
    ...((propaganda ?? []).length > 0 ? { enemyPropaganda: propaganda!.map((m) => `The enemy's radio and leaflets claim the bodies of the unit's dead${several ? ` (${mapLabel(m)})` : ''}, to show its men and the villages that the Americans leave their own behind.`) } : {})
  }
}

function opportunitiesSchema(guidance: BriefingGuidance, missionTypes: GuidanceChoice[], maps: string[] = [], plan = false, chain = false): Record<string, unknown> {
  const several = maps.length > 1
  const map = { type: 'string', enum: maps, description: 'The map the grid is on (each map has its own grid from 0000 0000). With no grid, the map it concerns.' }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['reports', 'items'],
    properties: {
      reports: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['source', 'reliability', 'credibility', ...(several ? ['map'] : []), 'grid', 'subject', 'body', 'reason'],
          properties: {
            source: { type: 'string', enum: staffSources(guidance, chain).map((s) => s.id) },
            reliability: { type: 'string', enum: RELIABILITY.map((r) => r.id), description: 'How reliable the source is: A completely, through F cannot be judged.' },
            credibility: { type: 'integer', enum: CREDIBILITY.map((c) => c.id), description: 'How credible this information is: 1 confirmed by other sources, through 6 cannot be judged.' },
            ...(several ? { map } : {}),
            grid: nullable({ type: 'string', description: '8-digit grid the report concerns, if it names a place.' }),
            subject: { type: 'string', description: 'A short subject line.' },
            body: { type: 'string', description: 'The report as the players would read it, two to five sentences.' },
            reason: { type: 'string', description: 'For the game master only, never shown to the players: what in the true world this report comes from, and how accurate it is.' }
          }
        }
      },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['missionType', 'targetKind', 'target', ...(several ? ['map'] : []), 'grid', 'summary', 'basedOn', 'replaces', ...(plan ? ['planStep'] : []), 'reason'],
          properties: {
            missionType: { type: 'string', enum: missionTypes.map((t) => t.id) },
            targetKind: { type: 'string', description: 'What it is about: one of the target kinds listed under its type in missionTypes, by its kind.' },
            target: { type: 'string', description: 'The target or area, in a few words.' },
            ...(several ? { map } : {}),
            grid: nullable({ type: 'string', description: '8-digit grid of the target. Every target kind needs one but the unit’s fallen; a lead without one where its kind needs it is set aside.' }),
            summary: { type: 'string', description: 'What is wanted and why, as the briefing officer would put it, two to four sentences.' },
            basedOn: {
              type: 'array',
              items: { type: 'string' },
              description: 'Every intel report this rests on, by ref: "R12" for a report in whatThePlayersAlreadyHave.recentReports, "N1" for the first report of this answer, "N2" the second. The team is shown these reports with their grade and age beside the lead. Empty only when it rests on no report.'
            },
            replaces: { type: 'integer', description: 'When this is a newer offer on the same target as one the players still have open (whatThePlayersAlreadyHave, by its id), that id: the old one is withdrawn when this is issued. 0 otherwise.' },
            ...(plan ? { planStep: { type: 'integer', description: 'The number of the campaign plan step (theCampaignPlan) this is given for, or 0.' } } : {}),
            reason: { type: 'string', description: 'For the game master only: which reports or beliefs this rests on, and what in the true world lies behind it.' }
          }
        }
      }
    }
  }
}

export function findOpportunitiesRequest(input: OpportunitiesInput): AiRequest {
  const { state, guidance, briefer } = input
  // Only the types the enemy can be given for (a prisoner snatch needs an HVT or a POW, which the NVA never field),
  // without saying why: the reason is the enemy's side.
  // Each by its id and name only: a type's recipe (`targets`) names the RW_2 systems that build it, which the staff never
  // learn (docs/MISSION_RECIPES_PROPOSAL.md).
  // A type's target kinds come with the staff's words for each (forStaff), only those the enemy can be given now.
  const missionTypes = missionTypesFor(guidance, input.assets, (input.fallen ?? []).map((f) => f.map)).filter((t) => input.struck !== false || !onlyOnAStrike(t)).map((t) => ({
    id: t.id,
    label: t.label,
    ...(t.targets ? { targetKinds: offerableTargets(t, input.assets).map((k) => ({ kind: k.kind, about: targetKind(k.kind)?.forStaff ?? k.kind })) } : {})
  })).flatMap((t) => {
    // While the chain runs, only the stage's ways (and the types kept whatever the stage) are on offer.
    const chain = input.chain
    if (!chain || chain.ways.length === 0 || chain.keep.includes(t.id)) return [t]
    const way = chain.ways.find((w) => w.missionType === t.id)
    if (!way) return []
    const kinds = t.targetKinds?.filter((k) => way.targetKinds.includes(k.kind))
    return kinds === undefined ? [t] : kinds.length > 0 ? [{ ...t, targetKinds: kinds }] : []
  })
  const view = {
    campaign: input.campaign,
    briefingOfficer: { title: briefer.fullTitle, gives: briefer.itemPlural, howItWorks: briefer.flow === 'leads' ? 'Offers leads; the team chooses which to take.' : 'Assigns a tasking; the team accepts it or pushes back.' },
    intelSources: staffSources(guidance, input.chain !== undefined),
    missionTypes,
    rulesFromTheCampaignAuthor: [...guidance.guidance, ...(input.rules?.bluforToc ?? [])],
    ...ideasView(input.ideas?.bluforToc),
    roomForNew: { [briefer.itemPlural]: input.room },
    ...(input.nothingToWorkTo ? { theTeamHasNothingToWorkTo: true } : {}),
    ...(input.wantChoice ? { theTeamWantsAChoice: { liveLeadsOnTheNextMissionsMap: input.wantChoice.live, offerAtLeast: input.wantChoice.wanted } } : {}),
    ...storyView(input.story),
    ...(input.team ? { forTheTeam: input.team } : {}),
    ...((input.otherTeams ?? []).length > 0 ? { otherTeams: input.otherTeams } : {}),
    // What each was sent to and where; the enemy's layout is the planner's business and is left out here.
    ...((input.recent ?? []).length > 0 ? { recentMissionsOfTheUnit: input.recent!.map(({ enemyLayout: _layout, ...m }) => m) } : {}),
    ...((input.maps ?? []).length > 1 && input.nextMissionMap ? { theTeamsNextMission: { map: input.nextMissionMap } } : {}),
    ...(input.unfinished ? { unfinishedFromTheLastMission: { cycle: input.unfinished.cycle, stillToDo: input.unfinished.unfinished } } : {}),
    ...(input.chain ? { theCampaignObjective: input.chain.view } : {}),
    ...(input.staffPlan ? { theCampaignPlan: { ...input.staffPlan, howToUseIt: prompts.findOpportunities.campaignPlan } } : {}),
    ...fallenView(input.fallen, input.propaganda, (input.maps ?? []).length > 1),
    whatThePlayersAlreadyHave: {
      beliefs: beliefsHeld(state, 'blufor').map((k) => ({ belief: k.values.belief, ...learnedOn(k), status: k.values.status, source: k.values.source })),
      // The newest, whatever order the reports were given in.
      recentReports: newestReports(input.reports).map((r) => ({ ref: reportRef(r.id), cycle: r.cycle, ...(r.gameTime ? { filed: r.gameTime } : {}), subject: r.subject, grade: `${r.reliability}-${r.credibility}`, ...((input.maps ?? []).length > 1 && r.map ? { map: r.map } : {}), grid: r.grid })),
      [briefer.itemPlural]: input.items.map((m) => {
        const stale = isStale(m, input.leadCycle ?? input.campaign.cycle)
        return {
          id: m.id,
          cycle: m.cycle,
          type: m.missionType,
          target: m.target,
          status: stale ? 'stale: expired untaken, no longer on offer' : m.status,
          ...(!stale && m.status === 'open' && m.expiresCycle !== undefined ? { openUntilCycle: m.expiresCycle } : {}),
          ...((m.basis ?? []).length > 0 ? { restsOn: m.basis!.map(reportRef) } : {}),
          ...(m.response ? { outcome: m.response } : {})
        }
      })
    },
    theTrueWorld: {
      areas: areasOf(state),
      entities: state.entity.filter((e) => !isGoal(e)).map((e) => ({ ...entityOf(e), side: e.values.side })),
      enemyBeliefs: beliefsHeld(state, 'opfor').map((k) => ({ belief: k.values.belief, ...learnedOn(k) }))
    }
  }
  return {
    job: 'findOpportunities',
    system: prompts.findOpportunities.system.join('\n'),
    user: `Write the intel reports and ${briefer.itemPlural} for cycle ${input.campaign.cycle}.\n\n${JSON.stringify(view, null, 1)}`,
    schema: opportunitiesSchema(guidance, missionTypes, input.maps, input.staffPlan !== undefined, input.chain !== undefined)
  }
}

// The same request again, for an answer that offered no lead or tasking when the team has nothing to work to.
// `setAside` names each lead of the first answer the app could not offer, with why, so it is not offered so again.
export function askAgainForWork(request: AiRequest, setAside: readonly string[] = []): AiRequest {
  return { ...request, user: `${request.user}

${prompts.findOpportunities.nothingToWorkToAgain}${setAsideText(setAside)}` }
}

const setAsideText = (setAside: readonly string[]): string =>
  setAside.length === 0 ? '' : `\n\n${prompts.findOpportunities.setAside}\n${setAside.map((s) => `- ${s}`).join('\n')}`

// The open lead or tasking of the team's a new one replaces (its `replaces`), when that is one the staff were shown
// and it is still open there; anything else is ignored. `items` are the team's own.
export function replacedItem(i: Pick<OpportunitiesReply['items'][number], 'replaces'>, items: MissionItem[], leadCycle: number): MissionItem | undefined {
  const id = typeof i.replaces === 'number' && Number.isInteger(i.replaces) && i.replaces > 0 ? i.replaces : undefined
  return id === undefined ? undefined : items.find((m) => m.id === id && m.status === 'open' && !isStale(m, leadCycle))
}

// The campaign plan step a lead or tasking is given for: the one the staff named, when it is a step they were shown
// (due now, or the last left unfinished). Anything else is ignored, as `replaces` is.
export function planStepOf(i: Pick<OpportunitiesReply['items'][number], 'planStep'>, plan: OpportunitiesInput['staffPlan']): number | undefined {
  const named = typeof i.planStep === 'number' && Number.isInteger(i.planStep) && i.planStep > 0 ? i.planStep : undefined
  const shown = [plan?.stepDueNow?.step, plan?.lastStepNotFinished?.step]
  return named !== undefined && shown.includes(named) ? named : undefined
}

// The same request again, for an answer that left the team too few leads to choose from (theTeamWantsAChoice).
export function askAgainForChoice(request: AiRequest, setAside: readonly string[] = []): AiRequest {
  return { ...request, user: `${request.user}

${prompts.findOpportunities.fewChoicesAgain}${setAsideText(setAside)}` }
}

export function readOpportunities(text: string): OpportunitiesReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<OpportunitiesReply>
    if (!Array.isArray(v?.reports) || !Array.isArray(v.items)) return undefined
    const ok = [...v.reports, ...v.items].every((x) => typeof x === 'object' && x !== null && typeof x.reason === 'string')
    return ok ? (v as OpportunitiesReply) : undefined
  } catch {
    return undefined
  }
}

// What a briefing proposal would add, as the briefing screens' own input shapes.
// The map a report or lead is on: the one the model named when it is one of the campaign's, else the mission's map.
const mapOf = (named: string | undefined, map: string, maps: string[]): string => (named && maps.includes(named) ? named : map)

export const toReport = (r: OpportunitiesReply['reports'][number], map: string, maps: string[] = []): NewIntelReport => ({
  source: r.source,
  reliability: r.reliability as NewIntelReport['reliability'],
  credibility: r.credibility as NewIntelReport['credibility'],
  map: r.grid ? mapOf(r.map, map, maps) : undefined,
  grid: r.grid ?? undefined,
  subject: r.subject,
  body: r.body
})

// `held` are the reports the request showed (newestReports): a ref to any other is dropped, so a lead never points
// at a report the staff did not see.
export const toItem = (i: OpportunitiesReply['items'][number], map: string, maps: string[] = [], held: IntelReport[] = []): NewMissionItem => {
  const shown = new Set(newestReports(held).map((r) => r.id))
  const basis = [...new Set(refsOf(i, 'R').filter((id) => shown.has(id)))]
  return {
    missionType: i.missionType,
    // Read as given; prepareMission reads it as the type's kind (kindOf), by id or label.
    ...(typeof i.targetKind === 'string' && i.targetKind.trim() !== '' ? { targetKind: i.targetKind.trim() } : {}),
    target: i.target,
    map: i.grid ? mapOf(i.map, map, maps) : undefined,
    grid: i.grid ?? undefined,
    summary: i.summary,
    ...(basis.length > 0 ? { basis } : {}),
    expiresCycle: undefined
  }
}

// The reports of the same answer a lead rests on ("N1" is the first), by their subject and text. They have no id
// until they are approved, so the lead is tied to them when it is approved (AiService.decide, matchNewBasis); one that
// was rejected or is still held is then simply not found.
export function newBasisOf(i: Pick<OpportunitiesReply['items'][number], 'basedOn'>, reports: OpportunitiesReply['reports']): { subject: string; body: string }[] {
  return [...new Set(refsOf(i, 'N'))].flatMap((n) => (reports[n - 1] ? [{ subject: reports[n - 1]!.subject.trim(), body: reports[n - 1]!.body.trim() }] : []))
}

// The ids of reports held now that match the reports a lead was proposed with, newest first if one was filed twice.
export function matchNewBasis(wanted: { subject: string; body: string }[] | undefined, held: IntelReport[]): number[] {
  return (wanted ?? []).flatMap((w) => {
    const found = held.filter((r) => r.subject === w.subject && r.body === w.body).sort((a, b) => b.id - a.id)[0]
    return found ? [found.id] : []
  })
}

export const newestReports = (reports: IntelReport[]): IntelReport[] => [...reports].sort((a, b) => b.id - a.id).slice(0, REPORTS_SHOWN)

function refsOf(i: Pick<OpportunitiesReply['items'][number], 'basedOn'>, kind: 'R' | 'N'): number[] {
  return (Array.isArray(i.basedOn) ? i.basedOn : []).flatMap((ref) => {
    const m = typeof ref === 'string' ? (kind === 'R' ? /^\s*R\s*(\d+)\s*$/i : /^\s*N\s*(\d+)\s*$/i).exec(ref) : null
    return m ? [Number(m[1])] : []
  })
}
