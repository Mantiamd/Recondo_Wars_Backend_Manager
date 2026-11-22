import { isExcluded } from './assets'
import { cleanForecast, dayOf, FORECAST_DAYS, WEATHER_LABELS, withWeather, type ForecastDay } from './mission'
import { assetsFor } from './assets'
import type { CampaignAssets } from './assets/campaign'
import { storyView, type AiRequest, type AiTool, type GmStory } from './aiJobs'
import type { MapProbe } from './mapLibrary'
import type { FlatSite, Point, Route, SquareSummary } from './mapSearch'
import type { IntelReport, MissionItem } from './briefing'
import { choiceLabel, getGuidance } from './guidance'
import { cardView, compositionById, compositionFields, compositionsIn, fitsSystem, GENERIC_COMPOSITION, usableBy } from './compositions'
import catalog from './missionCatalog.json'
import type { ProfileId } from './profiles'
import { forbiddenSystems, isObjective, type RuleHistory } from './rules'
import { newInstruction, type Mission } from './mission'
import prompts from './prompts.json'
import { normalizeGrid } from './rw2/contract'
import { systemFor } from './rw2/registry'
import { authorSettings, guidanceFor } from './systemGuidance'
import type { PastMission } from './variety'
import { find, type WorldState } from './world'

// The mission drafting job. The user says what they want; the model decides what goes into the mission and
// where, looking at the map through tools as it works; the answer becomes a draft on the Operations screen for
// the user to review, change and send. The model chooses placements and never difficulty (decision B16).

// The systems the model may draft, with the registry's own description of each.
export const DRAFTABLE = catalog.systems.flatMap((entry) => {
  const system = systemFor('instruction', entry.id)
  return system ? [{ id: entry.id, label: system.label, what: system.description.split('. ').slice(0, 2).join('. '), placement: entry.placement, usesTroops: system.settings.some((s) => /classname/i.test(s.key)), takesTarget: system.settings.some((s) => s.key === 'targetGrid') }] : []
})

// The systems the model may draft in a campaign of this profile: the list above, less any the author's rules forbid
// now, given what earlier missions showed.
// The Generic Composition is offered beside them unless the system it is built as is forbidden.
const GENERIC_SITE = { id: GENERIC_COMPOSITION.id, label: GENERIC_COMPOSITION.label, what: GENERIC_COMPOSITION.what, placement: GENERIC_COMPOSITION.placement, usesTroops: false, takesTarget: false }
export const draftableFor = (profileId?: ProfileId, history?: RuleHistory) => {
  const forbidden = profileId ? forbiddenSystems(profileId, history) : []
  return [...DRAFTABLE, ...(DRAFTABLE.some((s) => s.id === GENERIC_COMPOSITION.builtAs) ? [GENERIC_SITE] : [])].filter(
    (s) => !forbidden.includes(s.id === GENERIC_SITE.id ? GENERIC_COMPOSITION.builtAs : s.id) && !isExcluded(s.id)
  )
}

// --- Map tools ---------------------------------------------------------------------------------------------------

// Arma's 8-digit grid names a 10 m square; its centre is the position.
export function gridToPoint(grid: string): Point | undefined {
  const digits = normalizeGrid(grid)
  return digits ? [Number(digits.slice(0, 4)) * 10 + 5, Number(digits.slice(4)) * 10 + 5] : undefined
}

const gridParam = (description: string) => ({ type: 'string', description: `${description} 8-digit grid, easting then northing, e.g. "04521873".` })
const tool = (name: string, description: string, properties: Record<string, unknown>): AiTool => ({
  name,
  description,
  schema: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties }
})

export const MAP_TOOLS: AiTool[] = [
  tool(
    'map_overview',
    'The whole mission map summarised one 1 km square at a time: metres of trail and road by type, waterways, buildings, named villages and counts of flat sites. Call this first to learn the lie of the land. Squares that hold nothing are left out.',
    {}
  ),
  tool('look_at', 'What is at and around one grid: the nearest village, road or trail and water with distance and bearing, flat ground within 500 m, and what the surrounding 1 km square holds.', {
    grid: gridParam('The point to look at.')
  }),
  tool('flat_ground', 'Flat sites near a grid, nearest first, each with its grid and the largest clear radius that fits. Use it to place camps, objectives and anything else that needs level ground.', {
    grid: gridParam('The centre of the search.'),
    withinMetres: { type: 'integer', description: 'How far to search, in metres. 500 to 2000 is usual.' },
    minRadius: { type: 'integer', enum: [15, 25, 40], description: 'The smallest clear radius wanted, in metres.' }
  }),
  tool('route', 'The shortest way between two grids on foot (trails and tracks), by vehicle (roads and tracks) or by boat (waterways), with its length and grids along it. Says so when the two are not connected.', {
    fromGrid: gridParam('The start.'),
    toGrid: gridParam('The end.'),
    mode: { type: 'string', enum: ['foot', 'vehicle', 'boat'] }
  })
]

