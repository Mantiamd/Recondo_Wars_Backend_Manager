import type { ReconView } from './reconPhotos'
import type { AfterActionReport } from './afterAction'
import { blurGrids, reportIsOwn, squaredReport } from './squares'
import type { AiRequest, GmStory, OpforStory, PlayerStory, ProposalChange } from './aiJobs'
import { assetsFor } from './assets'
import type { CampaignAssets } from './assets/campaign'
import type { IntelReport, MissionItem } from './briefing'
import { choiceLabel, type BriefingGuidance } from './guidance'
import { mapLabel } from './maps'
import { dayOf, firstCycleOf, formatGameTime, type Mission } from './mission'
import type { CampaignProfile } from './profiles'
import { ideasView } from './ideas'
import { objectiveSchema, type ObjectiveAnswer } from './objective'
import prompts from './prompts.json'
import { applyChange, ChangeRefused, find, nameOf, type Change, type WorldData, type WorldState } from './world'

// The campaign's story (proposal section 7 and Phase 8). Three jobs, two views kept apart:
//
//   writeBackstory  The game master, once, when the world is laid out. Writes the background the unit is briefed on,
//                   the game master's own background (what the enemy is really about), and a few named characters.
//   writeDigest     The game master, when a mission is over. Writes a short true account of it and rewrites the
//                   running account of the whole campaign. These are the campaign's memory: later game master jobs
//                   are given them instead of the whole history.
//   writeJournal    The unit's own journal entry for the mission, written from the players' picture only: the
//                   order, who went, the after action report, the debrief and the reports held. Nothing of the
//                   enemy's side is in its request, so it cannot give anything away. A test checks this.
//
// What is written is kept in the campaign file's `story` table, by view. The players' view ('blufor') is what the
// Unit Journal screen shows and what the order writer is given; the game master's view ('gm') goes only to game
// master jobs and the Campaign Record screen. The enemy commander is given neither.

export const STORY_KINDS = ['backstory', 'mission', 'campaign', 'turn', 'plan', 'ending'] as const
export type StoryKind = (typeof STORY_KINDS)[number]
// gm: the truth, for the game master. blufor: the players' own. opfor: the enemy commander's own, written by it
// from what the enemy knows; the game master may read it, the players never.
export type StoryView = 'gm' | 'blufor' | 'opfor'

export interface StoryEntry {
  id: number
  // backstory: written once at the start. mission: one mission, filed under its first cycle. campaign: the running
  // account of the whole campaign as it stood after that mission. turn and plan are the enemy commander's: what it
  // made of the situation on one turn, and its standing plan as it left it then. ending: the final chapter of an ended
  // campaign (aiEnding.ts), one for each end it has come to.
  kind: StoryKind
  view: StoryView
  cycle: number
  title: string
  text: string
  // The campaign's clock when it was written.
  gameTime: string
  createdAt: string
}
export type NewStoryEntry = Omit<StoryEntry, 'id'>

// What the team reads: the background, and an entry for each mission and each end of the campaign, newest first.
export interface Journal {
  background?: StoryEntry
  entries: StoryEntry[]
}

// What the game master keeps: its own background, the campaign so far and a digest of each mission, newest first.
export interface CampaignRecord {
  background?: StoryEntry
  campaignSoFar?: StoryEntry
  missions: StoryEntry[]
  // How the campaign really ended, once for each time it did, newest first.
  endings: StoryEntry[]
  // The enemy commander's own record: its standing plan as it now is, and its turns, newest first.
  enemyPlan?: StoryEntry
  enemyTurns: StoryEntry[]
  // The enemy commander's orders from higher, written by the game master (optional; none unless written).
  enemyOrders?: string
}

// Orders from higher for the enemy commander: the game master's own text, kept for the campaign and given to the
// commander on every turn. Optional and empty by default. It must hold nothing of the players' side.
export const ENEMY_ORDERS_LIMIT = 2000

// Cleans orders typed by hand: trimmed, at most ENEMY_ORDERS_LIMIT characters. "" (or nothing) means none.
export function cleanEnemyOrders(value: unknown): string | undefined {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > ENEMY_ORDERS_LIMIT) return undefined
  return value.trim()
}

export type StoryEditResult = { ok: true } | { ok: false; message: string }

