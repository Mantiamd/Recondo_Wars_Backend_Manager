import type { AiRequest } from './aiJobs'
import { isActive, type IntelReport, type MissionItem } from './briefing'
import { choiceLabel, type BriefingGuidance, type OrderFormat } from './guidance'
import { mapLabel } from './maps'
import catalog from './missionCatalog.json'
import { formatGameTime, type Mission, type MissionBrief } from './mission'
import type { CampaignProfile } from './profiles'
import prompts from './prompts.json'
import { normalizeGrid } from './rw2/contract'
import { systemFor } from './rw2/registry'
import { find, nameOf, type WorldState } from './world'

// The mission brief (the OPORD): what the players are told before they go. The model writes it in the briefing
// officer's voice from the players' own picture only. Its request is built without the enemy's true positions,
// the enemy's beliefs or the user's private guidance in it, so the brief cannot give away what the players'
// side does not know. The only things taken from the mission itself are the tasks the players are sent to do and
// a coarse operating area.

// The systems that are a task for the players, and how each is put to them.
export const PLAYER_TASKS: Record<string, string> = catalog.playerTasks

export interface BriefInput {
  campaign: { name: string; cycle: number; gameTime: string }
  profile: CampaignProfile
  guidance: BriefingGuidance
  mission: Mission
  state: WorldState
  reports: IntelReport[]
  items: MissionItem[]
  // Places the user has named on the mission's map.
  places: { name: string; kind: string; grid: string }[]
  // The BLUFOR TOC's rules from the campaign's author.
  rules?: string[]
}

// The 1 km squares the mission's instructions fall in, as one box. It tells the players roughly where they are
// going without saying where anything is.
export function operatingArea(mission: Mission): { southWest: string; northEast: string } | undefined {
  const grids = mission.instructions.flatMap((i) => normalizeGrid(i.grid) ?? [])
  if (grids.length === 0) return undefined
  const east = grids.map((g) => Number(g.slice(0, 2)))
  const north = grids.map((g) => Number(g.slice(4, 6)))
  const square = (e: number, n: number) => `${String(e).padStart(2, '0')}${String(n).padStart(2, '0')}`
  return { southWest: square(Math.min(...east), Math.min(...north)), northEast: square(Math.max(...east) + 1, Math.max(...north) + 1) }
}

// The answer's shape follows the unit's own order: one field per paragraph, in order.
function orderSchema(order: OrderFormat): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', ...order.paragraphs.map((p) => p.key), 'notesForTheDirector'],
    properties: {
      title: { type: 'string', description: `The heading of the ${order.document}. ${order.heading}` },
      ...Object.fromEntries(order.paragraphs.map((p) => [p.key, { type: 'string', description: `Paragraph ${p.heading}. ${p.covers}` }])),
      notesForTheDirector: { type: 'string', description: 'Never shown to the players: what you had to leave out or mark "to be issued" for lack of information, and anything in the order the director should check.' }
    }
  }
}

// The players' side of the campaign and nothing else.
export function writeOpordRequest(input: BriefInput): AiRequest {
  const { mission, state, profile, guidance } = input
  const onMap = (map: unknown) => typeof map === 'string' && (map === '' || map.toLowerCase() === mission.map.toLowerCase())
  const open = input.items.filter((m) => isActive(m, input.campaign.cycle))
  const weather = mission.sections.weather
  const view = {
    unit: { name: profile.terms.force, team: profile.terms.team, base: profile.terms.base, briefingOfficer: profile.briefer.fullTitle },
    theOrder: { document: guidance.order.document, issuedBy: guidance.order.issuedBy, heading: guidance.order.heading, paragraphs: guidance.order.paragraphs.map((p) => ({ heading: p.heading, covers: p.covers })), styleAndTerms: guidance.order.style },
    campaign: input.campaign.name,
    dateAndTime: formatGameTime(input.campaign.gameTime),
    map: mapLabel(mission.map),
    missionTitle: mission.title,
    operatingArea: operatingArea(mission) ?? 'not set',
    whatTheTeamIsSentToDo: mission.instructions
      .filter((i) => i.type in PLAYER_TASKS)
      .map((i) => ({ task: PLAYER_TASKS[i.type], what: systemFor('instruction', i.type)?.label ?? i.type, name: i.label, grid: normalizeGrid(i.grid) ?? '' })),
    [profile.briefer.itemPlural]: open.map((m) => ({ type: choiceLabel(guidance.missionTypes, m.missionType), target: m.target, grid: m.grid, summary: m.summary, status: m.status })),
    weatherAndTimeOfDay: weather ? { weather: weather.defaultWeather, timeOfDay: weather.defaultTime } : 'not set',
    friendly: {
      teams: state.team.filter((t) => t.values.status === 'active').map((t) => ({ name: t.values.name, notes: t.values.notes })),
      people: state.person
        .filter((p) => p.values.status === 'active')
        .map((p) => ({ name: p.values.name, rank: p.values.rank, role: p.values.role, team: find(state, 'team', p.values.team) ? nameOf('team', find(state, 'team', p.values.team)!.values) : '' })),
      basesAndAssets: state.entity.filter((e) => e.values.side === 'blufor' && onMap(e.values.map)).map((e) => ({ name: e.values.name, kind: e.values.kind, grid: e.values.grid, status: e.values.status, description: e.values.description }))
    },
    namedPlaces: input.places,
    whatWeBelieve: state.knowledge
      .filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded')
      .map((k) => ({ belief: k.values.belief, status: k.values.status, source: k.values.source })),
    intelReports: input.reports.slice(-10).map((r) => ({ cycle: r.cycle, source: choiceLabel(guidance.intelSources, r.source), grade: `${r.reliability}-${r.credibility}`, grid: r.grid, subject: r.subject, body: r.body })),
    rulesFromTheCampaignAuthor: [...guidance.guidance, ...(input.rules ?? [])]
  }
  return { job: 'writeOpord', system: prompts.writeOpord.system.join('\n'), user: `Write the ${guidance.order.document} for cycle ${mission.cycle}.\n\n${JSON.stringify(view, null, 1)}`, schema: orderSchema(guidance.order) }
}

export function readBrief(text: string, now: Date, order: OrderFormat): MissionBrief | undefined {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    const keys = ['title', ...order.paragraphs.map((p) => p.key), 'notesForTheDirector']
    if (!keys.every((k) => typeof v[k] === 'string')) return undefined
    const s = (k: string) => (v[k] as string).trim()
    return {
      title: s('title'),
      sections: order.paragraphs.map((p) => ({ heading: p.heading, body: s(p.key) })),
      directorNotes: s('notesForTheDirector'),
      writtenAt: now.toISOString()
    }
  } catch {
    return undefined
  }
}

// The brief as plain text, for pasting to the players.
export function briefText(brief: MissionBrief): string {
  return [brief.title.toUpperCase(), '', ...brief.sections.flatMap((s) => [s.heading.toUpperCase(), s.body, ''])].join('\n').trimEnd()
}
