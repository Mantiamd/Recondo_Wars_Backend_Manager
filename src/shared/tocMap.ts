import type { AfterActionReport } from './afterAction'
import { followOnHeard, grade, isActive, isStale, statusLabel, type IntelReport, type MissionItem } from './briefing'
import type { CampaignSummary } from './campaign'
import { choiceLabel, type BriefingGuidance } from './guidance'
import { bearing, distance, gridOf, type Point } from './mapSearch'
import { cleanElement, cleanSymbol, isMarkRef, symbolLabel, type MarkElement, type MarkSymbol } from './mapMark'
import { mapLabel } from './maps'
import { reachOf } from './mapSets'
import { dayOf, firstCycleOf, formatGameTime, operatingArea, type Mission } from './mission'
import type { CampaignProfile } from './profiles'
import { normalizeGrid } from './rw2/contract'
import { BELIEF_STATUS_LABELS, find, nameOf, type WorldState } from './world'
import { blockOf, blurGrids, isMortarHunt, reportIsOwn, squareBox, squareOf } from './squares'
import { playerTask } from './tasks'

// The Tactical Operations Map: the map on the wall of the TOC. The topographic sheet is the base; every grid the
// team has been given is a paper note pinned at that grid; anyone may pin a note of their own and draw on the
// acetate with a grease pencil.
//
// It is a Team Room screen, so it shows the players' own picture and nothing else (decision B19). The notes the
// app pins are built here from the same records the mission order is allowed to draw on: the tasks the team is
// sent to do, the leads or taskings from the briefing officer, intel reports, the team's own spot reports and
// friendly bases. Enemy entities,
// the enemy's beliefs and a mission's enemy placements are never read into a note; a test checks this, keep it
// true. What a person pins or draws is kept in the campaign file and is not given to any AI job.


// --- What is on the map --------------------------------------------------------------------------------------------

// Where a note came from. The app's own notes are two papers only (the user, 13 December 2026): yellow for orders
// (tasks, the area of operations, leads and taskings, friendly bases and the TOC's own notes) and pink for intel
// (intel reports and spot reports). No player may choose either, so what the app pinned is known at a glance.
export const NOTE_SOURCES = [
  { id: 'task', label: 'Mission tasks', paper: 'yellow' },
  { id: 'tasking', label: 'Leads and taskings', paper: 'yellow' },
  { id: 'intel', label: 'Intel reports', paper: 'pink' },
  { id: 'spot', label: 'Spot reports', paper: 'pink' },
  { id: 'friendly', label: 'Friendly bases and assets', paper: 'yellow' },
  { id: 'toc', label: 'From the TOC', paper: 'yellow' },
  { id: 'pinned', label: 'Our own notes', paper: 'lilac' }
] as const
export type NoteSource = (typeof NOTE_SOURCES)[number]['id']

export const PAPERS = ['yellow', 'orange', 'blue', 'tan', 'green', 'white', 'pink', 'lilac'] as const
export type Paper = (typeof PAPERS)[number]
// The papers a person may choose for a note of their own. Yellow and pink belong to the notes the app pins.
export const OWN_PAPERS: readonly Paper[] = ['lilac', 'white', 'blue', 'green', 'orange', 'tan']
// A player's note on a paper that is not theirs to choose (one pinned before, or sent from a page left open) is lilac.
export const ownPaper = (paper: unknown): Paper => (OWN_PAPERS.includes(paper as Paper) ? (paper as Paper) : OWN_PAPERS[0]!)

export interface TocNote {
  // Unique on the map and the same from one reading to the next: "task:12:destroy_1", "report:5", "pin:3".
  key: string
  source: NoteSource
  map: string
  grid: string
  pos: Point
  paper: Paper
  // The few words written on the note itself.
  title: string
  // A rubber stamp across the note: "DONE", "NOT DONE", "STALE".
  stamp?: string
  // Finished business: a closed mission's tasks, a closed tasking, a superseded note. Shown only when asked for.
  old: boolean
  // The breakdown shown when the note is opened.
  who: string
  what: string
  when: string
  where: string
  // The full text behind the note: the report, the summary, what a person wrote.
  text?: string
  // Further facts, one a line.
  facts: { label: string; value: string }[]
  // The screen that holds the whole record, for a "read it there" link.
  screen?: string
  // For a note a person pinned: the stored note, so it can be changed or taken down.
  pin?: PinnedNote
  // A box the note stands for, in map metres (south-west and north-east corners): a mission's area of operations.
  area?: { sw: Point; ne: Point }
  // The 1 km square the players are given the place to (squares.ts): the note is pinned at its south-west corner and
  // the square is drawn. Its grid is then the square's 4 digits, or for a mortar hunt's 2 x 2 block "0317-0418".
  square?: { sw: Point; ne: Point }
  // Drawn as a military map symbol at its point rather than a paper note (a pinned note's `symbol`).
  symbol?: MarkSymbol
  // The game time it is dated by, which gives its campaign day: when it was pinned, the report's own clock, the
  // mission's. Leads, spot reports and bases have none.
  gameTime?: string
  // A pinned note's element (Ground, Air, Boat), as its sender chose on the team board.
  element?: MarkElement
}

