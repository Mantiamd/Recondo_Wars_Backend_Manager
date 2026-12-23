import { useEffect, useState, type ReactNode } from 'react'
import type { WorldView } from '../shared/api'
import type { CampaignSummary } from '../shared/campaign'
import { titleCase } from '../shared/titleCase'
import { mapLabel } from '../shared/maps'
import { campaignChanged } from './Guide'
import { find, nameOf, playersMayName, WORLD, type FieldDef, type FieldValue, type WorldRecord, type WorldTable } from '../shared/world'
import { TeamPatch } from './TeamPatch'
import { mayLeave, useUnsaved } from './unsaved'
import { SelectableBody } from './SelectableBody'

// One list-and-form editor for any kind of world record. The fields, their choices and their help text all come
// from the record descriptions in shared/world.ts, and every save goes through the change service, so each edit
// here lands in the campaign's history.

// Loads the campaign's world. Screens share this so each one shows the state as of when it was opened.
export function useWorld(campaign: CampaignSummary): [WorldView | undefined, (view: WorldView) => void] {
  const [view, setView] = useState<WorldView>()
  useEffect(() => {
    setView(undefined)
    void window.rwbm.world(campaign.id).then(setView)
  }, [campaign.id])
  return [view, setView]
}

// A screen's own words for one field: its label, help, a hint in the empty box, and how its choices read.
export interface FieldText {
  label?: string
  help?: string
  placeholder?: string
  // The choices offered, in order, each shown by its label. A stored value not offered is still shown by its label.
  choices?: readonly string[]
  choiceLabels?: Record<string, string>
}

// A screen's own words for the list: what one record is called, and the button that adds one.
export interface ListWords {
  item?: string
  add?: string
  save?: string
}

function cell(field: FieldDef, value: FieldValue | undefined, view: WorldView, forPlayers: boolean, text?: FieldText): string {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return ''
  if (field.type === 'choice' && text?.choiceLabels?.[String(value)]) return text.choiceLabels[String(value)]!
  if (field.type === 'ref') {
    const record = find(view.state, field.ref!, value)
    return record && (!forPlayers || playersMayName(field.ref!, record)) ? nameOf(field.ref!, record.values) : ''
  }
  if (field.type === 'map') return mapLabel(String(value))
  if (field.type === 'maps') return (value as string[]).map(mapLabel).join(', ')
  if (field.type === 'list') return (value as string[]).join(', ')
  if (field.type === 'grid') return `${String(value).slice(0, 4)} ${String(value).slice(4)}`
  const shown = String(value)
  return shown.length > 70 ? `${shown.slice(0, 67)}...` : shown
}

function FieldInput({
  field,
  value,
  onChange,
  view,
  campaign,
  forPlayers,
  self,
  text
}: {
  field: FieldDef
  value: FieldValue | undefined
  onChange: (value: FieldValue) => void
  view: WorldView
  campaign: CampaignSummary
  forPlayers: boolean
  self?: { table: WorldTable; id: number }
  text?: FieldText
}) {
  switch (field.type) {
    case 'long':
      return <textarea rows={4} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={text?.placeholder} />
    case 'choice': {
      const offered = text?.choices ?? field.choices!
      // A value already stored that is no longer offered stays selectable, so opening a record does not change it.
      const choices = value && !offered.includes(String(value)) ? [String(value), ...offered] : offered
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {!field.required && <option value="">—</option>}
          {choices.map((c) => (
            <option key={c} value={c}>
              {text?.choiceLabels?.[c] ?? c}
            </option>
          ))}
        </select>
      )
    }
    case 'number':
      return <input type="number" min={0} value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
    case 'ref':
      return (
        <select value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
          {!field.required && <option value="">—</option>}
          {view.state[field.ref!]
            .filter((r) => !(self && self.table === field.ref && self.id === r.id) && (!forPlayers || playersMayName(field.ref!, r)))
            .map((r) => (
              <option key={r.id} value={r.id}>
                {nameOf(field.ref!, r.values)}
              </option>
            ))}
        </select>
      )
    case 'map':
      return (
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {!field.required && <option value="">—</option>}
          {campaign.maps.map((m) => (
            <option key={m} value={m}>
              {mapLabel(m)}
            </option>
          ))}
        </select>
      )
    case 'maps': {
      const chosen = Array.isArray(value) ? value : []
      return (
        <span className="check-row">
          {campaign.maps.map((m) => (
            <label key={m}>
              <input type="checkbox" checked={chosen.includes(m)} onChange={(e) => onChange(e.target.checked ? [...chosen, m] : chosen.filter((c) => c !== m))} /> {mapLabel(m)}
            </label>
          ))}
        </span>
      )
    }
    case 'list': {
      // Typed as words with commas between; kept as the text typed until saved, so a comma can be typed.
      const shown = Array.isArray(value) ? value.join(', ') : String(value ?? '')
      return <input value={shown} onChange={(e) => onChange(e.target.value)} placeholder={text?.placeholder ?? (field.key === 'destroyedObjects' ? '4, 7' : 'cargoTruck, cargoTruck, hut')} />
    }
    case 'time':
      return <input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={text?.placeholder ?? '1968-03-01T06:00'} />
    default:
      return <input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={text?.placeholder ?? (field.type === 'grid' ? '0452 1873' : undefined)} />
  }
}

