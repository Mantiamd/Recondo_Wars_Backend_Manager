import { useState, type PointerEvent } from 'react'
import type { TeamBoard } from '../shared/board'
import { MARK_LIMITS, MARK_PAPERS, MARK_PENS, markLength, thinLine, type MapMark, type MarkPoint } from '../shared/mapMark'
import { mapSheet } from './mapImages'

// A team's board as a player reads it. The same component is the Player Access try-out in the app and the players'
// web page (src/web), so the try-out shows exactly what the players get.
//
// It is published in the clear as part of the web page's code, so it may import only types, mapImages and the map
// marks (mapMark.ts): nothing of the app's rules, guidance or catalogues. tests/webBundle.test.ts checks what the
// page imports.
//
// On the players' page the map also takes marks (`onMark`): a note pinned, grease pencil lines, a string from pin
// to pin. Each is sent to the inbox and shows on the board once the Game Master's app has taken it in and published.
// The try-out in the app gives no `onMark`, so it shows the board only.

const PEN_COLOURS: Record<string, string> = { black: '#1d1d1b', red: '#b3261e', blue: '#1f4e9c', green: '#2e6b30' }
const PAPER_COLOURS: Record<string, string> = { yellow: '#f2d649', orange: '#f0a04b', blue: '#8fb8de', tan: '#d8c3a0', green: '#9cc58c', white: '#f4f1ea', pink: '#f2a7c3', lilac: '#c7b3e5' }

export const boardTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export type SendMark = (mark: MapMark) => Promise<{ ok: boolean; message: string }>

type Tool = 'look' | 'pin' | 'pencil' | 'string'
const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'look', label: 'Look', hint: '' },
  { id: 'pin', label: 'Pin a note', hint: 'Tap the map where the note goes, write it, then Keep note. Pin as many as you like.' },
  { id: 'pencil', label: 'Grease pencil', hint: 'Pick a pencil and draw; change pencils whenever you like. Each line keeps its colour.' },
  { id: 'string', label: 'Pin and string', hint: 'Tap from pin to pin to run a string; it measures as you go. New string starts another.' }
]

// What the player has put on the map but not sent yet. Each piece names its map, so work on two maps can wait together.
interface DraftNote {
  map: string
  pos: MarkPoint
  paper: string
  title: string
  body: string
}
interface DraftLine {
  map: string
  sheet: string
  pen: string
  points: MarkPoint[]
}
interface DraftString {
  map: string
  points: MarkPoint[]
}

const round = ([x, y]: MarkPoint): MarkPoint => [Math.round(x), Math.round(y)]
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

// Everything waiting, as the marks to send: each note and each string on its own, and the lines of one map and
// overlay together, split so that no mark is too big for the inbox.
export function marksOf(notes: DraftNote[], lines: DraftLine[], strings: DraftString[]): MapMark[] {
  const marks: MapMark[] = notes.map((n) => ({ op: 'pin', map: n.map, pos: round(n.pos), paper: n.paper, title: n.title, body: n.body }))
  const groups = new Map<string, DraftLine[]>()
  for (const l of lines) groups.set(`${l.map}|${l.sheet}`, [...(groups.get(`${l.map}|${l.sheet}`) ?? []), l])
  for (const group of groups.values()) {
    let batch: { pen: string; points: MarkPoint[] }[] = []
    const flush = () => {
      if (batch.length > 0) marks.push({ op: 'lines', map: group[0]!.map, sheet: group[0]!.sheet, strokes: batch })
      batch = []
    }
    for (const l of group) {
      const stroke = { pen: l.pen, points: l.points }
      if (batch.length >= MARK_LIMITS.strokesAtOnce || JSON.stringify([...batch, stroke]).length > MARK_BYTES - 500) flush()
      batch.push(stroke)
    }
    flush()
  }
  for (const str of strings) marks.push({ op: 'string', map: str.map, points: str.points.map(round) })
  return marks
}
// The most a mark may weigh when sent, under the inbox's limit with room for the signature.
const MARK_BYTES = 14_000

