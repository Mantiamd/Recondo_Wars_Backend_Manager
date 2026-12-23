import { useEffect, useState } from 'react'
import type { ObjectiveView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { MAX_YIELDS } from '../../shared/objective'
import { campaignChanged } from '../Guide'
import { useUnsaved } from '../unsaved'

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

  useUnsaved('the campaign objective', view !== undefined && form !== undefined && JSON.stringify(form) !== JSON.stringify(formOf(view)))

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
      {(view.fromBefore ?? []).length > 0 && <FromBefore campaign={campaign} view={view} onChange={load} />}
      {(view.mayCount || (view.byHand ?? []).length > 0) && <CountByHand campaign={campaign} view={view} onChange={load} />}
      {note && note.text && <p className={note.ok ? 'muted' : 'issues error'}>{note.ok ? note.text : `✗ ${note.text}`}</p>}
    </section>
  )
}

// The open leads and taskings from before the chain: kept or withdrawn when a campaign is switched over.
function FromBefore({ campaign, view, onChange }: { campaign: CampaignSummary; view: ObjectiveView; onChange: () => Promise<void> }) {
  const [keep, setKeep] = useState<number[]>([])
  const [problem, setProblem] = useState('')
  const items = view.fromBefore ?? []
  const withdraw = async () => {
    if (!window.confirm(`Withdraw ${items.length - keep.length} of these, telling the team the detachment is now working one objective?`)) return
    const r = await window.rwbm.withdrawFromBefore(campaign.id, keep)
    if (!r.ok) return setProblem(r.message)
    setProblem('')
    campaignChanged()
    await onChange()
  }
  return (
    <div>
      <h2>Open From Before the Chain</h2>
      <p className="muted">These were offered before the campaign worked toward its objective, so they belong to no stage and still count against the limit. Tick the ones to keep; the rest are withdrawn.</p>
      {items.map((m) => (
        <label key={m.id} className="check-line">
          <input type="checkbox" checked={keep.includes(m.id)} onChange={(e) => setKeep(e.target.checked ? [...keep, m.id] : keep.filter((k) => k !== m.id))} /> {m.type}: {m.target}
        </label>
      ))}
      <div className="button-row">
        <button onClick={() => void withdraw()} disabled={keep.length === items.length}>
          Withdraw the Rest
        </button>
      </div>
      {problem && <p className="issues error">✗ {problem}</p>}
    </div>
  )
}

const RESULT_WORDS: Record<string, string> = {
  yield: 'A yield came home',
  fixed: 'The objective is fixed',
  finished: 'The objective is finished',
  moved: 'He has moved: back to find'
}

// Steps of the chain counted by the game master's word (chain.ts HandStep): where the game missed something, or the
// campaign was played before its chain existed.
function CountByHand({ campaign, view, onChange }: { campaign: CampaignSummary; view: ObjectiveView; onChange: () => Promise<void> }) {
  const [result, setResult] = useState(view.mayCount?.[0] ?? '')
  const [why, setWhy] = useState('')
  const [report, setReport] = useState('')
  const [problem, setProblem] = useState('')
  useEffect(() => setResult(view.mayCount?.[0] ?? ''), [view.stage])

  const count = async () => {
    const ref = Number(report.replace(/^r/i, ''))
    const r = await window.rwbm.countChainStep(campaign.id, { result, note: why, ...(report.trim() && ref > 0 ? { report: ref } : {}) })
    if (!r.ok) return setProblem(r.message)
    setProblem('')
    setWhy('')
    setReport('')
    campaignChanged()
    await onChange()
  }
  const takeBack = async (id: number) => {
    const r = await window.rwbm.uncountChainStep(campaign.id, id)
    if (!r.ok) return setProblem(r.message)
    campaignChanged()
    await onChange()
  }

  return (
    <div>
      <h2>Counted by the Game Master</h2>
      <p className="muted">When the game missed something the team did, or the campaign was played before its chain began, count the step here. It counts at the stage the chain is at now.</p>
      {(view.byHand ?? []).length > 0 && (
        <ul>
          {view.byHand!.map((s) => (
            <li key={s.id}>
              {s.at.slice(0, 10)}, {s.stage}: {RESULT_WORDS[s.result] ?? s.result}
              {s.report !== undefined ? ` (rests on R${s.report})` : ''}. {s.note}{' '}
              <button className="link" onClick={() => void takeBack(s.id)}>
                Take Back
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.mayCount && view.mayCount.length > 0 && (
        <div>
          <label className="field">
            <span>Count at the {view.stage} stage</span>
            <select value={result} onChange={(e) => setResult(e.target.value)}>
              {view.mayCount.map((r) => (
                <option key={r} value={r}>
                  {RESULT_WORDS[r] ?? r}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Why it counts</span>
            <input value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} placeholder="The team photographed the house; the camera check lost it." />
          </label>
          <label className="field">
            <span>The report it rests on (optional, such as R3)</span>
            <input value={report} onChange={(e) => setReport(e.target.value)} />
          </label>
          <div className="button-row">
            <button onClick={() => void count()} disabled={!result || why.trim() === ''}>
              Count It
            </button>
          </div>
        </div>
      )}
      {problem && <p className="issues error">✗ {problem}</p>}
    </div>
  )
}
