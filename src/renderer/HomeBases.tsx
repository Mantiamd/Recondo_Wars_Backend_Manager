import { useState } from 'react'
import type { WorldView } from '../shared/api'
import type { CampaignSummary } from '../shared/campaign'
import { BASE_CLEARANCE, baseName, readHomeBases, type HomeBase } from '../shared/homeBases'
import { mapLabel } from '../shared/maps'
import { campaignChanged } from './Guide'

// The players' bases, from the base mission's #rwexport (shared/homeBases.ts). The wizard keeps what was pasted
// and hands it over once the campaign exists; Theaters & Areas takes a new export at any time, and every mission's
// results bring the bases up to date by themselves.

export function HomeBaseHowTo() {
  return (
    <ol className="muted">
      <li>In Arma&apos;s editor, build the base mission: the playable slots, vehicles, and RW_2&apos;s Home Base module at the main base and at each outpost.</li>
      <li>Play it with no rw_import.txt loaded and type <code>#rwexport</code>.</li>
      <li>Paste the text here. One export per map.</li>
    </ol>
  )
}

const clearance = `${BASE_CLEARANCE.minMetres} m`

function BaseList({ bases }: { bases: HomeBase[] }) {
  return (
    <ul>
      {bases.map((b) => (
        <li key={b.id}>
          {baseName(b)} at <code>{b.grid}</code>
          {b.hasIntelTurnIn ? ' · intel turn-in' : ''}
        </li>
      ))}
    </ul>
  )
}

// The wizard's step: pasted exports, by map, read but not yet kept.
export type PastedBases = Record<string, { text: string; bases: HomeBase[] }>

export function HomeBaseStep({ maps, pasted, onChange, single }: { maps: string[]; pasted: PastedBases; onChange: (next: PastedBases) => void; single: boolean }) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string>()
  const add = () => {
    const read = readHomeBases(text, maps)
    if ('problem' in read) return setProblem(read.problem)
    setProblem(undefined)
    onChange({ ...pasted, [read.map]: { text, bases: read.bases } })
    setText('')
  }
  // A map dropped on the previous step takes its bases with it.
  const kept = Object.entries(pasted).filter(([map]) => maps.includes(map))
  return (
    <>
      <h1>Home bases</h1>
      <p className="muted">
        Where the players&apos; bases are, so no enemy is placed within {clearance} of one. This step is optional: you can skip it and add the bases later{' '}
        {single ? 'on the Mission tab' : 'on Theaters & Areas'}. The results of each mission you play also add any base the app does not know.
      </p>
      <HomeBaseHowTo />
      <label className="field">
        #rwexport text from the base mission
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder='[["header",[["type","export"], ...' />
      </label>
      <button onClick={add} disabled={text.trim() === ''}>
        Read the Bases
      </button>
      {problem && <p className="issues error">✗ {problem}</p>}
      {kept.map(([map, { bases }]) => (
        <div key={map}>
          <strong>{mapLabel(map)}</strong>{' '}
          <button className="secondary" onClick={() => onChange(Object.fromEntries(Object.entries(pasted).filter(([m]) => m !== map)))}>
            Remove
          </button>
          <BaseList bases={bases} />
        </div>
      ))}
      {kept.length === 0 && <p className="muted">No bases yet.</p>}
    </>
  )
}

// After the campaign is created: what the wizard kept, put into it. Returns the first problem, if any.
export async function keepPastedBases(campaignId: string, pasted: PastedBases, maps: string[]): Promise<string | undefined> {
  for (const [map, { text }] of Object.entries(pasted)) {
    if (!maps.some((m) => m.toLowerCase() === map.toLowerCase())) continue
    const taken = await window.rwbm.takeHomeBases(campaignId, text)
    if (!taken.ok) return taken.message
  }
  return undefined
}

// Theaters & Areas: the bases the campaign keeps, and a new export to bring them up to date.
export function HomeBasesPanel({ campaign, view, onView }: { campaign: CampaignSummary; view: WorldView; onView: (view: WorldView) => void }) {
  const [text, setText] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  const bases = view.state.entity.filter((e) => e.values.side === 'blufor' && e.values.kind === 'base')
  const take = async () => {
    setBusy(true)
    const taken = await window.rwbm.takeHomeBases(campaign.id, text)
    setBusy(false)
    if (!taken.ok) return setMessage({ ok: false, text: taken.message })
    onView({ state: taken.state, events: taken.events })
    setText('')
    setMessage({ ok: true, text: `${taken.bases} Home Base${taken.bases === 1 ? '' : 's'} on ${mapLabel(taken.map)}; ${taken.changed === 0 ? 'nothing changed' : `${taken.changed} change${taken.changed === 1 ? '' : 's'} made`}.` })
    campaignChanged()
  }
  return (
    <section className="panel">
      <h2>Home bases</h2>
      <p className="muted">
        The players&apos; bases. No enemy system is placed within {clearance} of one that stands. The results of each mission bring them up to date: new bases are added, ones that moved are
        moved and ones no longer in the mission are marked withdrawn (not while the campaign has several teams). A base you mark destroyed or withdrawn stays so until you take the bases
        here. A base typed in by hand (a friendly entity of kind base) counts too.
      </p>
      {bases.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Base</th>
              <th>Map</th>
              <th>Grid</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {bases.map((b) => (
              <tr key={b.id}>
                <td>{String(b.values.name)}</td>
                <td>{typeof b.values.map === 'string' && b.values.map ? mapLabel(b.values.map) : ''}</td>
                <td>
                  <code>{String(b.values.grid ?? '')}</code>
                </td>
                <td>{String(b.values.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary>Take the bases from the base mission</summary>
        <HomeBaseHowTo />
        <label className="field">
          #rwexport text
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button onClick={() => void take()} disabled={busy || text.trim() === ''}>
          Take the Bases
        </button>
      </details>
      {message && <p className={message.ok ? 'muted' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
