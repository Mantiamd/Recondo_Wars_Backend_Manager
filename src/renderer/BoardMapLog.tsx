import { useState } from 'react'
import type { TeamBoard } from '../shared/board'
import { campaignDay, clockOf, ELEMENT_LABELS, ELEMENT_PINS, MARK_LIMITS, markLength, type MapMark, type MarkElement, type MarkPoint } from '../shared/mapMark'
import type { MapReply, MapString, Stroke, TocNote } from '../shared/tocMap'

// The Operations Map organized (the user, 13 December 2026): every note, symbol, line and string on the board as one
// list, the Map Log beside the map, grouped by campaign day and filtered by who placed it (Ground, Air, Boat or the
// TOC); and the detail panel each opens into, with what its maker wrote of it, the marks linked to it and the replies
// under it.
//
// It is part of the players' page, so like BoardView it imports only types and the map marks (mapMark.ts);
// tests/webBundle.test.ts checks it.

type Board = TeamBoard['map']

// Who placed a mark, as the Map Log's filters have it: an element, the TOC (the game master and every note the app
// pins), or a player who did not say (a mark from before elements were kept).
export type MarkGroup = MarkElement | 'toc' | 'unsaid'
export const GROUPS: { id: MarkGroup; label: string }[] = [
  { id: 'ground', label: 'Ground' },
  { id: 'air', label: 'Air' },
  { id: 'boat', label: 'Boat' },
  { id: 'toc', label: 'TOC' },
  { id: 'unsaid', label: 'Not said' }
]
export const groupColour = (g: MarkGroup): string => (g === 'unsaid' ? '#8a8a8a' : ELEMENT_PINS[g])

export interface MarkEntry {
  // The mark's key: a note's own, "line:12", "string:4", or "live:<inbox key>:<index>" for one still live.
  key: string
  kind: 'note' | 'symbol' | 'area' | 'line' | 'string'
  title: string
  who: string
  group: MarkGroup
  // A player's mark (which a player may erase), and who placed it, for the detail only its maker may write.
  player: boolean
  author: string
  gameTime?: string
  map: string
  // Where Show on Map centres, in that map's metres.
  pos: MarkPoint
  grid: string
  old: boolean
  detail: string
  note?: TocNote
  stroke?: Stroke
  string?: MapString
}

