import type { PlaceForAi } from './terrainNames'
import { MAP_TOOLS } from './aiDraft'
import type { AiRequest, ProposalChange } from './aiJobs'
import type { gmPlanView } from './campaignPlan'
import { assetsFor } from './assets'
import type { CampaignAssets } from './assets/campaign'
import type { ProfileId } from './profiles'
import { entityBaseProblem } from './homeBases'
import { ideasView } from './ideas'
import { acrossTheEdges, joinedMapsView } from './mapLayout'
import prompts from './prompts.json'
import { gmSystemsView } from './systemGuidance'
import { isGoal, NOT_PROPOSED_KINDS, applyChange, ChangeRefused, STRENGTHS, WORLD, type Change, type WorldData, type WorldState } from './world'

// Setting up a campaign's world. A new campaign knows its maps and its enemy's factions and nothing else. This job
// has the game master read the map and propose a starting picture: named areas, and the enemy's forces, camps,
// caches and routes within them. Everything is a proposal; the user approves what they want in their campaign.


export interface SetupInput {
  campaign: { name: string; gameTime: string; blufor: string; enemy: string }
  map: { worldName: string; label: string; metresAcross: number }
  assets: CampaignAssets
  // What the campaign already holds, so a second run adds to it and does not repeat it.
  state: WorldState
  rules?: string[]
  // The author's ideas for this role (ideas.json): inspiration, never rules.
  ideas?: string[]
  // The BLUFOR profile, for the author's guidance on the RW_2 systems.
  profileId?: ProfileId
  places: PlaceForAi[]
  // Anything the user wants the picture to reflect.
  guidance?: string
  // The campaign's maps, so a map of a set of joined maps is laid out knowing its neighbours.
  campaignMaps?: string[]
  // The campaign plan (campaignPlan.ts gmPlanView), when the campaign has one.
  plan?: ReturnType<typeof gmPlanView>
}

export interface SetupReply {
  summary: string
  areas: { name: string; southWestGrid: string; northEastGrid: string; description: string; reason: string }[]
  entities: {
    name: string
    kind: string
    faction: string | null
    tier: string | null
    // The name of one of the areas above, or of an area the campaign already has.
    areaName: string | null
    grid: string
    strength: string | null
    number: number | null
    description: string
    reason: string
  }[]
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })
const kinds = (WORLD.entity.fields.find((f) => f.key === 'kind')!.choices as readonly string[]).filter((k) => !NOT_PROPOSED_KINDS.includes(k))

function setupSchema(assets: CampaignAssets): Record<string, unknown> {
  const tiers = [...new Set(assets.flatMap((f) => f.tiers.map((t) => t.id)))]
  return {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'areas', 'entities'],
    properties: {
      summary: { type: 'string', description: 'For the user: the enemy’s situation on this map as you have laid it out, four to eight sentences of plain prose.' },
      areas: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'southWestGrid', 'northEastGrid', 'description', 'reason'],
          properties: {
            name: { type: 'string', description: 'A short name a staff would use, e.g. "Target Area Hotel-9" or "Banghiang valley".' },
            southWestGrid: { type: 'string', description: '8-digit grid of the area’s south-west corner.' },
            northEastGrid: { type: 'string', description: '8-digit grid of the area’s north-east corner.' },
            description: { type: 'string', description: 'The ground and what the area means to the enemy, one or two sentences.' },
            reason: { type: 'string', description: 'What on the map makes this an area.' }
          }
        }
      },
      entities: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'kind', 'faction', 'tier', 'areaName', 'grid', 'strength', 'number', 'description', 'reason'],
          properties: {
            name: { type: 'string' },
            kind: { type: 'string', enum: [...kinds] },
            faction: nullable({ type: 'string', enum: assets.map((f) => f.faction) }),
            tier: nullable(tiers.length > 0 ? { type: 'string', enum: tiers } : { type: 'string' }),
            areaName: nullable({ type: 'string', description: 'The exact name of an area in your answer or one the campaign already has.' }),
            grid: { type: 'string', description: '8-digit grid, from a map tool result.' },
            strength: nullable({ type: 'string', enum: [...STRENGTHS] }),
            number: nullable({ type: 'integer', description: 'Rough head count, for a force or a manned site.' }),
            description: { type: 'string', description: 'What it is and what it does there, one or two sentences.' },
            reason: { type: 'string', description: 'Why it is here: what on the map or in the enemy’s situation puts it at this spot.' }
          }
        }
      }
    }
  }
}

