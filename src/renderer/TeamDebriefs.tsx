import { useEffect, useState } from 'react'
import { answeredQuestions, type DebriefAnswers, type DebriefQuestion } from '../shared/debrief'
import type { PlayerDebriefsView } from '../shared/playerAccess'
import { boardTime } from './BoardView'

// The debrief answers players sent from their team boards (docs/PLAYER_ACCESS_PROPOSAL.md section 7), above the
// debrief on After Action. What they agree on goes into the form on its own, for any question still empty there;
// where they differ, each answer is shown with a button to take it. Nothing here is the enemy's: it is the team's own
// account, so it is shown in either mode.
export function TeamDebriefs({ campaignId, mission, questions, value, onChange }: { campaignId: string; mission: number; questions: DebriefQuestion[]; value: DebriefAnswers; onChange: (a: DebriefAnswers) => void }) {
  const [view, setView] = useState<PlayerDebriefsView>()
  const [applied, setApplied] = useState<string>()
  const load = () => void window.rwbm.playerDebriefs(campaignId, mission).then(setView)
  useEffect(load, [campaignId, mission])

  // Each time new answers arrive, what the players agree on fills the questions the form has empty.
  const stamp = view ? view.players.map((p) => `${p.person}@${p.at}`).join(',') : undefined
  useEffect(() => {
    if (!view || !stamp || stamp === applied) return
    const fill: DebriefAnswers = {}
    for (const [id, answer] of Object.entries(view.merge.agreed)) if (!value[id]) fill[id] = answer
    if (Object.keys(fill).length > 0) onChange({ ...value, ...fill })
    setApplied(stamp)
    // value is read once per new set of answers on purpose: later edits in the form are the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp])

  if (!view || view.players.length === 0) return null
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
      <div className="button-row">
        <button className="secondary" onClick={load}>
          Check for More
        </button>
      </div>
    </div>
  )
}