export const LIMITS = { title: 200, text: 6000 } as const

// How much of the story a job is given: the background, the running account, and the last few missions in full.
export const RECENT_MISSIONS = 3

const newest = (entries: StoryEntry[]) => [...entries].sort((a, b) => b.cycle - a.cycle || b.id - a.id)

// The running account last written. With several teams a mission of an earlier cycle may finish after a later one, and
// its account, which was written from the later one's, is then the one that holds both.
const lastWritten = (entries: StoryEntry[]) => [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.cycle - a.cycle || b.id - a.id)[0]

export function journalOf(entries: StoryEntry[]): Journal {
  const mine = entries.filter((e) => e.view === 'blufor')
  return { background: mine.find((e) => e.kind === 'backstory'), entries: newest(mine.filter((e) => e.kind === 'mission' || e.kind === 'ending')) }
}

export function recordOf(entries: StoryEntry[]): CampaignRecord {
  const mine = entries.filter((e) => e.view === 'gm')
  const enemy = entries.filter((e) => e.view === 'opfor')
  return {
    background: mine.find((e) => e.kind === 'backstory'),
    campaignSoFar: lastWritten(mine.filter((e) => e.kind === 'campaign')),
    missions: newest(mine.filter((e) => e.kind === 'mission')),
    endings: newest(mine.filter((e) => e.kind === 'ending')),
    enemyPlan: newest(enemy.filter((e) => e.kind === 'plan'))[0],
    enemyTurns: newest(enemy.filter((e) => e.kind === 'turn'))
  }
}

// What the enemy commander is handed back of its own: its plan and its last few assessments. Only entries it
// wrote itself are read, so nothing of the truth or of the players' side can come with them.
export function opforStoryOf(entries: StoryEntry[]): OpforStory | undefined {
  const enemy = entries.filter((e) => e.view === 'opfor')
  const plan = newest(enemy.filter((e) => e.kind === 'plan'))[0]
  const turns = newest(enemy.filter((e) => e.kind === 'turn')).slice(0, RECENT_MISSIONS).reverse()
  if (!plan && turns.length === 0) return undefined
  return { ...(plan ? { standingPlan: plan.text } : {}), earlierTurns: turns.map((t) => ({ cycle: t.cycle, text: t.text })) }
}

// What may be changed by hand in an entry: its heading and its words.
export function cleanStoryEdit(value: unknown): { title: string; text: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.title !== 'string' || typeof v.text !== 'string') return undefined
  const title = v.title.trim()
  const words = v.text.trim()
  return title !== '' && words !== '' && title.length <= LIMITS.title && words.length <= LIMITS.text ? { title, text: words } : undefined
}

// Neither the game master's jobs nor the order writer are given a final chapter: they run only while the campaign goes on,
// and in one that was reopened it would tell them the story is over.
export function gmStoryOf(entries: StoryEntry[]): GmStory | undefined {
  const record = recordOf(entries)
  if (!record.background && !record.campaignSoFar && record.missions.length === 0) return undefined
  return {
    ...(record.background ? { background: record.background.text } : {}),
    ...(record.campaignSoFar ? { campaignSoFar: record.campaignSoFar.text } : {}),
    recentMissions: record.missions.slice(0, RECENT_MISSIONS).reverse().map((m) => ({ cycle: m.cycle, title: m.title, text: m.text }))
  }
}

export function playerStoryOf(entries: StoryEntry[]): PlayerStory | undefined {
  const journal = journalOf(entries)
  const missions = journal.entries.filter((e) => e.kind === 'mission')
  if (!journal.background && missions.length === 0) return undefined
  return { ...(journal.background ? { background: journal.background.text } : {}), journal: missions.slice(0, 2).reverse().map((e) => ({ title: e.title, text: e.text })) }
}

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : undefined)

// --- The background ------------------------------------------------------------------------------------------------

export const CHARACTER_SIDES = ['opfor', 'civilian', 'blufor'] as const
export const MAX_CHARACTERS = 6