const PEN_WORDS: Record<string, string> = { black: 'Black', red: 'Red', blue: 'Blue', green: 'Green' }
const lengthText = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`)
const gridText = ([x, y]: MarkPoint) => {
  const part = (v: number) => String(Math.max(0, Math.floor(v / 10))).padStart(4, '0')
  return `${part(x)}${part(y)}`
}
export const spaced = (grid: string) => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)
const middle = (points: MarkPoint[]): MarkPoint => points[Math.floor(points.length / 2)] ?? [0, 0]

// A line's or string's key on the map.
export const lineMarkKey = (s: { id: number; live?: { key: string; index: number } }) => (s.live ? `live:${s.live.key}:${s.live.index}` : `line:${s.id}`)
export const stringMarkKey = (s: { id: number; live?: { key: string; index: number } }) => (s.live ? `live:${s.live.key}:${s.live.index}` : `string:${s.id}`)

// Every mark on the board as the Map Log lists it.
export function markEntries(map: Board): MarkEntry[] {
  const entries: MarkEntry[] = []
  for (const n of map.notes) {
    const own = n.source === 'pinned'
    const live = n.key.startsWith('live:')
    entries.push({
      key: n.key,
      kind: n.area ? 'area' : n.symbol ? 'symbol' : 'note',
      title: n.title,
      who: n.who,
      group: own ? (n.element ?? 'unsaid') : 'toc',
      player: own && (live || n.pin?.by === 'player'),
      author: live ? n.who : (n.pin?.author ?? ''),
      ...(n.gameTime ? { gameTime: n.gameTime } : {}),
      map: n.map,
      pos: n.pos as MarkPoint,
      grid: n.grid,
      old: n.old,
      detail: n.text ?? '',
      note: n
    })
  }
  for (const s of map.strokes) {
    const points = s.points as MarkPoint[]
    entries.push({
      key: lineMarkKey(s),
      kind: 'line',
      title: `${PEN_WORDS[s.pen] ?? s.pen} pencil line, ${lengthText(markLength(points))}`,
      who: s.author || (s.by === 'gm' ? 'The TOC' : 'Not recorded'),
      group: s.by === 'gm' ? 'toc' : (s.element ?? 'unsaid'),
      player: s.by === 'player',
      author: s.author ?? '',
      ...(s.gameTime ? { gameTime: s.gameTime } : {}),
      map: s.map,
      pos: middle(points),
      grid: gridText(points[0] ?? [0, 0]),
      old: false,
      detail: s.detail ?? '',
      stroke: s
    })
  }
  for (const s of map.strings) {
    const points = s.points as MarkPoint[]
    entries.push({
      key: stringMarkKey(s),
      kind: 'string',
      title: `String, ${lengthText(markLength(points))}`,
      who: s.author || (s.by === 'gm' ? 'The TOC' : 'Not recorded'),
      group: s.by === 'gm' ? 'toc' : (s.element ?? 'unsaid'),
      player: s.by === 'player',
      author: s.author ?? '',
      ...(s.gameTime ? { gameTime: s.gameTime } : {}),
      map: s.map,
      pos: middle(points),
      grid: gridText(points[0] ?? [0, 0]),
      old: false,
      detail: s.detail ?? '',
      string: s
    })
  }
  return entries
}

export const dayOfEntry = (e: { gameTime?: string }, dayOne: string | undefined) => campaignDay(e.gameTime, dayOne)

// --- Since last looked ------------------------------------------------------------------------------------------------
// What this browser has seen of a board: the marks and how many replies each had. Kept in the browser only. A board
// opened for the first time counts as all seen, so nothing old shouts "new".
export interface Seen {
  keys: string[]
  replies: Record<string, number>
}
const seenName = (board: TeamBoard) => `rwbm-seen:${board.site ?? 'here'}:${board.team.id}`
export function readSeen(board: TeamBoard): Seen | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem(seenName(board)) ?? 'null') as Seen | null
    return raw && Array.isArray(raw.keys) && typeof raw.replies === 'object' ? raw : undefined
  } catch {
    return undefined
  }
}
export function writeSeen(board: TeamBoard, seen: Seen): void {
  try {
    localStorage.setItem(seenName(board), JSON.stringify({ keys: seen.keys.slice(-3000), replies: seen.replies }))
  } catch {
    // A browser that keeps nothing shows nothing as new.
  }
}
// What a mark is known by for "seen": its place and words rather than its key, since a mark seen while live comes back
// under a stored key once published. The app's own notes keep their keys.
export function seenKeyOf(e: MarkEntry): string {
  if (e.note && e.note.source !== 'pinned') return e.key
  if (e.note) return `n|${e.map}|${e.pos.join(',')}|${e.note.title}`
  const points = (e.stroke?.points ?? e.string?.points ?? []) as MarkPoint[]
  return `${e.kind}|${e.map}|${points.length}|${points[0]?.join(',')}|${points.at(-1)?.join(',')}`
}
export const replyCounts = (replies: MapReply[]): Record<string, number> => {
  const counts: Record<string, number> = {}
  for (const r of replies) counts[r.target] = (counts[r.target] ?? 0) + 1
  return counts
}

// --- The Map Log ------------------------------------------------------------------------------------------------------

export function MapLog({ entries, dayOne, counts, isNew, open, onOpen, total, newCount, onAllSeen }: {
  entries: MarkEntry[]
  dayOne: string | undefined
  counts: Record<string, number>
  isNew: (key: string) => boolean
  open: string | undefined
  onOpen: (key: string) => void
  total: number
  newCount: number
  onAllSeen: () => void
}) {
  const [shut, setShut] = useState<Set<string>>(new Set())
  // Newest day first; within a day, latest first; undated last.
  const groups = new Map<string, { label: string; day: number; entries: MarkEntry[] }>()
  for (const e of entries) {
    const d = dayOfEntry(e, dayOne)
    const id = d ? `d${d.day}` : 'none'
    const g = groups.get(id) ?? { label: d ? d.label : 'Not dated', day: d ? d.day : -1, entries: [] }
    g.entries.push(e)
    groups.set(id, g)
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].day - a[1].day)
  return (
    <aside className="map-log" aria-label="Map Log">
      <div className="map-log-head">
        <strong>Map Log</strong>
        <span className="muted">
          {entries.length === total ? `${total} ${total === 1 ? 'mark' : 'marks'}` : `${entries.length} of ${total} marks`}
          {newCount > 0 ? ` · ${newCount} new` : ''}
        </span>
        {newCount > 0 && (
          <button className="secondary" onClick={onAllSeen}>
            Mark All Seen
          </button>
        )}
      </div>
      {ordered.length === 0 && <p className="muted">Nothing on the map with these choices.</p>}
      {ordered.map(([id, g]) => (
        <div key={id} className="map-log-day">
          <button className="map-log-day-head" onClick={() => setShut((s) => new Set(s.has(id) ? [...s].filter((x) => x !== id) : [...s, id]))}>
            {shut.has(id) ? '▸' : '▾'} {g.label} <span className="muted">({g.entries.length})</span>
          </button>
          {!shut.has(id) &&
            [...g.entries]
              .sort((a, b) => (b.gameTime ?? '').localeCompare(a.gameTime ?? ''))
              .map((e) => (
                <button key={e.key} className={['map-log-entry', e.key === open && 'chosen', e.old && 'old'].filter(Boolean).join(' ')} onClick={() => onOpen(e.key)}>
                  <span className="map-log-dot" style={{ background: groupColour(e.group) }} />
                  <span className="map-log-text">
                    <span className="map-log-title">
                      {isNew(e.key) && <span className="map-log-new">NEW</span>}
                      {e.title}
                    </span>
                    <span className="map-log-sub">
                      {[e.who, clockOf(e.gameTime), spaced(e.grid), counts[e.key] ? `${counts[e.key]} ${counts[e.key] === 1 ? 'reply' : 'replies'}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="map-log-tag" style={{ background: groupColour(e.group) }}>
                    {GROUPS.find((x) => x.id === e.group)!.label.toUpperCase()}
                  </span>
                </button>
              ))}
        </div>
      ))}
    </aside>
  )
}

