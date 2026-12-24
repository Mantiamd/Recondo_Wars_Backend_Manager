import { chapterNow } from './aiEnding'
import { journalOf, lastDay, LIMITS, type Operation } from './aiStory'
import type { BoardSources } from './board'
import { formatGameDate, formatGameTime } from './gameTime'
import { firstCycleOf } from './mission'
import type { PlayersOutcome } from './outcome'
import type { ServiceCounts } from './personnel'
import { blurGrids, squareBox, squareOf } from './squares'
import { nameOf, type FieldValue } from './world'
import { tocNotes } from './tocMap'

// The ending page of a finished campaign on the players' web site (docs/CAMPAIGN_ENDING_PROPOSAL.md section 9): how it came
// out, the final chapter, a map with every mission, the journal, and who served. It is the players' side only and is held
// to the same rule as a team's board (board.ts), which it is published beside: built from views that are already
// player-safe, as an allow-list of fields, with nothing of the enemy, the verdict or the game master's own account. What
// the enemy had is The Other Side's page, in a file of its own and only once released (otherSide.ts).
//
// The players' page imports only the types here, so every word it needs is on the page as words.

export interface EndingMission {
  // Its number on the map, from 1 in the order they went out.
  number: number
  title: string
  team: string
  // When it went out, and for how many days.
  when: string
  days: number
  // The tasks it was given and those done; undefined when it was given none or nothing came back.
  tasks?: { given: number; done: number }
  map: string
  // Where its tasks were, each as 1 km squares in map metres, south-west corner to north-east; for a mission whose task was
  // at no one place, its area of operations. Never an exact place.
  areas: { sw: [number, number]; ne: [number, number] }[]
}

export interface EndingPerson {
  name: string
  rank: string
  team: string
  position: string
  status: string
  // Their record in this campaign, when the roster gave one.
  here?: Pick<ServiceCounts, 'missions' | 'days' | 'wounded' | 'killed'>
}

export interface EndingPage {
  // The campaign's last date, and the time with it.
  lastDate: string
  endedOn: string
  outcome: PlayersOutcome
  chapter?: { title: string; text: string }
  maps: { worldName: string; label: string; worldSize: number }[]
  missions: EndingMission[]
  // The unit's journal from its background on, the oldest entry first, without the final chapter above.
  journal: { background?: { title: string; text: string }; entries: { title: string; text: string }[] }
  served: EndingPerson[]
}

const text = (value: FieldValue | undefined): string => (typeof value === 'string' ? value : '')

function missionsOf(sources: BoardSources, operations: readonly Operation[]): EndingMission[] {
  const { campaign, profile, guidance, state } = sources
  // The same notes as the Operations Map's, which already leave out what the team was not told (a hunted target's own place).
  const { notes } = tocNotes({ campaign, profile, guidance, state, reports: [], items: [], operations: operations.map((o) => ({ mission: lastDay(o), ...(o.report ? { report: o.report } : {}) })), pins: [], leadCycle: campaign.cycle })
  return operations.map((operation, n) => {
    const last = lastDay(operation)
    const cycle = firstCycleOf(last)
    const brief = [...operation.days].reverse().find((d) => d.brief)?.brief
    const team = state.team.find((t) => t.id === last.team)
    const tasks = notes.filter((note) => note.key.startsWith(`task:${cycle}:`))
    // A task the game confirmed done keeps its exact grid on the team's own board. Here every one is its square.
    const squares = [...new Set(tasks.flatMap((note) => squareOf(note.grid) ?? []))].map(squareBox)
    const area = notes.find((note) => note.key === `ao:${cycle}`)?.area
    const given = operation.report?.tasks ?? []
    return {
      number: n + 1,
      // Never the mission's own title, which may be the game master's: the one on the order.
      title: brief?.title.slice(0, LIMITS.title) || `Mission, cycle ${cycle}`,
      team: team ? nameOf('team', team.values) : '',
      when: operation.days[0]!.time ? formatGameTime(operation.days[0]!.time) : '',
      days: operation.days.length,
      ...(given.length > 0 ? { tasks: { given: given.length, done: given.filter((t) => t.outcome === 'done').length } } : {}),
      map: last.map,
      areas: squares.length > 0 ? squares : area ? [{ sw: [area.sw[0], area.sw[1]], ne: [area.ne[0], area.ne[1]] }] : []
    }
  })
}

function servedOf(sources: BoardSources): EndingPerson[] {
  const { state, personnel } = sources
  return state.person
    .map((p): EndingPerson => {
      const here = personnel?.pages.find((page) => page.person === p.id)?.here
      const team = state.team.find((t) => t.id === p.values.team)
      return {
        name: nameOf('person', p.values),
        rank: text(p.values.rank),
        team: here?.team ?? (team ? nameOf('team', team.values) : ''),
        position: here?.position ?? text(p.values.role),
        status: here?.status ?? text(p.values.status),
        ...(here ? { here: { missions: here.counts.missions, days: here.counts.days, wounded: here.counts.wounded, killed: here.counts.killed } } : {})
      }
    })
    .sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name))
}

// `operations`: every mission the unit came back from, the oldest first, each with its days.
export function endingPage(sources: BoardSources, operations: readonly Operation[], o: PlayersOutcome): EndingPage {
  const playedAt = operations.map((op) => lastDay(op).closedAt ?? '').sort().at(-1)
  const chapter = chapterNow(sources.story, 'blufor', playedAt)
  const journal = journalOf(sources.story)
  return {
    lastDate: formatGameDate(sources.campaign.gameTime),
    endedOn: formatGameTime(sources.campaign.gameTime),
    outcome: {
      ...(o.objective ? { objective: { words: blurGrids(o.objective.words), met: o.objective.met } } : {}),
      missions: o.missions,
      tasks: { given: o.tasks.given, done: o.tasks.done },
      days: o.days,
      nights: o.nights,
      enemyKilled: o.enemyKilled,
      prisoners: o.prisoners,
      civiliansKilled: o.civiliansKilled,
      wounded: o.wounded,
      killed: o.killed,
      missing: [...o.missing],
      fallen: o.fallen.map((f) => ({ name: f.name, home: f.home }))
    },
    ...(chapter ? { chapter: { title: chapter.title, text: chapter.text } } : {}),
    maps: sources.maps.map((m) => ({ worldName: m.worldName, label: m.label, worldSize: m.worldSize })),
    missions: missionsOf(sources, operations),
    journal: {
      ...(journal.background ? { background: { title: journal.background.title, text: journal.background.text } } : {}),
      entries: journal.entries
        .filter((e) => e !== chapter)
        .map((e) => ({ title: e.title, text: e.text }))
        .reverse()
    },
    served: servedOf(sources)
  }
}
