import type { LeadPerson } from './leadMan'
import type { AfterActionReport } from './afterAction'
import { journalOf, type StoryEntry } from './aiStory'
import { followOnHeard, forTeam, grade, intelLines, isActive, missionTypesBuiltTo, statusLabel, type IntelReport, type MissionItem } from './briefing'
import { kindWords } from './recipes'
import type { CampaignSummary } from './campaign'
import { DESTROYED_THINGS, HOW_WORDS, questionsFor, type DebriefQuestion } from './debrief'
import { choiceLabel, type BriefingGuidance } from './guidance'
import { dayOf, firstCycleOf, formatGameTime, type Mission } from './mission'
import { orderPhotos, photoViews } from './photos'
import { markHolds } from './leadTarget'
import type { Personnel, ServiceCounts } from './personnel'
import type { CampaignProfile } from './profiles'
import { lineKey, missionIsKnown, missionSheet, STANDING_SHEET, stringKey, tocNotes, tocSheets, type MapLink, type MapReply, type MapString, type PinnedNote, type Stroke, type TocMapInfo, type TocNote, type TocOperation, type TocSheet } from './tocMap'
import { blurGrids, itemGrid, playersGrid, reportIsOwn, squaredReport } from './squares'
import { BELIEF_STATUS_LABELS, nameOf, type FieldValue, type WorldState } from './world'

// A team's board (docs/PLAYER_ACCESS_PROPOSAL.md section 4, docs/OPEN_BOARDS_PROPOSAL.md section 5): what players may
// read of one team's part of the campaign, as one document, built when the Game Master publishes. It is put on a
// public web site in the clear, beside every other team's (every member of every team reads every board), so it is
// held to the rule for Campaign and Team Room screens word for word: no enemy entity, enemy belief, mission
// placement, results row, guidance, concept, director's note, proposal or enemy turn. A test checks this, keep it
// true.
//
// It is built only from the views that are already player-safe (tocNotes, the after action report, the unit
// journal, the briefing records, the debrief questions), and every part is an allow-list of fields: nothing is
// copied by spreading a record, so a field added to a record later does not reach a board by itself.
//
// A team's board holds its own missions (their tasks, area, order, overlay, after action report and debrief) and the
// leads or taskings addressed to it; a mission with no team is on every team's board. What belongs to the whole unit
// is on every board: intel reports, the S-2's spot reports, friendly bases, the unit journal, the notes and strings
// pinned to the wall and the standing overlay.

export const BOARD_FORMAT = 1

export interface BoardSources {
  campaign: CampaignSummary
  profile: CampaignProfile
  guidance: BriefingGuidance
  state: WorldState
  reports: IntelReport[]
  items: MissionItem[]
  // Every mission as its newest day, with the after action report once the team is back (MissionService.operations).
  operations: TocOperation[]
  maps: TocMapInfo[]
  pins: PinnedNote[]
  strokes: Stroke[]
  strings: MapString[]
  // The Operations Map's replies and links, the campaign's first day and the days the game master archived.
  replies?: MapReply[]
  links?: MapLink[]
  dayOne?: string
  archivedDays?: number[]
  story: StoryEntry[]
  // Each team's patch from the roster (docs/ROSTER_PROPOSAL.md), by the campaign's team id.
  patches?: Record<number, string>
  // The intelligence photo of a character face, as a data URL (src/main/portraits.ts); none when not given.
  portraits?: (face: string) => string | undefined
  // The players' pages and The Wall (docs/PLAYER_PAGES_PROPOSAL.md), from the roster; none when not given.
  personnel?: Personnel
  // The campaign objective in the players' words (objective.ts: playerObjective), while the campaign works toward one.
  objective?: string
  // The man each lead about a campaign character is about, by item id (MissionService.leadPeople).
  leadPeople?: Record<number, LeadPerson>
}

export interface BoardStamp {
  // Counts up with each Publish, so a page can tell a newer board from the one it remembers.
  version: number
  // Real time, ISO. Every board shows it, so a board never looks live.
  publishedAt: string
  // Where the page sends what players report (the Cloudflare Worker), once the Game Master has set one up.
  inbox?: string
  // The campaign's key on the site (never its file name), which a player's report names.
  site?: string
}

