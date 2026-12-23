import { useState } from 'react'
import { getAggressor } from '../../shared/aggressors'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import type { CampaignProfile } from '../../shared/profiles'
import { BELIEF_STATUS_CHOICES, BELIEF_STATUS_HELP, BELIEF_STATUS_LABELS, find, GOAL, nameOf, SALUTE, scopeToTheater, visibleTo, WORLD, type FieldValue, type WorldEvent, type WorldState } from '../../shared/world'
import type { Mode } from '../navigation'
import { useWorld, WorldRecords, type FieldText } from '../WorldRecords'
import { RosterInCampaign } from '../RosterInCampaign'
import { TeamPatch, usePatches } from '../TeamPatch'
import { HomeBasesPanel } from '../HomeBases'

// The screens where the campaign's world is built and edited by hand. Each is a set of record lists over the same
// world; what differs is which records they show. Player mode only ever shows BLUFOR's own picture and the common
// ground.

// A screen only Dev mode can open needs no mode.
interface DevProps {
  campaign: CampaignSummary
}

interface Props extends DevProps {
  mode: Mode
}

// Each theater at a glance: what it holds, counted from the same part of the world the AI is given for it.
function TheaterOverview({ state, campaign }: { state: WorldState; campaign: CampaignSummary }) {
  if (state.theater.length < 2) return null
  const listed = new Set(state.theater.flatMap((t) => (Array.isArray(t.values.maps) ? t.values.maps : [])).map((m) => m.toLowerCase()))
  const loose = campaign.maps.filter((m) => !listed.has(m.toLowerCase()))
  return (
    <section className="panel">
      <h1>Theaters at a glance</h1>
      <p className="muted">
        With more than one theater, each is run on its own: a mission&apos;s jobs are given only its theater&apos;s areas, forces and beliefs, and each theater&apos;s
        world is moved on when a team next works there. The campaign&apos;s story and the roster are shared by all.
      </p>
      <table>
        <thead>
          <tr>
            <th>Theater</th>
            <th>Status</th>
            <th>Maps</th>
            <th>Areas</th>
            <th>Enemy, active</th>
            <th>Enemy, out of action</th>
            <th>Your bases and assets</th>
            <th>Enemy beliefs</th>
          </tr>
        </thead>
        <tbody>
          {state.theater.map((t) => {
            const own = scopeToTheater(state, t.id)
            const enemy = own.entity.filter((e) => e.values.side === 'opfor' && e.values.kind !== 'character')
            const out = enemy.filter((e) => e.values.status === 'destroyed' || e.values.status === 'withdrawn').length
            return (
              <tr key={t.id}>
                <td>
                  <strong>{nameOf('theater', t.values)}</strong>
                </td>
                <td>{String(t.values.status)}</td>
                <td>{(Array.isArray(t.values.maps) ? t.values.maps : []).map(mapLabel).join(', ') || '—'}</td>
                <td>{own.area.length}</td>
                <td>{enemy.length - out}</td>
                <td>{out}</td>
                <td>{own.entity.filter((e) => e.values.side === 'blufor' && e.values.kind !== 'character').length}</td>
                <td>{own.knowledge.filter((k) => k.values.side === 'opfor' && k.values.status !== 'superseded').length}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {loose.length > 0 && (
        <p className="warning-text">
          {loose.map(mapLabel).join(', ')} {loose.length === 1 ? 'is' : 'are'} in no theater. A mission there is given the whole world; add {loose.length === 1 ? 'it' : 'each'} to a
          theater below.
        </p>
      )}
    </section>
  )
}

export function TheatersScreen({ campaign }: DevProps) {
  const [view, setView] = useWorld(campaign)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <>
      <TheaterOverview state={view.state} campaign={campaign} />
      <HomeBasesPanel campaign={campaign} view={view} onView={setView} />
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
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="entity"
        title="Civilian and neutral"
        fixed={{ side: 'civilian' }}
        intro="Villages, people and anything else in the world that belongs to neither side."
      />
    </>
  )
}

// Every entity kind but the goal, which has a list of its own.
const KINDS_BUT_GOAL = (WORLD.entity.fields.find((f) => f.key === 'kind')!.choices ?? []).filter((k) => k !== GOAL)

export function AggressorScreen({ campaign }: DevProps) {
  const [view, setView] = useWorld(campaign)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <>
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="entity"
        title={`${getAggressor(campaign.aggressorId).label}: forces and sites`}
        fixed={{ side: 'opfor' }}
        except={{ kind: GOAL }}
        fieldText={{ kind: { choices: KINDS_BUT_GOAL } }}
        intro="The true enemy picture: forces by area, camps, caches, routes and anything else the enemy has. Strength is a band, with a rough number if you want one. What your side believes about these is kept separately, in the S-2 Shop."
      />
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="entity"
        title="Enemy goals"
        fixed={{ side: 'opfor', kind: GOAL }}
        only={['name', 'theater', 'description', 'measure', 'number', 'target', 'byTime', 'status']}
        words={{ item: 'goal', add: 'Add Goal', save: 'Save Goal' }}
        fieldText={{
          name: { label: 'Short name', placeholder: 'Valley supply push' },
          description: { label: 'The goal', help: 'What the enemy is trying to achieve, in a sentence.', placeholder: 'Move supplies down the valley route before the rains.' },
          number: { label: 'Count so far', help: 'How far the enemy has got. The game master moves it as the world moves on and as missions report.' },
          status: { choices: ['active', 'withdrawn'], choiceLabels: { active: 'Being worked toward', withdrawn: 'Given up' } }
        }}
        intro="Optional. What the enemy is working toward, each a sentence with a count: what is counted, how far it has got and the target, by a date if you like. The enemy commander works toward them and the game master moves each count as time passes and missions report, through Approvals like any other change. The players never see a goal, only what its effects show them."
      />
    </>
  )
}

// In Player mode a list names nothing the players do not know of, and leaves out the fields that could only do so.
const PLAYERS = (mode: Mode, hide: readonly string[]) => (mode === 'player' ? { forPlayers: true, hide } : {})

export function TaskOrganizationScreen({ campaign, mode, profile }: Props & { profile: CampaignProfile }) {
  const [view, setView] = useWorld(campaign)
  const patches = usePatches(campaign.id, view)
  if (!view) return <div className="panel">Loading…</div>
  return (
    <>
      <RosterInCampaign campaign={campaign} world={view} onView={setView} />
      <WorldRecords campaign={campaign} view={view} onView={setView} table="team" title={profile.terms.teamPlural} patches={patches} />
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="person"
        title="People"
        patches={patches}
        intro="Everyone on your side, counted exactly. A name or team changed here, for someone on the roster, changes on the roster and in every campaign they are in; status and rank are this campaign's own."
      />
      <WorldRecords
        campaign={campaign}
        view={view}
        onView={setView}
        table="entity"
        title="Bases and assets"
        fixed={{ side: 'blufor' }}
        {...PLAYERS(mode, ['area'])}
        intro={`Your side's places and support: ${profile.terms.base}, launch sites, aircraft and the like.`}
      />
    </>
  )
}

// The spot report's SALUTE hints, shown above the form.
function SaluteHints() {
  return (
    <div className="salute">
      <strong>SALUTE</strong>
      {SALUTE.map(([letter, word, what]) => (
        <span key={letter}>
          <b>{letter}</b> {word} <span className="muted">({what})</span>
        </span>
      ))}
    </div>
  )
}

const STATUS_TEXT = { label: 'Graded', help: BELIEF_STATUS_HELP, choices: BELIEF_STATUS_CHOICES, choiceLabels: BELIEF_STATUS_LABELS }

// The team's own picture, in the words of the period (decision B21).
const SPOT_REPORT_TEXT: Record<string, FieldText> = {
  belief: {
    label: 'Spot report',
    help: 'Write it in SALUTE order. Any part you do not know, leave out.',
    placeholder:
      'S: 6 to 10 men. A: carrying loads east along the north bank. L: 1250 0450. U: khaki, no insignia. T: 0600 this morning. E: AKs, one RPD, bicycles.'
  },
  grid: { label: 'Grid (the L of SALUTE)', help: 'Give the location as a grid here as well, and the report is pinned on the Operations Map.', placeholder: '1250 0450' },
  subject: { label: 'About (if known)', help: 'The enemy force or site it concerns, if S-2 already has it on file.' },
  status: STATUS_TEXT,
  source: { label: 'Reported by', placeholder: 'e.g. RT Python, Covey 52, a rallier' }
}

export function KnowledgeScreen({ campaign, profile, mode }: Props & { profile: CampaignProfile }) {
  const [view, setView] = useWorld(campaign)
  const [lens, setLens] = useState<'blufor' | 'opfor'>('blufor')
  if (!view) return <div className="panel">Loading…</div>
  const side = mode === 'player' ? 'blufor' : lens
  const office = profile.terms.intelOffice
  const officeTitle = office.replace(/^the /, '')
  const held = view.state.knowledge.filter((k) => k.values.side === 'blufor' && k.values.status !== 'superseded').length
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
      {side === 'blufor' ? (
        <WorldRecords
          key={side}
          campaign={campaign}
          view={view}
          onView={setView}
          table="knowledge"
          title={`Enemy Situation · ${held} ${held === 1 ? 'item' : 'items'} held`}
          fixed={{ side }}
          words={{ item: 'Spot report', add: `Submit Spot Report to ${officeTitle}`, save: `Submit to ${officeTitle}` }}
          fieldText={SPOT_REPORT_TEXT}
          {...PLAYERS(mode, ['subject'])}
          formHead={<SaluteHints />}
          intro={`What your side knows about the enemy: every item ${office} holds, from your team's spot reports and debriefs, intel reports, and what each mission showed. An item may be wrong or out of date; its grade says how far to trust it. The ${profile.briefer.title} writes your orders from what is here. Saw something the game could not report? Submit a spot report.`}
        />
      ) : (
        <WorldRecords
          key={side}
          campaign={campaign}
          view={view}
          onView={setView}
          table="knowledge"
          title="The enemy's picture of your side"
          fixed={{ side }}
          words={{ item: 'Item', add: 'Add Item' }}
          fieldText={{ belief: { label: 'What the enemy thinks' }, status: STATUS_TEXT }}
          intro="What the enemy believes about your team: where it has been seen, what it is after. Game Master only. It may be wrong or out of date, and the enemy commander acts on it, not on the truth."
        />
      )}
    </>
  )
}

const ACTOR_LABELS = { human: 'You', app: 'App', llm: 'AI', player: 'Player', agent: 'Agent' } as const

function valueText(value: FieldValue | undefined): string {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return '—'
  return Array.isArray(value) ? value.join(', ') : String(value)
}

export function DutyLog({ campaign, mode }: Props) {
  const [view, setView] = useWorld(campaign)
  const [selected, setSelected] = useState<number>()
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState<string>()
  const patches = usePatches(campaign.id, view)
  if (!view) return <div className="panel">Loading…</div>

  // The team an event is about: the team itself, or a person's team (as it was after the change, or before a removal).
  const teamOf = (e: WorldEvent): number | undefined => {
    if (e.table === 'team') return e.recordId
    const team = e.table === 'person' ? (e.after ?? e.before)?.team : undefined
    return typeof team === 'number' ? team : undefined
  }
  const patchOf = (team: FieldValue | undefined) => (typeof team === 'number' ? <TeamPatch src={patches[team]} /> : null)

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
                    {e.needsReview && <span className="tag warn">check this</span>} {patchOf(teamOf(e))}
                    {e.summary}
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
          <p>
            {patchOf(teamOf(event))}
            {event.summary}
          </p>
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
                    <td>
                      {f.type === 'ref' && f.ref === 'team' && patchOf(event.before?.[f.key])}
                      {event.before ? refName(event, f.key, event.before[f.key]) : ''}
                    </td>
                    <td>
                      {f.type === 'ref' && f.ref === 'team' && patchOf(event.after?.[f.key])}
                      {event.after ? refName(event, f.key, event.after[f.key]) : ''}
                    </td>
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
                  Put It Back as It Was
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