export function WorldRecords({
  campaign,
  view,
  onView,
  table,
  title,
  fixed = {},
  intro,
  words = {},
  fieldText = {},
  formHead,
  patches,
  except,
  only,
  hide,
  forPlayers = false
}: {
  campaign: CampaignSummary
  view: WorldView
  onView: (view: WorldView) => void
  table: WorldTable
  title?: string
  // Values every record in this list has, such as the side on the Aggressor screen. They filter the list, are
  // filled in on new records and are left off the form.
  fixed?: Record<string, FieldValue>
  intro?: string
  // The screen's own words for the list and for each field.
  words?: ListWords
  fieldText?: Record<string, FieldText>
  // Shown at the top of the form, above the fields.
  formHead?: ReactNode
  // Each team's patch from the roster, by team id: shown beside a team's name and beside a reference to a team.
  patches?: Record<number, string>
  // Records with any of these values are left out of the list (the enemy's goals, on the forces and sites list).
  except?: Record<string, FieldValue>
  // Only these fields are shown and edited, in the table's order (an enemy goal needs no grid or strength).
  only?: readonly string[]
  // Fields left off the list and the form; a record keeps what it has in them.
  hide?: readonly string[]
  // Shown in Player mode: no field names a record the players do not know of (playersMayName).
  forPlayers?: boolean
}) {
  const def = WORLD[table]
  // The roster's links are the app's own (world.ts `app`): never on the form, never sent from it.
  const fields = def.fields.filter((f) => !f.app && !(f.key in fixed) && (!only || only.includes(f.key)) && !hide?.includes(f.key))
  const records = view.state[table].filter((r) => Object.entries(fixed).every(([key, value]) => r.values[key] === value) && !Object.entries(except ?? {}).some(([key, value]) => r.values[key] === value))
  const [selected, setSelected] = useState<number | 'new'>()
  const [draft, setDraft] = useState<Record<string, FieldValue>>({})
  // What a new record's form started with, before anything was typed.
  const [start, setStart] = useState<Record<string, FieldValue>>({})
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState<string>()
  const [confirmRemove, setConfirmRemove] = useState(false)
  const current = typeof selected === 'number' ? records.find((r) => r.id === selected) : undefined

  const differs = (from: Record<string, FieldValue>) => fields.some((f) => JSON.stringify(draft[f.key] ?? null) !== JSON.stringify(from[f.key] ?? null))
  const typed = selected === 'new' ? differs(start) : current !== undefined && differs(current.values)
  useUnsaved(`${words.item ?? def.label} (${title ?? def.plural})`, typed)

  const open = (record: WorldRecord | 'new') => {
    // Another row would take the place of what was typed; the open one is left as it is.
    if (typed && ((record === 'new' ? 'new' : record.id) === selected || !mayLeave())) return
    setMessage(undefined)
    setReason('')
    setConfirmRemove(false)
    if (record === 'new') {
      // A new record starts with the first choice of each required field, so the form is valid to begin with.
      const start: Record<string, FieldValue> = { ...fixed }
      for (const f of fields) {
        if (f.required && f.type === 'choice') start[f.key] = (fieldText[f.key]?.choices ?? f.choices!)[0]!
        if (f.required && f.type === 'ref') start[f.key] = view.state[f.ref!][0]?.id ?? null
        if (f.required && f.type === 'map') start[f.key] = campaign.maps[0] ?? ''
      }
      setDraft(start)
      setStart(start)
      setSelected('new')
    } else {
      setDraft({ ...record.values })
      setSelected(record.id)
    }
  }

  const done = (result: Awaited<ReturnType<typeof window.rwbm.changeWorld>>, then: () => void) => {
    if (result.ok) {
      onView(result)
      campaignChanged()
      then()
    } else setMessage(result.message)
  }

  const save = async () => {
    const values = Object.fromEntries(def.fields.filter((f) => !f.app).map((f) => [f.key, f.key in fixed ? fixed[f.key] : (draft[f.key] ?? null)]))
    if (selected === 'new') {
      done(await window.rwbm.changeWorld(campaign.id, { op: 'create', table, values }, reason), () => setSelected(undefined))
    } else if (current) {
      done(await window.rwbm.changeWorld(campaign.id, { op: 'update', table, id: current.id, values }, reason), () => {
        setReason('')
        setMessage(undefined)
      })
    }
  }

  const remove = async () => {
    if (!current) return
    done(await window.rwbm.changeWorld(campaign.id, { op: 'remove', table, id: current.id }, reason), () => setSelected(undefined))
  }

  const changed = selected === 'new' || typed
  const columns = fields.filter((f) => f.list)

  return (
    <section className="panel world-records">
      <div className="panel-head">
        <h1>{title ?? def.plural}</h1>
        <button onClick={() => open('new')}>{words.add ?? `Add ${titleCase(def.label)}`}</button>
      </div>
      {intro && <p className="muted">{intro}</p>}

      {records.length === 0 ? (
        <p className="muted">{words.item ? `No ${words.item.toLowerCase()}s yet.` : 'None yet.'}</p>
      ) : (
        <table className="selectable">
          <thead>
            <tr>
              {columns.map((f) => (
                <th key={f.key}>{fieldText[f.key]?.label ?? f.label}</th>
              ))}
            </tr>
          </thead>
          <SelectableBody>
            {records.map((r) => (
              <tr key={r.id} className={selected === r.id ? 'selected' : undefined} onClick={() => open(r)}>
                {columns.map((f) => (
                  <td key={f.key}>
                    {patches && <TeamPatch src={patches[Number(table === 'team' && f.key === 'name' ? r.id : f.type === 'ref' && f.ref === 'team' ? r.values[f.key] : NaN)]} />}
                    {cell(f, r.values[f.key], view, forPlayers, fieldText[f.key])}
                  </td>
                ))}
              </tr>
            ))}
          </SelectableBody>
        </table>
      )}

      {(selected === 'new' || current) && (
        <div className="record-form">
          <h2>{selected === 'new' ? `New ${(words.item ?? def.label).toLowerCase()}` : nameOf(table, current!.values)}</h2>
          {formHead}
          <div className="record-fields">
            {fields.filter((f) => !f.kinds || f.kinds.includes(String(draft.kind ?? ''))).map((f) => (
              <label key={f.key} className={f.type === 'long' || f.type === 'maps' ? 'field wide' : 'field'}>
                <span>
                  {fieldText[f.key]?.label ?? f.label}
                  {f.required ? ' *' : ''}
                </span>
                <FieldInput
                  field={f}
                  value={draft[f.key]}
                  onChange={(value) => setDraft({ ...draft, [f.key]: value })}
                  view={view}
                  campaign={campaign}
                  forPlayers={forPlayers}
                  self={current && { table, id: current.id }}
                  text={fieldText[f.key]}
                />
                {(fieldText[f.key]?.help ?? f.help) && <span className="muted">{fieldText[f.key]?.help ?? f.help}</span>}
              </label>
            ))}
            <label className="field wide">
              <span>Reason for this change (optional, kept in the Duty Log)</span>
              <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            </label>
          </div>
          <div className="button-row">
            <button onClick={() => void save()} disabled={!changed}>
              {selected === 'new' ? (words.save ?? 'Add') : 'Save'}
            </button>
            <button className="secondary" onClick={() => setSelected(undefined)}>
              Close
            </button>
            <span className="spacer" />
            {current &&
              (confirmRemove ? (
                <button className="danger" onClick={() => void remove()}>
                  Confirm Remove
                </button>
              ) : (
                <button className="secondary" onClick={() => setConfirmRemove(true)}>
                  Remove
                </button>
              ))}
          </div>
          {message && <p className="issues error">✗ {message}</p>}
        </div>
      )}
    </section>
  )
}
