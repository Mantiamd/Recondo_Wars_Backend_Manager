import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import type { MapProbe, Nearby } from '../../shared/mapLibrary'
import { distance, gridOf, type Point } from '../../shared/mapSearch'
import type { CampaignProfile } from '../../shared/profiles'
import {
  distanceToLine,
  LIMITS,
  NOTE_SOURCES,
  OWN_PAPERS,
  PENS,
  stringLegs,
  stringLength,
  thinLine,
  type MapReply,
  type MapString,
  type NoteSource,
  type Paper,
  type Pen,
  type Stroke,
  type TocMapView,
  type TocNote
} from '../../shared/tocMap'
import { campaignDay, clockOf, ELEMENT_LABELS, FRAME_COLOURS, FRAME_LABELS, madeBy, MARK_COLOURS, MARK_FRAMES, MARK_UNITS, SYMBOL_FILLS, symbolLabel, UNIT_LABELS, type MarkSymbol } from '../../shared/mapMark'
import { mapLabel } from '../../shared/maps'
import { fromSet, setsIn, tileOffset, type MapSet } from '../../shared/mapSets'
import { SymbolIcon } from '../MapSymbol'
import { Protractor, protractorAt, ProtractorControls, PROTRACTOR_HINT, snapToGrid, gridLines, type MPoint, type ProtractorState } from '../Protractor'
import { mapSheet, setSheet } from '../mapImages'
import { SCREENS, screenLabel, type Mode } from '../navigation'
import { useUnsaved } from '../unsaved'

// The Tactical Operations Map: the map on the wall of the TOC. The sheet is the base. Every grid the team has been
// given hangs on it as a paper note on a push pin; clicking a note opens its card (who, what, when, where). Anyone
// can pin a note of their own, draw on the acetate with a grease pencil, and measure by running a string from
// push pin to push pin. What is shown is worked out in
// shared/tocMap.ts from the players' own records, so this screen is safe in Player mode.
//
// The map is moved by dragging and zoomed with the wheel. Positions are kept in map metres throughout; `Cam` says
// where the sheet sits in the window and how many pixels a metre takes.

type Tool = 'hand' | 'pin' | 'symbol' | 'pen' | 'eraser' | 'ruler'

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'hand', label: 'Move', hint: 'Drag to move the map, wheel to zoom, click a note to read it.' },
  { id: 'pin', label: 'Pin a Note', hint: 'Click the map where the note goes.' },
  { id: 'symbol', label: 'Place a Symbol', hint: 'Click the map where the symbol goes, then choose it.' },
  { id: 'pen', label: 'Grease Pencil', hint: 'Draw on the acetate. Right-drag still moves the map.' },
  { id: 'eraser', label: 'Rub Out', hint: 'Drag across a line to rub it out.' },
  { id: 'ruler', label: 'Pin & String', hint: 'Click to push in a pin, click again for the next. Double-click or Enter ties the string off; Escape drops it.' }
]

const PEN_INK: Record<Pen, string> = { black: '#1c1c1c', red: '#c3201c', blue: '#1b3f9c', green: '#1f6b2e' }
const FULL_FRAME = { left: 0, top: 0, right: 1, bottom: 1 }
// The closest the map zooms: about two and a half screen pixels for each pixel of the sheet image.
const MAX_PX_PER_METRE = 0.6
const AUTHOR_KEY = 'rwbm.mapAuthor'

interface Cam {
  // Pixels per metre, and where the sheet image's top left corner sits in the window.
  k: number
  x: number
  y: number
}

// Where the terrain sits inside the sheet image, in metres: the image is `span` by `spanY` metres and the terrain's
// north-west corner is (offX, offY) in from the image's top left.
interface Geometry {
  // The terrain's width and height in metres: a map is square, a map set (mapSets.ts) is as many maps wide and high
  // as it has columns and rows.
  size: number
  height: number
  span: number
  spanY: number
  offX: number
  offY: number
}

function geometryOf(size: number, height: number, frame: { left: number; top: number; right: number; bottom: number }): Geometry {
  const span = size / (frame.right - frame.left)
  const spanY = height / (frame.bottom - frame.top)
  return { size, height, span, spanY, offX: frame.left * span, offY: frame.top * spanY }
}
const toWorld = (g: Geometry, cam: Cam, sx: number, sy: number): Point => [(sx - cam.x) / cam.k - g.offX, g.height - ((sy - cam.y) / cam.k - g.offY)]
const toScreen = (g: Geometry, cam: Cam, [wx, wy]: Point): Point => [cam.x + (wx + g.offX) * cam.k, cam.y + (g.height - wy + g.offY) * cam.k]
const inside = (g: Geometry, [x, y]: Point) => x >= 0 && y >= 0 && x <= g.size && y <= g.height
const clampTo = (g: Geometry, [x, y]: Point): Point => [Math.max(0, Math.min(g.size, x)), Math.max(0, Math.min(g.height, y))]