export interface BackstoryInput {
  campaign: { name: string; gameTime: string; blufor: string; enemy: string; maps: string[] }
  profile: CampaignProfile
  assets: CampaignAssets
  state: WorldState
  rules?: string[]
  // The author's ideas for this role (ideas.json): inspiration, never rules.
  ideas?: string[]
  // Anything the user wants the background to reflect.
  guidance?: string
  // The campaign chain is on and has no objective yet (objective.ts): the ways this campaign may be finished, so the
  // answer proposes one. Absent: the request and its schema are as they always were.
  objective?: { ways: { finish: string; means: string }[] }
}

export interface BackstoryReply {
  title: string
  forThePlayers: string
  forTheGameMaster: string
  characters: { name: string; side: string; role: string; areaName: string | null; description: string; reason: string }[]
  // Only when the request asked for one (objectiveFromAnswer reads it).
  objective?: ObjectiveAnswer
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })

// The answer's schema, with the objective only when one is asked for.
function backstorySchema(input: BackstoryInput): Record<string, unknown> {
  if (!input.objective) return BACKSTORY_SCHEMA
  return {
    ...BACKSTORY_SCHEMA,
    required: [...BACKSTORY_SCHEMA.required, 'objective'],
    properties: { ...BACKSTORY_SCHEMA.properties, objective: objectiveSchema(input.objective.ways.map((w) => w.finish)) }
  }
}

const BACKSTORY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'forThePlayers', 'forTheGameMaster', 'characters'],
  properties: {
    title: { type: 'string', description: 'A heading for the background the unit is briefed on, as the unit would head it.' },
    forThePlayers: { type: 'string', description: 'The background as the unit is briefed on it when it arrives: three to five short paragraphs of plain prose. Only what the command would know and tell.' },
    forTheGameMaster: { type: 'string', description: 'Never shown to the players: what the enemy is really doing here and why, its aims over the coming weeks, and two or three threads the campaign can develop. Two to four short paragraphs.' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'side', 'role', 'areaName', 'description', 'reason'],
        properties: {
          name: { type: 'string', description: 'The person’s name, as it would be written in the period.' },
          side: { type: 'string', enum: [...CHARACTER_SIDES], description: 'opfor: the enemy’s. civilian: of neither side. blufor: of the players’ own side.' },
          role: { type: 'string', description: 'What they are, in a few words: "commander, way station 9", "village chief, Ban Phon".' },
          areaName: nullable({ type: 'string', description: 'The exact name of an area the campaign has, when they belong to one.' }),
          description: { type: 'string', description: 'Who they are and what they want, two or three sentences. For someone on the players’ own side, only what the unit knows of them.' },
          reason: { type: 'string', description: 'For the game master: what part they can play in the campaign.' }
        }
      }
    }
  }
} as const

const factionsOf = (assets: CampaignAssets) => assets.map((f) => ({ faction: f.faction, name: assetsFor(f.faction)?.label ?? f.faction }))

// The game master's view at the start: the unit, the period, the ground and the enemy's picture as laid out.
export function writeBackstoryRequest(input: BackstoryInput): AiRequest {
  const { state, profile } = input
  const view = {
    campaign: { name: input.campaign.name, dateAndTime: formatGameTime(input.campaign.gameTime), maps: input.campaign.maps.map(mapLabel) },
    rulesFromTheCampaignAuthor: input.rules ?? [],
    ...ideasView(input.ideas),
    whatTheUserAsksFor: input.guidance?.trim() || 'Nothing further. Use your judgement.',
    theUnit: { name: profile.terms.force, label: input.campaign.blufor, base: profile.terms.base, teamsAreCalled: profile.terms.teamPlural, briefingOfficer: profile.briefer.fullTitle, period: profile.period },
    theEnemy: { name: input.campaign.enemy, factions: factionsOf(input.assets) },
    theTrueWorld: {
      areas: state.area.map((a) => ({ name: a.values.name, map: a.values.map, description: a.values.description })),
      entities: state.entity.filter((e) => e.values.kind !== 'character').map((e) => ({ name: e.values.name, kind: e.values.kind, side: e.values.side, area: find(state, 'area', e.values.area)?.values.name ?? null, strength: e.values.strength, description: e.values.description })),
      charactersAlreadyInTheCampaign: state.entity.filter((e) => e.values.kind === 'character').map((e) => ({ name: e.values.name, side: e.values.side, description: e.values.description })),
      teams: state.team.filter((t) => t.values.status === 'active').map((t) => nameOf('team', t.values))
    },
    ...(input.objective ? { theCampaignObjective: { ways: input.objective.ways } } : {})
  }
  const system = [...prompts.writeBackstory.system, ...(input.objective ? ['', prompts.writeBackstory.objective] : [])].join('\n')
  return { job: 'writeBackstory', system, user: `Write the background for the campaign "${input.campaign.name}".\n\n${JSON.stringify(view, null, 1)}`, schema: backstorySchema(input) }
}