// A note a person pinned. `by` says whether it was a player or the game master (in Dev mode); a game master's note
// reads as coming from the TOC and a player cannot change it.
export interface PinnedNote {
  id: number
  map: string
  pos: Point
  paper: Paper
  title: string
  body: string
  by: 'player' | 'gm'
  // Who wrote it, as they signed it. May be empty.
  author: string
  // The campaign's clock when it was pinned.
  gameTime: string
  createdAt: string
  updatedAt: string
  // Drawn as a military map symbol rather than a paper note (mapMark.ts MarkSymbol; schema step 19). The title is
  // then the label written beside it, the symbol's own words when nobody wrote one.
  symbol?: MarkSymbol
  // The element its sender is with, chosen on the team board (schema step 20). None for the TOC's or the app's.
  element?: MarkElement
}
export type NewPinnedNote = Pick<PinnedNote, 'map' | 'pos' | 'paper' | 'title' | 'body' | 'author' | 'symbol' | 'element'> & { asGm?: boolean }
export type PinnedNoteChange = Partial<Pick<PinnedNote, 'pos' | 'paper' | 'title' | 'body' | 'author' | 'symbol'>>

// A grease pencil line on the acetate, in map metres.
export const PENS = ['black', 'red', 'blue', 'green'] as const
export type Pen = (typeof PENS)[number]

// The acetate is in sheets: one that stays up, and one for each mission that comes down with it.
export const STANDING_SHEET = 'standing'
export const missionSheet = (firstCycle: number): string => `m${firstCycle}`

export interface Stroke {
  id: number
  map: string
  sheet: string
  pen: Pen
  points: Point[]
  // Who drew it: a player's roster name for a line sent from the team boards, the name the user signs notes with
  // in the app, or "The TOC". Empty for a line drawn before names were kept.
  author: string
  // Whether a player drew it or the game master (in Dev mode). Players may erase a player's line from the team board;
  // the game master's stays until the game master rubs it out.
  by: 'player' | 'gm'
  createdAt: string
  // The game time it was drawn at ("" for one drawn before it was kept), its element, and what its maker wrote of it
  // (schema step 20).
  gameTime: string
  element?: MarkElement
  detail: string
  // Only on the players' page: a line still live from the inbox (its message's key, and which of its lines).
  live?: { key: string; index: number }
}
// A line as it is sent to be drawn (the name is optional), and as it is kept once checked.
export type NewStroke = Pick<Stroke, 'map' | 'sheet' | 'pen' | 'points'> & { author?: string }
export type KeptStroke = Pick<Stroke, 'map' | 'sheet' | 'pen' | 'points' | 'author'>
// As stored: with who drew it, and when.
export type StoredStroke = KeptStroke & Pick<Stroke, 'by'> & Partial<Pick<Stroke, 'gameTime' | 'element'>>

// A string run from push pin to push pin to measure a distance or a route, in map metres. `points` are the pins.
export interface MapString {
  id: number
  map: string
  points: Point[]
  // Who ran it, and whether a player or the game master, as for a line.
  author: string
  by: 'player' | 'gm'
  createdAt: string
  // As for a line.
  gameTime: string
  element?: MarkElement
  detail: string
  // Only on the players' page: a string still live from the inbox.
  live?: { key: string; index: number }
}
export type NewMapString = Pick<MapString, 'map' | 'points'> & { author?: string }
export type KeptMapString = Pick<MapString, 'map' | 'points' | 'author'>
export type StoredMapString = KeptMapString & Pick<MapString, 'by'> & Partial<Pick<MapString, 'gameTime' | 'element'>>

// The key a line or string is known by on the map, as a note is by its own: what a reply or a link names.
export const lineKey = (id: number): string => `line:${id}`
export const stringKey = (id: number): string => `string:${id}`