const lengthText = (metres: number) => (metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`)

function BoardMap({ board, onMark }: { board: TeamBoard; onMark?: SendMark }) {
  const [mapName, setMapName] = useState(board.map.maps[0]?.worldName)
  const [showOld, setShowOld] = useState(false)
  const [open, setOpen] = useState<string>()
  const [tool, setTool] = useState<Tool>('look')
  const [pinAt, setPinAt] = useState<MarkPoint>()
  const [pinText, setPinText] = useState({ title: '', body: '', paper: MARK_PAPERS[0] as string })
  const [draftNotes, setDraftNotes] = useState<DraftNote[]>([])
  const [lines, setLines] = useState<DraftLine[]>([])
  const [strings, setStrings] = useState<DraftString[]>([])
  const [drawing, setDrawing] = useState<MarkPoint[]>()
  const [pen, setPen] = useState<string>(MARK_PENS[1])
  const liveSheets = board.map.sheets.filter((s) => !s.old)
  const [sheetId, setSheetId] = useState(liveSheets.filter((s) => s.id !== 'standing').at(-1)?.id ?? liveSheets[0]?.id ?? 'standing')
  const [pins, setPins] = useState<MarkPoint[]>([])
  const [markMessage, setMarkMessage] = useState<{ ok: boolean; text: string }>()
  const [sending, setSending] = useState(false)
  const map = board.map.maps.find((m) => m.worldName === mapName)
  if (!map) return null
  const sheet = mapSheet(map.worldName)
  const frame = sheet?.frame ?? { left: 0, top: 0, right: 1, bottom: 1 }
  // Map metres to fractions of the sheet image, north up.
  const fx = (x: number) => frame.left + (x / map.worldSize) * (frame.right - frame.left)
  const fy = (y: number) => frame.top + (1 - y / map.worldSize) * (frame.bottom - frame.top)
  const line = (points: MarkPoint[]) => points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')
  // Where the pointer is, in map metres, kept inside the terrain.
  const metresAt = (e: PointerEvent<HTMLDivElement>): MarkPoint => {
    const box = e.currentTarget.getBoundingClientRect()
    const u = (e.clientX - box.left) / box.width
    const v = (e.clientY - box.top) / box.height
    const clamp = (n: number) => Math.min(map.worldSize, Math.max(0, n))
    return [clamp(((u - frame.left) / (frame.right - frame.left)) * map.worldSize), clamp((1 - (v - frame.top) / (frame.bottom - frame.top)) * map.worldSize)]
  }
  const notes = board.map.notes.filter((n) => n.map === map.worldName && (showOld || !n.old))
  const note = board.map.notes.find((n) => n.key === open)

  const choose = (next: Tool) => {
    setTool(next)
    setMarkMessage(undefined)
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const at = metresAt(e)
    if (tool === 'pin') setPinAt(at)
    else if (tool === 'string' && pins.length < MARK_LIMITS.stringPins) setPins([...pins, at])
    else if (tool === 'pencil' && lines.length < MARK_LIMITS.strokesAtOnce) {
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrawing([at])
    }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drawing && drawing.length < MARK_LIMITS.strokePoints * 4) setDrawing([...drawing, metresAt(e)])
  }
  const up = () => {
    if (!drawing) return
    const kept = thinLine(drawing, map.worldSize / 800).slice(0, MARK_LIMITS.strokePoints)
    if (kept.length >= 2) setLines([...lines, { map: map.worldName, sheet: sheetId, pen, points: kept }])
    setDrawing(undefined)
  }
  // The string being run now counts as waiting once it has two pins.
  const allStrings = [...strings, ...(pins.length >= 2 ? [{ map: map.worldName, points: pins }] : [])]
  const waiting = [draftNotes.length ? count(draftNotes.length, 'note') : '', lines.length ? count(lines.length, 'line') : '', allStrings.length ? count(allStrings.length, 'string') : '']
    .filter(Boolean)
    .join(', ')
  const keepNote = () => {
    if (!pinAt) return
    if (pinText.title.trim() === '') return setMarkMessage({ ok: false, text: 'Give the note a title.' })
    setDraftNotes([...draftNotes, { map: map.worldName, pos: pinAt, paper: pinText.paper, title: pinText.title.trim(), body: pinText.body.trim() }])
    setPinAt(undefined)
    setPinText({ ...pinText, title: '', body: '' })
    setMarkMessage(undefined)
  }
  const newString = () => {
    if (pins.length >= 2) setStrings([...strings, { map: map.worldName, points: pins }])
    setPins([])
  }
  const discard = () => {
    if (!window.confirm('Throw away everything you have not sent?')) return
    setDraftNotes([])
    setLines([])
    setStrings([])
    setPins([])
    setPinAt(undefined)
    setMarkMessage(undefined)
  }
  // Sends everything waiting, one mark at a time. What went is taken off the map; what did not stays to try again.
  const submit = async () => {
    if (!onMark) return
    const notesLeft = [...draftNotes]
    const linesLeft = [...lines]
    const stringsLeft = [...allStrings]
    const marks = marksOf(notesLeft, linesLeft, stringsLeft)
    setSending(true)
    setMarkMessage(undefined)
    let sent = 0
    let failed: string | undefined
    for (const mark of marks) {
      const result = await onMark(mark)
      if (!result.ok) {
        failed = result.message
        break
      }
      sent++
      if (mark.op === 'pin') notesLeft.shift()
      else if (mark.op === 'string') stringsLeft.shift()
      else {
        // The lines just sent, known by their own points.
        const gone = new Set(mark.strokes.map((stroke) => stroke.points))
        for (let i = linesLeft.length - 1; i >= 0; i--) if (gone.has(linesLeft[i]!.points)) linesLeft.splice(i, 1)
      }
    }
    setDraftNotes(notesLeft)
    setLines(linesLeft)
    setStrings(stringsLeft)
    setPins([])
    setSending(false)
    setMarkMessage(
      failed
        ? { ok: false, text: `${sent > 0 ? `Sent ${sent} of ${marks.length}; the rest is still on the map. ` : ''}${failed}` }
        : { ok: true, text: 'Sent. It shows on the map once the Game Master’s app has taken it in and published.' }
    )
  }

  return (
    <section className="panel">
      <h2>Operations Map</h2>
      {onMark && (
        <div className="button-row">
          {TOOLS.map((t) => (
            <button key={t.id} className={tool === t.id ? '' : 'secondary'} onClick={() => choose(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {onMark && tool !== 'look' && <p className="muted">{TOOLS.find((t) => t.id === tool)!.hint} What you send shows on the board once the Game Master&apos;s app has taken it in and published.</p>}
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
          {/* What the player has drawn but not sent yet. */}
          {[...lines.filter((l) => l.map === map.worldName), ...(drawing ? [{ pen, points: drawing }] : [])].map((l, i) => (
            <polyline key={`new${i}`} points={line(l.points)} fill="none" stroke={PEN_COLOURS[l.pen] ?? '#000'} strokeWidth={2.5} strokeOpacity={0.75} vectorEffect="non-scaling-stroke" />
          ))}
          {[...strings.filter((str) => str.map === map.worldName).map((str) => str.points), pins].map((points, i) =>
            points.length > 1 ? <polyline key={`str${i}`} points={line(points)} fill="none" stroke="#7a1f1f" strokeWidth={2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" /> : null
          )}
          {[...strings.filter((str) => str.map === map.worldName).flatMap((str) => str.points), ...pins, ...(pinAt ? [pinAt] : [])].map(([x, y], i) => (
            <circle key={`pin${i}`} cx={fx(x)} cy={fy(y)} r={0.004} fill="#b3261e" stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" />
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
        {draftNotes
          .filter((n) => n.map === map.worldName)
          .map((n, i) => (
            <div
              key={`draft${i}`}
              title={`${n.title} (not sent yet)`}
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
                border: '1px dashed #1d1d1b',
                opacity: 0.85
              }}
            >
              {n.title}
            </div>
          ))}
        {onMark && tool !== 'look' && (
          <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ position: 'absolute', inset: 0, cursor: 'crosshair', touchAction: 'none' }} />
        )}
      </div>
      {onMark && tool === 'pin' && pinAt && (
        <div className="result">
          <label className="field">
            Note
            <input value={pinText.title} maxLength={MARK_LIMITS.title} onChange={(e) => setPinText({ ...pinText, title: e.target.value })} />
          </label>
          <label className="field">
            Detail
            <textarea value={pinText.body} maxLength={MARK_LIMITS.body} rows={3} onChange={(e) => setPinText({ ...pinText, body: e.target.value })} />
          </label>
          <div className="button-row">
            {MARK_PAPERS.map((p) => (
              <button key={p} title={p} aria-label={`${p} paper`} onClick={() => setPinText({ ...pinText, paper: p })} style={{ background: PAPER_COLOURS[p], color: '#1d1d1b', outline: pinText.paper === p ? '2px solid #1d1d1b' : 'none' }}>
                {p}
              </button>
            ))}
          </div>
          <div className="button-row">
            <button onClick={keepNote}>Keep note</button>
            <button className="secondary" onClick={() => setPinAt(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {onMark && tool === 'pencil' && (
        <div className="button-row">
          {MARK_PENS.map((p) => (
            <button key={p} aria-label={`${p} pencil`} onClick={() => setPen(p)} style={{ background: PEN_COLOURS[p], color: '#fff', outline: pen === p ? '2px solid #f2d649' : 'none' }}>
              {p}
            </button>
          ))}
          {liveSheets.length > 1 && (
            <label>
              Overlay{' '}
              <select value={sheetId} onChange={(e) => setSheetId(e.target.value)}>
                {liveSheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="secondary" onClick={() => setLines(lines.slice(0, -1))} disabled={lines.length === 0}>
            Undo last line
          </button>
        </div>
      )}
      {onMark && tool === 'string' && (
        <div className="button-row">
          <span>
            {pins.length} {pins.length === 1 ? 'pin' : 'pins'}
            {pins.length > 1 ? `, ${lengthText(markLength(pins))}` : ''}
          </span>
          <button className="secondary" onClick={newString} disabled={pins.length < 2}>
            New string
          </button>
          <button className="secondary" onClick={() => setPins(pins.slice(0, -1))} disabled={pins.length === 0}>
            Undo last pin
          </button>
        </div>
      )}
      {onMark && waiting && (
        <div className="button-row">
          <span className="muted">Not sent yet: {waiting}.</span>
          <button onClick={() => void submit()} disabled={sending}>
            {sending ? 'Sending…' : 'Submit work'}
          </button>
          <button className="secondary" onClick={discard} disabled={sending}>
            Discard
          </button>
        </div>
      )}
      {markMessage && <p className={markMessage.ok ? 'ok' : 'issues error'}>{markMessage.ok ? '✓' : '✗'} {markMessage.text}</p>}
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

export function BoardView({ board, onMark }: { board: TeamBoard; onMark?: SendMark }) {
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

      <BoardMap board={board} {...(onMark ? { onMark } : {})} />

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