// What the map tools need from the map library. The main process supplies it; tests supply a stand-in.
export interface MapLookups {
  squares(): SquareSummary[]
  probe(pos: Point): MapProbe | undefined
  flatSites(pos: Point, within: number, minRadius: number): FlatSite[]
  route(from: Point, to: Point, mode: 'foot' | 'vehicle' | 'boat'): Route | undefined
  places(): { name: string; kind: string; grid: string }[]
}

const round = (n: number) => Math.round(n)

// Runs one tool call and returns what the model reads back. A bad call returns a plain message, not an error, so
// the model can correct itself.
export function runMapTool(maps: MapLookups, name: string, input: unknown): string {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const point = (key: string): Point | string => gridToPoint(String(args[key] ?? '')) ?? `"${String(args[key])}" is not an 8-digit grid.`
  switch (name) {
    case 'map_overview': {
      // One row per square, as bare values under a single header, so a large map stays cheap to read.
      const rows = maps.squares().map((s) => [
        s.square,
        round((s.roadMetres.TRAIL ?? 0) + (s.roadMetres.HIDE ?? 0)),
        round((s.roadMetres.TRACK ?? 0) + (s.roadMetres.ROAD ?? 0) + (s.roadMetres['MAIN ROAD'] ?? 0)),
        s.waterMetres,
        round(s.widestWater),
        s.buildings,
        [...new Set(s.villages.map((v) => v.name).filter((n) => n !== ''))].join(', '),
        Object.values(s.flatSites).reduce((a, b) => a + b, 0)
      ])
      return JSON.stringify({
        note: 'A square "0512" is the 1 km square east of grid line 05 and north of line 12; its south-west corner is grid 05001200. Squares that hold nothing are left out.',
        namedPlaces: maps.places(),
        columns: ['square', 'trailMetres', 'roadMetres', 'waterwayMetres', 'widestWaterMetres', 'buildings', 'namedVillages', 'flatSites'],
        rows
      })
    }
    case 'look_at': {
      const pos = point('grid')
      if (typeof pos === 'string') return pos
      const probe = maps.probe(pos)
      return probe ? JSON.stringify(probe) : 'That grid is off the map.'
    }
    case 'flat_ground': {
      const pos = point('grid')
      if (typeof pos === 'string') return pos
      const within = Math.min(Math.max(Number(args.withinMetres) || 1000, 100), 5000)
      const sites = maps.flatSites(pos, within, Number(args.minRadius) || 15)
      return sites.length === 0
        ? `No flat site with that radius within ${within} m.`
        : JSON.stringify(sites.map((s) => ({ grid: s.grid, clearRadiusMetres: s.radius, distanceMetres: round(s.distance), bearing: s.bearing })))
    }
    case 'route': {
      const from = point('fromGrid')
      const to = point('toGrid')
      if (typeof from === 'string') return from
      if (typeof to === 'string') return to
      const mode = args.mode === 'vehicle' || args.mode === 'boat' ? args.mode : 'foot'
      const found = maps.route(from, to, mode)
      if (!found) return `No ${mode} route: one end is more than 1 km from that network, or the two ends are not connected.`
      // A dozen grids along the way are enough to describe it.
      const step = Math.max(1, Math.floor(found.points.length / 12))
      const along = found.points.filter((_, i) => i % step === 0).map(([x, y]) => `${String(Math.floor(x / 10)).padStart(4, '0')}${String(Math.floor(y / 10)).padStart(4, '0')}`)
      return JSON.stringify({ lengthMetres: found.distance, straightLineMetres: found.straightLine, joinsAt: found.start.grid, leavesAt: found.end.grid, metresByKind: found.byKind, gridsAlongIt: along })
    }
    default:
      return `There is no tool called ${name}.`
  }
}

// --- The request -------------------------------------------------------------------------------------------------

export interface DraftedInstruction {
  system: string
  name: string
  grid: string
  // mobileMortar only: what it shells.
  targetGrid: string | null
  // Whose troops, for a system that has troops; null otherwise.
  faction: string | null
  tier: string | null
  // The world entity this stands for, when it is one that already exists.
  entityId: number | null
  // The composition from the library that is its site, for a system that takes one; null leaves the mod's own.
  composition?: string | null
  // Which of that composition's targets the team is sent against; null takes the author's first choice.
  compositionTarget?: string | null
  // Why it is here, for the user reviewing the draft.
  reason: string
}

