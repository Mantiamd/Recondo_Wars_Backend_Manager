import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import type { MapProbe, Nearby } from '../../shared/mapLibrary'
import { bearing, distance, gridOf, type Point } from '../../shared/mapSearch'
import type { CampaignProfile } from '../../shared/profiles'
import {
  distanceToLine,
  LIMITS,
  NOTE_SOURCES,
  OWN_PAPERS,
  PENS,
  thinLine,
  type NoteSource,
  type Paper,
  type Pen,
  type Stroke,
  type TocMapView,
  type TocNote
} from '../../shared/tocMap'
import { mapSheet } from '../mapImages'
import { SCREENS, screenLabel, type Mode } from '../navigation'

// The Tactical Operations Map: the map on the wall of the TOC. The sheet is the base. Every grid the team has been
// given hangs on it as a paper note on a push pin; clicking a note opens its card (who, what, when, where). Anyone
// can pin a note of their own and draw on the acetate with a grease pencil. What is shown is worked out in
// shared/tocMap.ts from the players' own records, so this screen is safe in Player mode.
//
// The map is moved by dragging and zoomed with the wheel. Positions are kept in map metres throughout; `Cam` says
// where the sheet sits in the window and how many pixels a metre takes.

type Tool = 'hand' | 'pin' | 'pen' | 'eraser' | 'ruler'

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'hand', label: 'Move', hint: 'Drag to move the map, wheel to zoom, click a note to read it.' },
  { id: 'pin', label: 'Pin a note', hint: 'Click the map where the note goes.' },
  { id: 'pen', label: 'Grease pencil', hint: 'Draw on the acetate. Right-drag still moves the map.' },
  { id: 'eraser', label: 'Rub out', hint: 'Drag across a line to rub it out.' },
  { id: 'ruler', label: 'Ruler', hint: 'Drag from one point to another for distance and bearing.' }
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
  size: number
  span: number
  spanY: number
  offX: number
  offY: number
}

function geometryOf(size: number, frame: { left: number; top: number; right: number; bottom: number }): Geometry {
  const span = size / (frame.right - frame.left)
  const spanY = size / (frame.bottom - frame.top)
  return { size, span, spanY, offX: frame.left * span, offY: frame.top * spanY }
}
const toWorld = (g: Geometry, cam: Cam, sx: number, sy: number): Point => [(sx - cam.x) / cam.k - g.offX, g.size - ((sy - cam.y) / cam.k - g.offY)]
const toScreen = (g: Geometry, cam: Cam, [wx, wy]: Point): Point => [cam.x + (wx + g.offX) * cam.k, cam.y + (g.size - wy + g.offY) * cam.k]
const inside = (g: Geometry, [x, y]: Point) => x >= 0 && y >= 0 && x <= g.size && y <= g.size
const clampTo = (g: Geometry, [x, y]: Point): Point => [Math.max(0, Math.min(g.size, x)), Math.max(0, Math.min(g.size, y))]

const spaced = (grid: string) => `${grid.slice(0, 4)} ${grid.slice(4)}`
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

