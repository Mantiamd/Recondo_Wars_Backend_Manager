import { useState } from 'react'
import type { TeamBoard } from '../shared/board'
import type { SignInKeys } from '../shared/boardCrypto'
import type { DebriefAnswers } from '../shared/debriefForm'
import { DebriefForm } from '../renderer/DebriefForm'
import { sendToInbox } from './send'

// Each player's own debrief on the players' page (docs/PLAYER_ACCESS_PROPOSAL.md section 7): the same questions and
// form as After Action, less the game master's own. The answers go to the inbox; on After Action, what the players
// agree on is taken as the team's and where they differ the person filling in the debrief chooses. Sending again
// replaces this player's earlier answers. A draft is kept on this device until it is sent.
//
// Published in the clear: imports only the board's types, the encryption, the debrief form and its types.

export const draftKey = (board: TeamBoard) => `rwbm-debrief-${board.site ?? ''}-${board.team.id}-${board.debrief?.mission ?? 0}`

const readDraft = (key: string): DebriefAnswers => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as DebriefAnswers
  } catch {
    return {}
  }
}

// `draftKey` is also what tells one form from the next on the page (main.tsx): another team's debrief, or the next
// mission's, is a form of its own.
export function DebriefSend({ board, keys }: { board: TeamBoard; keys: SignInKeys }) {
  const key = draftKey(board)
  const [answers, setAnswers] = useState<DebriefAnswers>(() => readDraft(key))
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  const debrief = board.debrief
  if (!debrief || !board.inbox) return null

  const change = (next: DebriefAnswers) => {
    setAnswers(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Storage refused: the draft lives only while the page is open.
    }
  }
  const send = async () => {
    if (Object.keys(answers).length === 0) return setMessage({ ok: false, text: 'Answer at least one question first.' })
    setBusy(true)
    setMessage(undefined)
    try {
      await sendToInbox(board, keys, 'debrief', { mission: debrief.mission, answers })
      setMessage({ ok: true, text: 'Sent. Whoever fills in the debrief sees it on After Action. Change anything and send again to replace your answers.' })
    } catch (error) {
      setMessage({ ok: false, text: `Not sent: ${error instanceof Error ? error.message : String(error)}. Try again in a moment.` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h2>Your debrief: {debrief.title}</h2>
      <p className="muted">
        Every question is optional. Answer what you saw yourself; the team&apos;s answers are put together on After Action, and where you and the others
        differ, the one filling it in chooses.
      </p>
      <DebriefForm form={{ questions: debrief.questions, prefill: {}, things: debrief.things, hows: debrief.hows }} value={answers} onChange={change} />
      <div className="button-row">
        <button onClick={() => void send()} disabled={busy}>
          {busy ? 'Sending…' : 'Send My Debrief'}
        </button>
      </div>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
