import type { PlaceForAi } from './terrainNames'
import { WEATHER_LABELS } from './mission'
import type { AiRequest, PlayerStory } from './aiJobs'
import { callOutOf, isLiveItem, type IntelReport, type MissionItem } from './briefing'
import { choiceLabel, isPatrol, type BriefingGuidance, type OrderFormat } from './guidance'
import { mapLabel } from './maps'
import { dayOf, firstCycleOf, formatGameTime, operatingArea, startClock, type Mission, type MissionBrief, type MissionInstruction } from './mission'
import { faceOf } from './cast'
import { faceSent } from './photos'

export { operatingArea }
import type { CampaignProfile } from './profiles'
import { ideasView } from './ideas'
import prompts from './prompts.json'
import { systemFor } from './rw2/registry'
import { blurGrids, itemGrid, playersGrid, reportIsOwn } from './squares'
import { find, nameOf, type WorldState } from './world'
import { playerTask, isPlayerTask, PLAYER_TASKS } from './tasks'
export { PLAYER_TASKS }

// The mission brief (the OPORD): what the players are told before they go. The model writes it in the briefing
// officer's voice from the players' own picture only. Its request is built without the enemy's true positions,
// the enemy's beliefs or the user's private guidance in it, so the brief cannot give away what the players'
// side does not know. The only things taken from the mission itself are the tasks the players are sent to do and
// a coarse operating area.

// The systems that are a task for the players, and how each is put to them.

