import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { PLACE_KINDS, ROUTE_MODES, type MapLayers, type MapProbe, type MapSummary, type Nearby, type PlaceKind, type RouteMode, type RouteResult } from '../../shared/mapLibrary'
import type { Point } from '../../shared/mapSearch'
import { terrainPlaces } from '../../shared/terrainNames'
import { mapSheet } from '../mapImages'

// The map sheet as drawn, with the imported map data available as layers the user can switch on over it. The data
// layers start switched off, so the map looks like the sheet; only the user's own places show. Clicking the map asks the same questions the campaign
// engine will ask later: what is here, where is flat ground, how do you get from one point to another. It is also
// where the user names places.

const LAYERS = [
  { id: 'roads', label: 'Roads and trails' },
  { id: 'water', label: 'Waterways' },
  { id: 'buildings', label: 'Buildings' },
  { id: 'villages', label: 'Villages and named places' },
  { id: 'fields', label: 'Fields' },
  { id: 'flatSites', label: 'Flat sites' },
  { id: 'places', label: 'My places' }
] as const
type LayerId = (typeof LAYERS)[number]['id']

const ZOOMS = [1, 2, 4, 8]
const FULL_FRAME = { left: 0, top: 0, right: 1, bottom: 1 }

const grid = (g: string) => `${g.slice(0, 4)} ${g.slice(4)}`
const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)
const nearby = (n: Nearby) => `${metres(n.distance)} at ${String(n.bearing).padStart(3, '0')}° (grid ${grid(n.grid)})`