export interface BoardPerson {
  rank: string
  name: string
  role: string
  status: string
}

export interface BoardItem {
  id: number
  kind: MissionItem['kind']
  type: string
  // What it is about, in the team's words (recipes.ts kindWords): "an enemy party moving on foot along a trail".
  about?: string
  target: string
  map?: string
  grid?: string
  summary: string
  status: string
  active: boolean
  issuedCycle: number
  expiresCycle?: number
  response?: string
  // The reports it rests on, one line each: grade, age and subject (intelLines). Every report is on every board.
  intel?: string[]
  // A call-out: an emergency that replaces the team's planned mission.
  callOut?: true
  // The man a lead about a campaign character is about: his name, role and file photo (leadMan.ts). Never his face.
  who?: { name: string; role: string; caption: string; image?: string }
}

export interface BoardReport {
  id: number
  source: string
  grade: string
  subject: string
  body: string
  cycle: number
  map?: string
  grid?: string
}

export interface BoardSpotReport {
  id: number
  belief: string
  status: string
  old: boolean
  grade?: string
  source?: string
  map?: string
  grid?: string
}

export interface BoardOrder {
  // The mission it is for, by its first cycle.
  mission: number
  title: string
  sections: { heading: string; body: string }[]
  writtenAt: string
  // The file photo of each man the team is sent for (photos.ts): name, role, caption and the image, never the face.
  photos?: { name: string; role: string; caption: string; image: string }[]
  // The FRAGOs sent to the team in the field since, newest first: each its day, title and paragraphs only.
  fragos?: { day: number; title: string; sections: { heading: string; body: string }[] }[]
}

export interface BoardAfterAction {
  mission: number
  title: string
  days: number
  party: { name: string; status: string }[]
  // Pilots and boat crews who flew or ran support for the mission.
  support: { name: string; status: string; role: string }[]
  report: AfterActionReport
}

export interface BoardJournal {
  background?: { title: string; text: string }
  // `ending`: the final chapter of a campaign that ended, not a mission's entry.
  entries: { cycle: number; title: string; text: string; gameTime: string; ending?: true }[]
}

export interface BoardDebrief {
  mission: number
  title: string
  questions: DebriefQuestion[]
  // The words for what a team can say it destroyed, and how: the same lists as the debrief on Home's Debrief.
  things: { id: string; label: string }[]
  hows: { id: string; label: string }[]
}

// A player's page on a board (docs/PLAYER_PAGES_PROPOSAL.md). Every board has everyone's: who they are, their roles
// and page notes, their record in counts and the missions they went on by name.
export interface BoardPersonPage {
  person: number
  name: string
  rank: string
  team: string
  position: string
  status: string
  picture?: string
  roles: string[]
  notes?: string
  here: ServiceCounts
  career: ServiceCounts & { campaigns: number }
  missions?: { title: string; days: number; as: 'team' | 'support' }[]
}

// The pictures are on the pages already, so a board's Wall carries none.
export interface BoardWallEntry {
  name: string
  team: string
  killed: number
  picture?: string
}

export interface TeamBoard {
  format: typeof BOARD_FORMAT
  version: number
  publishedAt: string
  campaign: { name: string; profile: string }
  // The campaign has ended: the page says so and shows nothing to send with.
  ended?: true
  // What the whole campaign works toward, as higher gives it to the unit (docs/CAMPAIGN_CHAIN_PROPOSAL.md). Words only.
  objective?: string
  // The team's patch (a PNG data URL).
  team: { id: number; name: string; patch?: string }
  // The team's own clock: its mission's game time when it has one, otherwise the campaign's. gameTimeText is it in
  // words, so the players' page needs none of the app's code to show it.
  gameTime: string
  gameTimeText: string
  roster: BoardPerson[]
  items: BoardItem[]
  reports: BoardReport[]
  spotReports: BoardSpotReport[]
  order?: BoardOrder
  // The Operations Map. `replies` and `links` are those about marks on this board; `dayOne` is Day 1 of the Map Log and
  // `archivedDays` the days the game master archived. A board from before has none of the four.
  map: { maps: TocMapInfo[]; notes: TocNote[]; sheets: TocSheet[]; strokes: Stroke[]; strings: MapString[]; replies?: MapReply[]; links?: MapLink[]; dayOne?: string; archivedDays?: number[] }
  afterAction?: BoardAfterAction
  journal: BoardJournal
  debrief?: BoardDebrief
  // Where to send a spot report, and the campaign's key on the site, which a report names.
  inbox?: string
  site?: string
  // The players' pages and The Wall, when the roster gave them.
  personnel?: BoardPersonPage[]
  wall?: BoardWallEntry[]
}

