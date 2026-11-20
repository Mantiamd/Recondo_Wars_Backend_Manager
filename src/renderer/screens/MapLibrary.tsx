import { useEffect, useState } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import { MAX_MAP_NOTES, type MapImportResult, type MapSummary } from '../../shared/mapLibrary'
import { mapLabel } from '../../shared/maps'
import { mapImage } from '../mapImages'

// Map Library: what the app knows about each terrain, imported from RW_2's Map Index export. Map data belongs to
// the app, so every campaign on the same terrain shares it.

const sameMap = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function kindsText(kinds: Record<string, number>): string {
  return Object.entries(kinds)
    .sort((a, b) => b[1] - a[1])
    .map(([kind, n]) => `${kind} ${n.toLocaleString()}`)
    .join(' · ')
}

export function MapLibrary({ campaign }: { campaign: CampaignSummary }) {
  const [maps, setMaps] = useState<MapSummary[]>()
  const [selected, setSelected] = useState<string>()
  const [result, setResult] = useState<MapImportResult>()
  const [busy, setBusy] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [notes, setNotes] = useState('')
  const [notesMessage, setNotesMessage] = useState<{ ok: boolean; text: string }>()

  useEffect(() => {
    void window.rwbm.listMaps().then(setMaps)
  }, [])

  const map = maps?.find((m) => selected !== undefined && sameMap(m.worldName, selected))

  useEffect(() => {
    setNotes(map?.notes ?? '')
    setNotesMessage(undefined)
  }, [map?.worldName, map?.notes])

  const importFile = async () => {
    setBusy(true)
    const imported = await window.rwbm.importMapIndex()
    setBusy(false)
    if (imported.status === 'cancelled') return
    setResult(imported)
    if (imported.map) {
      setMaps(await window.rwbm.listMaps())
      setSelected(imported.map.worldName)
    }
  }

  const saveNotes = async () => {
    if (!map) return
    const saved = await window.rwbm.setMapNotes(map.worldName, notes)
    if (saved.ok) {
      setMaps((current) => current?.map((m) => (sameMap(m.worldName, saved.map.worldName) ? saved.map : m)))
      setNotesMessage({ ok: true, text: 'Notes saved.' })
    } else {
      setNotesMessage({ ok: false, text: saved.message })
    }
  }

  if (!maps) return <div className="panel">Loading…</div>
  const missing = campaign.maps.filter((name) => !maps.some((m) => sameMap(m.worldName, name)))

  return (
    <div className="columns">
      <section className="panel">
        <h1>Map Library</h1>
        <p className="muted">
          Terrain data comes from RW_2&apos;s Map Index export: roads and trails, water, buildings and villages, fields and
          flat ground. Oscar Eight and Tien Giang ship with the app; import a file to add another map or newer data. Importing a map again replaces its data and keeps your notes.
        </p>
        <div className="button-row">
          <button onClick={() => void importFile()} disabled={busy}>
            {busy ? 'Importing…' : 'Import map file…'}
          </button>
        </div>

        {result && (
          <>
            <p className={result.status === 'ok' ? 'ok' : 'issues error'}>
              {result.status === 'ok'
                ? `✓ Imported ${result.fileName}: ${result.imported?.join(', ')} for ${mapLabel(result.map!.worldName)}.`
                : `✗ ${result.fileName} was not imported.`}
            </p>
            {result.issues.length > 0 && (
              <ul className="issues">
                {result.issues.map((issue, i) => (
                  <li key={i} className={issue.level}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {missing.length > 0 && (
          <p className="warning-text">
            No map data yet for this campaign&apos;s {missing.length === 1 ? 'map' : 'maps'}: {missing.map(mapLabel).join(', ')}.
          </p>
        )}

        {maps.length === 0 ? (
          <p className="muted">No maps imported yet.</p>
        ) : (
          <table className="selectable">
            <thead>
              <tr>
                <th>Map</th>
                <th>World name</th>
                <th>Size</th>
                <th>Sections</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {maps.map((m) => (
                <tr key={m.worldName} className={map?.worldName === m.worldName ? 'selected' : undefined} onClick={() => setSelected(m.worldName)}>
                  <td>
                    {mapLabel(m.worldName)}
                    {campaign.maps.some((name) => sameMap(name, m.worldName)) && <span className="tag">this campaign</span>}
                  </td>
                  <td>
                    <code>{m.worldName}</code>
                  </td>
                  <td>{(m.worldSize / 1000).toLocaleString()} km</td>
                  <td>{m.sections.length}</td>
                  <td>{new Date(m.updatedAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {map && (
        <section className="panel">
          <h1>{mapLabel(map.worldName)}</h1>
          {mapImage(map.worldName) && (
            <div className="map-sheet">
              <img
                className={zoomed ? 'zoomed' : undefined}
                src={mapImage(map.worldName)}
                alt={`Map sheet of ${mapLabel(map.worldName)}`}
                title={zoomed ? 'Click to fit' : 'Click to enlarge'}
                onClick={() => setZoomed(!zoomed)}
              />
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Contents</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              {map.sections.flatMap((section) =>
                section.lists.map((list) => (
                  <tr key={`${section.name}.${list.name}`}>
                    <td>
                      {section.name} <span className="muted">v{section.formatVersion}</span>
                    </td>
                    <td>
                      {list.name}
                      {Object.keys(list.kinds).length > 0 && <div className="muted">{kindsText(list.kinds)}</div>}
                    </td>
                    <td>{list.count.toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <label className="field">
            Notes about this map
            <textarea rows={8} maxLength={MAX_MAP_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <div className="button-row">
            <button onClick={() => void saveNotes()} disabled={notes.trim() === map.notes}>
              Save notes
            </button>
          </div>
          {notesMessage && <p className={notesMessage.ok ? 'ok' : 'issues error'}>{notesMessage.ok ? '✓' : '✗'} {notesMessage.text}</p>}
        </section>
      )}
    </div>
  )
}