export function MapView({ map, onChange }: { map: MapSummary; onChange: (map: MapSummary) => void }) {
  const sheet = mapSheet(map.worldName)
  const frame = sheet?.frame ?? FULL_FRAME
  const size = map.worldSize
  const named = useMemo(() => terrainPlaces(map.worldName), [map.worldName])
  const surface = useRef<HTMLDivElement>(null)

  const [layers, setLayers] = useState<MapLayers>()
  const [shown, setShown] = useState<Record<LayerId, boolean>>({ roads: false, water: false, buildings: false, villages: false, fields: false, flatSites: false, places: true })
  const [zoom, setZoom] = useState(1)
  const [point, setPoint] = useState<Point>()
  const [probe, setProbe] = useState<MapProbe>()
  const [from, setFrom] = useState<Point>()
  const [to, setTo] = useState<Point>()
  const [mode, setMode] = useState<RouteMode>('foot')
  const [route, setRoute] = useState<RouteResult>()
  const [placeName, setPlaceName] = useState('')
  const [placeKind, setPlaceKind] = useState<PlaceKind>('landmark')
  const [message, setMessage] = useState<string>()

  const stamp = map.sections.map((s) => s.importedAt).join()
  useEffect(() => {
    setLayers(undefined)
    setPoint(undefined)
    setProbe(undefined)
    setFrom(undefined)
    setTo(undefined)
    setRoute(undefined)
    void window.rwbm.mapLayers(map.worldName).then(setLayers)
  }, [map.worldName, stamp])

  useEffect(() => {
    setRoute(undefined)
    if (from && to) void window.rwbm.routeOnMap(map.worldName, from, to, mode).then(setRoute)
  }, [map.worldName, from, to, mode])

  // The drawing uses metres, with the sheet's margin outside the terrain. North is up, so y is turned over.
  const span = size / (frame.right - frame.left)
  const spanY = size / (frame.bottom - frame.top)
  const viewBox = `${-frame.left * span} ${-frame.top * spanY} ${span} ${spanY}`
  const px = span / 1000 // roughly one screen pixel at 1x zoom on a 1000 px wide map
  const at = ([x, y]: Point) => `${x} ${size - y}`
  const line = (points: Point[]) => (points.length > 1 ? `M${points.map(at).join('L')}` : '')
  const dots = (points: Point[]) => points.map((p) => `M${at(p)}h0`).join('')

  const drawn = useMemo(() => {
    if (!layers) return undefined
    const trails = layers.roads.filter((r) => r.kind === 'TRAIL' || r.kind === 'HIDE')
    return {
      trails: trails.map((r) => line(r.points)).join(''),
      roads: layers.roads.filter((r) => !trails.includes(r)).map((r) => line(r.points)).join(''),
      water: layers.water.map((w) => line(w.points)).join(''),
      buildings: dots(layers.buildings),
      fields: layers.fields.map((corners) => `${line(corners)}Z`).join(''),
      // Each map measures flat ground at radii of its own (15/25/40 m, or 5/8/12.5 m since RW_2 0.9.4), drawn thin to thick.
      flat: [...new Set(layers.flatSites.map((s) => s.radius))].sort((a, b) => a - b).slice(-3).map((radius, i, all) => ({ radius, size: i + 3 - all.length, d: dots(layers.flatSites.filter((s) => s.radius === radius).map((s) => s.pos)) }))
    }
  }, [layers])

  const click = (event: MouseEvent) => {
    const rect = surface.current?.getBoundingClientRect()
    if (!rect) return
    const fx = (event.clientX - rect.left) / rect.width
    const fy = (event.clientY - rect.top) / rect.height
    const x = Math.round(((fx - frame.left) / (frame.right - frame.left)) * size)
    const y = Math.round(((frame.bottom - fy) / (frame.bottom - frame.top)) * size)
    if (x < 0 || y < 0 || x > size || y > size) return
    setPoint([x, y])
    setProbe(undefined)
    setMessage(undefined)
    void window.rwbm.probeMap(map.worldName, [x, y]).then(setProbe)
  }

  const addPlace = async () => {
    if (!point) return
    const saved = await window.rwbm.addMapPlace(map.worldName, { name: placeName, kind: placeKind, pos: point, notes: '' })
    if (saved.ok) {
      onChange(saved.map)
      setPlaceName('')
      setMessage(undefined)
    } else setMessage(saved.message)
  }

  const removePlace = async (id: number) => {
    const saved = await window.rwbm.removeMapPlace(map.worldName, id)
    if (saved.ok) onChange(saved.map)
    else setMessage(saved.message)
  }

  const marker = (p: Point, label: string, className: string) => (
    <g className={className}>
      <circle cx={p[0]} cy={size - p[1]} r={px * 6} vectorEffect="non-scaling-stroke" />
      <text x={p[0] + px * 9} y={size - p[1] + px * 4} fontSize={px * 13}>
        {label}
      </text>
    </g>
  )

  return (
    <div className="map-view">
      <div className="map-tools">
        {LAYERS.map((layer) => (
          <label key={layer.id}>
            <input type="checkbox" checked={shown[layer.id]} onChange={(e) => setShown({ ...shown, [layer.id]: e.target.checked })} /> {layer.label}
          </label>
        ))}
        <label>
          Zoom{' '}
          <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
            {ZOOMS.map((z) => (
              <option key={z} value={z}>
                {z}×
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="map-scroll">
        <div ref={surface} className={sheet ? 'map-surface' : 'map-surface blank'} style={{ width: `${zoom * 100}%` }} onClick={click}>
          {sheet && <img src={sheet.src} alt={`Map sheet of ${map.worldName}`} draggable={false} />}
          <svg viewBox={viewBox} preserveAspectRatio="none">
            {!sheet && <rect className="map-edge" x={0} y={0} width={size} height={size} vectorEffect="non-scaling-stroke" />}
            {drawn && shown.fields && <path className="map-fields" d={drawn.fields} vectorEffect="non-scaling-stroke" />}
            {drawn && shown.water && <path className="map-water" d={drawn.water} vectorEffect="non-scaling-stroke" />}
            {drawn && shown.roads && <path className="map-trails" d={drawn.trails} vectorEffect="non-scaling-stroke" />}
            {drawn && shown.roads && <path className="map-roads" d={drawn.roads} vectorEffect="non-scaling-stroke" />}
            {drawn && shown.flatSites && drawn.flat.map((f) => <path key={f.radius} className={`map-flat size${f.size}`} d={f.d} vectorEffect="non-scaling-stroke" />)}
            {drawn && shown.buildings && <path className="map-buildings" d={drawn.buildings} vectorEffect="non-scaling-stroke" />}
            {layers &&
              shown.villages &&
              layers.villages.map((v, i) => (
                <g key={i} className="map-village">
                  <circle cx={v.pos[0]} cy={size - v.pos[1]} r={px * 5} vectorEffect="non-scaling-stroke" />
                  {!sheet && v.name && (
                    <text x={v.pos[0] + px * 7} y={size - v.pos[1] + px * 4} fontSize={px * 11}>
                      {v.name}
                    </text>
                  )}
                </g>
              ))}
            {shown.villages &&
              named.map((p) => (
                <g key={p.name} className="map-village map-named">
                  <circle cx={p.pos[0]} cy={size - p.pos[1]} r={px * 5} vectorEffect="non-scaling-stroke" />
                  {!sheet && (
                    <text x={p.pos[0] + px * 7} y={size - p.pos[1] + px * 4} fontSize={px * 11}>
                      {p.name}
                    </text>
                  )}
                </g>
              ))}
            {route?.ok && <path className="map-route" d={line(route.route.points)} vectorEffect="non-scaling-stroke" />}
            {shown.places && map.places.map((p) => <g key={p.id}>{marker(p.pos, p.name, 'map-place')}</g>)}
            {from && marker(from, 'Start', 'map-end')}
            {to && marker(to, 'End', 'map-end')}
            {point && marker(point, '', 'map-point')}
          </svg>
        </div>
      </div>
      {!layers && <p className="muted">Loading map data…</p>}
      {!point && <p className="muted">Click the map to see what is there, plan a route or name a place.</p>}

      {point && (
        <div className="map-probe">
          <h2>
            Grid {grid(probe?.grid ?? '')} <span className="muted">· position {point[0]}, {point[1]}</span>
          </h2>
          <div className="button-row">
            <button onClick={() => setFrom(point)}>Route Starts Here</button>
            <button onClick={() => setTo(point)}>Route Ends Here</button>
          </div>
          {probe && (
            <ul>
              <li>Nearest village: {probe.village ? `${probe.village.name}, ${nearby(probe.village)}` : 'none on this map'}</li>
              <li>Nearest road or trail: {probe.road ? `${probe.road.name.toLowerCase()}, ${nearby(probe.road)}` : 'none on this map'}</li>
              <li>Nearest water: {probe.water ? `about ${Math.round(probe.water.width)} m wide, ${nearby(probe.water)}` : 'none on this map'}</li>
              <li>
                Flat ground within 500 m:{' '}
                {probe.flatSites.length === 0
                  ? 'none'
                  : probe.flatSites.map((s) => `${s.radius} m radius, ${metres(s.distance)} at ${String(s.bearing).padStart(3, '0')}°`).join('; ')}
              </li>
              <li>
                Square {probe.square.slice(0, 2)} {probe.square.slice(2)}: {probe.area.buildings} buildings ({probe.area.homes} homes),{' '}
                {metres(Object.values(probe.area.roadMetres).reduce((a, b) => a + b, 0))} of road and trail, {metres(probe.area.waterMetres)} of waterway,{' '}
                {probe.area.fields} fields, {Object.values(probe.area.flatSites).reduce((a, b) => a + b, 0)} flat sites
              </li>
            </ul>
          )}
          <div className="field-row">
            <input placeholder="Name this place" value={placeName} maxLength={60} onChange={(e) => setPlaceName(e.target.value)} />
            <select value={placeKind} onChange={(e) => setPlaceKind(e.target.value as PlaceKind)}>
              {PLACE_KINDS.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
            <button onClick={() => void addPlace()} disabled={placeName.trim() === ''}>
              Add Place
            </button>
          </div>
        </div>
      )}
      {message && <p className="issues error">✗ {message}</p>}

      {(from || to) && (
        <div className="map-probe">
          <h2>Route</h2>
          <div className="field-row">
            <select value={mode} onChange={(e) => setMode(e.target.value as RouteMode)}>
              {(Object.keys(ROUTE_MODES) as RouteMode[]).map((id) => (
                <option key={id} value={id}>
                  {ROUTE_MODES[id].label}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                setFrom(undefined)
                setTo(undefined)
              }}
            >
              Clear Route
            </button>
          </div>
          {!(from && to) && <p className="muted">Click the map and set the other end.</p>}
          {route && !route.ok && <p className="warning-text">{route.message}</p>}
          {route?.ok && (
            <p>
              {metres(route.route.distance)} along the network ({metres(route.route.straightLine)} in a straight line).{' '}
              {Object.entries(route.route.byKind)
                .map(([kind, m]) => `${kind.toLowerCase()} ${metres(m)}`)
                .join(', ')}
              . Joins {metres(route.route.start.offset)} from the start at grid {grid(route.route.start.grid)} and leaves {metres(route.route.end.offset)} from
              the end at grid {grid(route.route.end.grid)}.
            </p>
          )}
        </div>
      )}

      {named.length > 0 && (
        <details>
          <summary>Named by the terrain ({named.length})</summary>
          <p className="muted">These names come with the terrain itself. They are given to the AI with these notes on the ground, and cannot be removed.</p>
          <table>
            <thead>
              <tr>
                <th>Place</th>
                <th>Kind</th>
                <th>Grid</th>
                <th>The ground</th>
              </tr>
            </thead>
            <tbody>
              {named.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td>{p.kind}</td>
                  <td>{grid(p.grid)}</td>
                  <td>{p.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {map.places.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Place</th>
              <th>Kind</th>
              <th>Grid</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {map.places.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.kind}</td>
                <td>{grid(p.grid)}</td>
                <td>
                  <button onClick={() => void removePlace(p.id)}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