export function readBackstory(reply: string): BackstoryReply | undefined {
  try {
    const v = JSON.parse(reply) as Partial<BackstoryReply>
    if (!text(v?.title, LIMITS.title) || !text(v.forThePlayers, LIMITS.text) || !text(v.forTheGameMaster, LIMITS.text) || !Array.isArray(v.characters)) return undefined
    const ok = v.characters.every((c) => typeof c === 'object' && c !== null && typeof c.name === 'string' && typeof c.role === 'string' && typeof c.description === 'string' && typeof c.reason === 'string')
    if (!ok) return undefined
    return { title: text(v.title, LIMITS.title)!, forThePlayers: text(v.forThePlayers, LIMITS.text)!, forTheGameMaster: text(v.forTheGameMaster, LIMITS.text)!, characters: v.characters, ...(v.objective ? { objective: v.objective } : {}) }
  } catch {
    return undefined
  }
}

// Turns the characters into proposals: each a world entity of kind "character", tried against the world without
// keeping the result. A character names its area by name, as in campaign setup. Only the first few are taken.
export function checkCharacters(reply: BackstoryReply, data: WorldData, campaign: { maps: string[]; cycle: number }): { change: ProposalChange; summary: string; reason: string; problem?: string }[] {
  const theater = data.state.theater[0]?.id ?? null
  const have = new Set(data.state.entity.map((e) => String(e.values.name).trim().toLowerCase()))
  return reply.characters.slice(0, MAX_CHARACTERS).map((c) => {
    const side = (CHARACTER_SIDES as readonly string[]).includes(c.side) ? c.side : 'civilian'
    const change: Change = { op: 'create', table: 'entity', values: { name: c.name.trim(), kind: 'character', side, theater, status: 'active', description: `${c.role.trim()}. ${c.description.trim()}`.slice(0, 4000) } }
    let summary = `New character "${c.name.trim()}"`
    let problem: string | undefined
    try {
      summary = applyChange(data, campaign, change, { actor: 'llm' }, new Date(0)).event.summary
    } catch (e) {
      if (!(e instanceof ChangeRefused)) throw e
      problem = e.message
    }
    if (have.has(c.name.trim().toLowerCase())) problem ??= 'The campaign already has something of that name.'
    have.add(c.name.trim().toLowerCase())
    return { change: c.areaName ? { ...change, areaName: c.areaName.trim() } : change, summary, reason: c.reason.trim(), ...(problem ? { problem } : {}) }
  })
}

// --- A mission that is over ------------------------------------------------------------------------------------------

// One mission as the story jobs need it: every day of it in order, and what the game confirmed over all of them.
export interface Operation {
  days: Mission[]
  report?: AfterActionReport
}

export const lastDay = (operation: Operation): Mission => operation.days[operation.days.length - 1]!
export const notesOf = (operation: Operation): string[] => operation.days.map((d) => d.notes.trim()).filter((n) => n !== '')
// The team's answers to the debrief's questions, given when it came home. The journal is not given the ones meant for
// the game master alone.
export const answersOf = (operation: Operation, journal = false) =>
  operation.days
    .flatMap((d) => d.debriefAnswers ?? [])
    .filter((a) => !(journal && a.gameMasterOnly))
    .map(({ section, question, answer }) => ({ section, question, answer }))

// --- The game master's digest --------------------------------------------------------------------------------------

export interface DigestInput {
  campaign: { name: string; gameTime: string; blufor: string; enemy: string }
  operation: Operation
  state: WorldState
  // The game master's own account of each day's results, and what was changed in the world because of them.
  evaluations: string[]
  changes: { summary: string; reason: string }[]
  story?: GmStory
  rules?: string[]
  // What the team's recon photos showed and which of its reports they confirmed (reconPhotos.ts).
  recon?: ReconView
}

export interface DigestReply {
  missionDigest: string
  campaignSoFar: string
}

