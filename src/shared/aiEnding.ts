import type { AiRequest } from './aiJobs'
import { answersOf, lastDay, notesOf, type CampaignRecord, type Journal, type Operation, type StoryEntry } from './aiStory'
import { isOrdinary, type MissionItem } from './briefing'
import { choiceLabel, type BriefingGuidance } from './guidance'
import { mapLabel } from './maps'
import { firstCycleOf, formatGameTime, type Mission } from './mission'
import type { EnemyOutcome, PlayersOutcome } from './outcome'
import type { CampaignProfile } from './profiles'
import prompts from './prompts.json'
import { blurGrids, squaredReport } from './squares'
import { find, nameOf, type WorldState } from './world'

// The final chapter of an ended campaign (docs/CAMPAIGN_ENDING_PROPOSAL.md section 6), two jobs and two views kept apart:
//
//   writeEnding        The Unit Journal's last entry, in the unit's own voice. Its request holds the players' side only:
//                      the background, the journal, the after action reports, their half of the outcome, the lost and the
//                      leads never run down. What the team never found out stays open. A test checks this.
//   writeEndingRecord  The Campaign Record's last entry, written from the truth, for the game master alone.
//
// Both are kept in the campaign's story as kind `ending`, one for each end the campaign has come to.

export const CHAPTER_VIEWS = ['blufor', 'gm'] as const
export type ChapterView = (typeof CHAPTER_VIEWS)[number]

const endings = (entries: readonly StoryEntry[], view: ChapterView) => entries.filter((e) => e.kind === 'ending' && e.view === view).sort((a, b) => b.cycle - a.cycle)

// The chapter of the end the campaign stands at: the newest, unless a mission has been closed since it was written, when
// it belongs to an end the campaign was reopened from. `playedAt`: when the last mission was closed.
export function chapterNow(entries: readonly StoryEntry[], view: ChapterView, playedAt: string | undefined): StoryEntry | undefined {
  const last = endings(entries, view)[0]
  return last && (playedAt === undefined || last.createdAt >= playedAt) ? last : undefined
}

// The cycle a new chapter is filed under: the campaign's, or the next one free, so that it never takes the place of one
// written for an earlier end. With several teams a campaign can end twice at the same cycle.
export const chapterCycle = (entries: readonly StoryEntry[], view: ChapterView, cycle: number): number => Math.max(cycle, (endings(entries, view)[0]?.cycle ?? -1) + 1)

const chapterSchema = (title: string, entry: string) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'entry'],
  properties: { title: { type: 'string', description: title }, entry: { type: 'string', description: entry } }
})

const ENDING_SCHEMA = chapterSchema('A heading for the entry as the unit would write it: the unit, that it is the end of the tour, and the dates it covers.', 'The unit’s end-of-tour entry: 300 to 500 words of plain prose in four to seven short paragraphs.')
const RECORD_SCHEMA = chapterSchema('A heading for your record of how the campaign ended.', 'How the campaign really went, both sides’ part in it: 300 to 500 words of plain prose in four to seven short paragraphs.')

const missionParagraph = (days: readonly Mission[]): { title: string; mission: string } | undefined => {
  const order = days.map((d) => d.brief).find((b) => b !== undefined)
  return order && { title: order.title, mission: order.sections.find((s) => s.heading.startsWith('2.'))?.body ?? '' }
}

export interface EndingInput {
  campaign: { name: string; gameTime: string }
  profile: CampaignProfile
  guidance: BriefingGuidance
  // Every mission the unit came back from, the oldest first.
  operations: readonly Operation[]
  state: WorldState
  outcome: PlayersOutcome
  journal: Journal
  // The leads or taskings the team holds.
  items: readonly MissionItem[]
  // The BLUFOR TOC's rules from the campaign's author.
  rules?: string[]
}