export interface BriefInput {
  campaign: { name: string; cycle: number; gameTime: string }
  profile: CampaignProfile
  guidance: BriefingGuidance
  mission: Mission
  state: WorldState
  reports: IntelReport[]
  items: MissionItem[]
  // Places the user has named on the mission's map.
  places: PlaceForAi[]
  // The BLUFOR TOC's rules from the campaign's author.
  rules?: string[]
  // The author's ideas for this role (ideas.json): inspiration, never rules.
  ideas?: string[]
  // The unit's own background and the last entries of its journal: the players' story, never the game master's.
  story?: PlayerStory
  // A single mission: no campaign, reports or tasking stand behind the order.
  standAlone?: boolean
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
// The men the team is sent to bring back or take (a POW camp's prisoners, a downed airman, an HVT): name and role,
// and age and looks only when the game is sent his face (a Bright Light's airman is not, until RW_2 takes one), so the
// order never describes a man the team will not see. Never an informant: he is not the team's task.
function whoOf(i: MissionInstruction): { who?: { name: string; role: string; age?: number; looks?: string }[] } {
  const who = (i.people ?? [])
    .filter((p) => p.as !== 'informant')
    .map((p) => {
      const face = faceSent(i, p.face) ? faceOf(p.face) : undefined
      return { name: p.name, role: p.role, ...(face ? { age: face.age, looks: face.looks } : {}) }
    })
  return who.length > 0 ? { who } : {}
}

// An intel report as the order is given it: its 1 km square and words cut to squares, save a sensor reading or an
// enabler's report, the unit's own, which keep their exact grid (squares.ts).
function reportPlace(r: IntelReport, guidance: BriefingGuidance): { grid: string; subject: string; body: string } {
  if (reportIsOwn(r.source, guidance.enablers)) return { grid: r.grid ?? '', subject: r.subject, body: r.body }
  return { grid: playersGrid(r.grid), subject: blurGrids(r.subject), body: blurGrids(r.body) }
}

export function writeOpordRequest(input: BriefInput): AiRequest {
  const { mission, state, profile, guidance } = input
  const onMap = (map: unknown) => typeof map === 'string' && (map === '' || map.toLowerCase() === mission.map.toLowerCase())
  // Judged at the mission's first cycle, as the planner judged them (see isStale in briefing.ts).
  const live = input.items.filter((m) => isLiveItem(m, firstCycleOf(mission)))
  // Leads: the one the team selected is this mission; the others still on offer are not.
  const selected = live.filter((m) => m.kind === 'leads' && m.status === 'accepted')
  // A call-out replaces the planned mission: the order is given it alone. A patrol has no lead or tasking behind it.
  const callOut = callOutOf(input.items, mission)
  const open = callOut ? [callOut] : isPatrol(mission) ? [] : selected.length > 0 ? selected : live
  // The newest reports, and those the lead or tasking rests on.
  const behind = new Set(open.flatMap((m) => m.basis ?? []))
  const newest = [...input.reports].sort((a, b) => b.id - a.id)
  const reports = newest.filter((r, i) => i < 10 || behind.has(r.id))
  const weather = mission.sections.weather
  // When the game starts: day 1 at the hour it was planned for, as issuing will start it (MissionService.issue).
  const starts = mission.startTime && dayOf(mission) === 1 ? startClock(mission.time ?? input.campaign.gameTime, mission.startTime) : undefined
  const view = {
    unit: { name: profile.terms.force, team: profile.terms.team, base: profile.terms.base, briefingOfficer: profile.briefer.fullTitle },
    theOrder: { document: guidance.order.document, issuedBy: guidance.order.issuedBy, heading: guidance.order.heading, paragraphs: guidance.order.paragraphs.map((p) => ({ heading: p.heading, covers: p.covers })), styleAndTerms: guidance.order.style },
    campaign: input.campaign.name,
    dateAndTime: formatGameTime(input.campaign.gameTime),
    map: mapLabel(mission.map),
    missionTitle: mission.title,
    ...(input.standAlone ? { aStandAloneMission: prompts.writeOpord.standAlone } : {}),
    ...(mission.missionType ? { typeOfMission: choiceLabel(guidance.missionTypes, mission.missionType) } : {}),
    operatingArea: operatingArea(mission) ?? 'not set',
    whatTheTeamIsSentToDo: mission.instructions
      .filter(isPlayerTask)
      // A hunted target (a call-out's mortar) is known only by the area it is suspected in, never its own grid.
      .map((i) => ({ task: playerTask(i)!, what: systemFor('instruction', i.type)?.label ?? i.type, name: i.label, grid: i.hunted ? (callOut ? itemGrid(callOut, guidance) : '') : playersGrid(i.grid), ...(i.hunted ? { gridIs: 'the suspected area only: the team must find it' } : {}), ...whoOf(i) })),
    [profile.briefer.itemPlural]: open.map((m) => ({ type: choiceLabel(guidance.missionTypes, m.missionType), target: blurGrids(m.target), grid: itemGrid(m, guidance), summary: blurGrids(m.summary), status: m.status })),
    weatherAndTimeOfDay: weather ? { weather: weather.defaultWeather, timeOfDay: starts ? starts.slice(11) : weather.defaultTime } : 'not set',
    ...(starts ? { theTeamSetsOutFromBase: formatGameTime(starts) } : {}),
    ...(mission.forecast ? { weatherForecast: mission.forecast.map((f, i) => ({ day: i + 1, weather: WEATHER_LABELS[f.weather] ?? f.weather, forecasterAdds: f.note })) } : {}),
    friendly: {
      // The team going out and its people, when they have been chosen; otherwise every active team and person. A team
      // may be planned for before anyone says who goes (the user, 11 December 2026: who went is set on After Action):
      // then the order is addressed to the team and names no one as going.
      ...(mission.team !== undefined && find(state, 'team', mission.team) ? { theTeamGoingOut: nameOf('team', find(state, 'team', mission.team)!.values) } : {}),
      teams: state.team.filter((t) => (mission.team !== undefined ? t.id === mission.team : t.values.status === 'active')).map((t) => ({ name: t.values.name, notes: t.values.notes })),
      ...(mission.team !== undefined && !mission.party?.length
        ? { whoGoes: prompts.writeOpord.whoGoesNotChosen }
        : {
            people: state.person
              .filter((p) => (mission.party ? mission.party.includes(p.id) : p.values.status === 'active'))
              .map((p) => ({ name: p.values.name, rank: p.values.rank, role: p.values.role, team: find(state, 'team', p.values.team) ? nameOf('team', find(state, 'team', p.values.team)!.values) : '' }))
          }),
      // Pilots and boat crews in support: not on the ground with the team, named apart from it.
      ...(mission.support?.length
        ? { inSupport: state.person.filter((p) => mission.support!.includes(p.id)).map((p) => ({ name: p.values.name, rank: p.values.rank, role: p.values.role, team: find(state, 'team', p.values.team) ? nameOf('team', find(state, 'team', p.values.team)!.values) : '' })) }
        : {}),
      basesAndAssets: state.entity.filter((e) => e.values.side === 'blufor' && onMap(e.values.map)).map((e) => ({ name: e.values.name, kind: e.values.kind, grid: e.values.grid, status: e.values.status, description: e.values.description }))
    },
    namedPlaces: input.places,
    ...(input.story ? { theUnitsOwnRecord: { ...(input.story.background ? { background: input.story.background } : {}), lastJournalEntries: input.story.journal } } : {}),
    whatWeBelieve: state.knowledge
      .filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded')
      .map((k) => ({ belief: k.values.belief, status: k.values.status, source: k.values.source })),
    intelReports: reports.map((r) => ({ ...(behind.has(r.id) ? { behindTheMission: true } : {}), cycle: r.cycle, ...(r.gameTime ? { filed: formatGameTime(r.gameTime) } : {}), source: choiceLabel(guidance.intelSources, r.source), grade: `${r.reliability}-${r.credibility}`, ...reportPlace(r, guidance) })),
    rulesFromTheCampaignAuthor: [...guidance.guidance, ...(input.rules ?? [])],
    ...ideasView(input.ideas)
  }
  return { job: 'writeOpord', system: prompts.writeOpord.system.join('\n'), user: `Write the ${guidance.order.document} for cycle ${mission.cycle}.\n\n${JSON.stringify(view, null, 1)}`, schema: orderSchema(guidance.order) }
}

// The FRAGO sent with a follow-on (step 5 of docs/CAMPAIGN_PLAN_PROPOSAL.md): what has changed since the order the
// team went out with. The same players' picture as the order and nothing more: the order itself, the follow-on, and
// only the tasks drafted for it (MissionInstruction.followOn). Never the enemy, the guidance, the concept or the
// director's notes of the order (tests/followOns.test.ts).
export function writeFragoRequest(input: BriefInput & { followOn: MissionItem }): AiRequest {
  const { mission, state, profile, guidance, followOn } = input
  const form = guidance.order.frago ?? guidance.order
  const onMap = (map: unknown) => typeof map === 'string' && (map === '' || map.toLowerCase() === mission.map.toLowerCase())
  const behind = new Set(followOn.basis ?? [])
  const reports = [...input.reports].sort((a, b) => b.id - a.id).filter((r, i) => i < 10 || behind.has(r.id))
  const view = {
    unit: { name: profile.terms.force, team: profile.terms.team, base: profile.terms.base, briefingOfficer: profile.briefer.fullTitle },
    theOrder: { document: form.document, issuedBy: form.issuedBy, heading: form.heading, paragraphs: form.paragraphs.map((p) => ({ heading: p.heading, covers: p.covers })), styleAndTerms: form.style },
    campaign: input.campaign.name,
    dateAndTime: formatGameTime(input.campaign.gameTime),
    map: mapLabel(mission.map),
    missionTitle: mission.title,
    tomorrowIsDay: mission.day ?? 2,
    operatingArea: operatingArea(mission) ?? 'not set',
    theOrderItWentOutWith: mission.brief ? { title: mission.brief.title, sections: mission.brief.sections } : 'not written',
    ...(mission.fragos?.some((f) => f.item !== followOn.id) ? { fragosSentBefore: mission.fragos.filter((f) => f.item !== followOn.id).map((f) => ({ title: f.brief.title, sections: f.brief.sections })) } : {}),
    theFollowOn: { type: choiceLabel(guidance.missionTypes, followOn.missionType), target: blurGrids(followOn.target), grid: playersGrid(followOn.grid), summary: blurGrids(followOn.summary) },
    whatTheTeamIsSentToDo: mission.instructions
      .filter((i) => i.followOn === followOn.id && isPlayerTask(i))
      .map((i) => ({ task: playerTask(i)!, what: systemFor('instruction', i.type)?.label ?? i.type, name: i.label, grid: i.hunted ? '' : playersGrid(i.grid), ...whoOf(i) })),
    friendly: {
      ...(mission.team !== undefined && find(state, 'team', mission.team) ? { theTeamInTheField: nameOf('team', find(state, 'team', mission.team)!.values) } : {}),
      people: state.person.filter((p) => mission.party?.includes(p.id)).map((p) => ({ name: p.values.name, rank: p.values.rank, role: p.values.role })),
      basesAndAssets: state.entity.filter((e) => e.values.side === 'blufor' && onMap(e.values.map)).map((e) => ({ name: e.values.name, kind: e.values.kind, grid: e.values.grid, status: e.values.status }))
    },
    whatWeBelieve: state.knowledge
      .filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded')
      .map((k) => ({ belief: k.values.belief, status: k.values.status, source: k.values.source })),
    intelReports: reports.map((r) => ({ ...(behind.has(r.id) ? { behindTheFollowOn: true } : {}), ...(r.gameTime ? { filed: formatGameTime(r.gameTime) } : {}), source: choiceLabel(guidance.intelSources, r.source), grade: `${r.reliability}-${r.credibility}`, ...reportPlace(r, guidance) })),
    rulesFromTheCampaignAuthor: [...guidance.guidance, ...(input.rules ?? [])],
    ...ideasView(input.ideas)
  }
  return { job: 'writeFrago', system: [...prompts.writeOpord.system.slice(0, -1), ...prompts.writeFrago.system].join('\n'), user: `Write the ${form.document} for day ${mission.day ?? 2} of the mission.\n\n${JSON.stringify(view, null, 1)}`, schema: orderSchema(form) }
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

// The outline of a paragraph of the order, as the period wrote it: lettered sub-paragraphs (a., b.) under the
// numbered paragraph, numbered ones in brackets ((1), (2)) under those, and lettered ones in brackets ((a), (b))
// under those. Each line is given its depth so it can be indented. A line that is not the start of a
// sub-paragraph keeps the depth of the one before it. A bracketed letter is read as its own level only under a
// bracketed number, so "(i)" or "(a)" written at the top stays where it is.
export interface OrderLine {
  // 0 for plain text under the paragraph heading, 1 for a., 2 for (1), 3 for (a).
  depth: number
  text: string
}

export function orderLines(body: string): OrderLine[] {
  const lines: OrderLine[] = []
  let depth = 0
  for (const raw of body.split('\n')) {
    const text = raw.trim()
    if (text === '') continue
    if (/^[a-z]\.\s/.test(text)) depth = 1
    else if (/^\(\d+\)\s/.test(text)) depth = 2
    else if (/^\([a-z]\)\s/.test(text) && depth >= 2) depth = 3
    lines.push({ depth, text })
  }
  return lines
}

// The brief as plain text, for pasting to the players, indented by the same outline.
export function briefText(brief: Pick<MissionBrief, 'title' | 'sections'>): string {
  const body = (text: string) => orderLines(text).map((l) => `${'    '.repeat(Math.max(0, l.depth - 1) + (l.depth > 0 ? 1 : 0))}${l.text}`)
  return [brief.title.toUpperCase(), '', ...brief.sections.flatMap((s) => [s.heading.toUpperCase(), ...body(s.body), ''])].join('\n').trimEnd()
}