const DIGEST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['missionDigest', 'campaignSoFar'],
  properties: {
    missionDigest: { type: 'string', description: 'What happened in this mission and what it changed, for your own later reference: 80 to 150 words of plain prose, both sides’ part in it.' },
    campaignSoFar: { type: 'string', description: 'The whole campaign up to now, rewritten to take this mission in: at most 300 words of plain prose. Keep what still matters, drop what no longer does.' }
  }
} as const

// The game master's view of a finished mission: everything.
export function writeDigestRequest(input: DigestInput): AiRequest {
  const { operation, state } = input
  const mission = lastDay(operation)
  const team = find(state, 'team', mission.team)
  const view = {
    campaign: { name: input.campaign.name, blufor: input.campaign.blufor, enemy: input.campaign.enemy, dateAndTimeNow: formatGameTime(input.campaign.gameTime) },
    rulesFromTheCampaignAuthor: input.rules ?? [],
    yourBackground: input.story?.background ?? 'None written.',
    theCampaignSoFarBeforeThisMission: input.story?.campaignSoFar ?? 'Nothing yet: this is the first mission.',
    theMission: {
      title: mission.title,
      map: mapLabel(mission.map),
      cycle: firstCycleOf(mission),
      daysInTheField: operation.days.length,
      ...(team ? { team: nameOf('team', team.values) } : {}),
      wentOut: state.person.filter((p) => mission.party?.includes(p.id)).map((p) => ({ name: nameOf('person', p.values), rank: p.values.rank, statusNow: p.values.status })),
      ...(mission.support?.length ? { inSupport: state.person.filter((p) => mission.support!.includes(p.id)).map((p) => ({ name: nameOf('person', p.values), rank: p.values.rank, role: p.values.role, statusNow: p.values.status })) } : {}),
      whatTheUserWanted: operation.days[0]!.guidance,
      yourConcept: operation.days[0]!.concept ?? '',
      whatWasInIt: mission.instructions.filter((i) => !i.background).map((i) => ({ system: i.type, name: i.label, grid: i.grid, troops: [i.faction, i.tier].filter(Boolean).join(' ') })),
      debriefNotesFromTheUser: notesOf(operation),
      ...(answersOf(operation).length > 0 ? { theTeamsDebrief: answersOf(operation) } : {}),
      whatTheGameConfirmed: operation.report ?? 'No results were pasted.',
      ...(input.recon ? { reconPhotos: input.recon } : {}),
      ...(mission.unfinished && mission.unfinished.length > 0 ? { leftUnfinished: mission.unfinished } : {}),
      yourEvaluationOfEachDay: input.evaluations,
      whatChangedInTheWorld: input.changes
    }
  }
  return { job: 'writeDigest', system: prompts.writeDigest.system.join('\n'), user: `Write up the mission of cycle ${firstCycleOf(mission)} for your own record.\n\n${JSON.stringify(view, null, 1)}`, schema: DIGEST_SCHEMA }
}

export function readDigest(reply: string): DigestReply | undefined {
  try {
    const v = JSON.parse(reply) as Partial<DigestReply>
    const missionDigest = text(v?.missionDigest, LIMITS.text)
    const campaignSoFar = text(v?.campaignSoFar, LIMITS.text)
    return missionDigest && campaignSoFar ? { missionDigest, campaignSoFar } : undefined
  } catch {
    return undefined
  }
}

// --- The unit's journal --------------------------------------------------------------------------------------------

export interface JournalInput {
  campaign: { name: string; gameTime: string }
  profile: CampaignProfile
  guidance: BriefingGuidance
  operation: Operation
  state: WorldState
  // Intel reports and the leads or taskings the team holds.
  reports: IntelReport[]
  items: MissionItem[]
  story?: PlayerStory
  // The BLUFOR TOC's rules from the campaign's author.
  rules?: string[]
}

export interface JournalReply {
  title: string
  entry: string
}

const JOURNAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'entry'],
  properties: {
    title: { type: 'string', description: 'A heading for the entry as the unit would write it: the date or dates, the team and the operation.' },
    entry: { type: 'string', description: 'The journal entry: 120 to 250 words of plain prose in two to four short paragraphs.' }
  }
} as const

