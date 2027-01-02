import { useEffect, useRef, useState } from 'react'
import { answeredQuestions, type DebriefAnswers, type DebriefQuestion } from '../shared/debrief'
import type { PlayerDebriefsView } from '../shared/playerAccess'
import { boardTime } from './BoardView'

const stampOf = (view: PlayerDebriefsView | undefined) => view?.players.map((p) => `${p.person}@${p.at}`).join(',') ?? ''

export interface TeamDebriefsState {
  view: PlayerDebriefsView | undefined
  // Looks in the inbox, and answers whether anyone's answers came in that were not here before.
  check: () => Promise<boolean>
}

// The answers players sent for a mission (its first cycle): what the app already has at once, then the inbox looked in,
// so what a player sent while the app was closed is here before the mission is closed.
export function useTeamDebriefs(campaignId: string, mission: number | undefined): TeamDebriefsState {
  const [view, setView] = useState<PlayerDebriefsView>()
  const has = useRef('')
  const current = useRef(mission)
  current.current = mission
  const take = (next: PlayerDebriefsView | undefined, of: number) => {
    if (!next || current.current !== of) return false
    const fresh = stampOf(next) !== has.current
    has.current = stampOf(next)
    setView(next)
    return fresh
  }
  const load = async (inbox: boolean) => {
    if (mission === undefined) return false
    return take(await window.rwbm.playerDebriefs(campaignId, mission, inbox), mission)
  }
  useEffect(() => {
    has.current = ''
    setView(undefined)
    void load(false).then(() => load(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, mission])
  return { view, check: () => load(true) }
}

// What players sent from their boards after a mission was closed: shown on Home's Debrief until the next one is played.
export function LateDebriefs({ view }: { view: PlayerDebriefsView | undefined }) {
  if (!view || view.late.length === 0) return null
  return (
    <section className="panel">
      <h1>Debriefs that came in late</h1>
      <p className="muted">
        These reached the app after the mission was closed, so the game master did not have them with the results. What should count from here on can be
        written up as a spot report in the S-2 Shop.
      </p>
      {view.late.map((p) => (
        <div key={`${p.name}@${p.at}`}>
          <h2>
            {p.name} ({boardTime(p.at)})
          </h2>
          <ul>
            {p.answers.map((a) => (
              <li key={a.question}>
                <strong>{a.question}</strong> {a.answer}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

// The debrief answers players sent from their team boards (docs/PLAYER_ACCESS_PROPOSAL.md section 7), above the
// debrief on Home's Debrief. What they agree on goes into the form on its own, for any question still empty there;
// where they differ, each answer is shown with a button to take it. Nothing here is the enemy's: it is the team's own
// account, so it is shown in either mode.
export function TeamDebriefs({ debriefs, questions, value, onChange }: { debriefs: TeamDebriefsState; questions: DebriefQuestion[]; value: DebriefAnswers; onChange: (a: DebriefAnswers) => void }) {
  const { view, check } = debriefs
  const [checking, setChecking] = useState(false)
  const [applied, setApplied] = useState<string>()

  // Each time new answers arrive, what the players agree on fills the questions the form has empty.
  const stamp = stampOf(view)
  useEffect(() => {
    if (!view || !stamp || stamp === applied) return
    const fill: DebriefAnswers = {}
    for (const [id, answer] of Object.entries(view.merge.agreed)) if (!value[id]) fill[id] = answer
    if (Object.keys(fill).length > 0) onChange({ ...value, ...fill })
    setApplied(stamp)
    // value is read once per new set of answers on purpose: later edits in the form are the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp])

  const more = (
    <div className="button-row">
      <button
        className="secondary"
        disabled={checking}
        onClick={() => {
          setChecking(true)
          void check().finally(() => setChecking(false))
        }}
      >
        {checking ? 'Checking…' : 'Check for More'}
      </button>
    </div>
  )
  if (!view || (view.players.length === 0 && !view.inbox)) return null
  if (view.players.length === 0)
    return (
      <div className="result">
        <h2>From the team boards</h2>
        <p className="muted">No one has sent a debrief from the team boards yet.</p>
        {more}
      </div>
    )
  const words = (id: string, answer: DebriefAnswers[string]) => answeredQuestions(questions, { [id]: answer })[0]?.answer ?? ''
  return (
    <div className="result">
      <h2>From the team boards</h2>
      <p className="muted">
        {view.players.map((p) => `${p.name} (${boardTime(p.at)})`).join(', ')} sent answers from the board. What they agree on is filled in below where you had
        nothing. {view.merge.differ.length > 0 ? 'Where they differ, choose an answer or write your own.' : 'They agree on everything they answered.'}
      </p>
      {view.merge.differ.map((d) => {
        const q = questions.find((x) => x.id === d.question)
        if (!q) return null
        return (
          <div key={d.question}>
            <h3>{q.question}</h3>
            <ul>
              {d.answers.map((a) => (
                <li key={a.name}>
                  <strong>{a.name}:</strong> {words(d.question, a.answer)}{' '}
                  <button className="secondary" onClick={() => onChange({ ...value, [d.question]: a.answer })}>
                    Use This
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {more}
    </div>
  )
}