const counts = (c: ServiceCounts): ServiceCounts => ({ missions: c.missions, days: c.days, ronNights: c.ronNights, support: c.support, wounded: c.wounded, killed: c.killed, missing: c.missing })

// Everyone's page: an allow-list of fields, with the missions each went on by name.
function personnelFor(sources: BoardSources): Pick<TeamBoard, 'personnel' | 'wall'> {
  const given = sources.personnel
  if (!given) return {}
  return {
    personnel: given.pages.flatMap((page) => {
      const record = sources.state.person.find((p) => p.id === page.person)
      if (!record) return []
      const missions = page.here.missions.map((m) => ({ title: m.title, days: m.days, as: m.as }))
      return [
        {
          person: page.person,
          name: nameOf('person', record.values),
          rank: text(record.values.rank),
          team: page.here.team,
          position: page.here.position,
          status: page.here.status,
          ...optional('picture', page.member?.picture),
          roles: [...(page.member?.roles ?? [])],
          ...optional('notes', page.member?.pageNotes),
          here: counts(page.here.counts),
          career: { ...counts(page.career.counts), campaigns: page.career.campaigns },
          ...(missions.length > 0 ? { missions } : {})
        }
      ]
    }),
    wall: given.wall.map((w) => ({ name: w.name, team: w.team, killed: w.killed }))
  }
}

// The order's photos, each an allow-list of fields with its image; none without images.
const photosOf = (mission: Mission, sources: Pick<BoardSources, 'portraits' | 'profile' | 'items'>): Pick<BoardOrder, 'photos'> => {
  const portraits = sources.portraits
  const holds = (i: Mission['instructions'][number]) => markHolds(sources.profile.id, mission, i, sources.items) !== undefined
  const photos = portraits ? photoViews(orderPhotos(mission, holds), portraits).map((p) => ({ name: p.name, role: p.role, caption: p.caption, image: p.image })) : []
  return photos.length > 0 ? { photos } : {}
}

const text = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value))
const optional = <K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> => (value ? ({ [key]: value } as Record<K, string>) : {})

// A mission is over once its last day closed with the team back at base.
const isOver = (mission: Mission): boolean => mission.status === 'closed' && !mission.ron

// The team's own missions, and every mission with no team (it is nobody's yet, and every board is open to all).
export function missionsOfTeam(operations: TocOperation[], team: number, _state: WorldState): TocOperation[] {
  return operations.filter(({ mission }) => mission.team === team || mission.team === undefined)
}

const missionTitle = (mission: Mission): string => mission.brief?.title || mission.title || `Mission, cycle ${firstCycleOf(mission)}`

// Only these fields of the man a lead is about reach a board.
const whoOf = (p: LeadPerson | undefined): Pick<BoardItem, 'who'> =>
  p ? { who: { name: p.name, role: p.role, caption: p.caption, ...(p.image ? { image: p.image } : {}) } } : {}

