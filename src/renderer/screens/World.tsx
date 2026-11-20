import { useState } from 'react'
import { getAggressor } from '../../shared/aggressors'
import type { CampaignSummary } from '../../shared/campaign'
import type { CampaignProfile } from '../../shared/profiles'
import { find, nameOf, visibleTo, WORLD, type FieldValue, type WorldEvent } from '../../shared/world'
import type { Mode } from '../navigation'
import { useWorld, WorldRecords } from '../WorldRecords'

// The screens where the campaign's world is built and edited by hand. Each is a set of record lists over the same
// world; what differs is which records they show. Player mode only ever shows BLUFOR's own picture and the common
// ground.

interface Props {
  campaign: CampaignSummary
  mode: Mode
}

export function TheatersScreen({ campaign, mode }: Props) {
  const [view, setView] = useWorld(campaign)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <>
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="theater"
        intro="A theater is a named group of one or more of the campaign's maps. A small campaign needs only the one it starts with."
      />
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="area"
        intro="An area is a named part of a map: the unit of 'where' for forces and sites that are known only loosely."
      />
      {mode === 'dev' && (
        <WorldRecords
          campaign={campaign}
          view={view}
          onView={setView}
          table="entity"
          title="Civilian and neutral"
          fixed={{ side: 'civilian' }}
          intro="Villages, people and anything else in the world that belongs to neither side."
        />
      )}
    </>
  )
}

export function AggressorScreen({ campaign }: Props) {
  const [view, setView] = useWorld(campaign)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <WorldRecords
      campaign={campaign}
      view={view}
      onView={setView}
      table="entity"
      title={`${getAggressor(campaign.aggressorId).label}: forces and sites`}
      fixed={{ side: 'opfor' }}
      intro="The true enemy picture: forces by area, camps, caches, routes and anything else the enemy has. Strength is a band, with a rough number if you want one. What your side believes about these is kept separately, in the S-2 Shop."
    />
  )
}

export function RosterScreen({ campaign, profile }: Props & { profile: CampaignProfile }) {
  const [view, setView] = useWorld(campaign)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <>
      <WorldRecords campaign={campaign} view={view} onView={setView} table="team" title={profile.terms.teamPlural} />
      <WorldRecords campaign={campaign} view={view} onView={setView} table="person" title="Roster" intro="Everyone on your side, counted exactly. Add or change a name at any time." />
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="entity"
        title="Bases and assets"
        fixed={{ side: 'blufor' }}
        intro={`Your side's places and support: ${profile.terms.base}, launch sites, aircraft and the like.`}
      />
    </>
  )
}

export function KnowledgeScreen({ campaign, mode }: Props) {
  const [view, setView] = useWorld(campaign)
  const [lens, setLens] = useState<'blufor' | 'opfor'>('blufor')
  if (!view) return <div className="panel">Loading…</div>
  const side = mode === 'player' ? 'blufor' : lens
  return (
    <>
      {mode === 'dev' && (
        <div className="panel">
          <label>
            Whose picture{' '}
            <select value={lens} onChange={(e) => setLens(e.target.value as 'blufor' | 'opfor')}>
              <option value="blufor">Your side</option>
              <option value="opfor">The enemy</option>
            </select>
          </label>
        </div>
      )}
      <WorldRecords
        key={side}
        campaign={campaign}
        view={view}
        onView={setView}
        table="knowledge"
        title={side === 'blufor' ? 'What your side believes' : 'What the enemy believes'}
        fixed={{ side }}
        intro="A belief is what one side thinks is true, with how sure it is and where it came from. It can be stale or wrong: nothing forces it to match the real world."
      />
    </>
  )
}

const ACTOR_LABELS = { human: 'You', app: 'App', llm: 'AI' } as const

function valueText(value: FieldValue | undefined): string {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return '—'
  return Array.isArray(value) ? value.join(', ') : String(value)
}