export interface DraftReply {
  title: string
  concept: string
  instructions: DraftedInstruction[]
  // Five days of weather from the day of the mission.
  forecast?: ForecastDay[]
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })

// The compositions a campaign's mission may use: its factions' and profile's, and only those some system the model
// may draft can take.
const libraryFor = (assets: CampaignAssets, systems: string[], profileId?: ProfileId) =>
  compositionsIn(assets.map((f) => f.faction), profileId).filter((c) => systems.some((s) => fitsSystem(c, s)))

function draftSchema(assets: CampaignAssets, systems: string[], profileId?: ProfileId): Record<string, unknown> {
  const tiers = [...new Set(assets.flatMap((f) => f.tiers.map((t) => t.id)))]
  const sites = libraryFor(assets, systems, profileId).map((c) => c.id)
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'concept', 'forecast', 'instructions'],
    properties: {
      forecast: {
        type: 'array',
        description: `The weather for ${FORECAST_DAYS} days starting with the day of the mission, one entry a day, in order.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['weather', 'note'],
          properties: {
            weather: { type: 'string', enum: Object.keys(WEATHER_LABELS), description: Object.entries(WEATHER_LABELS).map(([id, label]) => `${id}: ${label}`).join('; ') },
            note: { type: 'string', description: 'A few words a forecaster would add, e.g. "Ground fog in the valleys until mid-morning".' }
          }
        }
      },
      title: { type: 'string', description: 'A short mission title.' },
      concept: { type: 'string', description: 'Three to six sentences for the user: what the mission is, what the enemy has in the area and why you placed things where you did.' },
      instructions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['system', 'name', 'grid', 'targetGrid', 'faction', 'tier', 'entityId', 'composition', 'compositionTarget', 'reason'],
          properties: {
            system: { type: 'string', enum: systems },
            name: { type: 'string', description: 'A short name for the user, e.g. "Camp above the river bend".' },
            grid: { type: 'string', description: '8-digit grid where it goes. Every grid must come from a map tool result.' },
            targetGrid: nullable({ type: 'string', description: 'Only for a system that takes a target: the 8-digit grid it shells.' }),
            faction: nullable({ type: 'string', enum: assets.map((f) => f.faction), description: 'Whose troops, for a system that has troops.' }),
            tier: nullable(tiers.length > 0 ? { type: 'string', enum: tiers } : { type: 'string' }),
            entityId: nullable({ type: 'integer', description: 'An id from the world entities given, when this instruction is that entity appearing in the mission.' }),
            composition: nullable(sites.length > 0 ? { type: 'string', enum: sites, description: 'The id of the composition that is its site, from compositionLibrary: one that names this system in forSystems, or any for a Generic Composition.' } : { type: 'string' }),
            compositionTarget: nullable({ type: 'string', description: 'Only when the composition lists targets and the system has a target: the classname, from that list, the team is sent against.' }),
            reason: { type: 'string', description: 'One or two sentences: why this, and why here.' }
          }
        }
      }
    }
  }
}

export interface DraftInput {
  campaign: { name: string; cycle: number; gameTime: string; blufor: string; enemy: string }
  // The draft as it stands: its map and guidance are the task; its instructions, if any, are what to revise.
  mission: Mission
  assets: CampaignAssets
  state: WorldState
  worldSize?: number
  profileId?: ProfileId
  // The game master's rules from the campaign's author.
  rules?: string[]
  // The briefing officer's open leads or taskings, and the intel reports held, so the mission can follow from them.
  items?: MissionItem[]
  reports?: IntelReport[]
  // What earlier missions showed, for the rules that depend on it.
  history?: RuleHistory
  // The unit's last finished missions, so this one is not the same again (variety.ts).
  recent?: PastMission[]
  // The team the mission is for.
  team?: string
  // The game master's record of the campaign so far.
  story?: GmStory
  // The composition each world entity was last given in a mission (variety.ts), so a site keeps its look.
  sites?: Record<number, string>
  // A single mission: there is no campaign world, so the whole enemy picture is made for this mission alone.
  standAlone?: boolean
}

export function draftMissionRequest(input: DraftInput): AiRequest {
  const { mission, state, assets } = input
  const systems = draftableFor(input.profileId, input.history)
  const library = libraryFor(assets, systems.map((s) => s.id), input.profileId)
  const onMap = (map: unknown) => typeof map === 'string' && map.toLowerCase() === mission.map.toLowerCase()
  const view = {
    campaign: input.campaign,
    map: { worldName: mission.map, metresAcross: input.worldSize ?? 'unknown' },
    rulesFromTheCampaignAuthor: input.rules ?? [],
    ...storyView(input.story),
    ...(input.history ? { aReconTeamHasBeenDetectedInAnEarlierMission: input.history.playersDetected } : {}),
    ...(input.team ? { theMissionIsFor: input.team } : {}),
    ...((input.history?.otherTeams ?? []).length > 0 ? { otherTeamsAreWorkingAt: input.history!.otherTeams } : {}),
    ...(input.standAlone ? { aStandAloneMission: prompts.draftMission.standAlone } : {}),
    // Not on a later day of a mission: that day only adds the enemy's reaction to what is already there.
    ...(dayOf(mission) === 1 && (input.recent ?? []).length > 0 ? { recentMissions: input.recent } : {}),
    ...(mission.missionType ? { typeOfMissionAskedFor: input.profileId ? choiceLabel(getGuidance(input.profileId).missionTypes, mission.missionType) : mission.missionType } : {}),
    whatTheUserWants:
      mission.guidance.trim() !== ''
        ? mission.guidance
        : mission.missionType
          ? 'Nothing further. Build a mission of the type asked for.'
          : (input.items ?? []).length > 0
          ? 'Nothing further. Work from the open tasking or lead.'
            : 'Nothing given, and no tasking or lead is open. The choice is yours: pick the area and the mission the campaign’s situation makes most sensible for this team, and say in the concept why.',
    openTaskingsOrLeads: (input.items ?? []).map((m) => ({ type: m.missionType, target: m.target, grid: m.grid, summary: m.summary, status: m.status })),
    intelReportsHeld: (input.reports ?? []).slice(-8).map((r) => ({ cycle: r.cycle, grade: `${r.reliability}-${r.credibility}`, grid: r.grid, subject: r.subject, body: r.body })),
    ...(dayOf(mission) > 1
      ? {
          continuingTheMission: {
            day: dayOf(mission),
            carriedOver: mission.instructions.map((i) => ({ system: i.type, name: i.label, grid: i.grid, troops: [i.faction, i.tier].filter(Boolean).join(' '), standsForEntityId: i.entity, ...(typeof i.overrides.status === 'string' ? { stateFromYesterday: i.overrides.status } : {}) })),
            forecast: mission.forecast ?? []
          }
        }
      : { draftSoFar: mission.instructions.map((i) => ({ system: i.scenery ? GENERIC_COMPOSITION.id : i.type, name: i.label, grid: i.grid, troops: [i.faction, i.tier].filter(Boolean).join(' '), standsForEntityId: i.entity, ...(i.composition ? { composition: i.composition } : {}) })) }),
    // The object lists themselves are never sent: the model chooses by card.
    ...(library.length > 0 ? { compositionLibrary: library.map((c) => cardView(c, systems.map((s) => s.id))) } : {}),
    enemy: assets.map((f) => {
      const source = assetsFor(f.faction)
      return {
        faction: f.faction,
        name: source?.label ?? f.faction,
        tiers: f.tiers.map((t) => ({ tier: t.id, use: source?.tiers.find((s) => s.id === t.id)?.use ?? '' })),
        doesNotUse: f.unusedSystems
      }
    }),
    systemsYouMayUse: systems.map((s) => ({ ...s, isAnObjective: isObjective(s.id), ...guidanceFor(s.id, input.profileId) })),
    world: {
      areas: state.area.filter((a) => onMap(a.values.map)).map((a) => ({ id: a.id, name: a.values.name, southWest: a.values.sw, northEast: a.values.ne, description: a.values.description })),
      entities: state.entity
        .filter((e) => e.values.map === '' || onMap(e.values.map))
        .map((e) => ({ id: e.id, name: e.values.name, kind: e.values.kind, side: e.values.side, faction: e.values.faction, tier: e.values.tier, areaId: e.values.area, grid: e.values.grid, status: e.values.status, strength: e.values.strength, number: e.values.number, description: e.values.description, ...(input.sites?.[e.id] ? { siteLastGiven: input.sites[e.id] } : {}) })),
      enemyBeliefs: state.knowledge.filter((k) => k.values.side === 'opfor' && k.values.status !== 'superseded').map((k) => k.values.belief),
      playerBeliefs: state.knowledge.filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded').map((k) => k.values.belief)
    }
  }
  return {
    job: 'draftMission',
    system: prompts.draftMission.system.join('\n'),
    user: `Draft the mission for cycle ${mission.cycle}.\n\n${JSON.stringify(view, null, 1)}`,
    schema: draftSchema(assets, systems.map((s) => s.id), input.profileId),
    tools: MAP_TOOLS
  }
}

// --- The answer --------------------------------------------------------------------------------------------------

export function readDraft(text: string): DraftReply | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const v = parsed as Partial<DraftReply>
  if (typeof v?.title !== 'string' || typeof v.concept !== 'string' || !Array.isArray(v.instructions)) return undefined
  const ok = v.instructions.every((i) => typeof i === 'object' && i !== null && typeof i.system === 'string' && typeof i.grid === 'string' && typeof i.reason === 'string')
  return ok ? (v as DraftReply) : undefined
}

// Turns the model's answer into a draft mission. Each instruction is built the same way a person's is, so it is
// filled from the campaign's enemy assets; the model supplies only what, where and whose. Anything it names that
// the app does not know is left out and listed, never guessed at.
export function draftToMission(reply: DraftReply, current: Mission, assets: CampaignAssets, state: WorldState, profileId?: ProfileId, history?: RuleHistory): { mission: Mission; dropped: string[] } {
  const allowed = draftableFor(profileId, history)
  // The next day of a mission keeps what it holds, its title and its forecast; the answer only adds to it. A new
  // mission is built from the answer alone, in its first day's weather.
  const continuing = dayOf(current) > 1
  const forecast = cleanForecast(reply.forecast)
  const mission: Mission = continuing
    ? { ...current, concept: reply.concept.trim(), instructions: [...current.instructions] }
    : withWeather({ ...current, title: reply.title.trim().slice(0, 120), concept: reply.concept.trim(), instructions: [], ...(forecast ? { forecast } : {}) })
  const dropped: string[] = []
  for (const drafted of reply.instructions) {
    const name = drafted.name?.trim() || drafted.system
    if (!allowed.some((s) => s.id === drafted.system)) {
      dropped.push(`${name}: the AI may not draft '${drafted.system}'.`)
      continue
    }
    const faction = assets.some((f) => f.faction === drafted.faction) ? drafted.faction! : ''
    const mine = assets.find((f) => f.faction === faction)
    const tier = mine?.tiers.some((t) => t.id === drafted.tier) ? drafted.tier! : ''
    // A Generic Composition is sent to the game as another system, with its own settings and no troops.
    const scenery = drafted.system === GENERIC_COMPOSITION.id
    const type = scenery ? GENERIC_COMPOSITION.builtAs : drafted.system
    const made = newInstruction(type, mission, assets, faction, tier)
    if (!made) continue
    const system = systemFor('instruction', type)!
    const target = drafted.targetGrid ? normalizeGrid(drafted.targetGrid) : undefined
    // The site, from the library. One the app does not know, or that does not fit this system or this enemy, is
    // left out and said so; the instruction stays, with the mod's own site.
    const site = compositionById(drafted.composition)
    const fits = site !== undefined && fitsSystem(site, drafted.system) && usableBy(site, assets.map((f) => f.faction), profileId)
    // Without a composition a Generic Composition is nothing at all.
    if (scenery && !fits) {
      dropped.push(`${name}: a Generic Composition needs a composition from the library${drafted.composition ? `, and '${drafted.composition}' ${site ? 'may not be used in this campaign' : 'is not in it'}` : ''}.`)
      continue
    }
    if (drafted.composition && !fits) dropped.push(`${name}: the composition '${drafted.composition}' ${site ? `does not fit ${system.label} in this campaign` : 'is not in the library'}, so the mod’s own site is used.`)
    const placed = fits ? compositionFields(site, type, drafted.compositionTarget) : undefined
    mission.instructions.push({
      ...made,
      ...(placed ? { composition: site!.id, extra: { ...made.extra, ...placed.extra } } : {}),
      ...(scenery ? { scenery: true, faction: '', tier: '' } : {}),
      label: name.slice(0, 120),
      grid: normalizeGrid(drafted.grid) ?? drafted.grid,
      entity: find(state, 'entity', drafted.entityId) ? drafted.entityId : null,
      // The author's chosen settings for this system (guidance/systems.json), never the model's.
      overrides: { ...(scenery ? {} : made.overrides), ...authorSettings(type, profileId), ...(placed?.overrides ?? {}), ...(scenery ? GENERIC_COMPOSITION.settings : {}), ...(target && system.settings.some((s) => s.key === 'targetGrid') ? { targetGrid: target } : {}) },
      note: drafted.reason.trim()
    })
  }
  return { mission, dropped }
}
