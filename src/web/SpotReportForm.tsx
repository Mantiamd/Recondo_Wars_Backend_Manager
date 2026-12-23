import { useState } from 'react'
import type { TeamBoard } from '../shared/board'
import type { SignInKeys } from '../shared/boardCrypto'
import { cleanSpot, SPOT_FIELDS, type SpotKey } from '../shared/spotReport'
import { useKept } from '../renderer/kept'
import { sendToInbox } from './send'

// The spot report form on the players' page (docs/OPEN_BOARDS_PROPOSAL.md section 7): SALUTE, signed with the
// player's own key and sent to the team's inbox. The Game Master's app takes it in the next time it collects the
// inbox (every few minutes while it is open), and the next board shows it among the spot reports held.
//
// Published in the clear: imports only the board's types, the signing and the spot report rules.

const SENT = 'rwbm-sent'
const EMPTY: Record<SpotKey, string> = { size: '', activity: '', location: '', unit: '', time: '', equipment: '' }

interface Sent {
  at: string
  text: string
}

const sentList = (): Sent[] => {
  try {
    return JSON.parse(localStorage.getItem(SENT) ?? '[]') as Sent[]
  } catch {
    return []
  }
}

export function SpotReportForm({ board, keys }: { board: TeamBoard; keys: SignInKeys }) {
  // What is typed is this team's own: another team's tab has a report of its own (kept.ts).
  const mine = `spot ${board.site ?? ''} ${board.team.id} `
  const [fields, setFields] = useKept(`${mine}fields`, EMPTY)
  const maps = board.map.maps
  const [map, setMap] = useState(maps[0]?.worldName ?? '')
  const [message, setMessage] = useKept<{ ok: boolean; text: string } | undefined>(`${mine}message`, undefined)
  const [busy, setBusy] = useKept(`${mine}busy`, false)
  const [sent, setSent] = useState<Sent[]>(sentList)
  if (!board.inbox) return null

  const send = async () => {
    const checked = cleanSpot({ ...fields, map }, maps.map((m) => m.worldName))
    if ('problem' in checked) return setMessage({ ok: false, text: checked.problem })
    setBusy(true)
    setMessage(undefined)
    try {
      const submission = await sendToInbox(board, keys, 'spot', checked.value)
      const kept = [{ at: submission.sentAt, text: SPOT_FIELDS.filter(({ key }) => checked.value[key]).map(({ letter, key }) => `${letter}: ${checked.value[key]}`).join(' · ') }, ...sent].slice(0, 20)
      try {
        localStorage.setItem(SENT, JSON.stringify(kept))
      } catch {
        // Storage refused: the report was still sent.
      }
      setSent(kept)
      setFields(EMPTY)
      setMessage({ ok: true, text: 'Sent. It shows among the spot reports on the board once the Game Master’s app has taken it in and published.' })
    } catch (error) {
      setMessage({ ok: false, text: `Not sent: ${error instanceof Error ? error.message : String(error)}. Try again in a moment.` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h2>Send a spot report</h2>
      <p className="muted">SALUTE. Leave out any part you do not know. Give a grid under Location and it is pinned on the Operations Map.</p>
      {SPOT_FIELDS.map(({ key, letter, label, hint }) => (
        <label key={key} className="field">
          {letter}: {label} <span className="muted">({hint})</span>
          <input value={fields[key]} maxLength={300} onChange={(e) => setFields((now) => ({ ...now, [key]: e.target.value }))} />
        </label>
      ))}
      {maps.length > 1 && (
        <label className="field">
          Map
          <select value={map} onChange={(e) => setMap(e.target.value)}>
            {maps.map((m) => (
              <option key={m.worldName} value={m.worldName}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="button-row">
        <button onClick={() => void send()} disabled={busy}>
          {busy ? 'Sending…' : 'Send Spot Report'}
        </button>
      </div>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {sent.length > 0 && (
        <details>
          <summary>Sent from this device ({sent.length})</summary>
          <ul>
            {sent.map((s, i) => (
              <li key={i}>
                <span className="muted">{new Date(s.at).toLocaleString()}</span> {s.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