// --- The detail panel -------------------------------------------------------------------------------------------------

export function MarkDetail({ entry, entries, replies, links, dayOne, me, signedIn, element, busy, send, onOpen, onShow, onErase, onLink, linking, onClose }: {
  entry: MarkEntry
  entries: MarkEntry[]
  replies: MapReply[]
  links: { id: number; other: string; by: string; live?: { key: string } }[]
  dayOne: string | undefined
  // The signed-in player's name; undefined when not signed in.
  me: string | undefined
  signedIn: boolean
  element: MarkElement | undefined
  busy: boolean
  send: (mark: MapMark, done?: () => void) => void
  onOpen: (key: string) => void
  onShow: () => void
  onErase?: () => void
  onLink: () => void
  linking: boolean
  onClose: () => void
}) {
  const [writing, setWriting] = useState<string>()
  const [reply, setReply] = useState('')
  const day = dayOfEntry(entry, dayOne)
  const n = entry.note
  const mine = signedIn && entry.player && me !== undefined && entry.author === me
  const kind = { note: 'Note', symbol: 'Map symbol', area: 'Area of operations', line: 'Grease pencil line', string: 'String' }[entry.kind]
  const titleOf = (key: string) => entries.find((e) => e.key === key)?.title ?? 'A mark no longer shown'
  return (
    <div className="result mark-detail">
      <div className="mark-detail-head">
        <h3>{entry.title}</h3>
        <span className="mark-detail-badge" style={{ background: groupColour(entry.group) }}>
          {GROUPS.find((x) => x.id === entry.group)!.label}
        </span>
      </div>
      <p className="muted">
        {[day ? `${day.label}${clockOf(entry.gameTime) ? `, ${clockOf(entry.gameTime)}` : ''}` : 'Not dated', `Grid ${spaced(entry.grid)}`, kind].join(' · ')}
      </p>
      {n ? (
        <p>
          <strong>Who:</strong> {n.who}
          <br />
          <strong>What:</strong> {n.what}
          <br />
          <strong>When:</strong> {n.when}
          <br />
          <strong>Where:</strong> {n.where}
        </p>
      ) : (
        <p>
          <strong>{entry.kind === 'line' ? 'Drawn by' : 'Run by'}:</strong> {entry.who}
        </p>
      )}
      <h4>Detail</h4>
      {writing !== undefined ? (
        <>
          <textarea value={writing} maxLength={MARK_LIMITS.body} rows={5} onChange={(e) => setWriting(e.target.value)} />
          <div className="button-row">
            <button disabled={busy} onClick={() => send({ op: 'detail', to: entry.key, text: writing.trim() }, () => setWriting(undefined))}>
              Save Detail
            </button>
            <button className="secondary" onClick={() => setWriting(undefined)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          {entry.detail ? <p style={{ whiteSpace: 'pre-wrap' }}>{entry.detail}</p> : <p className="muted">{mine ? 'Nothing written yet. Add what you saw, heard or think.' : 'Nothing written.'}</p>}
          {mine && (
            <button className="secondary" onClick={() => setWriting(entry.detail)}>
              {entry.detail ? 'Edit Detail' : 'Write Detail'}
            </button>
          )}
        </>
      )}
      {n && n.facts.length > 0 && (
        <ul>
          {n.facts.map((f, i) => (
            <li key={i}>
              {f.label}: {f.value}
            </li>
          ))}
        </ul>
      )}
      <h4>Linked marks</h4>
      {links.length === 0 && <p className="muted">None.</p>}
      <div className="button-row">
        {links.map((l) => (
          <span key={l.id} className="mark-chip">
            <button className="link" onClick={() => onOpen(l.other)}>
              {titleOf(l.other)}
            </button>
            {signedIn && l.by === 'player' && (
              <button className="link" aria-label="Take the link off" title="Take the link off" onClick={() => send(l.live ? { op: 'erase', what: 'link', live: l.live.key } : { op: 'erase', what: 'link', id: l.id })}>
                ×
              </button>
            )}
          </span>
        ))}
        {signedIn && (
          <button className="secondary" onClick={onLink}>
            {linking ? 'Cancel Link' : 'Link to Another Mark'}
          </button>
        )}
      </div>
      {linking && <p className="muted">Open the mark to link to, on the map or in the Map Log.</p>}
      <h4>
        On the wall · {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
      </h4>
      {replies.map((r) => {
        const d = dayOfEntry(r, dayOne)
        return (
          <div key={r.live ? r.live.key : r.id} className="mark-reply" style={{ borderLeftColor: groupColour(r.by === 'gm' ? 'toc' : (r.element ?? 'unsaid')) }}>
            <span className="muted">
              {[r.author || (r.by === 'gm' ? 'The TOC' : 'Not signed'), r.by === 'gm' ? 'TOC' : r.element ? ELEMENT_LABELS[r.element] : '', d ? `D${d.day} ${clockOf(r.gameTime)}`.trim() : ''].filter(Boolean).join(' · ')}
            </span>
            <p style={{ whiteSpace: 'pre-wrap', margin: '2px 0' }}>{r.body}</p>
            {signedIn && r.by === 'player' && me !== undefined && r.author === me && (
              <button className="link" onClick={() => window.confirm('Erase your reply? It goes for everyone.') && send(r.live ? { op: 'erase', what: 'reply', live: r.live.key } : { op: 'erase', what: 'reply', id: r.id })}>
                Erase reply
              </button>
            )}
          </div>
        )
      })}
      {signedIn && (
        <>
          <label className="field">
            Add to this mark
            <textarea value={reply} maxLength={MARK_LIMITS.reply} rows={2} placeholder="What did you see?" onChange={(e) => setReply(e.target.value)} />
          </label>
          {!element && <p className="muted">Choose Ground, Air or Boat above the map first.</p>}
        </>
      )}
      <div className="button-row">
        {signedIn && (
          <button disabled={busy || reply.trim() === '' || !element} onClick={() => send({ op: 'reply', to: entry.key, text: reply.trim() }, () => setReply(''))}>
            Add Reply
          </button>
        )}
        <button className="secondary" onClick={onShow}>
          Show on Map
        </button>
        {onErase && (
          <button className="danger" disabled={busy} onClick={onErase}>
            Erase
          </button>
        )}
        <button className="secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  )
}