export function DutyLog({ campaign, mode }: Props) {
  const [view, setView] = useWorld(campaign)
  const [selected, setSelected] = useState<number>()
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState<string>()
  if (!view) return <div className="panel">Loading…</div>

  const events = view.events.filter((e) => visibleTo(e.scope, mode === 'player' ? 'blufor' : undefined)).reverse()
  const event = events.find((e) => e.id === selected)
  const refName = (e: WorldEvent, key: string, value: FieldValue | undefined) => {
    const field = e.table === 'campaign' ? undefined : WORLD[e.table].fields.find((f) => f.key === key)
    if (field?.type !== 'ref') return valueText(value)
    const record = find(view.state, field.ref!, value)
    return record ? nameOf(field.ref!, record.values) : valueText(value)
  }

  const correct = async () => {
    if (!event) return
    const result = await window.rwbm.correctWorld(campaign.id, event.id, reason)
    if (result.ok) {
      setView(result)
      setReason('')
      setMessage(undefined)
    } else setMessage(result.message)
  }

  return (
    <div className="columns">
      <section className="panel">
        <h1>Duty Log</h1>
        <p className="muted">Every change to the campaign&apos;s world, newest first: what changed, who made it and why. Nothing here is ever erased.</p>
        {events.length === 0 ? (
          <p className="muted">Nothing has happened yet.</p>
        ) : (
          <table className="selectable">
            <thead>
              <tr>
                <th>When</th>
                <th>Cycle</th>
                <th>By</th>
                <th>What happened</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr
                  key={e.id}
                  className={selected === e.id ? 'selected' : undefined}
                  onClick={() => {
                    setSelected(e.id)
                    setReason('')
                    setMessage(undefined)
                  }}
                >
                  <td>{new Date(e.at).toLocaleString()}</td>
                  <td>{e.cycle}</td>
                  <td>{ACTOR_LABELS[e.actor]}</td>
                  <td>
                    {e.corrects !== null && <span className="tag">correction</span>}
                    {e.correctedBy !== null && <span className="tag">corrected</span>}
                    {e.needsReview && <span className="tag warn">check this</span>} {e.summary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {event && (
        <section className="panel">
          <h1>Event {event.id}</h1>
          <p>{event.summary}</p>
          <p className="muted">
            {new Date(event.at).toLocaleString()} · cycle {event.cycle} · by {ACTOR_LABELS[event.actor].toLowerCase()}
            {event.reason ? ` · reason: ${event.reason}` : ''}
          </p>
          {event.corrects !== null && <p className="muted">This corrects event {event.corrects}.</p>}
          {event.correctedBy !== null && <p className="warning-text">Corrected by event {event.correctedBy}.</p>}
          {event.needsReview && (
            <p className="warning-text">This change was made on top of an earlier one that has since been corrected. Check that it still holds.</p>
          )}
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              {(event.table === 'campaign' ? [] : WORLD[event.table].fields)
                .filter((f) => JSON.stringify(event.before?.[f.key] ?? null) !== JSON.stringify(event.after?.[f.key] ?? null))
                .map((f) => (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    <td>{event.before ? refName(event, f.key, event.before[f.key]) : ''}</td>
                    <td>{event.after ? refName(event, f.key, event.after[f.key]) : ''}</td>
                  </tr>
                ))}
            </tbody>
          </table>

          {event.correctedBy === null && event.table !== 'campaign' && (
            <>
              <label className="field">
                Correct this event: why was it wrong?
                <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered against the wrong man" />
              </label>
              <div className="button-row">
                <button onClick={() => void correct()} disabled={reason.trim() === ''}>
                  Put it back as it was
                </button>
              </div>
              <p className="muted">The record goes back to how it was before this event. This event stays in the log, marked as corrected.</p>
            </>
          )}
          {message && <p className="issues error">✗ {message}</p>}
        </section>
      )}
    </div>
  )
}