// A reply under a mark on the map (the user, 13 December 2026), and a link tying two marks together. `target`, `a` and
// `b` are marks' keys (a note's key, lineKey, stringKey). Kept in the campaign file (schema step 20); never given to an
// AI job. A reply or link goes when its mark is taken down.
export interface MapReply {
  id: number
  target: string
  body: string
  author: string
  by: 'player' | 'gm'
  element?: MarkElement
  gameTime: string
  createdAt: string
  // Only on the players' page: a reply still live from the inbox.
  live?: { key: string }
}
export interface MapLink {
  id: number
  a: string
  b: string
  author: string
  by: 'player' | 'gm'
  createdAt: string
  live?: { key: string }
}

export interface TocSheet {
  id: string
  label: string
  // The sheet of a mission that is over.
  old: boolean
}

export interface TocMapInfo {
  worldName: string
  label: string
  // Metres along one edge of the terrain.
  worldSize: number
}

export interface TocMapView {
  maps: TocMapInfo[]
  notes: TocNote[]
  strokes: Stroke[]
  strings: MapString[]
  sheets: TocSheet[]
  // The sheet a new line goes on unless the user picks another: the working team's mission, or the standing one.
  workingSheet: string
  // Records that name a grid but no map, in a campaign with several maps: they cannot be pinned.
  unplaced: number
  replies: MapReply[]
  links: MapLink[]
  // The campaign's first day (a game time on it): Day 1 of the Map Log.
  dayOne: string
  // The campaign days the game master archived: their marks are shown only when asked for.
  archivedDays: number[]
}

export type TocMapResult = ({ ok: true } & TocMapView) | { ok: false; message: string }
export type TocStrokeResult = { ok: true; strokes: Stroke[] } | { ok: false; message: string }
export type TocStringResult = { ok: true; strings: MapString[] } | { ok: false; message: string }

export const LIMITS = { title: 60, body: 2000, author: 40, strokePoints: 1500, strokesAtOnce: 200, strokes: 4000, notes: 500, stringPins: 30, strings: 200, reply: 1000, replies: 3000, links: 1000 } as const

// --- The notes the app pins ----------------------------------------------------------------------------------------

// One mission as the map needs it: its newest day, and the after action report once the team is back at base.
export interface TocOperation {
  mission: Mission
  report?: AfterActionReport
}

export interface TocSources {
  campaign: CampaignSummary
  profile: CampaignProfile
  guidance: BriefingGuidance
  state: WorldState
  reports: IntelReport[]
  items: MissionItem[]
  // Every mission, each as its newest day. Days of one mission share their first cycle.
  operations: TocOperation[]
  pins: PinnedNote[]
  // The team the user is working as, if one is chosen.
  workingTeam?: number
  // The cycle leads are judged at (MissionService.leadCycle); the campaign's cycle when not given.
  leadCycle?: number
}

// An 8-digit grid names a 10 m square; its centre is the position.
const gridToPoint = (grid: string): Point | undefined => {
  const digits = normalizeGrid(grid)
  return digits ? [Number(digits.slice(0, 4)) * 10 + 5, Number(digits.slice(4)) * 10 + 5] : undefined
}
const spaced = (grid: string) => `${grid.slice(0, 4)} ${grid.slice(4)}`

// A mission is on the wall once the team has been told of it: its order is written, or it has gone out. A draft
// with no order is still the game master's work.
export const missionIsKnown = (mission: Mission): boolean => mission.status !== 'void' && (mission.status !== 'draft' || mission.brief !== undefined || dayOf(mission) > 1)

// A mission is over once its last day closed with the team back at base.
const missionIsOver = (mission: Mission): boolean => mission.status === 'closed' && !mission.ron

// Every mission as its newest day, from all the days kept.
export function operationsOf(missions: Mission[]): Mission[] {
  const newest = new Map<number, Mission>()
  for (const m of missions) {
    if (m.status === 'void') continue
    const first = firstCycleOf(m)
    const have = newest.get(first)
    if (!have || m.cycle > have.cycle) newest.set(first, m)
  }
  return [...newest.values()].sort((a, b) => firstCycleOf(a) - firstCycleOf(b))
}