// The players' side of the whole campaign and nothing else. Of a mission only what its journal entry was written from is
// read (writeJournalRequest): never its instructions, the user's private guidance, the concept or the director's notes.
export function writeEndingRequest(input: EndingInput): AiRequest {
  const { state, profile, guidance, outcome } = input
  const teamName = (id: Parameters<typeof find>[2]) => {
    const team = find(state, 'team', id)
    return team ? nameOf('team', team.values) : undefined
  }
  const view = {
    unit: { name: profile.terms.force, base: profile.terms.base },
    campaign: input.campaign.name,
    theTourEnded: formatGameTime(input.campaign.gameTime),
    rulesFromTheCampaignAuthor: input.rules ?? [],
    background: input.journal.background?.text ?? 'None written.',
    theMissions: input.operations.map((operation) => {
      const mission = lastDay(operation)
      const first = operation.days[0]!
      const entry = input.journal.entries.find((e) => e.kind === 'mission' && e.cycle === firstCycleOf(mission))
      const team = teamName(mission.team)
      return {
        ...(team ? { team } : {}),
        wentOut: first.time ? formatGameTime(first.time) : 'date not recorded',
        daysInTheField: operation.days.length,
        theOrderTheTeamWasGiven: missionParagraph(operation.days) ?? 'No written order.',
        // The entry was written from the debrief; without one who went and the debrief itself are given, less what is meant for the
        // game master alone.
        ...(entry ? { theJournalEntry: { title: entry.title, text: entry.text } } : { whoWent: state.person.filter((p) => mission.party?.includes(p.id)).map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ')), theTeamsOwnDebrief: notesOf(operation), theTeamsDebriefAnswers: answersOf(operation, true) }),
        // Given as the players have it: a task not done by its 1 km square (squares.ts).
        whatTheGameConfirmed: operation.report ? squaredReport(operation.report) : 'Nothing was confirmed: no results came back.',
        ...(mission.unfinished && mission.unfinished.length > 0 ? { leftUnfinished: mission.unfinished.map(blurGrids) } : {})
      }
    }),
    howTheTourCameOut: { ...outcome, objective: outcome.objective ? { words: blurGrids(outcome.objective.words), met: outcome.objective.met } : 'None was set: this is simply the end of the tour.' },
    theLost: state.person.filter((p) => p.values.status === 'KIA' || p.values.status === 'MIA').map((p) => {
      const team = teamName(p.values.team)
      return { name: nameOf('person', p.values), rank: p.values.rank, role: p.values.role, ...(team ? { team } : {}), statusNow: p.values.status }
    }),
    leadsNeverRunDown: input.items.filter((m) => isOrdinary(m) && m.status === 'open').slice(-6).map((m) => ({ type: choiceLabel(guidance.missionTypes, m.missionType), target: blurGrids(m.target), summary: blurGrids(m.summary) }))
  }
  return { job: 'writeEnding', system: prompts.writeEnding.system.join('\n'), user: `Write the last entry of the unit's journal: the end of the tour.\n\n${JSON.stringify(view, null, 1)}`, schema: ENDING_SCHEMA }
}

export interface EndingRecordInput {
  campaign: { name: string; gameTime: string; blufor: string; enemy: string }
  record: CampaignRecord
  outcome: { players: PlayersOutcome; enemy: EnemyOutcome; verdict: string }
  // The game master's rules from the campaign's author.
  rules?: string[]
}

// The game master's view: everything it kept of the campaign, and both halves of how it came out.
export function writeEndingRecordRequest(input: EndingRecordInput): AiRequest {
  const { record, outcome } = input
  const view = {
    campaign: { name: input.campaign.name, blufor: input.campaign.blufor, enemy: input.campaign.enemy, endedOn: formatGameTime(input.campaign.gameTime) },
    rulesFromTheCampaignAuthor: input.rules ?? [],
    yourBackground: record.background?.text ?? 'None written.',
    theCampaignSoFar: record.campaignSoFar?.text ?? 'No running account was kept.',
    everyMission: [...record.missions].reverse().map((m) => ({ title: m.title, text: m.text })),
    theEnemyCommandersLastPlan: record.enemyPlan?.text ?? 'None written.',
    howItCameOutForTheTeam: outcome.players,
    howItCameOutForTheEnemy: {
      goals: outcome.enemy.goals,
      counts: outcome.enemy.counts,
      onTheLastDay: outcome.enemy.places.map((p) => ({ name: p.name, kind: p.kind, how: p.stood, ...(p.damaged ? { damaged: true } : {}), strength: p.strength, ...(p.map ? { map: mapLabel(p.map) } : {}) }))
    },
    ...(outcome.verdict ? { theUsersVerdict: outcome.verdict } : {})
  }
  return { job: 'writeEndingRecord', system: prompts.writeEndingRecord.system.join('\n'), user: `Write how the campaign "${input.campaign.name}" ended, for your own record.\n\n${JSON.stringify(view, null, 1)}`, schema: RECORD_SCHEMA }
}