const NotesLayer = memo(function NotesLayer({ notes, geometry, selected, onOpen }: { notes: TocNote[]; geometry: Geometry; selected?: string; onOpen: (key: string) => void }) {
  // Notes pinned at the same grid share a pin and fan out from it.
  const stacks = new Map<string, TocNote[]>()
  for (const note of notes) stacks.set(note.grid, [...(stacks.get(note.grid) ?? []), note])
  return (
    <>
      {notes.map((note) => {
        const stack = stacks.get(note.grid)!
        const fan = stack.length > 1 ? (stack.indexOf(note) - (stack.length - 1) / 2) * Math.min(26, 70 / (stack.length - 1)) : 0
        const style = {
          left: `${((note.pos[0] + geometry.offX) / geometry.span) * 100}%`,
          top: `${((geometry.size - note.pos[1] + geometry.offY) / geometry.spanY) * 100}%`,
          '--tilt': `${tiltOf(note.key) + fan}deg`
        } as CSSProperties
        return (
          <button
            key={note.key}
            type="button"
            className={['toc-note', `paper-${note.paper}`, note.old && 'old', note.key === selected && 'selected'].filter(Boolean).join(' ')}
            style={style}
            title={`${note.title} · grid ${spaced(note.grid)}`}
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
  onClose
}: {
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
      {screen && (
        <button type="button" className="link" onClick={() => onGo(screen.id)}>
          Read it in {screenLabel(screen, profile)} →
        </button>
      )}
      {note.pin && canChange && (
        <div className="button-row">
          <button type="button" onClick={onEdit}>
            Change the note
          </button>
          <button type="button" className="secondary" onClick={onMove}>
            Move the pin
          </button>
          <button type="button" className="secondary" onClick={onRemove}>
            Take it down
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

function DraftCard({ draft, mode, message, onChange, onSave, onCancel }: { draft: Draft; mode: Mode; message?: string; onChange: (draft: Draft) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <aside className="toc-card" aria-label={draft.id === undefined ? 'New note' : 'Change the note'}>
      <header>
        <span className={`toc-chip paper-${draft.paper}`}>{draft.id === undefined ? 'New note' : 'Change the note'}</span>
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
        <label className="field">
          On the note
          <input autoFocus value={draft.title} maxLength={LIMITS.title} placeholder="LZ Hawk, primary" onChange={(e) => onChange({ ...draft, title: e.target.value })} />
        </label>
        <label className="field">
          The detail (optional)
          <textarea rows={5} value={draft.body} maxLength={LIMITS.body} placeholder="What, when, anything the team should know." onChange={(e) => onChange({ ...draft, body: e.target.value })} />
        </label>
        <label className="field">
          Signed (optional)
          <input value={draft.author} maxLength={LIMITS.author} placeholder="Your name or call sign" onChange={(e) => onChange({ ...draft, author: e.target.value })} />
        </label>
        <div className="toc-papers" role="radiogroup" aria-label="Paper">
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
        </div>
        {mode === 'dev' && draft.id === undefined && (
          <label className="toc-card-small">
            <input type="checkbox" checked={draft.asGm} onChange={(e) => onChange({ ...draft, asGm: e.target.checked })} /> Pin it as the TOC (players can read it but not change it)
          </label>
        )}
        {message && <p className="issues error">✗ {message}</p>}
        <div className="button-row">
          <button type="submit" disabled={draft.title.trim() === ''}>
            {draft.id === undefined ? 'Pin it' : 'Save'}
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
  kind: 'pan' | 'pen' | 'erase' | 'ruler'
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
  const [moving, setMoving] = useState<number>()
  const [cam, setCam] = useState<Cam>()
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [live, setLive] = useState<Point[]>()
  const [ruler, setRuler] = useState<{ a: Point; b: Point }>()
  const [undo, setUndo] = useState<Undo[]>([])
  const [probe, setProbe] = useState<MapProbe>()

  const viewport = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const wantFocus = useRef(focus)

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

  const info = view?.maps.find((m) => m.worldName === mapName)
  const sheetImage = mapSheet(mapName)
  const geometry = useMemo(() => geometryOf(info?.worldSize ?? 20480, sheetImage?.frame ?? FULL_FRAME), [info?.worldSize, sheetImage])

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
    (pos: Point, k: number): Cam => ({ k, x: box.w / 2 - (pos[0] + geometry.offX) * k, y: box.h / 2 - (geometry.size - pos[1] + geometry.offY) * k }),
    [box.w, box.h, geometry]
  )
  const fit = useCallback((): Cam => ({ k: fitScale, x: (box.w - geometry.span * fitScale) / 2, y: (box.h - geometry.spanY * fitScale) / 2 }), [fitScale, box.w, box.h, geometry])

  // The whole sheet to begin with, and again whenever the map is changed; or straight to the note asked for.
  const framed = useRef('')
  useEffect(() => {
    if (!view || fitScale === 0) return
    const frameKey = `${mapName}:${geometry.size}`
    if (framed.current === frameKey) return
    framed.current = frameKey
    const wanted = wantFocus.current ? view.notes.find((n) => n.key === wantFocus.current && n.map === mapName) : undefined
    wantFocus.current = undefined
    setCam(wanted ? settle(centredOn(wanted.pos, Math.min(maxScale, fitScale * 4))) : fit())
    setRuler(undefined)
    setLive(undefined)
  }, [view, mapName, geometry.size, fitScale, maxScale, fit, settle, centredOn])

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

  // What is on this map and switched on.
  const notes = useMemo(() => (view?.notes ?? []).filter((n) => n.map === mapName && shown[n.source] && (showOld || !n.old)), [view, mapName, shown, showOld])
  const sheets = useMemo(() => (view?.sheets ?? []).filter((s) => showOld || !s.old), [view, showOld])
  const drawingSheet = sheets.find((s) => s.id === chosenSheet)?.id ?? (sheets.some((s) => s.id === view?.workingSheet) ? view!.workingSheet : 'standing')
  const strokes = useMemo(() => {
    const visible = new Set(sheets.filter((s) => !hiddenSheets.includes(s.id)).map((s) => s.id))
    const known = new Set((view?.sheets ?? []).map((s) => s.id))
    // A line on a sheet that is no longer listed (its mission was abandoned) is finished business too.
    return (view?.strokes ?? []).filter((s) => s.map.toLowerCase() === mapName.toLowerCase() && (visible.has(s.sheet) || (showOld && !known.has(s.sheet))))
  }, [view, mapName, sheets, hiddenSheets, showOld])

  const note = selected ? view?.notes.find((n) => n.key === selected) : undefined
  const others = useMemo(() => (note ? notes.filter((n) => n.key !== note.key && distance(n.pos, note.pos) <= 150) : []), [note, notes])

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
    const result = id === undefined ? await window.rwbm.pinMapNote(campaign.id, { ...fields, asGm }) : await window.rwbm.changeMapNote(campaign.id, id, { title: fields.title, body: fields.body, author: fields.author, paper: fields.paper })
    say(result)
    if (!result.ok) return
    const before = new Set((view?.notes ?? []).map((n) => n.key))
    setView(result)
    setDraft(undefined)
    setTool('hand')
    setSelected(id !== undefined ? `pin:${id}` : result.notes.find((n) => n.pin && !before.has(n.key))?.key)
  }

  const removeNote = async (id: number) => {
    if (!window.confirm('Take this note down? It cannot be put back.')) return
    const result = await window.rwbm.removeMapNote(campaign.id, id)
    say(result)
    if (!result.ok) return
    setView(result)
    setSelected(undefined)
  }

  const moveNote = async (id: number, pos: Point) => {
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
    const had = new Set((view?.strokes ?? []).map((s) => s.id))
    if (hiddenSheets.includes(drawingSheet)) setHiddenSheets((h) => h.filter((s) => s !== drawingSheet))
    // Shown at once; the stored line takes its place when the call returns.
    setStrokes([...(view?.strokes ?? []), { id: -Date.now(), map: mapName, sheet: drawingSheet, pen, points: line, createdAt: '' }])
    const result = await window.rwbm.drawOnMap(campaign.id, [{ map: mapName, sheet: drawingSheet, pen, points: line }])
    say(result)
    if (!result.ok) return setStrokes((view?.strokes ?? []).filter((s) => s.id > 0))
    setStrokes(result.strokes)
    setUndo((u) => [...u.slice(-49), { kind: 'drew', ids: result.strokes.filter((s) => !had.has(s.id)).map((s) => s.id) }])
  }

  const finishErase = async (erased: Stroke[]) => {
    const result = await window.rwbm.eraseFromMap(campaign.id, erased.map((s) => s.id))
    say(result)
    if (!result.ok) return
    setStrokes(result.strokes)
    setUndo((u) => [...u.slice(-49), { kind: 'erased', strokes: erased }])
  }

  const undoLast = async () => {
    const last = undo[undo.length - 1]
    if (!last) return
    setUndo((u) => u.slice(0, -1))
    const result = last.kind === 'drew' ? await window.rwbm.eraseFromMap(campaign.id, last.ids) : await window.rwbm.drawOnMap(campaign.id, last.strokes.map(({ map, sheet, pen: p, points }) => ({ map, sheet, pen: p, points })))
    say(result)
    if (result.ok) setStrokes(result.strokes)
  }

  const wipe = async () => {
    const label = view?.sheets.find((s) => s.id === drawingSheet)?.label ?? 'this overlay'
    const mine = strokes.filter((s) => s.sheet === drawingSheet)
    if (mine.length === 0) return setMessage(`There is nothing drawn on "${label}" on this map.`)
    if (!window.confirm(`Wipe everything drawn on "${label}" on this map? ${mine.length} ${mine.length === 1 ? 'line' : 'lines'} will be rubbed out.`)) return
    const result = await window.rwbm.wipeMapSheet(campaign.id, mapName, drawingSheet)
    say(result)
    if (!result.ok) return
    setStrokes(result.strokes)
    setUndo((u) => [...u.slice(-49), { kind: 'erased', strokes: mine }])
  }

  // Ctrl+Z takes back the last line or rub-out; Escape puts the tool down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select') !== null
      if (e.key === 'Escape') {
        if (moving !== undefined) setMoving(undefined)
        else if (draft) setDraft(undefined)
        else if (tool !== 'hand') setTool('hand')
        else setSelected(undefined)
      } else if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        void undoLast()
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
      if (tool === 'pen' && inside(geometry, world)) {
        d.kind = 'pen'
        d.points = [world]
        setLive([world])
      } else if (tool === 'eraser') {
        d.kind = 'erase'
        eraseAt(d, world, cam.k)
      } else if (tool === 'ruler') {
        d.kind = 'ruler'
        setRuler({ a: world, b: world })
      } else d.click = world
    } else if (e.button === 0) d.click = world
    drag.current = d
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cam) return
    const { sx, sy } = pointOf(e)
    const world = toWorld(geometry, cam, sx, sy)
    if (readout.current) readout.current.textContent = inside(geometry, world) ? `Grid ${spaced(gridOf(world))}` : 'Off the map'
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
    } else if (d.kind === 'ruler') {
      setRuler((r) => (r ? { a: r.a, b: world } : r))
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
    } else if (d.kind === 'ruler') {
      if (!d.moved) setRuler(undefined)
    } else if (!d.moved && d.click) {
      // A plain click on the sheet.
      if (moving !== undefined) {
        if (inside(geometry, d.click)) void moveNote(moving, d.click)
      } else if (tool === 'pin') {
        if (!inside(geometry, d.click)) return
        setSelected(undefined)
        setMessage(undefined)
        setDraft({ map: mapName, pos: [Math.round(d.click[0]), Math.round(d.click[1])], title: '', body: '', author: loadAuthor(), paper: mode === 'dev' ? 'white' : 'pink', asGm: mode === 'dev' })
      } else if (!draft) setSelected(undefined)
    }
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
  const matrix = cam ? `matrix(${cam.k} 0 0 ${-cam.k} ${cam.x + geometry.offX * cam.k} ${cam.y + (geometry.size + geometry.offY) * cam.k})` : undefined
  const ink = Math.max(3, Math.min(7, 3 * Math.sqrt((cam?.k ?? fitScale) / (fitScale || 1))))
  const rulerEnds = cam && ruler ? { a: toScreen(geometry, cam, ruler.a), b: toScreen(geometry, cam, ruler.b) } : undefined
  const draftAt = cam && draft ? toScreen(geometry, cam, draft.pos) : undefined
  const count = (source: NoteSource) => view.notes.filter((n) => n.map === mapName && n.source === source && (showOld || !n.old)).length
  const hint = moving !== undefined ? 'Click the map where the pin should go. Escape to leave it where it is.' : TOOLS.find((t) => t.id === tool)!.hint
  const oldCount = view.notes.filter((n) => n.map === mapName && n.old).length

  return (
    <div className="toc-map">
      <div className="toc-head">
        <h1>Tactical Operations Map</h1>
        {view.maps.length > 1 && (
          <div className="toc-tabs" role="tablist" aria-label="Map sheet">
            {view.maps.map((m) => (
              <button key={m.worldName} type="button" role="tab" aria-selected={m.worldName === mapName} className={m.worldName === mapName ? 'active' : undefined} onClick={() => { setMapName(m.worldName); setSelected(undefined); setDraft(undefined) }}>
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
            <button key={t.id} type="button" className={tool === t.id && moving === undefined ? 'active' : undefined} aria-pressed={tool === t.id} onClick={() => { setTool(t.id); setMoving(undefined); setRuler(undefined); if (t.id !== 'pin') setDraft(undefined) }}>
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
              Wipe this overlay
            </button>
          </>
        )}
        <button type="button" className="secondary" disabled={undo.length === 0} onClick={() => void undoLast()} title="Ctrl+Z">
          Undo
        </button>
        <span className="spacer" />
        <span className="toc-hint">{hint}</span>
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
        <label title="Closed missions, finished taskings and their overlays">
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Finished business{oldCount > 0 ? ` (${oldCount})` : ''}
        </label>
      </div>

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
                {sheetImage && <img src={sheetImage.src} alt={`Map sheet of ${info?.label ?? mapName}`} draggable={false} />}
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
                  <g transform={matrix} className="toc-strokes" style={{ strokeWidth: ink }}>
                    <StrokesLayer strokes={strokes} />
                    {live && <path d={pathOf(live)} stroke={PEN_INK[pen]} vectorEffect="non-scaling-stroke" />}
                  </g>
                </g>
                {rulerEnds && ruler && (
                  <g className="toc-ruler">
                    <line x1={rulerEnds.a[0]} y1={rulerEnds.a[1]} x2={rulerEnds.b[0]} y2={rulerEnds.b[1]} />
                    <circle cx={rulerEnds.a[0]} cy={rulerEnds.a[1]} r={4} />
                    <circle cx={rulerEnds.b[0]} cy={rulerEnds.b[1]} r={4} />
                  </g>
                )}
              </svg>
              {rulerEnds && ruler && distance(ruler.a, ruler.b) > 0 && (
                <div className="toc-ruler-tag" style={{ left: rulerEnds.b[0], top: rulerEnds.b[1] }}>
                  {metres(distance(ruler.a, ruler.b))} at {degrees(bearing(ruler.a, ruler.b))}
                  <small>
                    from {spaced(gridOf(clampTo(geometry, ruler.a)))} to {spaced(gridOf(clampTo(geometry, ruler.b)))}
                  </small>
                </div>
              )}
              {draftAt && <span className="toc-pin ghost" style={{ left: draftAt[0], top: draftAt[1] }} />}
            </>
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
              onEdit={() => note.pin && setDraft({ id: note.pin.id, map: note.pin.map, pos: note.pin.pos, title: note.pin.title, body: note.pin.body, author: note.pin.author, paper: note.pin.paper, asGm: note.pin.by === 'gm' })}
              onMove={() => note.pin && setMoving(note.pin.id)}
              onRemove={() => note.pin && void removeNote(note.pin.id)}
              onClose={() => setSelected(undefined)}
            />
          )
        )}
      </div>
    </div>
  )
}
