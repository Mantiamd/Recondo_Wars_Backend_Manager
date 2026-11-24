import { useState } from 'react'
import type { TeamBoard } from '../shared/board'
import { mapSheet } from './mapImages'

// A team's board as a player reads it. The same component is the Player Access try-out in the app and the players'
// web page (src/web), so the try-out shows exactly what the players get.
//
// It is published in the clear as part of the web page's code, so it may import only types and mapImages: nothing
// of the app's rules, guidance or catalogues. tests/webBundle.test.ts checks what the page imports.

const PEN_COLOURS: Record<string, string> = { black: '#1d1d1b', red: '#b3261e', blue: '#1f4e9c', green: '#2e6b30' }
const PAPER_COLOURS: Record<string, string> = { yellow: '#f2d649', orange: '#f0a04b', blue: '#8fb8de', tan: '#d8c3a0', green: '#9cc58c', white: '#f4f1ea', pink: '#f2a7c3', lilac: '#c7b3e5' }

export const boardTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function BoardMap({ board }: { board: TeamBoard }) {
  const [mapName, setMapName] = useState(board.map.maps[0]?.worldName)
  const [showOld, setShowOld] = useState(false)
  const [open, setOpen] = useState<string>()
  const map = board.map.maps.find((m) => m.worldName === mapName)
  if (!map) return null
  const sheet = mapSheet(map.worldName)
  const frame = sheet?.frame ?? { left: 0, top: 0, right: 1, bottom: 1 }
  // Map metres to fractions of the sheet image, north up.
  const fx = (x: number) => frame.left + (x / map.worldSize) * (frame.right - frame.left)
  const fy = (y: number) => frame.top + (1 - y / map.worldSize) * (frame.bottom - frame.top)
  const notes = board.map.notes.filter((n) => n.map === map.worldName && (showOld || !n.old))
  const note = board.map.notes.find((n) => n.key === open)
  return (
    <section className="panel">
      <h2>Operations Map</h2>
      <div className="button-row">
        {board.map.maps.length > 1 &&
          board.map.maps.map((m) => (
            <button key={m.worldName} className={m.worldName === mapName ? '' : 'secondary'} onClick={() => setMapName(m.worldName)}>
              {m.label}
            </button>
          ))}
        <label>
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show finished business
        </label>
      </div>
      <div style={{ position: 'relative', width: '100%', maxWidth: 1000, aspectRatio: '1 / 1', background: '#efe9d8', overflow: 'hidden' }}>
        {sheet && <img src={sheet.src} alt={`Map sheet of ${map.label}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
          {board.map.strokes
            .filter((s) => s.map === map.worldName)
            .map((s) => (
              <polyline key={s.id} points={s.points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')} fill="none" stroke={PEN_COLOURS[s.pen] ?? '#000'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ))}
          {board.map.strings
            .filter((s) => s.map === map.worldName)
            .map((s) => (
              <polyline key={`s${s.id}`} points={s.points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')} fill="none" stroke="#7a1f1f" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            ))}
          {notes
            .filter((n) => n.area)
            .map((n) => (
              <rect key={n.key} x={fx(n.area!.sw[0])} y={fy(n.area!.ne[1])} width={fx(n.area!.ne[0]) - fx(n.area!.sw[0])} height={fy(n.area!.sw[1]) - fy(n.area!.ne[1])} fill="none" stroke="#b8860b" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
            ))}
        </svg>
        {notes
          .filter((n) => !n.area)
          .map((n) => (
            <button
              key={n.key}
              title={n.title}
              onClick={() => setOpen(n.key)}
              style={{
                position: 'absolute',
                left: `${fx(n.pos[0]) * 100}%`,
                top: `${fy(n.pos[1]) * 100}%`,
                transform: 'translate(-50%, -100%)',
                padding: '2px 6px',
                fontSize: 11,
                maxWidth: 140,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                background: PAPER_COLOURS[n.paper] ?? '#fff',
                color: '#1d1d1b',
                border: '1px solid #00000055',
                opacity: n.old ? 0.6 : 1
              }}
            >
              {n.stamp ? `${n.stamp}: ` : ''}
              {n.title}
            </button>
          ))}
      </div>
      {note && (
        <div className="result">
          <h3>{note.title}</h3>
          <p>
            <strong>Who:</strong> {note.who}
            <br />
            <strong>What:</strong> {note.what}
            <br />
            <strong>When:</strong> {note.when}
            <br />
            <strong>Where:</strong> {note.where}
          </p>
          {note.text && <p style={{ whiteSpace: 'pre-wrap' }}>{note.text}</p>}
          {note.facts.length > 0 && (
            <ul>
              {note.facts.map((f, i) => (
                <li key={i}>
                  {f.label}: {f.value}
                </li>
              ))}
            </ul>
          )}
          <button className="secondary" onClick={() => setOpen(undefined)}>
            Close
          </button>
        </div>
      )}
    </section>
  )
}

export function BoardView({ board }: { board: TeamBoard }) {
  return (
    <>
      <section className="panel">
        <h1>
          {board.team.name}: {board.campaign.name}
        </h1>
        <p className="muted">
          Board as of {boardTime(board.publishedAt)}. It does not change until the Game Master publishes again. Game time {board.gameTimeText}.
        </p>
        <h2>Roster</h2>
        <ul>
          {board.roster.map((p, i) => (
            <li key={i}>
              {[p.rank, p.name].filter(Boolean).join(' ')}
              {p.role ? `, ${p.role}` : ''} ({p.status})
            </li>
          ))}
        </ul>
      </section>

      {board.order && (
        <section className="panel">
          <h2>{board.order.title}</h2>
          {board.order.sections.map((s, i) => (
            <div key={i}>
              <h3>{s.heading}</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p>
            </div>
          ))}
        </section>
      )}

      <section className="panel">
        <h2>Leads and taskings</h2>
        {board.items.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          board.items.map((item) => (
            <div key={item.id} className="result" style={{ opacity: item.active ? 1 : 0.7 }}>
              <h3>
                {item.type}: {item.target}
              </h3>
              <p className="muted">
                {item.status}
                {item.grid ? `, grid ${item.grid}` : ''}
                {item.expiresCycle !== undefined ? `, good until cycle ${item.expiresCycle}` : ''}
              </p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{item.summary}</p>
              {item.response && <p className="muted">{item.response}</p>}
            </div>
          ))
        )}
      </section>

      <section className="panel">
        <h2>Intelligence</h2>
        {board.reports.length === 0 && board.spotReports.length === 0 && <p className="muted">None.</p>}
        {board.reports.map((r) => (
          <div key={`r${r.id}`} className="result">
            <h3>{r.subject}</h3>
            <p className="muted">
              {r.source}, graded {r.grade}, cycle {r.cycle}
              {r.grid ? `, grid ${r.grid}` : ''}
            </p>
            <p style={{ whiteSpace: 'pre-wrap' }}>{r.body}</p>
          </div>
        ))}
        {board.spotReports.length > 0 && (
          <>
            <h3>Spot reports held</h3>
            <ul>
              {board.spotReports.map((s) => (
                <li key={`s${s.id}`} style={{ opacity: s.old ? 0.6 : 1 }}>
                  {s.belief} ({s.status}
                  {s.grade ? `, ${s.grade}` : ''}
                  {s.grid ? `, grid ${s.grid}` : ''})
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <BoardMap board={board} />

      {board.afterAction && (
        <section className="panel">
          <h2>After action report: {board.afterAction.title}</h2>
          <p className="muted">
            {board.afterAction.days} {board.afterAction.days === 1 ? 'day' : 'days'}. Went: {board.afterAction.party.map((p) => `${p.name} (${p.status})`).join(', ') || 'not recorded'}.
          </p>
          <ul>
            {board.afterAction.report.tasks.map((t, i) => (
              <li key={i}>
                {t.name || t.task}: {t.outcomeText}
                {t.details.length > 0 && <ul>{t.details.map((d, j) => <li key={j}>{d}</li>)}</ul>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {board.debrief && (
        <section className="panel">
          <h2>Debrief: {board.debrief.title}</h2>
          <p className="muted">The questions for when you are back. Sending answers from here comes later.</p>
          <ol>
            {board.debrief.questions.map((q) => (
              <li key={q.id}>{q.question}</li>
            ))}
          </ol>
        </section>
      )}

      <section className="panel">
        <h2>Unit Journal</h2>
        {board.journal.background && (
          <div className="result">
            <h3>{board.journal.background.title}</h3>
            <p style={{ whiteSpace: 'pre-wrap' }}>{board.journal.background.text}</p>
          </div>
        )}
        {board.journal.entries.map((e, i) => (
          <div key={i} className="result">
            <h3>{e.title}</h3>
            <p style={{ whiteSpace: 'pre-wrap' }}>{e.text}</p>
          </div>
        ))}
        {!board.journal.background && board.journal.entries.length === 0 && <p className="muted">Nothing written yet.</p>}
      </section>
    </>
  )
}
