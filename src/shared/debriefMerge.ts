import type { DebriefAnswer, DebriefAnswers, DebriefQuestion, DebriefRow } from './debriefForm'

// Debrief answers from several players (docs/PLAYER_ACCESS_PROPOSAL.md section 7). When only one player answered a
// question, or every player who answered it gave the same answer, it is taken as the team's. When they differ, the
// question is left to the person filling in the debrief on Home's Debrief, who sees the answers side by side. Counts
// and rows that disagree are never added together: two players reporting the same sighting would count it twice.
// Free text is the exception: each player's words are kept, with their name.

export interface PlayerDebrief {
  // The campaign's person, when the roster member who sent it has one there; 0 when not.
  person: number
  // The roster member who sent it (the open boards, docs/OPEN_BOARDS_PROPOSAL.md section 7).
  member?: string
  name: string
  at: string
  // When the player's page sent it, by its own clock: of two from the same player, the later one counts.
  sentAt?: string
  // Taken in after the mission was closed: kept and shown, but the results were evaluated without it.
  late?: true
  answers: DebriefAnswers
}

export interface DebriefMerge {
  // What the players agree on, ready to go into the form.
  agreed: DebriefAnswers
  // The questions where they differ, with each player's answer.
  differ: { question: string; answers: { name: string; answer: DebriefAnswer }[] }[]
}

const key = (value: unknown): string => JSON.stringify(value, (_k, v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v))
const rowsKey = (rows: DebriefRow[] = []): string => rows.map((r) => key(Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b))))).sort().join('|')

export function mergeDebriefs(questions: DebriefQuestion[], players: PlayerDebrief[]): DebriefMerge {
  const agreed: DebriefAnswers = {}
  const differ: DebriefMerge['differ'] = []
  for (const q of questions) {
    const given = players.flatMap((p) => (p.answers[q.id] ? [{ name: p.name, answer: p.answers[q.id]! }] : []))
    if (given.length === 0) continue
    if (given.length === 1) {
      agreed[q.id] = given[0]!.answer
      continue
    }
    if (q.kind === 'text') {
      const texts = given.filter((g) => g.answer.text)
      const same = new Set(texts.map((g) => key(g.answer.text))).size === 1
      if (texts.length > 0) agreed[q.id] = { text: same ? texts[0]!.answer.text! : texts.map((g) => `${g.name}: ${g.answer.text}`).join('\n') }
      continue
    }
    const sig = (a: DebriefAnswer) => (q.kind === 'choice' ? key(a.choice) : q.kind === 'counts' ? key(Object.entries(a.counts ?? {}).sort(([x], [y]) => x.localeCompare(y))) : rowsKey(a.rows))
    if (new Set(given.map((g) => sig(g.answer))).size === 1) agreed[q.id] = given[0]!.answer
    else differ.push({ question: q.id, answers: given })
  }
  return { agreed, differ }
}