// The players' side of a finished mission and nothing else. Of the mission itself only the order the team was
// given, who went, how long it was out and what it left unfinished are read; its instructions, the user's private
// guidance, the game master's concept and the director's notes never are.
export function writeJournalRequest(input: JournalInput): AiRequest {
  const { operation, state, profile, guidance } = input
  const mission = lastDay(operation)
  const first = operation.days[0]!
  const cycles = new Set(operation.days.map((d) => d.cycle))
  const team = find(state, 'team', mission.team)
  const order = operation.days.map((d) => d.brief).find((b) => b !== undefined)
  const mine = (item: MissionItem) => item.team === undefined || item.team === mission.team
  const view = {
    unit: { name: profile.terms.force, base: profile.terms.base, briefingOfficer: profile.briefer.fullTitle },
    campaign: input.campaign.name,
    rulesFromTheCampaignAuthor: input.rules ?? [],
    background: input.story?.background ?? 'None written.',
    earlierEntries: input.story?.journal ?? [],
    theMission: {
      wentOut: first.time ? formatGameTime(first.time) : 'date not recorded',
      backAtBase: formatGameTime(input.campaign.gameTime),
      daysInTheField: operation.days.length,
      ...(dayOf(mission) > 1 ? { remainedOvernight: dayOf(mission) - 1 } : {}),
      ...(team ? { team: nameOf('team', team.values) } : {}),
      whoWent: state.person.filter((p) => mission.party?.includes(p.id)).map((p) => ({ name: nameOf('person', p.values), rank: p.values.rank, role: p.values.role, statusAfterTheMission: p.values.status })),
      ...(mission.support?.length ? { inSupport: state.person.filter((p) => mission.support!.includes(p.id)).map((p) => ({ name: nameOf('person', p.values), rank: p.values.rank, role: p.values.role, statusAfterTheMission: p.values.status })) } : {}),
      theOrderTheTeamWasGiven: order ? { title: order.title, paragraphs: order.sections } : 'No written order.',
      [profile.briefer.itemPlural]: input.items.filter((m) => mine(m) && m.cycle <= mission.cycle && (m.status === 'accepted' || m.status === 'complete' || m.status === 'cancelled')).slice(0, 4).map((m) => ({ type: choiceLabel(guidance.missionTypes, m.missionType), target: blurGrids(m.target), summary: blurGrids(m.summary), status: m.status, ...(m.response ? { outcome: blurGrids(m.response) } : {}) })),
      // Given as the players have it: a task not done by its 1 km square (squares.ts).
      whatTheGameConfirmed: operation.report ? squaredReport(operation.report) : 'Nothing was confirmed: no results came back.',
      ...(mission.unfinished && mission.unfinished.length > 0 ? { leftUnfinished: mission.unfinished.map(blurGrids) } : {}),
      theTeamsOwnDebrief: notesOf(operation),
      ...(answersOf(operation, true).length > 0 ? { theTeamsDebriefAnswers: answersOf(operation, true) } : {})
    },
    reportsThatCameInDuringIt: input.reports.filter((r) => cycles.has(r.cycle)).map((r) => ({ source: choiceLabel(guidance.intelSources, r.source), grade: `${r.reliability}-${r.credibility}`, ...(reportIsOwn(r.source, guidance.enablers) ? { subject: r.subject, body: r.body } : { subject: blurGrids(r.subject), body: blurGrids(r.body) }) }))
  }
  return { job: 'writeJournal', system: prompts.writeJournal.system.join('\n'), user: `Write the unit journal entry for the mission of cycle ${firstCycleOf(mission)}.\n\n${JSON.stringify(view, null, 1)}`, schema: JOURNAL_SCHEMA }
}

export function readJournal(reply: string): JournalReply | undefined {
  try {
    const v = JSON.parse(reply) as Partial<JournalReply>
    const title = text(v?.title, LIMITS.title)
    const entry = text(v?.entry, LIMITS.text)
    return title && entry ? { title, entry } : undefined
  } catch {
    return undefined
  }
}

// The journal as plain text, for pasting to the team.
export function journalText(journal: Journal): string {
  const parts = [...(journal.background ? [journal.background] : []), ...[...journal.entries].reverse()]
  return parts.map((e) => `${e.title.toUpperCase()}\n\n${e.text}`).join('\n\n\n')
}
