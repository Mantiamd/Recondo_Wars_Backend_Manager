import type { FallenSaid, RemainsTruth } from './remains'
import { storyView, type AiRequest, type GmStory } from './aiJobs'
import { areasOf, entityOf } from './aiWorld'
import type { NewMissionItem } from './briefing'
import { choiceLabel, type BriefingGuidance } from './guidance'
import type { BaseZone } from './homeBases'
import { mapLabel } from './maps'
import prompts from './prompts.json'
import { normalizeGrid } from './rw2/contract'
import { isGoal, type WorldState } from './world'

// Call-outs (the user's choices of 4 December 2026). After a finished mission the game master judges whether an
// emergency comes in that replaces the team's next planned mission: a downed aircrew for MACV-SOG (Bright Light), a
// mortar firing on the base for the SEAL Teams. About one mission in `oneIn` (guidance/<profile>.json `callOut`), from
// the campaign's start; the AI judges, so the rate is a tendency and not exact. What it answers goes onto the team's
// screens, the board and Discord as the TOC would know it: for a mortar the suspected area, never the tube's grid.
// The game master's view: it sees the whole world of the maps the call-out could be on. The enemy commander is never
// asked; the team decides in the S-3 Shop whether to answer it or leave it to another unit.

export interface CallOutInput {
  campaign: { name: string; cycle: number; gameTime: string; blufor: string; enemy: string }
  guidance: BriefingGuidance
  // The team it would go to, by name.
  team?: string
  // The maps it may be on: those of the campaign, or for one near a base only those with a friendly base.
  maps: string[]
  // Every map of the campaign: with only one, a record that names no map is on it.
  campaignMaps?: string[]
  // The friendly bases on those maps (for a call-out near a base).
  bases: (BaseZone & { map: string })[]
  // The unit's missions finished since the last call-out (or since the campaign began).
  missionsSinceLastCallOut: number
  // The mission just finished: where and what it was, so the call-out can follow from it or come out of nowhere.
  justFinished: { map: string; title: string }
  state: WorldState
  rules: string[]
  story?: GmStory
  // MACV-SOG: the unit's fallen left in the field (remains.ts), what the team said and where they truly lie. A Bright
  // Light may then be sent for their remains (`recovery` in the answer). `recoveryOnly`: the enemy fields nothing a
  // downed aircrew's Bright Light needs, so it can only be for the remains.
  fallen?: { said: FallenSaid[]; truth: RemainsTruth[]; recoveryOnly?: boolean }
  // The end-to-end test run asks for one after every mission (`--call-out`), so the flow is tested in a short run.
  forTesting?: boolean
}

// The campaign setting the end-to-end driver sets: a call-out comes after every finished mission. Never set by the app.
export const CALL_OUT_TEST_KEY = 'callOut:test'

export interface CallOutReply {
  comes: boolean
  // For the remains of the unit's own fallen, not a downed aircrew (MACV-SOG, only when it was offered).
  recovery?: boolean
  map: string
  grid: string
  target: string
  summary: string
  reason: string
}

export function callOutSchema(maps: string[], recovery = false): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['comes', ...(recovery ? ['recovery'] : []), 'map', 'grid', 'target', 'summary', 'reason'],
    properties: {
      comes: { type: 'boolean' },
      ...(recovery ? { recovery: { type: 'boolean', description: 'True when the call-out is for the remains of the unit’s own fallen (thePlayersFallenInTheField), not a downed aircrew.' } } : {}),
      map: { type: 'string', enum: maps },
      grid: { type: 'string' },
      target: { type: 'string' },
      summary: { type: 'string' },
      reason: { type: 'string' }
    }
  }
}

