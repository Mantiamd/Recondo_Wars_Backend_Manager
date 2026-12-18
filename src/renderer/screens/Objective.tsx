import { useEffect, useState } from 'react'
import type { ObjectiveView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { MAX_YIELDS } from '../../shared/objective'
import { campaignChanged } from '../Guide'

// The campaign objective on the Campaign Plan screen (Game Master, docs/CAMPAIGN_CHAIN_PROPOSAL.md): whether the
// campaign works toward one target through find, fix and finish, and which. The game master AI proposes it with the
// campaign's background; here the game master changes it. The players are told the words only.

interface Form {
  on: boolean
  entity: number | ''
  finish: string
  words: string
  yields: number
}

const formOf = (view: ObjectiveView): Form => {
  const o = view.setting.objective
  return {
    on: view.setting.on,
    entity: o?.entity ?? '',
    finish: o ? `${o.finish.missionType}/${o.finish.targetKind}` : (view.finishes[0]?.id ?? ''),
    words: o?.words ?? '',
    yields: o?.yieldsNeeded ?? 1
  }
}

export function ObjectivePanel({ campaign }: { campaign: CampaignSummary }) {
  const [view, setView] = useState<ObjectiveView>()
  const [form, setForm] = useState<Form>()
  const [note, setNote] = useState<{ ok: boolean; text: string }>()

  const load = async () => {
    const v = await window.rwbm.campaignObjective(campaign.id)
    setView(v)
    if (v) setForm(formOf(v))
  }
  useEffect(() => void load(), [campaign.id])

  if (!view || !form || view.single) return null
  const finish = view.finishes.find((f) => f.id === form.finish)
  const fitting = view.candidates.filter((c) => c.fits.includes(form.finish))
  const current = view.setting.objective

  const save = async (next: Form, withObjective: boolean) => {
    const [missionType, targetKind] = next.finish.split('/')
    const value = withObjective
      ? { on: next.on, objective: { entity: next.entity === '' ? undefined : next.entity, words: next.words, finish: { missionType, targetKind }, yieldsNeeded: next.yields, by: 'user' } }
      : { on: next.on }
    const result = await window.rwbm.setCampaignObjective(campaign.id, value)
    if (!result.ok) {
      setNote({ ok: false, text: result.message })
      return
    }
    setView(result)
    setForm(formOf(result))
    setNote({ ok: true, text: 'Saved.' })
    campaignChanged()
  }

  return (
    <section className="panel">
      <h1>Campaign Objective</h1>
      <p className="muted">
        With the chain on, the campaign works toward one enemy person or site: the first missions find out about it, the next fix where it is, and the last
        finishes it. The game master proposes the objective with the campaign&apos;s background, and you may change it here. The players are told the words
        below, on their boards, in the S-3 Shop and in the order; never the target&apos;s grid. The enemy commander is never told it.
      </p>
      <label className="check-line">
        <input type="checkbox" checked={form.on} onChange={(e) => void save({ ...form, on: e.target.checked }, false)} /> The campaign works toward an objective
      </label>
      {view.problem && <p className="warning-text">{view.problem}</p>}
      {view.stage && (
        <p>
          The chain is at the <strong>{view.stage}</strong> stage: the staff offer only missions of that stage.
          {view.moved ? ' The objective moved away from where the intel placed it, so the chain is back at find.' : ''}
          {view.stage === 'find' && current ? ` ${view.yields ?? 0} of ${view.needed ?? current.yieldsNeeded} ${(view.needed ?? current.yieldsNeeded) === 1 ? 'yield' : 'yields'} brought home so far.` : ''}
        </p>
      )}
      {current && (
        <p>
          Now: <strong>{current.entityName}</strong>, {view.finishes.find((f) => f.id === `${current.finish.missionType}/${current.finish.targetKind}`)?.label ?? current.finish.missionType}
          {current.by === 'ai' ? ' (proposed by the game master AI)' : ''}. The find stage needs {current.yieldsNeeded} {current.yieldsNeeded === 1 ? 'yield' : 'yields'}.
        </p>
      )}
      {form.on && (
        <div>
          <label className="field">
            <span>How it is finished</span>
            <select value={form.finish} onChange={(e) => setForm({ ...form, finish: e.target.value })}>
              {view.finishes.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Target</span>
            <select value={form.entity} onChange={(e) => setForm({ ...form, entity: e.target.value === '' ? '' : Number(e.target.value) })}>
              <option value="">Choose…</option>
              {fitting.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.kind}{c.map ? `, ${mapLabel(c.map)}` : ''}{c.grid ? ` ${c.grid}` : ''})
                </option>
              ))}
            </select>
          </label>
          {finish && fitting.length === 0 && <p className="muted">No enemy person or site in the world can be finished that way yet.</p>}
          <label className="field">
            <span>What the players are told</span>
            <textarea rows={3} maxLength={500} value={form.words} onChange={(e) => setForm({ ...form, words: e.target.value })} placeholder="Higher wants the district finance cadre taken alive…" />
          </label>
          <label className="field">
            <span>Yields the find stage needs</span>
            <input type="number" min={1} max={MAX_YIELDS} value={form.yields} onChange={(e) => setForm({ ...form, yields: Math.max(1, Math.min(MAX_YIELDS, Number(e.target.value) || 1)) })} />
          </label>
          <div className="button-row">
            <button onClick={() => void save(form, true)} disabled={form.entity === '' || form.words.trim() === ''}>
              Save the Objective
            </button>
          </div>
        </div>
      )}
      {note && note.text && <p className={note.ok ? 'muted' : 'issues error'}>{note.ok ? note.text : `✗ ${note.text}`}</p>}
    </section>
  )
}