// The game master's view of an empty or part-built campaign: the enemy's factions, the map through its tools,
// and whatever is already there.
export function setupCampaignRequest(input: SetupInput): AiRequest {
  const { state } = input
  const onMap = (map: unknown) => typeof map === 'string' && map.toLowerCase() === input.map.worldName.toLowerCase()
  const view = {
    campaign: input.campaign,
    rulesFromTheCampaignAuthor: input.rules ?? [],
    ...ideasView(input.ideas),
    map: input.map,
    // The maps this one joins, and what is already laid out just across its edges, so the picture carries on across
    // them. Everything proposed here is on this map.
    ...(joinedMapsView(input.campaignMaps ?? []) ? { joinedMaps: joinedMapsView(input.campaignMaps!), alreadyAcrossThisMapsEdges: acrossTheEdges(state, input.map.worldName, 2000, input.map.metresAcross) } : {}),
    whatTheUserAsksFor: input.guidance?.trim() || 'Nothing further. Use your judgement.',
    ...(input.plan ? { theCampaignPlan: { ...input.plan, howToUseIt: prompts.setupCampaign.campaignPlan } } : {}),
    enemy: input.assets.map((f) => {
      const source = assetsFor(f.faction)
      return { faction: f.faction, name: source?.label ?? f.faction, tiers: f.tiers.map((t) => ({ tier: t.id, use: source?.tiers.find((s) => s.id === t.id)?.use ?? '' })), doesNotUse: f.unusedSystems }
    }),
    rw2Systems: gmSystemsView(input.profileId),
    namedPlaces: input.places,
    alreadyInTheCampaign: {
      areas: state.area.filter((a) => onMap(a.values.map)).map((a) => ({ name: a.values.name, southWest: a.values.sw, northEast: a.values.ne })),
      entities: state.entity.filter((e) => !isGoal(e) && onMap(e.values.map)).map((e) => ({ name: e.values.name, kind: e.values.kind, side: e.values.side, grid: e.values.grid, status: e.values.status }))
    }
  }
  return {
    job: 'setupCampaign',
    system: prompts.setupCampaign.system.join('\n'),
    user: `Lay out the enemy's starting picture on ${input.map.label}.\n\n${JSON.stringify(view, null, 1)}`,
    schema: setupSchema(input.assets),
    tools: MAP_TOOLS
  }
}

export function readSetup(text: string): SetupReply | undefined {
  try {
    const v = JSON.parse(text) as Partial<SetupReply>
    if (typeof v?.summary !== 'string' || !Array.isArray(v.areas) || !Array.isArray(v.entities)) return undefined
    const ok = [...v.areas, ...v.entities].every((x) => typeof x === 'object' && x !== null && typeof x.name === 'string' && typeof x.reason === 'string')
    return ok ? (v as SetupReply) : undefined
  } catch {
    return undefined
  }
}

const defined = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== ''))

// Turns the answer into proposals, areas first. Each is tried against the world without keeping the result. An
// entity names its area by name, because the area does not exist until the user approves it.
export function checkSetup(reply: SetupReply, data: WorldData, campaign: { maps: string[]; cycle: number }, map: string): { change: ProposalChange; summary: string; reason: string; problem?: string }[] {
  const theater = data.state.theater.find((t) => ((t.values.maps ?? []) as string[]).some((m) => m.toLowerCase() === map.toLowerCase()))?.id ?? data.state.theater[0]?.id ?? null
  const attempt = (change: Change, fallback: string): { summary: string; problem?: string } => {
    try {
      return { summary: applyChange(data, campaign, change, { actor: 'llm' }, new Date(0)).event.summary }
    } catch (e) {
      if (!(e instanceof ChangeRefused)) throw e
      return { summary: fallback, problem: e.message }
    }
  }
  const have = new Set(data.state.area.map((a) => String(a.values.name).toLowerCase()))
  const areas = reply.areas.map((a) => {
    const change: Change = { op: 'create', table: 'area', values: defined({ name: a.name, theater, map, sw: a.southWestGrid, ne: a.northEastGrid, description: a.description }) }
    const tried = attempt(change, `New area "${a.name}"`)
    const repeat = have.has(a.name.trim().toLowerCase()) ? 'The campaign already has an area of that name.' : undefined
    have.add(a.name.trim().toLowerCase())
    return { change, summary: tried.summary, reason: a.reason.trim(), problem: tried.problem ?? repeat }
  })
  const entities = reply.entities.map((e) => {
    const change: Change = {
      op: 'create',
      table: 'entity',
      values: defined({ name: e.name, kind: e.kind, side: 'opfor', theater, map, grid: e.grid, status: 'active', strength: e.strength, number: e.number, faction: e.faction, tier: e.tier, description: e.description })
    }
    const tried = attempt(change, `New world entity "${e.name}"`)
    const problem = tried.problem ?? entityBaseProblem(change.values, data.state, campaign.maps.length)
    return { change: e.areaName ? { ...change, areaName: e.areaName.trim() } : change, summary: tried.summary, reason: e.reason.trim(), problem }
  })
  return [...areas, ...entities]
}

// The change as it should be applied: an entity proposed with an area's name takes that area if it now exists.
export function resolveAreaName(change: Change & { areaName?: string }, state: WorldState): Change {
  const { areaName, ...rest } = change
  if (!areaName || rest.op !== 'create' || rest.table !== 'entity') return rest
  const area = state.area.find((a) => String(a.values.name).toLowerCase() === areaName.toLowerCase())
  return area ? { ...rest, values: { ...rest.values, area: area.id } } : rest
}