export function callOutRequest(input: CallOutInput): AiRequest {
  const c = input.guidance.callOut!
  const onlyMap = (input.campaignMaps ?? input.maps).length === 1
  const onMaps = (map: unknown) => (typeof map !== 'string' || map === '' ? onlyMap : input.maps.some((m) => m.toLowerCase() === map.toLowerCase()))
  const view = {
    campaign: input.campaign,
    theCallOut: {
      kind: choiceLabel(input.guidance.missionTypes, c.missionType),
      situation: c.situation,
      about: `About one mission in ${c.oneIn}.`,
      missionsSinceTheLastCallOut: input.missionsSinceLastCallOut,
      ...(c.nearBase ? { nearTheBase: true } : {}),
      ...(input.forTesting ? { thisIsATestRun: 'The campaign is being tested: a call-out comes now. Answer comes true.' } : {})
    },
    ...(input.team ? { forTheTeam: input.team } : {}),
    theMissionJustFinished: { map: mapLabel(input.justFinished.map), title: input.justFinished.title },
    maps: input.maps.map((m) => ({ worldName: m, name: mapLabel(m) })),
    ...(offersRecovery(input)
      ? {
          thePlayersFallenInTheField: {
            whatTheTeamSaid: input.fallen!.said,
            whereTheRemainsTrulyLie: input.fallen!.truth,
            aBrightLightForTheirRemains: { kind: choiceLabel(input.guidance.missionTypes, c.recoveryType!), situation: c.recoverySituation ?? '', ...(input.fallen!.recoveryOnly ? { onlyThisKindCanComeNow: true } : {}), howToAnswer: 'Answer recovery true for this kind; the grid is where the team said it left them (whereTheTeamLeftThem), or near it.' }
          }
        }
      : {}),
    ...(input.bases.length > 0 ? { friendlyBases: input.bases.map((b) => ({ name: b.name, map: b.map, grid: b.grid })) } : {}),
    rulesFromTheCampaignAuthor: input.rules,
    ...storyView(input.story),
    theTrueWorld: {
      areas: areasOf(input.state).filter((a) => onMaps(a.map)),
      entities: input.state.entity.filter((e) => !isGoal(e) && onMaps(e.values.map)).map((e) => ({ ...entityOf(e), side: e.values.side }))
    }
  }
  return {
    job: 'callOut',
    system: prompts.callOut.system.join('\n'),
    user: `Judge whether a call-out comes in now.\n\n${JSON.stringify(view, null, 1)}`,
    schema: callOutSchema(input.maps, offersRecovery(input))
  }
}

// Whether a Bright Light for the remains of the unit's fallen is offered: MACV-SOG's, while the team says any lie in the
// field on the call-out's maps.
export const offersRecovery = (input: Pick<CallOutInput, 'guidance' | 'fallen'>): boolean => input.guidance.callOut?.recoveryType !== undefined && (input.fallen?.said.length ?? 0) > 0

export function readCallOut(text: string): CallOutReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<CallOutReply>
    if (typeof v?.comes !== 'boolean' || typeof v.reason !== 'string') return undefined
    if (v.comes && [v.map, v.grid, v.target, v.summary].some((x) => typeof x !== 'string' || x.trim() === '')) return undefined
    return { comes: v.comes, ...(v.recovery === true ? { recovery: true } : {}), map: v.map ?? '', grid: v.grid ?? '', target: v.target ?? '', summary: v.summary ?? '', reason: v.reason }
  } catch {
    return undefined
  }
}

// The call-out as a briefing item, for the team just closed. Checked by `prepareCallOut` when it is applied.
export const toCallOut = (reply: CallOutReply, guidance: BriefingGuidance, team: number | undefined): NewMissionItem => ({
  missionType: reply.recovery && guidance.callOut!.recoveryType ? guidance.callOut!.recoveryType : guidance.callOut!.missionType,
  target: reply.target.trim(),
  map: reply.map,
  grid: normalizeGrid(reply.grid) ?? reply.grid.trim(),
  summary: reply.summary.trim(),
  callOut: {},
  ...(team !== undefined ? { team } : {})
})