export function teamBoard(sources: BoardSources, team: number, stamp: BoardStamp): TeamBoard | undefined {
  const { campaign, profile, guidance, state } = sources
  const record = state.team.find((t) => t.id === team)
  if (!record) return undefined

  const operations = missionsOfTeam(sources.operations, team, state)
  // The mission in hand: the team's newest one that is not over. Its order and clock are on the board only once it
  // has been made known to the team.
  const current = operations
    .filter(({ mission }) => !isOver(mission))
    .map(({ mission }) => mission)
    .sort((a, b) => firstCycleOf(a) - firstCycleOf(b))
    .at(-1)
  const inHand = current && missionIsKnown(current) ? current : undefined
  // Leads are judged at the first cycle of the mission in hand (MissionService.leadCycle), else the campaign's.
  const leadCycle = current ? firstCycleOf(current) : campaign.cycle
  const items = sources.items.filter((item) => forTeam(item, team) && followOnHeard(item, operations.map((o) => o.mission)))

  const person = (id: number) => state.person.find((p) => p.id === id)
  const personName = (values: Record<string, FieldValue>) => [text(values.rank), nameOf('person', values)].filter(Boolean).join(' ')

  // The map: tocNotes over the team's own missions and leads only.
  const { notes } = tocNotes({ campaign, profile, guidance, state, reports: sources.reports, items, operations, pins: sources.pins, leadCycle })
  const { sheets } = tocSheets({ operations, state })
  const sheetIds = new Set(sheets.map((s) => s.id))
  const ownSheets = new Set([STANDING_SHEET, ...operations.map(({ mission }) => missionSheet(firstCycleOf(mission)))])
  const boardStrokes = sources.strokes.filter((s) => ownSheets.has(s.sheet) && sheetIds.has(s.sheet))
  // The marks this board shows, by key: a reply or link about anything else is another team's.
  const onBoard = new Set([...notes.map((n) => n.key), ...boardStrokes.map((s) => lineKey(s.id)), ...sources.strings.map((s) => stringKey(s.id))])

  // The newest mission the team came back from, by when it was closed (cycles are not in order across teams).
  const last = operations
    .filter(({ mission, report }) => isOver(mission) && report !== undefined)
    .sort((a, b) => (a.mission.closedAt ?? '').localeCompare(b.mission.closedAt ?? ''))
    .at(-1)

  // The debrief is open while the team's mission is out or its results are in.
  const toDebrief = operations.map(({ mission }) => mission).find((m) => m.status === 'issued' || m.status === 'results')

  const journal = journalOf(sources.story)

  return {
    format: BOARD_FORMAT,
    version: stamp.version,
    publishedAt: stamp.publishedAt,
    campaign: { name: campaign.name, profile: profile.label },
    ...(campaign.ended ? { ended: true as const } : {}),
    ...optional('objective', sources.objective ? blurGrids(sources.objective) : undefined),
    team: { id: team, name: nameOf('team', record.values), ...(sources.patches?.[team] ? { patch: sources.patches[team] } : {}) },
    gameTime: inHand?.time ?? campaign.gameTime,
    gameTimeText: formatGameTime(inHand?.time ?? campaign.gameTime),
    roster: state.person
      .filter((p) => p.values.team === team)
      .map((p) => ({ rank: text(p.values.rank), name: nameOf('person', p.values), role: text(p.values.role), status: text(p.values.status) })),
    items: items.map((item) => ({
      id: item.id,
      kind: item.kind,
      type: choiceLabel(guidance.missionTypes, item.missionType),
      ...optional('about', kindWords(item.targetKind) || undefined),
      // Given to its 1 km square only: finding the place is the team's work (squares.ts).
      target: blurGrids(item.target),
      ...optional('map', item.map),
      ...optional('grid', itemGrid(item, guidance) || undefined),
      summary: blurGrids(item.summary),
      status: statusLabel(item, leadCycle),
      active: isActive(item, leadCycle),
      issuedCycle: item.cycle,
      ...(item.expiresCycle !== undefined ? { expiresCycle: item.expiresCycle } : {}),
      ...optional('response', item.response ? blurGrids(item.response) : undefined),
      ...(item.callOut ? { callOut: true as const } : {}),
      ...whoOf(sources.leadPeople?.[item.id]),
      ...(intelLines(item, sources.reports, { gameTime: inHand?.time ?? campaign.gameTime, cycle: leadCycle }).length > 0 ? { intel: intelLines(item, sources.reports, { gameTime: inHand?.time ?? campaign.gameTime, cycle: leadCycle }).map(blurGrids) } : {})
    })),
    // A report gives its 1 km square, save a sensor reading or an enabler's report, the unit's own (squares.ts).
    reports: sources.reports.map((r) => {
      const own = reportIsOwn(r.source, guidance.enablers)
      return {
        id: r.id,
        source: choiceLabel(guidance.intelSources, r.source),
        grade: grade(r),
        subject: own ? r.subject : blurGrids(r.subject),
        body: own ? r.body : blurGrids(r.body),
        cycle: r.cycle,
        ...optional('map', r.map),
        ...optional('grid', own ? r.grid : playersGrid(r.grid) || undefined)
      }
    }),
    // The S-2's own picture. Only the players' side's beliefs; what a belief is about is not named here.
    spotReports: state.knowledge
      .filter((k) => k.values.side === 'blufor')
      .map((k) => {
        const status = text(k.values.status)
        const graded = k.values.reliability && k.values.credibility ? `${text(k.values.reliability)}-${text(k.values.credibility)}` : undefined
        return {
          id: k.id,
          belief: text(k.values.belief),
          status: BELIEF_STATUS_LABELS[status] ?? status,
          old: status === 'superseded',
          ...optional('grade', graded),
          ...optional('source', text(k.values.source) || undefined),
          ...optional('map', text(k.values.map) || undefined),
          ...optional('grid', text(k.values.grid) || undefined)
        }
      }),
    // The order: its title and paragraphs only. The director's notes are the game master's.
    ...(inHand?.brief ? { order: { mission: firstCycleOf(inHand), title: inHand.brief.title, sections: inHand.brief.sections.map((s) => ({ heading: s.heading, body: s.body })), writtenAt: inHand.brief.writtenAt, ...photosOf(inHand, sources), ...(inHand.fragos?.some((f) => sources.items.find((m) => m.id === f.item)?.status !== 'cancelled') ? { fragos: [...inHand.fragos].filter((f) => sources.items.find((m) => m.id === f.item)?.status !== 'cancelled').reverse().map((f) => ({ day: f.day, title: f.brief.title, sections: f.brief.sections.map((s) => ({ heading: s.heading, body: s.body })) })) } : {}) } } : {}),
    map: {
      maps: sources.maps.map((m) => ({ worldName: m.worldName, label: m.label, worldSize: m.worldSize })),
      notes,
      sheets,
      strokes: boardStrokes,
      strings: sources.strings,
      replies: (sources.replies ?? []).filter((r) => onBoard.has(r.target)),
      links: (sources.links ?? []).filter((l) => onBoard.has(l.a) && onBoard.has(l.b)),
      ...(sources.dayOne ? { dayOne: sources.dayOne } : {}),
      archivedDays: sources.archivedDays ?? []
    },
    ...(last?.report
      ? {
          afterAction: {
            mission: firstCycleOf(last.mission),
            title: missionTitle(last.mission),
            days: dayOf(last.mission),
            party: (last.mission.party ?? []).flatMap((id) => {
              const p = person(id)
              return p ? [{ name: personName(p.values), status: text(p.values.status) }] : []
            }),
            support: (last.mission.support ?? []).flatMap((id) => {
              const p = person(id)
              return p ? [{ name: personName(p.values), status: text(p.values.status), role: text(p.values.role) }] : []
            }),
            report: squaredReport(last.report)
          }
        }
      : {}),
    journal: {
      ...(journal.background ? { background: { title: journal.background.title, text: journal.background.text } } : {}),
      entries: journal.entries.map((e) => ({ cycle: e.cycle, title: e.title, text: e.text, gameTime: e.gameTime, ...(e.kind === 'ending' ? { ending: true as const } : {}) }))
    },
    ...(stamp.inbox ? { inbox: stamp.inbox } : {}),
    ...(stamp.site ? { site: stamp.site } : {}),
    ...personnelFor(sources),
    ...(toDebrief ? { debrief: { mission: firstCycleOf(toDebrief), title: missionTitle(toDebrief), questions: questionsFor(campaign.profileId, missionTypesBuiltTo(toDebrief, sources.items)).filter((q) => !q.gameMasterOnly), things: DESTROYED_THINGS, hows: Object.entries(HOW_WORDS).map(([id, label]) => ({ id, label })) } } : {})
  }
}

// A board for every active team.
export function teamBoards(sources: BoardSources, stamp: BoardStamp): TeamBoard[] {
  return sources.state.team.filter((t) => t.values.status === 'active').flatMap((t) => teamBoard(sources, t.id, stamp) ?? [])
}