export function tocNotes(input: TocSources): { notes: TocNote[]; unplaced: number } {
  const { campaign, profile, guidance, state } = input
  const notes: TocNote[] = []
  let unplaced = 0

  // A record's map in the campaign's own spelling. One that names no map is on the campaign's only map.
  const mapOf = (map: unknown): string | undefined => {
    if (typeof map === 'string' && map !== '') return campaign.maps.find((m) => m.toLowerCase() === map.toLowerCase())
    return campaign.maps.length === 1 ? campaign.maps[0] : undefined
  }
  const place = (map: unknown, grid: unknown): { map: string; grid: string; pos: Point; where: string } | undefined => {
    const pos = typeof grid === 'string' ? gridToPoint(grid) : undefined
    if (!pos) return undefined
    const found = mapOf(map)
    if (!found) {
      unplaced++
      return undefined
    }
    const digits = gridOf(pos)
    return { map: found, grid: digits, pos, where: `Grid ${spaced(digits)}, ${mapLabel(found)}` }
  }
  // The same place given to its 1 km square only (squares.ts): pinned at the square's south-west corner.
  type Placed = NonNullable<ReturnType<typeof place>> & { square?: { sw: Point; ne: Point } }
  const toSquare = (at: Placed): Placed => {
    const square = squareOf(at.grid)!
    const box = squareBox(square)
    return { map: at.map, grid: square, pos: box.sw, where: `Grid square ${square}, ${mapLabel(at.map)}`, square: box }
  }
  // A mortar hunt's 2 x 2 block (blockOf), pinned at its south-west corner.
  const toBlock = (at: Placed): Placed => {
    const block = blockOf(at.grid)!
    return { map: at.map, grid: block.text, pos: block.box.sw, where: `Grid squares ${block.sw} to ${block.ne}, ${mapLabel(at.map)}`, square: block.box }
  }
  const teamName = (id: number | undefined): string => {
    const team = id === undefined ? undefined : find(state, 'team', id)
    return team ? nameOf('team', team.values) : ''
  }
  const person = (id: number): string => {
    const p = find(state, 'person', id)
    return p ? [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ') : ''
  }

  // The tasks the team is sent to do. Only the instructions that are a task for the players are read; everything
  // else in a mission is the enemy or the world.
  for (const { mission, report } of input.operations) {
    if (!missionIsKnown(mission)) continue
    const over = missionIsOver(mission)
    const team = teamName(mission.team)
    const party = (mission.party ?? []).map(person).filter(Boolean)
    const title = mission.brief?.title || mission.title || `Mission, cycle ${firstCycleOf(mission)}`
    // The area of operations the order gives: the box of 1 km squares the mission is in. A mission whose task is
    // not at one grid (an ambush, a recon of an area) has nothing else on the map.
    const ao = operatingArea(mission)
    const aoMap = ao ? mapOf(mission.map) : undefined
    if (ao && aoMap) {
      const corner = (sq: string): Point => [Number(sq.slice(0, 2)) * 1000, Number(sq.slice(2)) * 1000]
      const sw = corner(ao.southWest)
      const ne = corner(ao.northEast)
      const pos: Point = [(sw[0] + ne[0]) / 2, (sw[1] + ne[1]) / 2]
      const grid = gridOf(pos)
      const type = mission.missionType ? choiceLabel(guidance.missionTypes, mission.missionType) : ''
      notes.push({
        key: `ao:${firstCycleOf(mission)}`,
        source: 'task',
        map: aoMap,
        grid,
        pos,
        area: { sw, ne },
        paper: 'yellow',
        ...(mission.time ? { gameTime: mission.time } : {}),
        title: `AO: ${title}`,
        old: over,
        who: team ? `${team}${party.length > 0 ? `: ${party.join(', ')}` : ''}` : 'Team not yet named',
        what: type ? `Area of operations, ${type.toLowerCase()}` : 'Area of operations',
        when: mission.time ? formatGameTime(mission.time) : over ? `Cycle ${firstCycleOf(mission)}` : 'Not yet gone out',
        where: `Squares ${ao.southWest} to ${String(Number(ao.northEast.slice(0, 2)) - 1).padStart(2, '0')}${String(Number(ao.northEast.slice(2)) - 1).padStart(2, '0')}, ${mapLabel(aoMap)}`,
        facts: [{ label: 'Order', value: title }],
        screen: over ? 'journal' : 'blufor'
      })
    } else if (ao) unplaced++
    for (const instruction of mission.instructions) {
      const task = playerTask(instruction)
      // A hunted target's own grid is the enemy's: the call-out is pinned at the area it is suspected in.
      if (!task || instruction.hunted) continue
      const exact = place(mission.map, instruction.grid)
      if (!exact) continue
      const outcome = report?.tasks.find((t) => t.name === instruction.label && t.task === task && (t.grid === exact.grid || t.grid === ''))
      // The team is given the square to search; once the game confirmed the task done, the team has been there.
      const at = outcome?.outcome === 'done' ? exact : toSquare(exact)
      notes.push({
        key: `task:${firstCycleOf(mission)}:${instruction.id}`,
        source: 'task',
        ...at,
        paper: 'yellow',
        ...(mission.time ? { gameTime: mission.time } : {}),
        title: instruction.label || task,
        stamp: outcome ? outcome.outcomeText.replace(/\s*\(.*$/, '').toUpperCase() : undefined,
        old: over,
        who: team ? `${team}${party.length > 0 ? `: ${party.join(', ')}` : ''}` : 'Team not yet named',
        what: instruction.label ? `${task}: ${instruction.label}` : task,
        when: mission.time ? `${formatGameTime(mission.time)}${dayOf(mission) > 1 ? ` (day ${dayOf(mission)} of the mission)` : ''}` : over ? `Cycle ${firstCycleOf(mission)}` : 'Not yet gone out',
        facts: [
          { label: 'Order', value: title },
          { label: 'Status', value: over ? 'Mission over, team back at base' : mission.status === 'draft' ? (dayOf(mission) > 1 ? `In the field, day ${dayOf(mission)} being readied` : 'Order issued, team at base') : `Team out, day ${dayOf(mission)}` },
          ...(outcome ? [{ label: 'Result', value: outcome.outcomeText }, ...outcome.details.map((d) => ({ label: 'Confirmed', value: d }))] : [])
        ],
        screen: over ? 'journal' : 'blufor'
      })
    }
  }

  // Leads or taskings from the briefing officer, judged at the lead cycle (see isStale in briefing.ts).
  const leadCycle = input.leadCycle ?? campaign.cycle
  for (const item of input.items.filter((i) => followOnHeard(i, input.operations.map((o) => o.mission)))) {
    const exact = place(item.map, item.grid)
    if (!exact) continue
    const at = isMortarHunt(item, guidance) ? toBlock(exact) : toSquare(exact)
    const type = choiceLabel(guidance.missionTypes, item.missionType)
    const stale = isStale(item, leadCycle)
    const team = teamName(item.team)
    notes.push({
      key: `item:${item.id}`,
      source: 'tasking',
      ...at,
      paper: 'yellow',
      title: blurGrids(item.target),
      stamp: stale ? 'STALE' : item.status === 'complete' ? 'COMPLETE' : item.status === 'cancelled' ? statusLabel(item, leadCycle).toUpperCase() : undefined,
      old: !isActive(item, leadCycle),
      who: `${profile.briefer.fullTitle}${team ? `, for ${team}` : ''}`,
      what: `${type}: ${blurGrids(item.target)}`,
      when: `Issued cycle ${item.cycle}${item.expiresCycle !== undefined ? `, good until cycle ${item.expiresCycle}` : ''}`,
      text: blurGrids(item.summary),
      facts: [{ label: 'Status', value: statusLabel(item, leadCycle) }, ...(item.response ? [{ label: 'Response', value: blurGrids(item.response) }] : [])],
      screen: 'blufor-briefer'
    })
  }

  // Every intel report that names a grid.
  for (const report of input.reports) {
    const exact = place(report.map, report.grid)
    if (!exact) continue
    // A sensor reading or an enabler's report is the unit's own and stays exact; any other report gives its square.
    const own = reportIsOwn(report.source, guidance.enablers)
    const at = own ? exact : toSquare(exact)
    const words = (t: string) => (own ? t : blurGrids(t))
    notes.push({
      key: `report:${report.id}`,
      source: 'intel',
      ...at,
      paper: 'pink',
      ...(report.gameTime ? { gameTime: report.gameTime } : {}),
      title: words(report.subject),
      old: false,
      who: `${choiceLabel(guidance.intelSources, report.source)}, graded ${grade(report)}`,
      what: words(report.subject),
      when: `Reported cycle ${report.cycle}`,
      text: words(report.body),
      facts: [{ label: 'Age', value: campaign.cycle - report.cycle <= 0 ? 'This cycle' : `${campaign.cycle - report.cycle} ${campaign.cycle - report.cycle === 1 ? 'cycle' : 'cycles'} old` }],
      screen: 'intel-briefer'
    })
  }

  // What S-2 holds that names a grid: the team's own spot reports and what missions showed. Only the players'
  // own beliefs; what the enemy believes is the game master's.
  for (const belief of state.knowledge) {
    if (belief.values.side !== 'blufor') continue
    const at = place(belief.values.map, belief.values.grid)
    if (!at) continue
    const words = String(belief.values.belief ?? '')
    const status = String(belief.values.status ?? '')
    const about = find(state, 'entity', belief.values.subject)
    const graded = belief.values.reliability && belief.values.credibility ? `${String(belief.values.reliability)}-${String(belief.values.credibility)}` : ''
    notes.push({
      key: `belief:${belief.id}`,
      source: 'spot',
      ...at,
      paper: 'pink',
      title: words.length > 60 ? `${words.slice(0, 59)}…` : words,
      stamp: status === 'superseded' ? 'SUPERSEDED' : undefined,
      old: status === 'superseded',
      who: typeof belief.values.source === 'string' && belief.values.source !== '' ? belief.values.source : `${profile.terms.intelOffice}, source not recorded`,
      what: BELIEF_STATUS_LABELS[status] ? `${BELIEF_STATUS_LABELS[status]} enemy activity` : 'Enemy activity',
      when: status === 'superseded' ? 'No longer held' : `Held by ${profile.terms.intelOffice} now`,
      text: words,
      facts: [
        { label: 'Held as', value: BELIEF_STATUS_LABELS[status] ?? status },
        ...(graded ? [{ label: 'Grade', value: graded }] : []),
        // Only something of your own side is named: an enemy entity's name is the game master's to give.
        ...(about && about.values.side === 'blufor' ? [{ label: 'About', value: nameOf('entity', about.values) }] : [])
      ],
      screen: 'intel'
    })
  }

  // Friendly bases and assets. Only the players' own side: the enemy's entities are the game master's.
  for (const entity of state.entity) {
    if (entity.values.side !== 'blufor') continue
    const at = place(entity.values.map, entity.values.grid)
    if (!at) continue
    const gone = entity.values.status === 'destroyed' || entity.values.status === 'withdrawn'
    notes.push({
      key: `entity:${entity.id}`,
      source: 'friendly',
      ...at,
      paper: 'yellow',
      title: nameOf('entity', entity.values),
      stamp: gone ? String(entity.values.status).toUpperCase() : undefined,
      old: gone,
      who: profile.terms.force,
      what: `${nameOf('entity', entity.values)} (${String(entity.values.kind)})`,
      when: gone ? 'No longer in place' : 'In place now',
      text: typeof entity.values.description === 'string' && entity.values.description !== '' ? entity.values.description : undefined,
      facts: [{ label: 'Status', value: String(entity.values.status) }],
      screen: 'forces'
    })
  }

  // What people pinned themselves.
  for (const pin of input.pins) {
    const map = mapOf(pin.map)
    if (!map) continue
    const digits = gridOf(pin.pos)
    const gm = pin.by === 'gm'
    notes.push({
      key: `pin:${pin.id}`,
      source: gm ? 'toc' : 'pinned',
      map,
      grid: digits,
      pos: pin.pos,
      paper: gm ? 'yellow' : ownPaper(pin.paper),
      title: pin.title,
      old: false,
      who: pin.author || (gm ? 'The TOC' : 'Not signed'),
      what: pin.title,
      when: `Pinned ${formatGameTime(pin.gameTime)}`,
      where: `Grid ${spaced(digits)}, ${mapLabel(map)}`,
      text: pin.body || undefined,
      facts: [],
      pin,
      ...(pin.gameTime ? { gameTime: pin.gameTime } : {}),
      ...(pin.element ? { element: pin.element } : {}),
      ...(pin.symbol ? { symbol: pin.symbol } : {})
    })
  }

  return { notes, unplaced }
}

// The acetate sheets: the standing one, and one for each mission the team has been told of.
export function tocSheets(input: Pick<TocSources, 'operations' | 'state' | 'workingTeam'>): { sheets: TocSheet[]; workingSheet: string } {
  const sheets: TocSheet[] = [{ id: STANDING_SHEET, label: 'Standing overlay', old: false }]
  let workingSheet = STANDING_SHEET
  for (const { mission } of input.operations) {
    if (!missionIsKnown(mission)) continue
    const team = mission.team === undefined ? undefined : find(input.state, 'team', mission.team)
    const name = mission.brief?.title || mission.title || `Mission, cycle ${firstCycleOf(mission)}`
    const old = missionIsOver(mission)
    const id = missionSheet(firstCycleOf(mission))
    sheets.push({ id, label: `${team ? `${nameOf('team', team.values)}: ` : ''}${name.length > 48 ? `${name.slice(0, 47)}…` : name}`, old })
    if (!old && (input.workingTeam === undefined || mission.team === undefined || mission.team === input.workingTeam)) workingSheet = id
  }
  return { sheets, workingSheet }
}

// --- Checks before anything is stored ------------------------------------------------------------------------------

type Checked<T> = { value: T } | { problem: string }

const isPoint = (value: unknown, worldSize: number): value is Point =>
  Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= worldSize)

// A point a line or string kept on this map may run to: inside the map, or for a map of a set anywhere in the set,
// since a line drawn across an edge on the stitched map is kept on the map it starts on (mapSets.ts reachOf).
const isReach = (value: unknown, map: TocMapInfo): value is Point => {
  const r = reachOf(map.worldName, map.worldSize)
  return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number' && Number.isFinite(v)) && value[0] >= r.minX && value[0] <= r.maxX && value[1] >= r.minY && value[1] <= r.maxY
}

function words(value: unknown, label: string, max: number, required: boolean): Checked<string> {
  if (value === undefined || value === null) value = ''
  if (typeof value !== 'string') return { problem: `${label} must be text.` }
  const s = value.trim()
  if (s === '' && required) return { problem: `Write something on the note first.` }
  if (s.length > max) return { problem: `${label} is too long (${max} characters at most).` }
  return { value: s }
}

// A map of the campaign, in the campaign's spelling, with its size.
const mapIn = (maps: TocMapInfo[], map: unknown): TocMapInfo | undefined => (typeof map === 'string' ? maps.find((m) => m.worldName.toLowerCase() === map.toLowerCase()) : undefined)

export function cleanNewNote(value: unknown, maps: TocMapInfo[]): Checked<Omit<NewPinnedNote, 'asGm'> & { asGm: boolean }> {
  if (typeof value !== 'object' || value === null) return { problem: 'No note was given.' }
  const input = value as Record<string, unknown>
  const map = mapIn(maps, input.map)
  if (!map) return { problem: 'The note must be on one of the campaign maps.' }
  if (!isPoint(input.pos, map.worldSize)) return { problem: 'The note must be pinned inside the map.' }
  const symbol = input.symbol === undefined || input.symbol === null ? undefined : cleanSymbol(input.symbol)
  if (input.symbol !== undefined && input.symbol !== null && !symbol) return { problem: 'Choose one of the map symbols.' }
  // A symbol needs no words of its own: it says what it is.
  const title = words(symbol && (typeof input.title !== 'string' || input.title.trim() === '') ? symbolLabel(symbol) : input.title, 'The note', LIMITS.title, true)
  if ('problem' in title) return title
  const body = words(input.body, 'The detail', LIMITS.body, false)
  if ('problem' in body) return body
  const author = words(input.author, 'The name', LIMITS.author, false)
  if ('problem' in author) return author
  const element = cleanElement(input.element)
  return { value: { map: map.worldName, pos: [Math.round(input.pos[0]), Math.round(input.pos[1])], paper: ownPaper(input.paper), title: title.value, body: body.value, author: author.value, ...(symbol ? { symbol } : {}), ...(element ? { element } : {}), asGm: input.asGm === true } }
}

export function cleanNoteChange(value: unknown, note: PinnedNote, maps: TocMapInfo[]): Checked<PinnedNoteChange> {
  if (typeof value !== 'object' || value === null) return { problem: 'No change was given.' }
  const input = value as Record<string, unknown>
  const change: PinnedNoteChange = {}
  if (input.pos !== undefined) {
    const map = mapIn(maps, note.map)
    if (!map || !isPoint(input.pos, map.worldSize)) return { problem: 'The note must be pinned inside the map.' }
    change.pos = [Math.round(input.pos[0]), Math.round(input.pos[1])]
  }
  if (input.symbol !== undefined) {
    if (!note.symbol) return { problem: 'A note cannot be made a symbol.' }
    const symbol = cleanSymbol(input.symbol)
    if (!symbol) return { problem: 'Choose one of the map symbols.' }
    change.symbol = symbol
  }
  if (input.title !== undefined) {
    const symbol = change.symbol ?? note.symbol
    const title = words(symbol && typeof input.title === 'string' && input.title.trim() === '' ? symbolLabel(symbol) : input.title, 'The note', LIMITS.title, true)
    if ('problem' in title) return title
    change.title = title.value
  }
  if (input.body !== undefined) {
    const body = words(input.body, 'The detail', LIMITS.body, false)
    if ('problem' in body) return body
    change.body = body.value
  }
  if (input.author !== undefined) {
    const author = words(input.author, 'The name', LIMITS.author, false)
    if ('problem' in author) return author
    change.author = author.value
  }
  if (input.paper !== undefined) change.paper = ownPaper(input.paper)
  return { value: change }
}

export function cleanStrokes(value: unknown, maps: TocMapInfo[], sheets: TocSheet[]): Checked<KeptStroke[]> {
  if (!Array.isArray(value) || value.length === 0 || value.length > LIMITS.strokesAtOnce) return { problem: 'No line was given.' }
  const strokes: KeptStroke[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return { problem: 'That line could not be read.' }
    const input = entry as Record<string, unknown>
    const map = mapIn(maps, input.map)
    if (!map) return { problem: 'The line must be on one of the campaign maps.' }
    if (!sheets.some((s) => s.id === input.sheet)) return { problem: 'That overlay is not on the map any more.' }
    if (!PENS.includes(input.pen as Pen)) return { problem: 'Choose one of the grease pencils.' }
    if (!Array.isArray(input.points) || input.points.length < 2 || input.points.length > LIMITS.strokePoints) return { problem: 'That line is too short or too long to keep.' }
    if (!input.points.every((p) => isReach(p, map))) return { problem: 'The line must stay inside the map.' }
    const author = words(input.author, 'The name', LIMITS.author, false)
    if ('problem' in author) return author
    strokes.push({ map: map.worldName, sheet: input.sheet as string, pen: input.pen as Pen, points: (input.points as Point[]).map(([x, y]) => [Math.round(x), Math.round(y)]), author: author.value })
  }
  return { value: strokes }
}

export function cleanString(value: unknown, maps: TocMapInfo[]): Checked<KeptMapString> {
  if (typeof value !== 'object' || value === null) return { problem: 'No string was given.' }
  const input = value as Record<string, unknown>
  const map = mapIn(maps, input.map)
  if (!map) return { problem: 'The string must be on one of the campaign maps.' }
  if (!Array.isArray(input.points) || input.points.length < 2) return { problem: 'A string needs a pin at each end.' }
  if (input.points.length > LIMITS.stringPins) return { problem: `A string takes ${LIMITS.stringPins} pins at most.` }
  if (!input.points.every((p) => isReach(p, map))) return { problem: 'Every pin must be inside the map.' }
  const author = words(input.author, 'The name', LIMITS.author, false)
  if ('problem' in author) return author
  return { value: { map: map.worldName, points: (input.points as Point[]).map(([x, y]) => [Math.round(x), Math.round(y)]), author: author.value } }
}

// A reply as written: under the mark `target` names (a key: "pin:3", "line:12", "report:5"...), with what it says.
export function cleanReply(value: unknown): Checked<{ target: string; body: string; author: string; element?: MarkElement }> {
  if (typeof value !== 'object' || value === null) return { problem: 'No reply was given.' }
  const input = value as Record<string, unknown>
  if (!isMarkRef(input.target) || input.target.startsWith('live:')) return { problem: 'That mark is not on the map.' }
  const body = words(input.body, 'The reply', LIMITS.reply, true)
  if ('problem' in body) return body.problem === 'Write something on the note first.' ? { problem: 'Write the reply first.' } : body
  const author = words(input.author, 'The name', LIMITS.author, false)
  if ('problem' in author) return author
  const element = cleanElement(input.element)
  return { value: { target: input.target, body: body.value, author: author.value, ...(element ? { element } : {}) } }
}

// What the maker of a mark writes of it.
export const cleanDetail = (value: unknown): Checked<string> => words(value, 'The detail', LIMITS.body, false)

// A string measured leg by leg: each leg's length in metres and its bearing, pin to pin.
export interface StringLeg {
  from: Point
  to: Point
  distance: number
  bearing: number
}
export const stringLegs = (points: Point[]): StringLeg[] => points.slice(1).map((to, i) => ({ from: points[i]!, to, distance: distance(points[i]!, to), bearing: bearing(points[i]!, to) }))
export const stringLength = (points: Point[]): number => stringLegs(points).reduce((sum, leg) => sum + leg.distance, 0)

// --- Drawing helpers shared by the screen and the tests ------------------------------------------------------------

// Drops points closer than `step` metres to the one kept before them, always keeping the two ends, so a line drawn
// by hand is stored in a few dozen points rather than one for every mouse event.
export function thinLine(points: Point[], step: number): Point[] {
  if (points.length <= 2) return points
  const kept: Point[] = [points[0]!]
  for (const p of points.slice(1, -1)) {
    const last = kept[kept.length - 1]!
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= step) kept.push(p)
  }
  kept.push(points[points.length - 1]!)
  return kept
}

// How far a point is from a drawn line, in metres. A line of one point is that point.
export function distanceToLine(points: Point[], [px, py]: Point): number {
  let best = Infinity
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1] ?? points[i]!
    const dx = bx - ax
    const dy = by - ay
    const length = dx * dx + dy * dy
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)))
  }
  return best
}
