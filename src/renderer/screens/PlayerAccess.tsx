import { useEffect, useState } from 'react'
import type { TeamBoard } from '../../shared/board'
import { openSite } from '../../shared/boardCrypto'
import type { CampaignSummary } from '../../shared/campaign'
import { formatGameTime } from '../../shared/mission'
import type { PlayerAccessView } from '../../shared/playerAccess'
import { Busy } from '../Hourglass'

// Player Access (docs/PLAYER_ACCESS_PROPOSAL.md): the Game Master issues each player a personal code that opens
// their team's board in a browser. Nothing is published yet (step 3); the try-out below builds and encrypts every
// board exactly as a Publish would, and opens one with a code the same way the players' page will, so the whole
// path can be checked on this PC.

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function Codes({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const [issued, setIssued] = useState<{ name: string; code: string }>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const issue = async (id: number, name: string) => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.issuePlayerCode(campaign.id, id)
    setBusy(false)
    if (!result.ok) return setMessage(result.message)
    onView(result.view)
    if (result.code) setIssued({ name, code: result.code })
  }
  const revoke = async (id: number) => {
    const result = await window.rwbm.revokePlayerCode(campaign.id, id)
    if (!result.ok) return setMessage(result.message)
    onView(result.view)
    setIssued(undefined)
  }

  return (
    <section className="panel">
      <h2>Codes</h2>
      <p className="muted">
        A code belongs to one person and opens the board of the team they are in. Give each player theirs privately. A code is shown once, when you issue it:
        the app keeps only keys made from it and cannot show it again. Issue a new one if a player loses theirs. Revoking a code, or issuing a new one, takes
        effect at the next Publish.
      </p>
      {issued && (
        <div className="result">
          <h2>Code for {issued.name}</h2>
          <p style={{ fontFamily: 'monospace', fontSize: '1.6em', letterSpacing: '0.1em', margin: '0.3em 0' }}>{issued.code}</p>
          <p className="muted">Write it down or send it to {issued.name} now. It is not shown again.</p>
          <div className="button-row">
            <button className="secondary" onClick={() => void navigator.clipboard.writeText(issued.code)}>
              Copy
            </button>
            <button className="secondary" onClick={() => setIssued(undefined)}>
              Done
            </button>
          </div>
        </div>
      )}
      {view.people.length === 0 ? (
        <p>There is no one in the task organization yet. Add your people under Task Organization first.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Team</th>
              <th>Status</th>
              <th>Code</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {view.people.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.teamName ?? <span className="muted">No team</span>}</td>
                <td>{p.status}</td>
                <td>{p.issuedAt ? `Issued ${when(p.issuedAt)}` : <span className="muted">None</span>}</td>
                <td>
                  <div className="button-row">
                    <button className="secondary" disabled={busy || p.team === undefined} onClick={() => void issue(p.id, p.name)}>
                      {p.issuedAt ? 'Issue a new code' : 'Issue code'}
                    </button>
                    {p.issuedAt && (
                      <button className="danger" onClick={() => window.confirm(`Revoke ${p.name}'s code? It stops opening the board at the next Publish.`) && void revoke(p.id)}>
                        Revoke
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {busy && <Busy>Making the code…</Busy>}
      {message && <p className="issues error">✗ {message}</p>}
    </section>
  )
}

function BoardView({ board, publishedAt }: { board: TeamBoard; publishedAt: string }) {
  return (
    <div className="result">
      <h2>
        {board.team.name}: {board.campaign.name}
      </h2>
      <p className="muted">
        Board as of {when(publishedAt)} (version {board.version}). Game time {formatGameTime(board.gameTime)}.
      </p>
      <h3>Roster</h3>
      <ul>
        {board.roster.map((p, i) => (
          <li key={i}>
            {[p.rank, p.name].filter(Boolean).join(' ')}
            {p.role ? `, ${p.role}` : ''} ({p.status})
          </li>
        ))}
      </ul>
      {board.order && (
        <>
          <h3>Order: {board.order.title}</h3>
          {board.order.sections.map((s, i) => (
            <p key={i}>
              <strong>{s.heading}</strong> {s.body}
            </p>
          ))}
        </>
      )}
      <h3>Leads and taskings ({board.items.length})</h3>
      <ul>
        {board.items.map((item) => (
          <li key={item.id}>
            {item.type}: {item.target} ({item.status})
          </li>
        ))}
      </ul>
      <h3>Intel reports ({board.reports.length}) and spot reports ({board.spotReports.length})</h3>
      <ul>
        {board.reports.map((r) => (
          <li key={`r${r.id}`}>
            {r.subject} ({r.source}, {r.grade})
          </li>
        ))}
        {board.spotReports.map((s) => (
          <li key={`s${s.id}`}>
            {s.belief} ({s.status})
          </li>
        ))}
      </ul>
      {board.afterAction && (
        <>
          <h3>After action report: {board.afterAction.title}</h3>
          <ul>
            {board.afterAction.report.tasks.map((t, i) => (
              <li key={i}>
                {t.name || t.task}: {t.outcomeText}
              </li>
            ))}
          </ul>
        </>
      )}
      {board.debrief && <p>Debrief open for {board.debrief.title}: {board.debrief.questions.length} questions.</p>}
      <p className="muted">
        Operations Map: {board.map.notes.length} notes, {board.map.strokes.length} pencil lines, {board.map.strings.length} strings. Unit Journal:{' '}
        {board.journal.entries.length} entries{board.journal.background ? ' and the background' : ''}.
      </p>
    </div>
  )
}

function TryCode({ campaign }: { campaign: CampaignSummary }) {
  const [files, setFiles] = useState<Record<string, string>>()
  const [summary, setSummary] = useState<string>()
  const [code, setCode] = useState('')
  const [opened, setOpened] = useState<{ board: TeamBoard; publishedAt: string }>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState<string>()

  const build = async () => {
    setBusy('Building and encrypting the boards…')
    setMessage(undefined)
    setOpened(undefined)
    const result = await window.rwbm.previewBoards(campaign.id)
    setBusy(undefined)
    if (!result.ok) return setMessage(result.message)
    setFiles(result.files)
    setSummary(`${result.boards} ${result.boards === 1 ? 'board' : 'boards'} for ${result.players} ${result.players === 1 ? 'player' : 'players'}, as they would be published now.`)
  }
  const open = async () => {
    if (!files) return
    setBusy('Opening the board with that code…')
    setMessage(undefined)
    setOpened(undefined)
    // The same steps the players' page takes, over the files just built.
    const result = await openSite(code, async (path) => files[path])
    setBusy(undefined)
    if (!result.ok) return setMessage(result.message)
    setOpened({ board: result.board, publishedAt: result.publishedAt })
  }

  return (
    <section className="panel">
      <h2>Try a code</h2>
      <p className="muted">
        Builds every team&apos;s board and encrypts it exactly as a Publish would, without sending anything anywhere. Then type a code to open a board the way a
        player&apos;s browser will. Use it to check what a team will see before you publish.
      </p>
      <div className="button-row">
        <button onClick={() => void build()} disabled={busy !== undefined}>
          {files ? 'Build the boards again' : 'Build the boards'}
        </button>
        {summary && <span className="ok">✓ {summary}</span>}
      </div>
      {files && (
        <div className="field-row">
          <label className="field">
            Code
            <input value={code} placeholder="XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void open()} />
          </label>
          <div className="button-row">
            <button onClick={() => void open()} disabled={busy !== undefined || code.trim() === ''}>
              Open board
            </button>
          </div>
        </div>
      )}
      {busy && <Busy>{busy}</Busy>}
      {message && <p className="issues error">✗ {message}</p>}
      {opened && <BoardView board={opened.board} publishedAt={opened.publishedAt} />}
    </section>
  )
}

export function PlayerAccess({ campaign }: { campaign: CampaignSummary }) {
  const [view, setView] = useState<PlayerAccessView>()

  useEffect(() => {
    void window.rwbm.playerAccess(campaign.id).then(setView)
  }, [campaign.id])

  return (
    <>
      <section className="panel">
        <h1>Player Access</h1>
        <p className="muted">
          Your players will read their own team&apos;s board in a web browser: the order, leads or taskings, reports, the Operations Map, the after action report
          and the journal, and nothing of the enemy. Each board is encrypted, and only that team&apos;s codes open it. Publishing to the web comes next; for now you
          can issue codes and try them here.
        </p>
      </section>
      {view ? <Codes campaign={campaign} view={view} onView={setView} /> : <section className="panel">Loading…</section>}
      <TryCode campaign={campaign} />
    </>
  )
}