// An exact grid spaced, a 1 km square (squares.ts) as it is.
const spaced = (grid: string) => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)
const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`)
const degrees = (d: number) => `${String(d).padStart(3, '0')}°`
const nearby = (n: Nearby) => `${metres(n.distance)} at ${degrees(n.bearing)}`

// A steady small number from a note's key, so each note hangs at its own slight angle every time.
function tiltOf(key: string): number {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0
  return ((Math.abs(h) % 90) - 45) / 10
}

// A hand-drawn line through the points, rounded at each one.
function pathOf(points: Point[]): string {
  if (points.length === 0) return ''
  const [first, ...rest] = points
  if (rest.length === 0) return `M${first![0]} ${first![1]}h0`
  let d = `M${first![0]} ${first![1]}`
  for (let i = 0; i < rest.length - 1; i++) {
    const [x, y] = rest[i]!
    const [nx, ny] = rest[i + 1]!
    d += `Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`
  }
  const last = rest[rest.length - 1]!
  return `${d}L${last[0]} ${last[1]}`
}

// --- The notes on the wall -----------------------------------------------------------------------------------------

// One box for each 1 km square notes are given to, old only when every note in it is.
const squaresOf = (notes: TocNote[]) => {
  const boxes = new Map<string, { key: string; square: NonNullable<TocNote['square']>; old: boolean }>()
  for (const n of notes) {
    if (!n.square) continue
    const key = `square-${n.map}:${n.square.sw.join(',')}:${n.square.ne.join(',')}`
    const have = boxes.get(key)
    boxes.set(key, { key, square: n.square, old: (have ? have.old : true) && n.old })
  }
  return [...boxes.values()]
}

const SYMBOL_PX = 34

const NotesLayer = memo(function NotesLayer({ notes, geometry, selected, onOpen }: { notes: TocNote[]; geometry: Geometry; selected?: string; onOpen: (key: string) => void }) {
  // Notes pinned at the same grid share a pin and fan out from it.
  const stacks = new Map<string, TocNote[]>()
  // On a map set two maps may have a note at the same grid: the map is part of the place.
  const placeOf = (note: TocNote) => `${note.map}:${note.grid}`
  for (const note of notes) if (!note.symbol) stacks.set(placeOf(note), [...(stacks.get(placeOf(note)) ?? []), note])
  const across = (x: number) => `${((x + geometry.offX) / geometry.span) * 100}%`
  const down = (y: number) => `${((geometry.height - y + geometry.offY) / geometry.spanY) * 100}%`
  return (
    <>
      {notes.flatMap((note) =>
        note.area
          ? [
              <div
                key={`area-${note.key}`}
                className={['toc-area', `paper-${note.paper}`, note.old && 'old'].filter(Boolean).join(' ')}
                style={{ left: across(note.area.sw[0]), top: down(note.area.ne[1]), right: `calc(100% - ${across(note.area.ne[0])})`, bottom: `calc(100% - ${down(note.area.sw[1])})` }}
              />
            ]
          : []
      )}
      {/* The 1 km squares the team is given places to (squares.ts), one box a square, its notes pinned at its corner. */}
      {squaresOf(notes).map(({ key, square, old }) => (
        <div
          key={key}
          className={['toc-square', old && 'old'].filter(Boolean).join(' ')}
          style={{ left: across(square.sw[0]), top: down(square.ne[1]), right: `calc(100% - ${across(square.ne[0])})`, bottom: `calc(100% - ${down(square.sw[1])})` }}
        />
      ))}
      {/* A symbol stands at its own point, with its label beneath when it says more than the symbol does. */}
      {notes
        .filter((note) => note.symbol)
        .map((note) => (
          <div key={note.key} className="map-symbol-at" style={{ left: across(note.pos[0]), top: down(note.pos[1]) }}>
            <button
              type="button"
              className={['map-symbol', note.old && 'old', note.key === selected && 'selected'].filter(Boolean).join(' ')}
              style={{ left: -SYMBOL_PX / 2, top: -SYMBOL_PX / 2, width: SYMBOL_PX }}
              title={`${note.title} · grid ${spaced(note.grid)} · placed by ${note.who}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onOpen(note.key)}
            >
              <SymbolIcon symbol={note.symbol!} size={SYMBOL_PX} />
              {note.title !== symbolLabel(note.symbol!) && <span className="map-symbol-label">{note.title}</span>}
            </button>
          </div>
        ))}
      {notes.filter((note) => !note.symbol).map((note) => {
        const stack = stacks.get(placeOf(note))!
        const fan = stack.length > 1 ? (stack.indexOf(note) - (stack.length - 1) / 2) * Math.min(26, 70 / (stack.length - 1)) : 0
        const style = {
          left: `${((note.pos[0] + geometry.offX) / geometry.span) * 100}%`,
          top: `${((geometry.height - note.pos[1] + geometry.offY) / geometry.spanY) * 100}%`,
          '--tilt': `${tiltOf(note.key) + fan}deg`
        } as CSSProperties
        return (
          <button
            key={note.key}
            type="button"
            className={['toc-note', `paper-${note.paper}`, note.old && 'old', note.key === selected && 'selected'].filter(Boolean).join(' ')}
            style={style}
            title={`${note.title} · grid ${spaced(note.grid)}${note.source === 'pinned' || note.source === 'toc' ? ` · pinned by ${note.who}` : ''}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onOpen(note.key)}
          >
            <span className="toc-pin" />
            <span className="toc-note-text">{note.title}</span>
            <span className="toc-note-grid">{spaced(note.grid)}</span>
            {note.stamp && <span className="toc-stamp">{note.stamp}</span>}
          </button>
        )
      })}
    </>
  )
})

// --- The acetate ---------------------------------------------------------------------------------------------------

const StrokesLayer = memo(function StrokesLayer({ strokes }: { strokes: Stroke[] }) {
  return (
    <>
      {strokes.map((s) => (
        <path key={s.id} d={pathOf(s.points)} stroke={PEN_INK[s.pen]} vectorEffect="non-scaling-stroke" />
      ))}
    </>
  )
})

// --- Pins and string -----------------------------------------------------------------------------------------------

// The loose end of a string held in the hand: a little slack past the fingers, frayed where it was cut. In window
// pixels, from the last pin `a` towards the pointer `b`.
function looseEnd(a: Point, b: Point): string {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const [ux, uy] = length === 0 ? [1, 0] : [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  const ex = b[0] + ux * 13
  const ey = b[1] + uy * 13 + 11
  return `M${b[0]} ${b[1]}Q${b[0] + ux * 11} ${b[1] + uy * 11} ${ex} ${ey}M${ex} ${ey}l3 4M${ex} ${ey}l-1 5M${ex} ${ey}l-4 3`
}

// A string through its pins, in window pixels: the twine, and a lighter thread over it for the twist.
function StringLine({ points, loose }: { points: Point[]; loose?: boolean }) {
  const line = points.map(([x, y]) => `${x},${y}`).join(' ')
  return (
    <g>
      <polyline className="twine" points={line} />
      <polyline className="twist" points={line} />
      {loose && points.length > 1 && <path className="twine" d={looseEnd(points[points.length - 2]!, points[points.length - 1]!)} />}
    </g>
  )
}

// --- The card behind a note ----------------------------------------------------------------------------------------

interface Draft {
  // Set when changing a note that is already pinned.
  id?: number
  map: string
  pos: Point
  title: string
  body: string
  author: string
  paper: Paper
  asGm: boolean
  // Set for a map symbol: its title is then the label beside it, and may be left empty.
  symbol?: MarkSymbol
}

function loadAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? ''
  } catch {
    return ''
  }
}
function saveAuthor(author: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, author)
  } catch {
    // Not remembered; the note is still signed.
  }
}

function NoteCard({
  note,
  others,
  probe,
  profile,
  canChange,
  onOpen,
  onGo,
  onEdit,
  onMove,
  onRemove,
  onClose,
  replies,
  dayOne,
  onReply
}: {
  replies: MapReply[]
  dayOne: string
  onReply: (body: string) => Promise<boolean>
  note: TocNote
  others: TocNote[]
  probe?: MapProbe
  profile: CampaignProfile
  canChange: boolean
  onOpen: (key: string) => void
  onGo: (screen: string) => void
  onEdit: () => void
  onMove: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const source = NOTE_SOURCES.find((s) => s.id === note.source)!
  const screen = note.screen ? SCREENS.find((s) => s.id === note.screen) : undefined
  const [reply, setReply] = useState('')
  useUnsaved('a reply', reply.trim() !== '')
  const day = campaignDay(note.gameTime, dayOne)
  return (
    <aside className="toc-card" aria-label="Note details">
      <header>
        <span className={`toc-chip paper-${note.paper}`}>{source.label}</span>
        <button type="button" className="toc-card-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <h2>{note.title}</h2>
      {note.stamp && <div className="toc-card-stamp">{note.stamp}</div>}
      <dl>
        <dt>Who</dt>
        <dd>{note.who}</dd>
        <dt>What</dt>
        <dd>{note.what}</dd>
        <dt>When</dt>
        <dd>{note.when}</dd>
        <dt>Where</dt>
        <dd>
          {note.where}
          {probe && (
            <span className="toc-card-terrain">
              {probe.village && <>Nearest village: {probe.village.name || 'unnamed'}, {nearby(probe.village)}. </>}
              {probe.road && <>Nearest {probe.road.name.toLowerCase()}: {nearby(probe.road)}. </>}
              {probe.water && <>Nearest water: {nearby(probe.water)}.</>}
            </span>
          )}
        </dd>
        {note.facts.map((f, i) => (
          <div key={i} className="toc-card-fact">
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {note.text && <p className="toc-card-text">{note.text}</p>}
      {(day || note.element) && (
        <p className="toc-card-small">
          {[day ? `${day.label}${clockOf(note.gameTime) ? `, ${clockOf(note.gameTime)}` : ''}` : '', note.element ? `Placed as ${ELEMENT_LABELS[note.element]}` : ''].filter(Boolean).join(' · ')}
        </p>
      )}
      {/* Replies from the team boards and the TOC. */}
      <div className="toc-card-replies">
        <strong>
          {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
        </strong>
        {replies.map((r) => (
          <p key={r.id} className="toc-card-reply">
            <span className="muted">{[r.author || (r.by === 'gm' ? 'The TOC' : 'Not signed'), r.element ? ELEMENT_LABELS[r.element] : '', campaignDay(r.gameTime, dayOne) ? `D${campaignDay(r.gameTime, dayOne)!.day} ${clockOf(r.gameTime)}` : ''].filter(Boolean).join(' · ')}</span>
            <br />
            {r.body}
          </p>
        ))}
        <textarea rows={2} value={reply} maxLength={LIMITS.reply} placeholder="Add a reply" onChange={(e) => setReply(e.target.value)} />
        <button type="button" className="secondary" disabled={reply.trim() === ''} onClick={() => void onReply(reply.trim()).then((ok) => ok && setReply(''))}>
          Add Reply
        </button>
      </div>
      {screen && (
        <button type="button" className="link" onClick={() => onGo(screen.id)}>
          Read It in {screenLabel(screen, profile)} →
        </button>
      )}
      {note.pin && canChange && (
        <div className="button-row">
          <button type="button" onClick={onEdit}>
            Change the Note
          </button>
          <button type="button" className="secondary" onClick={onMove}>
            Move the Pin
          </button>
          <button type="button" className="secondary" onClick={onRemove}>
            Take It Down
          </button>
        </div>
      )}
      {note.pin && !canChange && <p className="toc-card-small">Pinned by the TOC. Only the game master can change it.</p>}
      {others.length > 0 && (
        <div className="toc-card-others">
          <h3>Also pinned near here</h3>
          {others.map((o) => (
            <button key={o.key} type="button" className={`toc-chip paper-${o.paper}`} onClick={() => onOpen(o.key)}>
              {o.title}
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}

// Whose it is, the kind of unit and the fill: the frame sets the fill to its own colour, which may then be changed.
function SymbolPicker({ symbol, onChange }: { symbol: MarkSymbol; onChange: (symbol: MarkSymbol) => void }) {
  return (
    <div className="symbol-picker">
      <div className="button-row">
        {MARK_FRAMES.map((f) => (
          <button key={f} type="button" className={symbol.frame === f ? '' : 'secondary'} onClick={() => onChange({ ...symbol, frame: f, colour: FRAME_COLOURS[f] })}>
            {FRAME_LABELS[f]}
          </button>
        ))}
      </div>
      <div className="symbol-choices">
        {MARK_UNITS.map((u) => (
          <button key={u} type="button" className={['symbol-choice', symbol.unit === u && 'chosen'].filter(Boolean).join(' ')} title={UNIT_LABELS[u]} onClick={() => onChange({ ...symbol, unit: u })}>
            <SymbolIcon symbol={{ ...symbol, unit: u }} size={30} />
            <span>{UNIT_LABELS[u]}</span>
          </button>
        ))}
      </div>
      <div className="button-row">
        {MARK_COLOURS.map((c) => (
          <button key={c} type="button" aria-label={`${c} fill`} onClick={() => onChange({ ...symbol, colour: c })} style={{ background: SYMBOL_FILLS[c], color: '#1d1d1b', outline: symbol.colour === c ? '2px solid #1d1d1b' : 'none' }}>
            {c}
          </button>
        ))}
      </div>
    </div>
  )
}

function DraftCard({ draft, mode, message, onChange, onSave, onCancel }: { draft: Draft; mode: Mode; message?: string; onChange: (draft: Draft) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <aside className="toc-card" aria-label={draft.id === undefined ? 'New note' : 'Change the note'}>
      <header>
        <span className={`toc-chip paper-${draft.paper}`}>{draft.symbol ? (draft.id === undefined ? 'New symbol' : 'Change the symbol') : draft.id === undefined ? 'New note' : 'Change the note'}</span>
        <button type="button" className="toc-card-close" onClick={onCancel} aria-label="Close">
          ×
        </button>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave()
        }}
      >
        <p className="toc-card-small">Grid {spaced(gridOf(draft.pos))}</p>
        {draft.symbol && <SymbolPicker symbol={draft.symbol} onChange={(symbol) => onChange({ ...draft, symbol })} />}
        <label className="field">
          {draft.symbol ? 'Label (optional)' : 'On the note'}
          <input autoFocus value={draft.title} maxLength={LIMITS.title} placeholder={draft.symbol ? symbolLabel(draft.symbol) : 'LZ Hawk, primary'} onChange={(e) => onChange({ ...draft, title: e.target.value })} />
        </label>
        <label className="field">
          The detail (optional)
          <textarea rows={5} value={draft.body} maxLength={LIMITS.body} placeholder="What, when, anything the team should know." onChange={(e) => onChange({ ...draft, body: e.target.value })} />
        </label>
        <label className="field">
          Signed (optional)
          <input value={draft.author} maxLength={LIMITS.author} placeholder="Your name or call sign" onChange={(e) => onChange({ ...draft, author: e.target.value })} />
        </label>
        {!draft.symbol && draft.asGm && <p className="toc-card-small">The TOC’s notes are yellow, as the app’s own are.</p>}
        {!draft.symbol && !draft.asGm && <div className="toc-papers" role="radiogroup" aria-label="Paper">
          {OWN_PAPERS.map((paper) => (
            <button
              key={paper}
              type="button"
              role="radio"
              aria-checked={draft.paper === paper}
              aria-label={`${paper} paper`}
              className={['toc-paper', `paper-${paper}`, draft.paper === paper && 'chosen'].filter(Boolean).join(' ')}
              onClick={() => onChange({ ...draft, paper })}
            />
          ))}
        </div>}
        {mode === 'dev' && draft.id === undefined && (
          <label className="toc-card-small">
            <input type="checkbox" checked={draft.asGm} onChange={(e) => onChange({ ...draft, asGm: e.target.checked })} /> Pin it as the TOC (players can read it but not change it)
          </label>
        )}
        {message && <p className="issues error">✗ {message}</p>}
        <div className="button-row">
          <button type="submit" disabled={!draft.symbol && draft.title.trim() === ''}>
            {draft.id === undefined ? 'Pin It' : 'Save'}
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </aside>
  )
}

// --- The screen ----------------------------------------------------------------------------------------------------

type Undo = { kind: 'drew'; ids: number[] } | { kind: 'erased'; strokes: Stroke[] }

interface Drag {
  kind: 'pan' | 'pen' | 'erase'
  sx: number
  sy: number
  cam: Cam
  moved: boolean
  // What a plain click (no drag) does when the drag was a pan.
  click?: Point
  points: Point[]
  erased: Stroke[]
}

export function TocMap({ campaign, profile, mode, focus, onGo }: { campaign: CampaignSummary; profile: CampaignProfile; mode: Mode; focus?: string; onGo: (screen: string) => void }) {
  const [view, setView] = useState<TocMapView>()
  const [failed, setFailed] = useState(false)
  const [message, setMessage] = useState<string>()
  const [mapName, setMapName] = useState(campaign.maps[0] ?? '')
  const [tool, setTool] = useState<Tool>('hand')
  const [pen, setPen] = useState<Pen>('black')
  const [shown, setShown] = useState<Record<NoteSource, boolean>>({ task: true, tasking: true, intel: true, spot: true, friendly: true, toc: true, pinned: true })
  const [showOld, setShowOld] = useState(false)
  const [hiddenSheets, setHiddenSheets] = useState<string[]>([])
  const [chosenSheet, setChosenSheet] = useState<string>()
  const [selected, setSelected] = useState<string | undefined>(focus)
  const [draft, setDraft] = useState<Draft>()
  // The symbol last placed, offered again for the next.
  const [lastSymbol, setLastSymbol] = useState<MarkSymbol>({ frame: 'enemy', unit: 'infantry', colour: FRAME_COLOURS.enemy })
  const [moving, setMoving] = useState<number>()
  const [cam, setCam] = useState<Cam>()
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [live, setLive] = useState<Point[]>()
  // The string in the hand: the pins pushed in so far, and where the loose end is being held.
  const [inHand, setInHand] = useState<Point[]>([])
  const [loose, setLoose] = useState<Point>()
  const [openString, setOpenString] = useState<number>()
  const [showStrings, setShowStrings] = useState(true)
  // The campaign days the game master archived are shown only when asked for; in Dev mode a day may be archived.
  const [showArchived, setShowArchived] = useState(false)
  const [archiveDay, setArchiveDay] = useState('')
  const [undo, setUndo] = useState<Undo[]>([])
  const [probe, setProbe] = useState<MapProbe>()
  // The protractor on the map, on this screen only: never sent or saved (Protractor.tsx).
  const [prot, setProt] = useState<ProtractorState>()

  const viewport = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const wantFocus = useRef(focus)
  const pinned = draft?.id === undefined ? undefined : view?.notes.find((n) => n.pin?.id === draft.id)?.pin
  useUnsaved('a note for the map', draft !== undefined && (draft.title.trim() !== (pinned?.title ?? '') || draft.body.trim() !== (pinned?.body ?? '')))

  useEffect(() => {
    let current = true
    void window.rwbm.tocMap(campaign.id).then((loaded) => {
      if (!current) return
      if (!loaded) return setFailed(true)
      setView(loaded)
      // Arriving from another screen's "show on map": open on the map that note is on.
      const wanted = wantFocus.current ? loaded.notes.find((n) => n.key === wantFocus.current) : undefined
      if (wanted) {
        setMapName(wanted.map)
        if (wanted.old) setShowOld(true)
      } else if (!loaded.maps.some((m) => m.worldName === mapName) && loaded.maps[0]) setMapName(loaded.maps[0].worldName)
    })
    return () => {
      current = false
    }
    // Loaded once for the campaign; every change afterwards comes back from the call that made it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id])

  // What is on the wall: one map, or a map set's maps joined into one sheet (`set:<id>`, mapSets.ts). On a set,
  // everything is shown in the set's metres (each map's own metres moved by where that map lies in the set) and
  // turned back into the map it lies on, and that map's metres, when it is kept.
  const sets = useMemo(() => setsIn((view?.maps ?? []).map((m) => m.worldName)), [view])
  const set: MapSet | undefined = mapName.startsWith('set:') ? sets.find((s) => s.set.id === mapName.slice(4))?.set : undefined
  const setMaps = useMemo(() => (set ? (view?.maps ?? []).filter((m) => set.tiles.some((t) => t.map.toLowerCase() === m.worldName.toLowerCase())) : []), [set, view])
  const tile = setMaps[0]?.worldSize ?? 8192
  const info = set ? undefined : view?.maps.find((m) => m.worldName === mapName)
  const sheetImage = set ? setSheet(set.id) : mapSheet(mapName)
  const geometry = useMemo(
    () => (set ? geometryOf(tile * set.columns, tile * set.rows, sheetImage?.frame ?? FULL_FRAME) : geometryOf(info?.worldSize ?? 20480, info?.worldSize ?? 20480, sheetImage?.frame ?? FULL_FRAME)),
    [set, tile, info?.worldSize, sheetImage]
  )
  const onWall = useCallback((map: string) => (set ? setMaps.some((m) => m.worldName.toLowerCase() === map.toLowerCase()) : map.toLowerCase() === mapName.toLowerCase()), [set, setMaps, mapName])
  const shift = useCallback(
    (map: string, p: Point): Point => {
      if (!set) return p
      const [x, y] = tileOffset(map, tile)
      return [p[0] + x, p[1] + y]
    },
    [set, tile]
  )
  // A point on the wall as the map it lies on and that map's metres; undefined off every map of the campaign.
  const placeAt = (p: Point): { map: string; pos: Point } | undefined => {
    if (!set) return inside(geometry, p) ? { map: mapName, pos: p } : undefined
    const at = fromSet(set, p, tile)
    const map = at && setMaps.find((m) => m.worldName.toLowerCase() === at.map.toLowerCase())
    return at && map ? { map: map.worldName, pos: at.pos } : undefined
  }
  // A line or string is kept on the map its first point is on, in that map's metres (running past its edge if it
  // crosses one; mapSets.ts reachOf).
  const keptOn = (points: Point[]): { map: string; points: Point[] } | undefined => {
    const first = points[0] && placeAt(points[0])
    if (!first) return undefined
    if (!set) return { map: first.map, points }
    const [x, y] = tileOffset(first.map, tile)
    return { map: first.map, points: points.map((p): Point => [Math.round(p[0] - x), Math.round(p[1] - y)]) }
  }
  const unshifted = (s: Stroke): Stroke => {
    if (!set) return s
    const [x, y] = tileOffset(s.map, tile)
    return { ...s, points: s.points.map((p): Point => [p[0] - x, p[1] - y]) }
  }
  const gridText = (p: Point) => {
    if (!set) return spaced(gridOf(clampTo(geometry, p)))
    const at = placeAt(p)
    return at ? `${mapLabel(at.map).replace(/^.* - /, '')} ${spaced(gridOf(at.pos))}` : 'off the map'
  }

  // The window the map is seen through.
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [view !== undefined])

  const fitScale = box.w > 0 ? Math.min(box.w / geometry.span, box.h / geometry.spanY) : 0
  const maxScale = Math.max(MAX_PX_PER_METRE, fitScale * 4)

  // Keeps some of the sheet in the window however it is dragged.
  const settle = useCallback(
    (next: Cam): Cam => {
      const k = Math.max(fitScale * 0.85, Math.min(maxScale, next.k))
      const w = geometry.span * k
      const h = geometry.spanY * k
      const edge = 120
      return { k, x: Math.max(edge - w, Math.min(box.w - edge, next.x)), y: Math.max(edge - h, Math.min(box.h - edge, next.y)) }
    },
    [fitScale, maxScale, geometry, box.w, box.h]
  )

  const centredOn = useCallback(
    (pos: Point, k: number): Cam => ({ k, x: box.w / 2 - (pos[0] + geometry.offX) * k, y: box.h / 2 - (geometry.height - pos[1] + geometry.offY) * k }),
    [box.w, box.h, geometry]
  )
  const fit = useCallback((): Cam => ({ k: fitScale, x: (box.w - geometry.span * fitScale) / 2, y: (box.h - geometry.spanY * fitScale) / 2 }), [fitScale, box.w, box.h, geometry])

  // The whole sheet to begin with, and again whenever the map is changed; or straight to the note asked for.
  const framed = useRef('')
  useEffect(() => {
    if (!view || fitScale === 0) return
    const frameKey = `${mapName}:${geometry.size}:${geometry.height}`
    if (framed.current === frameKey) return
    framed.current = frameKey
    const wanted = wantFocus.current ? view.notes.find((n) => n.key === wantFocus.current && n.map === mapName) : undefined
    wantFocus.current = undefined
    setCam(wanted ? settle(centredOn(wanted.pos, Math.min(maxScale, fitScale * 4))) : fit())
    setInHand([])
    setLoose(undefined)
    setOpenString(undefined)
    setLive(undefined)
  }, [view, mapName, geometry.size, geometry.height, fitScale, maxScale, fit, settle, centredOn])

  // The wheel zooms about the pointer. Registered by hand because React's wheel listener cannot stop the page scrolling.
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top
      setCam((c) => {
        if (!c) return c
        const k = Math.max(fitScale * 0.85, Math.min(maxScale, c.k * Math.exp(-e.deltaY * 0.0015)))
        return settle({ k, x: sx - ((sx - c.x) / c.k) * k, y: sy - ((sy - c.y) / c.k) * k })
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [fitScale, maxScale, settle, view !== undefined])

  const zoomBy = (factor: number) => setCam((c) => (c ? settle({ k: c.k * factor, x: box.w / 2 - ((box.w / 2 - c.x) / c.k) * c.k * factor, y: box.h / 2 - ((box.h / 2 - c.y) / c.k) * c.k * factor }) : c))

  // A mark dated on a day the game master archived, unless archived days are shown.
  const hiddenDay = useCallback(
    (gameTime: string | undefined) => {
      const day = campaignDay(gameTime, view?.dayOne)?.day
      return !showArchived && day !== undefined && (view?.archivedDays ?? []).includes(day)
    },
    [view, showArchived]
  )
  // What is on this map and switched on.
  const notes = useMemo(
    () =>
      (view?.notes ?? [])
        .filter((n) => onWall(n.map) && shown[n.source] && (showOld || !n.old) && !hiddenDay(n.gameTime))
        .map((n) => (set ? { ...n, pos: shift(n.map, n.pos), ...(n.area ? { area: { sw: shift(n.map, n.area.sw), ne: shift(n.map, n.area.ne) } } : {}), ...(n.square ? { square: { sw: shift(n.map, n.square.sw), ne: shift(n.map, n.square.ne) } } : {}) } : n)),
    [view, onWall, shift, set, shown, showOld, hiddenDay]
  )
  const sheets = useMemo(() => (view?.sheets ?? []).filter((s) => showOld || !s.old), [view, showOld])
  const drawingSheet = sheets.find((s) => s.id === chosenSheet)?.id ?? (sheets.some((s) => s.id === view?.workingSheet) ? view!.workingSheet : 'standing')
  const strokes = useMemo(() => {
    const visible = new Set(sheets.filter((s) => !hiddenSheets.includes(s.id)).map((s) => s.id))
    const known = new Set((view?.sheets ?? []).map((s) => s.id))
    // A line on a sheet that is no longer listed (its mission was abandoned) is finished business too.
    return (view?.strokes ?? [])
      .filter((s) => onWall(s.map) && (visible.has(s.sheet) || (showOld && !known.has(s.sheet))) && !hiddenDay(s.gameTime))
      .map((s) => (set ? { ...s, points: s.points.map((p) => shift(s.map, p)) } : s))
  }, [view, onWall, shift, set, sheets, hiddenSheets, showOld, hiddenDay])

  const strings = useMemo(
    () => (showStrings ? (view?.strings ?? []).filter((s) => onWall(s.map) && !hiddenDay(s.gameTime)).map((s) => (set ? { ...s, points: s.points.map((p) => shift(s.map, p)) } : s)) : []),
    [view, onWall, shift, set, showStrings, hiddenDay]
  )

  const note = selected ? view?.notes.find((n) => n.key === selected) : undefined
  const noteHere = note ? notes.find((n) => n.key === note.key) : undefined
  const others = useMemo(() => (noteHere ? notes.filter((n) => n.key !== noteHere.key && distance(n.pos, noteHere.pos) <= 150) : []), [noteHere, notes])

  // What the ground is like where the open note is pinned. Terrain only: nothing of either side.
  useEffect(() => {
    setProbe(undefined)
    if (!note) return
    let current = true
    void window.rwbm.probeMap(note.map, note.pos).then((p) => current && setProbe(p))
    return () => {
      current = false
    }
  }, [note?.key, note?.pos[0], note?.pos[1]])

  const open = useCallback(
    (key: string) => {
      setDraft(undefined)
      setMoving(undefined)
      setMessage(undefined)
      setSelected(key)
    },
    []
  )

  const say = (result: { ok: boolean; message?: string }) => setMessage(result.ok ? undefined : result.message)

  const setStrokes = (next: Stroke[]) => setView((v) => (v ? { ...v, strokes: next } : v))

  const saveDraft = async () => {
    if (!draft) return
    const { id, asGm, ...fields } = draft
    saveAuthor(fields.author.trim())
    if (fields.symbol) setLastSymbol(fields.symbol)
    const result =
      id === undefined
        ? await window.rwbm.pinMapNote(campaign.id, { ...fields, asGm })
        : await window.rwbm.changeMapNote(campaign.id, id, { title: fields.title, body: fields.body, author: fields.author, paper: fields.paper, ...(fields.symbol ? { symbol: fields.symbol } : {}) })
    say(result)
    if (!result.ok) return
    const before = new Set((view?.notes ?? []).map((n) => n.key))
    setView(result)
    setDraft(undefined)
    setTool('hand')
    setSelected(id !== undefined ? `pin:${id}` : result.notes.find((n) => n.pin && !before.has(n.key))?.key)
  }

  const archive = async (days: number[]) => {
    const result = await window.rwbm.archiveMapDays(campaign.id, days)
    say(result)
    if (result.ok) setView(result)
  }

  const removeNote = async (id: number) => {
    if (!window.confirm('Take this note down? It cannot be put back.')) return
    const result = await window.rwbm.removeMapNote(campaign.id, id)
    say(result)
    if (!result.ok) return
    setView(result)
    setSelected(undefined)
  }

  const moveNote = async (id: number, to: Point) => {
    const at = placeAt(to)
    const pinned = view?.notes.find((n) => n.pin?.id === id)?.pin
    if (!at || (pinned && pinned.map.toLowerCase() !== at.map.toLowerCase())) {
      setMoving(undefined)
      return setMessage('A note stays on its own map. Take it down and pin a new one on the other map.')
    }
    const pos: Point = [Math.round(at.pos[0]), Math.round(at.pos[1])]
    const result = await window.rwbm.changeMapNote(campaign.id, id, { pos })
    say(result)
    setMoving(undefined)
    if (result.ok) setView(result)
  }

  const finishLine = async (points: Point[]) => {
    const step = 2.5 / (cam?.k ?? 1)
    let line = thinLine(points, step).slice(0, LIMITS.strokePoints)
    // A tap leaves a dot.
    if (line.length < 2) line = [line[0]!, clampTo(geometry, [line[0]![0] + 1, line[0]![1]])]
    const kept = keptOn(line)
    if (!kept) return
    const had = new Set((view?.strokes ?? []).map((s) => s.id))
    if (hiddenSheets.includes(drawingSheet)) setHiddenSheets((h) => h.filter((s) => s !== drawingSheet))
    // Shown at once; the stored line takes its place when the call returns.
    setStrokes([...(view?.strokes ?? []), { id: -Date.now(), map: kept.map, sheet: drawingSheet, pen, points: kept.points, author: loadAuthor(), by: 'player', createdAt: '', gameTime: '', detail: '' }])
    const result = await window.rwbm.drawOnMap(campaign.id, [{ map: kept.map, sheet: drawingSheet, pen, points: kept.points, author: loadAuthor() }])
    say(result)
    if (!result.ok) return setStrokes((view?.strokes ?? []).filter((s) => s.id > 0))
    setStrokes(result.strokes)
    setUndo((u) => [...u.slice(-49), { kind: 'drew', ids: result.strokes.filter((s) => !had.has(s.id)).map((s) => s.id) }])
  }

  const setStrings = (next: MapString[]) => setView((v) => (v ? { ...v, strings: next } : v))
  const dropString = () => {
    setInHand([])
    setLoose(undefined)
  }

  // The string is tied off at its last pin and stays on the map. One pin alone measures nothing and comes out.
  const tieOff = async () => {
    const kept = keptOn(inHand)
    dropString()
    if (!kept || kept.points.length < 2) return
    const had = new Set((view?.strings ?? []).map((s) => s.id))
    const result = await window.rwbm.stringOnMap(campaign.id, { map: kept.map, points: kept.points, author: loadAuthor() })
    say(result)
    if (!result.ok) return
    setStrings(result.strings)
    setShowStrings(true)
    setOpenString(result.strings.find((s) => !had.has(s.id))?.id)
  }

  const pullString = async (id: number) => {
    const result = await window.rwbm.pullMapString(campaign.id, id)
    say(result)
    if (!result.ok) return
    setStrings(result.strings)
    setOpenString(undefined)
  }

  const finishErase = async (erased: Stroke[]) => {
    const result = await window.rwbm.eraseFromMap(campaign.id, erased.map((s) => s.id))
    say(result)
    if (!result.ok) return
    setStrokes(result.strokes)
    // Kept in the map's own metres, so Undo draws them back where they were.
    setUndo((u) => [...u.slice(-49), { kind: 'erased', strokes: erased.map(unshifted) }])
  }

  const undoLast = async () => {
    const last = undo[undo.length - 1]
    if (!last) return
    setUndo((u) => u.slice(0, -1))
    const result = last.kind === 'drew' ? await window.rwbm.eraseFromMap(campaign.id, last.ids) : await window.rwbm.drawOnMap(campaign.id, last.strokes.map(({ map, sheet, pen: p, points, author }) => ({ map, sheet, pen: p, points, author })))
    say(result)
    if (result.ok) setStrokes(result.strokes)
  }

  const wipe = async () => {
    const label = view?.sheets.find((s) => s.id === drawingSheet)?.label ?? 'this overlay'
    const mine = strokes.filter((s) => s.sheet === drawingSheet)
    if (mine.length === 0) return setMessage(`There is nothing drawn on "${label}" on this map.`)
    if (!window.confirm(`Wipe everything drawn on "${label}" on this map? ${mine.length} ${mine.length === 1 ? 'line' : 'lines'} will be rubbed out.`)) return
    // On a map set, every map of the set that has something on this overlay is wiped.
    const wiped = [...new Set(mine.map((s) => s.map))]
    let result = await window.rwbm.wipeMapSheet(campaign.id, wiped[0]!, drawingSheet)
    for (const map of wiped.slice(1)) if (result.ok) result = await window.rwbm.wipeMapSheet(campaign.id, map, drawingSheet)
    say(result)
    if (!result.ok) return
    setStrokes(result.strokes)
    setUndo((u) => [...u.slice(-49), { kind: 'erased', strokes: mine.map(unshifted) }])
  }

  // Ctrl+Z takes back the last line or rub-out, or the last pin of the string in hand; Enter ties the string off;
  // Escape drops it, then puts the tool down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select') !== null
      if (e.key === 'Escape') {
        if (moving !== undefined) setMoving(undefined)
        else if (draft) setDraft(undefined)
        else if (inHand.length > 0) dropString()
        else if (tool !== 'hand') setTool('hand')
        else if (openString !== undefined) setOpenString(undefined)
        else setSelected(undefined)
      } else if (!typing && e.key === 'Enter' && inHand.length > 0) {
        e.preventDefault()
        void tieOff()
      } else if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (inHand.length > 0) setInHand(inHand.slice(0, -1))
        else void undoLast()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // --- The pointer on the map ---

  const pointOf = (e: ReactPointerEvent): { sx: number; sy: number } => {
    const rect = viewport.current!.getBoundingClientRect()
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top }
  }

  const eraseAt = (d: Drag, world: Point, k: number) => {
    const reach = 9 / k
    const hit = strokes.filter((s) => !d.erased.includes(s) && distanceToLine(s.points, world) <= reach)
    if (hit.length === 0) return
    d.erased.push(...hit)
    const gone = new Set(d.erased.map((s) => s.id))
    setView((v) => (v ? { ...v, strokes: v.strokes.filter((s) => !gone.has(s.id)) } : v))
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cam) return
    const { sx, sy } = pointOf(e)
    const world = toWorld(geometry, cam, sx, sy)
    e.currentTarget.setPointerCapture(e.pointerId)
    const d: Drag = { kind: 'pan', sx, sy, cam, moved: false, points: [], erased: [] }
    if (e.button === 0 && moving === undefined) {
      if (tool === 'pen' && placeAt(world)) {
        d.kind = 'pen'
        d.points = [world]
        setLive([world])
      } else if (tool === 'eraser') {
        d.kind = 'erase'
        eraseAt(d, world, cam.k)
      } else d.click = world
    } else if (e.button === 0) d.click = world
    drag.current = d
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cam) return
    const { sx, sy } = pointOf(e)
    const world = toWorld(geometry, cam, sx, sy)
    // With the hand, resting on a line says who drew it, in the readout and as the map's tooltip. Worked out from the
    // pointer's place, so nothing lies over the notes to catch their clicks.
    const over = tool === 'hand' && moving === undefined && !drag.current ? strokes.find((s) => distanceToLine(s.points, world) <= 6 / cam.k) : undefined
    const by = over ? madeBy('Drawn', over.author) : ''
    if (readout.current) readout.current.textContent = placeAt(world) ? `Grid ${gridText(world)}${by ? ` · ${by}` : ''}` : 'Off the map'
    if (viewport.current && viewport.current.title !== by) viewport.current.title = by
    if (tool === 'ruler' && inHand.length > 0) setLoose(world)
    const d = drag.current
    if (!d) return
    if (Math.hypot(sx - d.sx, sy - d.sy) > 4) d.moved = true
    if (d.kind === 'pan') {
      if (d.moved) setCam(settle({ k: d.cam.k, x: d.cam.x + sx - d.sx, y: d.cam.y + sy - d.sy }))
    } else if (d.kind === 'pen') {
      // The browser may fold several movements into one event; the line wants them all.
      const rect = viewport.current!.getBoundingClientRect()
      const moves = e.nativeEvent.getCoalescedEvents?.() ?? []
      for (const m of moves.length > 0 ? moves : [e.nativeEvent]) d.points.push(clampTo(geometry, toWorld(geometry, cam, m.clientX - rect.left, m.clientY - rect.top)))
      setLive([...d.points])
    } else if (d.kind === 'erase') {
      eraseAt(d, world, cam.k)
    }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!d) return
    if (d.kind === 'pen') {
      setLive(undefined)
      void finishLine(d.points)
    } else if (d.kind === 'erase') {
      if (d.erased.length > 0) void finishErase(d.erased)
    } else if (!d.moved && d.click) {
      // A plain click on the sheet.
      if (moving !== undefined) {
        if (placeAt(d.click)) void moveNote(moving, d.click)
      } else if (tool === 'ruler') {
        // A click on the last pin (the second click of a double-click lands there) ties the string off.
        const last = inHand[inHand.length - 1]
        if (last && cam && distance(last, d.click) * cam.k <= 8) return void tieOff()
        if (!placeAt(d.click)) return
        if (inHand.length >= LIMITS.stringPins) return setMessage(`A string takes ${LIMITS.stringPins} pins at most. Tie this one off and start another.`)
        setMessage(undefined)
        setOpenString(undefined)
        setInHand([...inHand, [Math.round(d.click[0]), Math.round(d.click[1])]])
        setLoose(d.click)
      } else if (tool === 'pin' || tool === 'symbol') {
        const at = placeAt(d.click)
        if (!at) return
        setSelected(undefined)
        setMessage(undefined)
        setDraft({ map: at.map, pos: [Math.round(at.pos[0]), Math.round(at.pos[1])], title: '', body: '', author: loadAuthor(), paper: 'lilac', asGm: mode === 'dev', ...(tool === 'symbol' ? { symbol: lastSymbol } : {}) })
      } else if (!draft) {
        setSelected(undefined)
        setOpenString(undefined)
      }
    }
  }

  // The protractor's centre catches on the grid lines of the map it lies on (on a map set each map has its own grid).
  const snapCentre = (p: MPoint, reach: number): MPoint => {
    if (!set) return snapToGrid(p, reach)
    const here = placeAt(p)
    if (!here) return p
    const [x, y] = snapToGrid(here.pos, reach)
    return shift(here.map, [x, y])
  }

  if (failed) return <div className="panel"><h1>Tactical Operations Map</h1><p className="issues error">✗ The map could not be read from the campaign.</p></div>
  if (!view) return <div className="panel"><h1>Tactical Operations Map</h1><p className="muted">Unrolling the map…</p></div>
  if (view.maps.length === 0) return <div className="panel"><h1>Tactical Operations Map</h1><p>This campaign has no maps yet. Add one in Campaign Setup.</p></div>

  const boardStyle: CSSProperties | undefined = cam && {
    transform: `translate3d(${cam.x}px, ${cam.y}px, 0)`,
    width: geometry.span * cam.k,
    height: geometry.spanY * cam.k,
    // Notes are small on the whole sheet and grow to full size as the map is zoomed in.
    ['--note' as string]: `${Math.round(52 + 54 * Math.max(0, Math.min(1, Math.log(cam.k / fitScale) / Math.log(4))))}px`
  }
  // Map metres to window pixels, north up.
  const matrix = cam ? `matrix(${cam.k} 0 0 ${-cam.k} ${cam.x + geometry.offX * cam.k} ${cam.y + (geometry.height + geometry.offY) * cam.k})` : undefined
  const ink = Math.max(3, Math.min(7, 3 * Math.sqrt((cam?.k ?? fitScale) / (fitScale || 1))))
  // The string in hand runs through its pins to wherever the loose end is held.
  const held = inHand.length > 0 ? [...inHand, ...(loose ? [loose] : [])] : undefined
  const heldLegs = held ? stringLegs(held) : []
  const liveLeg = loose ? heldLegs[heldLegs.length - 1] : undefined
  // A string's pins and tag can be clicked when the hand is free; otherwise they must not catch a click meant for the map.
  const stringsOpen = (tool === 'hand' || tool === 'ruler') && inHand.length === 0 && moving === undefined
  const at = (p: Point) => {
    const [left, top] = toScreen(geometry, cam!, p)
    return { left, top }
  }
  const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const stringsHere = view.strings.filter((s) => onWall(s.map)).length
  const draftAt = cam && draft ? toScreen(geometry, cam, shift(draft.map, draft.pos)) : undefined
  const count = (source: NoteSource) => view.notes.filter((n) => onWall(n.map) && n.source === source && (showOld || !n.old)).length
  const hint = moving !== undefined ? 'Click the map where the pin should go. Escape to leave it where it is.' : TOOLS.find((t) => t.id === tool)!.hint
  const oldCount = view.notes.filter((n) => onWall(n.map) && n.old).length
  // The campaign days anything on the map is dated on, newest first.
  const markDays = [...new Map([...view.notes.map((n) => n.gameTime), ...view.strokes.map((x) => x.gameTime), ...view.strings.map((x) => x.gameTime)].map((t) => campaignDay(t, view.dayOne)).filter((d) => d !== undefined).map((d) => [d!.day, d!])).values()].sort((a, b) => b.day - a.day)

  return (
    <div className="toc-map">
      <div className="toc-head">
        <h1>Tactical Operations Map</h1>
        {view.maps.length > 1 && (
          <div className="toc-tabs" role="tablist" aria-label="Map sheet">
            {sets.map(({ set: s }) => (
              <button key={s.id} type="button" role="tab" aria-selected={mapName === `set:${s.id}`} className={mapName === `set:${s.id}` ? 'active' : undefined} title="Its maps joined into one sheet" onClick={() => { setMapName(`set:${s.id}`); setSelected(undefined); setDraft(undefined); setMoving(undefined) }}>
                {s.label}
              </button>
            ))}
            {view.maps.map((m) => (
              <button key={m.worldName} type="button" role="tab" aria-selected={m.worldName === mapName} className={m.worldName === mapName ? 'active' : undefined} onClick={() => { setMapName(m.worldName); setSelected(undefined); setDraft(undefined); setMoving(undefined) }}>
                {m.label}
              </button>
            ))}
          </div>
        )}
        <span className="spacer" />
        <span className="muted">{view.maps.length === 1 ? info?.label : ''}</span>
      </div>

      <div className="toc-bar">
        <div className="toc-tools" role="toolbar" aria-label="Map tools">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={tool === t.id && moving === undefined ? 'active' : undefined} aria-pressed={tool === t.id} onClick={() => { setTool(t.id); setMoving(undefined); dropString(); if (t.id !== 'pin' && t.id !== 'symbol') setDraft(undefined) }}>
              {t.label}
            </button>
          ))}
        </div>
        {(tool === 'pen' || tool === 'eraser') && (
          <>
            <div className="toc-pens" role="radiogroup" aria-label="Grease pencil colour">
              {PENS.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={pen === p} aria-label={`${p} grease pencil`} title={`${p[0]!.toUpperCase()}${p.slice(1)}`} className={pen === p ? 'chosen' : undefined} style={{ background: PEN_INK[p] }} onClick={() => { setPen(p); setTool('pen') }} />
              ))}
            </div>
            <label>
              On{' '}
              <select value={drawingSheet} onChange={(e) => setChosenSheet(e.target.value)}>
                {sheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                    {s.old ? ' (over)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="secondary" onClick={() => void wipe()}>
              Wipe This Overlay
            </button>
          </>
        )}
        <button type="button" className="secondary" disabled={undo.length === 0} onClick={() => void undoLast()} title="Ctrl+Z">
          Undo
        </button>
        <span className="spacer" />
        <span className="toc-hint">{hint}</span>
      </div>

      <div className="toc-bar">
        <ProtractorControls
          state={prot}
          onPlace={() => cam && setProt(protractorAt(toWorld(geometry, cam, box.w / 2, box.h / 2)))}
          onAway={() => setProt(undefined)}
          onArm={(arm) => prot && setProt({ ...prot, arm })}
        />
        {prot && <span className="toc-hint">{tool === 'hand' && moving === undefined ? PROTRACTOR_HINT : 'Choose Move to shift the protractor or swing its arm.'}</span>}
      </div>

      <div className="toc-bar toc-legend">
        {NOTE_SOURCES.map((s) => (
          <label key={s.id} className={shown[s.id] ? undefined : 'off'}>
            <input type="checkbox" checked={shown[s.id]} onChange={(e) => setShown({ ...shown, [s.id]: e.target.checked })} />
            <span className={`toc-swatch paper-${s.paper}`} />
            {s.id === 'tasking' ? `${profile.briefer.title} ${profile.briefer.itemPlural}` : s.id === 'spot' ? `${profile.terms.intelShop} items` : s.label} ({count(s.id)})
          </label>
        ))}
        <span className="spacer" />
        {sheets.length > 1 &&
          sheets.map((s) => (
            <label key={s.id} className={hiddenSheets.includes(s.id) ? 'off' : undefined} title="Show or hide this grease pencil overlay">
              <input type="checkbox" checked={!hiddenSheets.includes(s.id)} onChange={(e) => setHiddenSheets(e.target.checked ? hiddenSheets.filter((h) => h !== s.id) : [...hiddenSheets, s.id])} />
              {s.label}
            </label>
          ))}
        {stringsHere > 0 && (
          <label className={showStrings ? undefined : 'off'} title="Show or hide the measuring strings">
            <input type="checkbox" checked={showStrings} onChange={(e) => { setShowStrings(e.target.checked); setOpenString(undefined) }} /> Strings ({stringsHere})
          </label>
        )}
        <label title="Closed missions, finished taskings and their overlays">
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Finished business{oldCount > 0 ? ` (${oldCount})` : ''}
        </label>
        {view.archivedDays.length > 0 && (
          <label title="The campaign days the game master archived">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived days ({view.archivedDays.length})
          </label>
        )}
      </div>
      {/* Dev mode: archive a campaign day, so its marks are shown on the map and the team boards only when asked for. */}
      {mode === 'dev' && markDays.length > 0 && (
        <div className="toc-filters">
          <label>
            Archive a day{' '}
            <select value={archiveDay} onChange={(e) => setArchiveDay(e.target.value)}>
              <option value="">Choose a day</option>
              {markDays
                .filter((d) => !view.archivedDays.includes(d.day))
                .map((d) => (
                  <option key={d.day} value={d.day}>
                    {d.label}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" className="secondary" disabled={archiveDay === ''} onClick={() => void archive([...view.archivedDays, Number(archiveDay)]).then(() => setArchiveDay(''))}>
            Archive Day
          </button>
          {view.archivedDays.map((d) => (
            <button key={d} type="button" className="secondary" title="Show this day's marks again" onClick={() => void archive(view.archivedDays.filter((x) => x !== d))}>
              Restore Day {d}
            </button>
          ))}
        </div>
      )}

      {message && <p className="issues error">✗ {message}</p>}
      {view.unplaced > 0 && <p className="muted">{view.unplaced} {view.unplaced === 1 ? 'record names' : 'records name'} a grid but no map, so cannot be pinned. Give each its map where it was written.</p>}

      <div className="toc-wall">
        <div
          ref={viewport}
          className={['toc-viewport', `tool-${moving !== undefined ? 'pin' : tool}`, drag.current?.kind === 'pan' && 'dragging'].filter(Boolean).join(' ')}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => {
            if (readout.current && !drag.current) readout.current.textContent = ''
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {cam && (
            <>
              <div className={sheetImage ? 'toc-board' : 'toc-board blank'} style={boardStyle}>
                {sheetImage && <img src={sheetImage.src} alt={`Map sheet of ${set?.label ?? info?.label ?? mapName}`} draggable={false} />}
                <NotesLayer notes={notes} geometry={geometry} selected={selected} onOpen={open} />
              </div>
              <svg className="toc-acetate" width={box.w} height={box.h} aria-hidden="true">
                <defs>
                  {/* Wax on plastic: the edge of the line is rough and the wax skips, letting the map show through. */}
                  <filter id="toc-wax" filterUnits="userSpaceOnUse" x="0" y="0" width={box.w} height={box.h}>
                    <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="3" seed="7" result="grain" />
                    <feDisplacementMap in="SourceGraphic" in2="grain" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="rough" />
                    <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3.4 2.6" result="skips" />
                    <feComposite in="rough" in2="skips" operator="in" />
                  </filter>
                </defs>
                <g filter="url(#toc-wax)">
                  {/* A line carried over an edge from the joined map stops at this map's edge. */}
                  <clipPath id="toc-terrain" clipPathUnits="userSpaceOnUse">
                    <rect x={0} y={0} width={geometry.size} height={geometry.height} />
                  </clipPath>
                  <g transform={matrix} className="toc-strokes" style={{ strokeWidth: ink }} clipPath="url(#toc-terrain)">
                    <StrokesLayer strokes={strokes} />
                    {live && <path d={pathOf(live)} stroke={PEN_INK[pen]} vectorEffect="non-scaling-stroke" />}
                  </g>
                </g>
                <g className="toc-string">
                  {strings.map((s) => (
                    <StringLine key={s.id} points={s.points.map((p) => toScreen(geometry, cam, p))} />
                  ))}
                  {held && <StringLine points={held.map((p) => toScreen(geometry, cam, p))} loose={loose !== undefined} />}
                </g>
              </svg>
              {/* The strings that are up: a push pin at every turn, and a tag at the end with what it measures. */}
              {strings.map((s) => {
                const legs = stringLegs(s.points)
                const isOpen = s.id === openString
                const end = at(s.points[s.points.length - 1]!)
                const total = `${metres(stringLength(s.points))}${legs.length === 1 ? ` at ${degrees(legs[0]!.bearing)}` : ''}`
                return (
                  <div key={s.id} className={stringsOpen ? undefined : 'toc-string-fixed'}>
                    {s.points.map((p, i) => (
                      <span key={i} className="toc-pin string-pin" style={at(p)} title={`Measuring string. ${madeBy('Run', s.author)}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenString(isOpen ? undefined : s.id)} />
                    ))}
                    {isOpen && legs.length > 1 && legs.map((leg, i) => (
                      <span key={i} className="toc-leg" style={at(middle(leg.from, leg.to))}>
                        {metres(leg.distance)}
                      </span>
                    ))}
                    {isOpen ? (
                      <div className="toc-ruler-tag open" style={end} onPointerDown={(e) => e.stopPropagation()}>
                        {total}
                        {legs.length > 1 ? (
                          <small>
                            {legs.map((leg, i) => (
                              <span key={i}>
                                Leg {i + 1}: {metres(leg.distance)} at {degrees(leg.bearing)}
                              </span>
                            ))}
                          </small>
                        ) : (
                          <small>
                            from {gridText(s.points[0]!)} to {gridText(s.points[1]!)}
                          </small>
                        )}
                        <small>{madeBy('Run', s.author)}</small>
                        <button type="button" className="link" onClick={() => void pullString(s.id)}>
                          Pull the Pins
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="toc-ruler-tag" style={end} title={madeBy('Run', s.author)} onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenString(s.id)}>
                        {total}
                      </button>
                    )}
                  </div>
                )
              })}
              {/* The string in hand. */}
              {held && (
                <div className="toc-string-fixed">
                  {inHand.map((p, i) => (
                    <span key={i} className="toc-pin string-pin" style={at(p)} />
                  ))}
                  {heldLegs.slice(0, liveLeg ? -1 : undefined).map((leg, i) => (
                    <span key={i} className="toc-leg" style={at(middle(leg.from, leg.to))}>
                      {metres(leg.distance)}
                    </span>
                  ))}
                  {liveLeg && liveLeg.distance > 0 && (
                    <div className="toc-ruler-tag" style={at(liveLeg.to)}>
                      {metres(liveLeg.distance)} at {degrees(liveLeg.bearing)}
                      <small>
                        {heldLegs.length > 1 && <span>{metres(stringLength(held))} along the string, {inHand.length} pins</span>}
                        <span>
                          from {gridText(liveLeg.from)} to {gridText(liveLeg.to)}
                        </span>
                      </small>
                    </div>
                  )}
                </div>
              )}
              {draftAt && <span className="toc-pin ghost" style={{ left: draftAt[0], top: draftAt[1] }} />}
            </>
          )}
          {cam && prot && (
            <Protractor
              state={prot}
              width={box.w}
              height={box.h}
              toPx={(p) => toScreen(geometry, cam, p)}
              toMetres={([x, y]) => toWorld(geometry, cam, x, y)}
              snap={snapCentre}
              grabbable={tool === 'hand' && moving === undefined}
              grid={gridLines(set ? setMaps.map((m) => ({ offset: tileOffset(m.worldName, tile) as MPoint, size: tile })) : [{ offset: [0, 0], size: geometry.size }])}
              onChange={setProt}
            />
          )}
          <div className="toc-sheen" />
          <span ref={readout} className="toc-readout" />
          <div className="toc-zoom" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => zoomBy(1.5)} aria-label="Zoom in">
              +
            </button>
            <button type="button" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out">
              −
            </button>
            <button type="button" onClick={() => setCam(fit())} title="Show the whole sheet">
              Fit
            </button>
          </div>
        </div>

        {draft ? (
          <DraftCard draft={draft} mode={mode} message={message} onChange={setDraft} onSave={() => void saveDraft()} onCancel={() => setDraft(undefined)} />
        ) : (
          note && (
            <NoteCard
              note={note}
              others={others}
              probe={probe}
              profile={profile}
              canChange={!!note.pin && (note.pin.by === 'player' || mode === 'dev')}
              onOpen={open}
              onGo={onGo}
              onEdit={() => note.pin && setDraft({ id: note.pin.id, map: note.pin.map, pos: note.pin.pos, title: note.pin.title, body: note.pin.body, author: note.pin.author, paper: note.pin.paper, asGm: note.pin.by === 'gm', ...(note.pin.symbol ? { symbol: note.pin.symbol } : {}) })}
              onMove={() => note.pin && setMoving(note.pin.id)}
              onRemove={() => note.pin && void removeNote(note.pin.id)}
              onClose={() => setSelected(undefined)}
              replies={view.replies.filter((r) => r.target === note.key)}
              dayOne={view.dayOne}
              onReply={async (body) => {
                const result = await window.rwbm.replyOnMap(campaign.id, { target: note.key, body, author: loadAuthor() })
                say(result)
                if (result.ok) setView(result)
                return result.ok
              }}
            />
          )
        )}
      </div>
    </div>
  )
}
