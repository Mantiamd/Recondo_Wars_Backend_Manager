import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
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

// How far the map zooms in. The sheet is 4096 px across, so even fully zoomed on a phone it stays sharp.
const MAX_ZOOM = 6
// A finger that moves less than this (in screen pixels) between down and up is a tap.
const TAP = 10

interface View {
  zoom: number
  x: number
  y: number
}

// Keeps the zoomed sheet covering the frame: no empty edge is ever pulled into view.
function clampView(view: View, size: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom))
  const low = size - size * zoom
  return { zoom, x: Math.min(0, Math.max(low, view.x)), y: Math.min(0, Math.max(low, view.y)) }
}

// Zooms by `factor` about a point of the frame (in pixels from its top left), keeping that point where it is.
function zoomAbout(view: View, factor: number, cx: number, cy: number, size: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor))
  const k = zoom / view.zoom
  return clampView({ zoom, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k }, size)
}

// Distances, bearings and grids as the in-app Operations Map writes them (TocMap.tsx, gridOf and bearing in
// mapSearch.ts), so a string reads the same in both. Copied rather than imported: the page may not import app code.
const lengthText = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`)
const degrees = (d: number) => `${String(d).padStart(3, '0')}°`
const bearingOf = (a: MarkPoint, b: MarkPoint) => (Math.round((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI) + 360) % 360
const gridText = ([x, y]: MarkPoint) => {
  const part = (v: number) => String(Math.max(0, Math.floor(v / 10))).padStart(4, '0')
  return `${part(x)} ${part(y)}`
}
// A note's tilt, the same for the same note every time (as the in-app map, tiltOf in TocMap.tsx).
function tiltOf(key: string): number {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0
  return ((Math.abs(h) % 90) - 45) / 10
}
const spacedGrid = (grid: string) => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)

// A paper note hanging from its push pin, as on the in-app map (the toc-note styles). It is drawn at screen size
// whatever the zoom: the wrapper sits at the grid and undoes the map's zoom.
function PaperNote({ at, zoom, size, paper, tilt, className, title, children, onClick }: {
  at: { left: string; top: string }
  zoom: number
  size: number
  paper: string
  tilt: number
  className?: string
  title: string
  children: ReactNode
  onClick?: () => void
}) {
  const wrap = { position: 'absolute', ...at, width: 0, height: 0, transformOrigin: '0 0', transform: `scale(${1 / zoom})`, '--note': `${size}px` } as CSSProperties
  const style = { left: 0, top: 0, '--tilt': `${tilt}deg` } as CSSProperties
  return (
    <div style={wrap}>
      <button type="button" className={['toc-note', `paper-${paper}`, className].filter(Boolean).join(' ')} style={style} title={title} onClick={onClick}>
        <span className="toc-pin" />
        {children}
      </button>
    </div>
  )
}

const legsOf = (points: MarkPoint[]) => points.slice(1).map((to, i) => ({ from: points[i]!, to, distance: Math.hypot(to[0] - points[i]![0], to[1] - points[i]![1]), bearing: bearingOf(points[i]!, to) }))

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
  // Zoom and pan: pinch with two fingers (or the mouse wheel, or the buttons); in Look one finger drags once zoomed.
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 })
  // The string whose tag is open, showing its legs.
  const [openTag, setOpenTag] = useState<string>()
  const frameRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ pinch?: { dist: number; mx: number; my: number }; pinched: boolean; start?: { x: number; y: number }; last?: { x: number; y: number } }>({ pinched: false })
  const sizeOf = () => frameRef.current?.getBoundingClientRect().width ?? 1
  useEffect(() => {
    // The wheel zooms the map, not the page: React's own wheel listener cannot stop the page scrolling.
    const el = frameRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      setView((v) => zoomAbout(v, e.deltaY < 0 ? 1.25 : 0.8, e.clientX - box.left, e.clientY - box.top, box.width))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [mapName])
  useEffect(() => setView({ zoom: 1, x: 0, y: 0 }), [mapName])
  const map = board.map.maps.find((m) => m.worldName === mapName)
  if (!map) return null
  const sheet = mapSheet(map.worldName)
  const frame = sheet?.frame ?? { left: 0, top: 0, right: 1, bottom: 1 }
  // Map metres to fractions of the sheet image, north up.
  const fx = (x: number) => frame.left + (x / map.worldSize) * (frame.right - frame.left)
  const fy = (y: number) => frame.top + (1 - y / map.worldSize) * (frame.bottom - frame.top)
  const line = (points: MarkPoint[]) => points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')
  // Where the pointer is, in map metres, kept inside the terrain. The sheet's own box is measured as zoomed and
  // panned, so this holds at any zoom.
  const metresAt = (e: { clientX: number; clientY: number }): MarkPoint => {
    const box = sheetRef.current!.getBoundingClientRect()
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
  // One handler for every finger, mouse and pen on the map. Two fingers always zoom and pan, and end any line being
  // drawn. One finger draws with the pencil; with a note or a string it places a pin when it lifts, if it barely
  // moved (so the first finger of a pinch never drops a pin); in Look it drags the zoomed map.
  const frameXY = (e: PointerEvent<HTMLDivElement>) => {
    const box = frameRef.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()]
      const box = frameRef.current!.getBoundingClientRect()
      g.pinch = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), mx: (a!.x + b!.x) / 2 - box.left, my: (a!.y + b!.y) / 2 - box.top }
      g.pinched = true
      setDrawing(undefined)
      return
    }
    if (fingers.current.size > 2) return
    g.pinched = false
    g.start = { x: e.clientX, y: e.clientY }
    g.last = frameXY(e)
    if (onMark && tool === 'pencil' && lines.length < MARK_LIMITS.strokesAtOnce) {
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrawing([metresAt(e)])
    }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(e.pointerId)) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (g.pinch && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()]
      const box = frameRef.current!.getBoundingClientRect()
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const mx = (a!.x + b!.x) / 2 - box.left
      const my = (a!.y + b!.y) / 2 - box.top
      const last = g.pinch
      setView((v) => zoomAbout({ ...v, x: v.x + mx - last.mx, y: v.y + my - last.my }, last.dist > 0 ? dist / last.dist : 1, mx, my, box.width))
      g.pinch = { dist, mx, my }
      return
    }
    if (drawing && drawing.length < MARK_LIMITS.strokePoints * 4) return setDrawing([...drawing, metresAt(e)])
    if ((!onMark || tool === 'look') && g.last && !g.pinched) {
      const at = frameXY(e)
      const dx = at.x - g.last.x
      const dy = at.y - g.last.y
      g.last = at
      setView((v) => (v.zoom > 1 ? clampView({ ...v, x: v.x + dx, y: v.y + dy }, sizeOf()) : v))
    }
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.delete(e.pointerId)) return
    const g = gesture.current
    if (fingers.current.size >= 1) {
      // One finger of a pinch lifted: the other neither draws nor drops a pin.
      g.pinch = undefined
      g.last = undefined
      return
    }
    g.pinch = undefined
    const tapped = !g.pinched && g.start !== undefined && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < TAP
    g.start = undefined
    g.last = undefined
    if (drawing) {
      const kept = thinLine(drawing, map.worldSize / (800 * view.zoom)).slice(0, MARK_LIMITS.strokePoints)
      if (kept.length >= 2) setLines([...lines, { map: map.worldName, sheet: sheetId, pen, points: kept }])
      setDrawing(undefined)
      return
    }
    if (!onMark || !tapped) return
    const at = metresAt(e)
    if (tool === 'pin') setPinAt(at)
    else if (tool === 'string' && pins.length < MARK_LIMITS.stringPins) setPins([...pins, at])
  }
  const zoomBy = (factor: number) => {
    const size = sizeOf()
    setView((v) => zoomAbout(v, factor, size / 2, size / 2, size))
  }
  // Notes are small on the whole sheet and grow as the map is zoomed in, as on the in-app map.
  const noteSize = Math.round(42 + 50 * Math.min(1, Math.log(view.zoom) / Math.log(4)))
  const stacks = new Map<string, typeof notes>()
  for (const n of notes) if (!n.area) stacks.set(n.grid, [...(stacks.get(n.grid) ?? []), n])
  // Where a point of the map sits on the sheet, as CSS.
  const at = ([x, y]: MarkPoint) => ({ left: `${fx(x) * 100}%`, top: `${fy(y) * 100}%` })
  // The strings on this map: those up on the board, those waiting to be sent, and the one being run now.
  const shownStrings: { key: string; points: MarkPoint[]; draft: boolean }[] = [
    ...board.map.strings.filter((str) => str.map === map.worldName).map((str) => ({ key: `s${str.id}`, points: str.points as MarkPoint[], draft: false })),
    ...strings.filter((str) => str.map === map.worldName).map((str, i) => ({ key: `d${i}`, points: str.points, draft: true })),
    ...(pins.length > 0 ? [{ key: 'hand', points: pins, draft: true }] : [])
  ]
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
      <div
        ref={frameRef}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: 1000,
          aspectRatio: '1 / 1',
          background: '#efe9d8',
          overflow: 'hidden',
          // Unzoomed in Look, a finger on the map still scrolls the page; otherwise the map takes the gestures.
          touchAction: (!onMark || tool === 'look') && view.zoom === 1 ? 'pan-y' : 'none',
          cursor: onMark && tool !== 'look' ? 'crosshair' : view.zoom > 1 ? 'grab' : 'default'
        }}
      >
        <div ref={sheetRef} style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {sheet && <img draggable={false} src={sheet.src} alt={`Map sheet of ${map.label}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
          {board.map.strokes
            .filter((s) => s.map === map.worldName)
            .map((s) => (
              <polyline key={s.id} points={s.points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')} fill="none" stroke={PEN_COLOURS[s.pen] ?? '#000'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ))}
          {/* What the player has drawn but not sent yet. */}
          {[...lines.filter((l) => l.map === map.worldName), ...(drawing ? [{ pen, points: drawing }] : [])].map((l, i) => (
            <polyline key={`new${i}`} points={line(l.points)} fill="none" stroke={PEN_COLOURS[l.pen] ?? '#000'} strokeWidth={2.5} strokeOpacity={0.75} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {notes
          .filter((n) => n.area)
          .map((n) => (
            <div
              key={`area-${n.key}`}
              className={['toc-area', `paper-${n.paper}`, n.old && 'old'].filter(Boolean).join(' ')}
              style={{
                left: `${fx(n.area!.sw[0]) * 100}%`,
                top: `${fy(n.area!.ne[1]) * 100}%`,
                width: `${(fx(n.area!.ne[0]) - fx(n.area!.sw[0])) * 100}%`,
                height: `${(fy(n.area!.sw[1]) - fy(n.area!.ne[1])) * 100}%`,
                borderWidth: 2 / view.zoom
              }}
            />
          ))}
        {/* Strings as on the in-app map: twine with a twist, a steel push pin at every turn, a tag with the length. */}
        <svg className="toc-string" viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}>
          {shownStrings.map((str) =>
            str.points.length > 1 ? (
              <g key={str.key}>
                <polyline className="twine" points={line(str.points)} vectorEffect="non-scaling-stroke" />
                <polyline className="twist" points={line(str.points)} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null
          )}
        </svg>
        {shownStrings.map((str) => {
          const legs = legsOf(str.points)
          const isOpen = openTag === str.key
          const end = str.points[str.points.length - 1]!
          const total = `${lengthText(legs.reduce((sum, leg) => sum + leg.distance, 0))}${legs.length === 1 ? ` at ${degrees(legs[0]!.bearing)}` : ''}`
          return (
            <div key={str.key}>
              {str.points.map((pt, i) => (
                <span key={i} className="toc-pin string-pin" style={{ ...at(pt), transform: `scale(${1 / view.zoom})` }} onClick={() => setOpenTag(isOpen ? undefined : str.key)} />
              ))}
              {isOpen &&
                legs.length > 1 &&
                legs.map((leg, i) => (
                  <span key={i} className="toc-leg" style={{ ...at([(leg.from[0] + leg.to[0]) / 2, (leg.from[1] + leg.to[1]) / 2]), transformOrigin: '0 0', transform: `scale(${1 / view.zoom}) translate(-50%, -50%)` }}>
                    {lengthText(leg.distance)}
                  </span>
                ))}
              {legs.length > 0 && (
                <button
                  type="button"
                  className={`toc-ruler-tag${isOpen ? ' open' : ''}`}
                  style={{ ...at(end), transformOrigin: '-12px -10px', transform: `scale(${1 / view.zoom})`, ...(str.draft ? { opacity: 0.85, borderStyle: 'dashed' } : {}) }}
                  onClick={() => setOpenTag(isOpen ? undefined : str.key)}
                >
                  {total}
                  {isOpen && (
                    <small>
                      {legs.length > 1 ? (
                        legs.map((leg, i) => (
                          <span key={i}>
                            Leg {i + 1}: {lengthText(leg.distance)} at {degrees(leg.bearing)}
                          </span>
                        ))
                      ) : (
                        <span>
                          from {gridText(legs[0]!.from)} to {gridText(legs[0]!.to)}
                        </span>
                      )}
                      {str.draft && <span>Not sent yet</span>}
                    </small>
                  )}
                </button>
              )}
            </div>
          )
        })}
        {pinAt && <span className="toc-pin ghost" style={{ ...at(pinAt), transform: `scale(${1 / view.zoom})` }} />}
        {/* The notes: paper hanging from a push pin, as on the in-app map. Notes at one grid share the pin and fan out. */}
        {notes
          .filter((n) => !n.area)
          .map((n) => {
            const stack = stacks.get(n.grid) ?? [n]
            const fan = stack.length > 1 ? (stack.indexOf(n) - (stack.length - 1) / 2) * Math.min(26, 70 / (stack.length - 1)) : 0
            return (
              <PaperNote
                key={n.key}
                at={at(n.pos as MarkPoint)}
                zoom={view.zoom}
                size={noteSize}
                paper={n.paper}
                tilt={tiltOf(n.key) + fan}
                className={[n.old && 'old', n.key === open && 'selected', onMark && tool !== 'look' && 'in-the-way'].filter(Boolean).join(' ')}
                title={`${n.title} · grid ${spacedGrid(n.grid)}`}
                onClick={() => setOpen(n.key)}
              >
                <span className="toc-note-text">{n.title}</span>
                <span className="toc-note-grid">{spacedGrid(n.grid)}</span>
                {n.stamp && <span className="toc-stamp">{n.stamp}</span>}
              </PaperNote>
            )
          })}
        {draftNotes
          .filter((n) => n.map === map.worldName)
          .map((n, i) => (
            <PaperNote key={`draft${i}`} at={at(n.pos)} zoom={view.zoom} size={noteSize} paper={n.paper} tilt={tiltOf(`draft${i}${n.title}`)} className="draft" title={`${n.title} (not sent yet)`}>
              <span className="toc-note-text">{n.title}</span>
              <span className="toc-note-grid">{gridText(n.pos)}</span>
            </PaperNote>
          ))}
        {/* With a tool in hand, the notes on the map are not buttons: a tap on one places a pin there instead. */}
        {onMark && tool !== 'look' && <div style={{ position: 'absolute', inset: 0 }} />}
        </div>
        <div className="button-row" onPointerDown={(e) => e.stopPropagation()} style={{ position: 'absolute', top: 6, right: 6, margin: 0, gap: 4 }}>
          <button aria-label="Zoom in" onClick={() => zoomBy(1.6)} disabled={view.zoom >= MAX_ZOOM} style={{ minWidth: 36, padding: '4px 8px' }}>
            +
          </button>
          <button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)} disabled={view.zoom <= 1} style={{ minWidth: 36, padding: '4px 8px' }}>
            −
          </button>
          {view.zoom > 1 && (
            <button className="secondary" onClick={() => setView({ zoom: 1, x: 0, y: 0 })} style={{ padding: '4px 8px' }}>
              Reset
            </button>
          )}
        </div>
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
            <button onClick={keepNote}>Keep Note</button>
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
            Undo Last Line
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
            New String
          </button>
          <button className="secondary" onClick={() => setPins(pins.slice(0, -1))} disabled={pins.length === 0}>
            Undo Last Pin
          </button>
        </div>
      )}
      {onMark && waiting && (
        <div className="button-row">
          <span className="muted">Not sent yet: {waiting}.</span>
          <button onClick={() => void submit()} disabled={sending}>
            {sending ? 'Sending…' : 'Submit Work'}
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
          {board.team.patch && <img className="team-patch" src={board.team.patch} alt="" width={48} height={48} />}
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
          <h2>
            {board.team.patch && <img className="team-patch" src={board.team.patch} alt="" width={40} height={40} />}
            After action report: {board.afterAction.title}
          </h2>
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
