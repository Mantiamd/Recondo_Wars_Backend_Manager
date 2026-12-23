import { useEffect, useState } from 'react'
import type { PlanView } from '../../shared/api'
import type { CampaignAssets } from '../../shared/assets/campaign'
import type { CampaignSummary } from '../../shared/campaign'
import { EMPTY_PLAN, PLAN_LIMITS, type CampaignPlan, type PlanRule, type PlanStep, type StepStatus } from '../../shared/campaignPlan'
import { getGuidance, missionTypesFor } from '../../shared/guidance'
import { mapLabel } from '../../shared/maps'
import catalog from '../../shared/missionCatalog.json'
import { getProfile } from '../../shared/profiles'
import { systemFor, type SettingValue } from '../../shared/rw2/registry'
import { campaignChanged } from '../Guide'
import { Busy } from '../Hourglass'
import { MAX_PLAN_WORDS } from '../../shared/aiPlan'
import { ObjectivePanel } from './Objective'
import { useUnsaved } from '../unsaved'

// The Campaign Plan (Game Master, docs/CAMPAIGN_PLAN_PROPOSAL.md): an optional list of the taskings the campaign should
// give in order, with directions and system settings for this campaign alone. It says what is coming, so it is the
// game master's: never shown on a player screen. A campaign with no plan runs from the intel, as it always has.

const STATUS_WORDS: Record<StepStatus, string> = {
  done: 'Done',
  notFinished: 'Gone out to, not finished (the game master decides on a follow-up)',
  dropped: 'Dropped',
  unavailable: 'Passed over: the enemy does not field what this mission type needs (Enemy Assets)',
  inHand: 'Given to the team',
  waiting: 'Waiting'
}

type Draft = Omit<CampaignPlan, 'rules'> & { rules: (Omit<PlanRule, 'enforce'> & { check: string })[] }

const toDraft = (plan: CampaignPlan): Draft => ({ ...plan, rules: plan.rules.map((r) => ({ id: r.id, text: r.text, check: r.enforce ? JSON.stringify(r.enforce, null, 1) : '' })) })

function fromDraft(draft: Draft): { plan: CampaignPlan } | { problem: string } {
  const rules: PlanRule[] = []
  for (const [n, r] of draft.rules.entries()) {
    let enforce: PlanRule['enforce']
    if (r.check.trim()) {
      try {
        enforce = JSON.parse(r.check) as PlanRule['enforce']
      } catch {
        return { problem: `Direction ${n + 1}: the app check is not valid JSON.` }
      }
    }
    rules.push({ id: r.id, text: r.text, ...(enforce ? { enforce } : {}) })
  }
  return { plan: { ...draft, rules } }
}

// The systems the planner may draft, whose settings a plan may change.
const SYSTEMS = catalog.systems.map((s) => s.id).filter((id) => systemFor('instruction', id))

export function CampaignPlanScreen({ campaign }: { campaign: CampaignSummary }) {
  const [view, setView] = useState<PlanView>()
  const [assets, setAssets] = useState<CampaignAssets>()
  const [draft, setDraft] = useState<Draft>(toDraft(EMPTY_PLAN))
  const [note, setNote] = useState<{ ok: boolean; text: string }>()
  const [loaded, setLoaded] = useState(false)
  const [words, setWords] = useState('')
  const [drafting, setDrafting] = useState(false)
  const [wordsNote, setWordsNote] = useState<{ ok: boolean; text: string }>()

  useUnsaved('the campaign plan', view !== undefined && JSON.stringify(draft) !== JSON.stringify(toDraft(view.plan)))
  useUnsaved('your words for the plan', words.trim() !== '' && words !== view?.draft?.words)

  const load = async () => {
    const [v, a] = await Promise.all([window.rwbm.campaignPlan(campaign.id), window.rwbm.campaignAssets(campaign.id)])
    setLoaded(true)
    setView(v)
    setAssets(a)
    if (v) setDraft(toDraft(v.plan))
    if (v?.draft) setWords((w) => w || v.draft!.words)
  }
  useEffect(() => void load(), [campaign.id])

  const profile = getProfile(campaign.profileId)
  const types = missionTypesFor(getGuidance(campaign.profileId), assets)
  const typeLabel = (id: string) => getGuidance(campaign.profileId).missionTypes.find((t) => t.id === id)?.label ?? id
  const statusOf = (id: number) => view?.progress?.steps.find((s) => s.step.id === id)?.status

  if (!view) return <section className="panel"><h1>Campaign Plan</h1><p className="muted">{loaded ? 'The plan could not be read. In a browser preview it is not available: start the app with npm run dev.' : 'Loading…'}</p></section>
  if (view.single) return <section className="panel"><h1>Campaign Plan</h1><p className="muted">A single mission has no campaign plan.</p></section>

  const save = async (plan?: CampaignPlan) => {
    const built = plan ? { plan } : fromDraft(draft)
    if ('problem' in built) return setNote({ ok: false, text: built.problem })
    const result = await window.rwbm.setCampaignPlan(campaign.id, built.plan)
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setView(result)
    setDraft(toDraft(result.plan))
    setNote({ ok: true, text: result.progress ? 'The plan is saved.' : 'The campaign has no plan: it runs from the intel.' })
    campaignChanged()
  }

  const draftFromWords = async () => {
    setDrafting(true)
    setWordsNote(undefined)
    const result = await window.rwbm.aiDraftPlan(campaign.id, words)
    setDrafting(false)
    setWordsNote({ ok: result.ok, text: result.message ?? '' })
    if (result.ok) setView(await window.rwbm.campaignPlan(campaign.id))
  }
  const useDraft = () => {
    if (!view.draft) return
    setDraft(toDraft(view.draft.plan))
    setNote({ ok: true, text: 'The draft is in the plan below. Change what you want, then Save Plan to put it in force.' })
  }
  const discardDraft = async () => {
    const result = await window.rwbm.discardPlanDraft(campaign.id)
    if (!result.ok) return setWordsNote({ ok: false, text: result.message })
    setView(result)
    setDraft(toDraft(result.plan))
    setWordsNote({ ok: true, text: 'The draft is thrown away.' })
  }

  const setStep = (index: number, change: Partial<PlanStep>) => setDraft({ ...draft, steps: draft.steps.map((s, i) => (i === index ? { ...s, ...change } : s)) })
  const moveStep = (index: number, by: number) => {
    const steps = [...draft.steps]
    const [moved] = steps.splice(index, 1)
    steps.splice(index + by, 0, moved!)
    setDraft({ ...draft, steps })
  }
  const settingRows = Object.entries(draft.settings).flatMap(([type, values]) => Object.entries(values).map(([key, value]) => ({ type, key, value })))
  const setSettings = (rows: { type: string; key: string; value: SettingValue }[]) => {
    const settings: CampaignPlan['settings'] = {}
    for (const r of rows) (settings[r.type] ??= {})[r.key] = r.value
    setDraft({ ...draft, settings })
  }
  const progress = view.progress

  return (
    <>
      <section className="panel">
        <h1>Campaign Plan</h1>
        <p className="muted">
          Optional. Without a plan the campaign runs from the intel: the {profile.briefer.title} offers {profile.briefer.itemPlural} from what the sources
          report. With one, the {profile.briefer.title}&apos;s staff give each step&apos;s {profile.briefer.item} in turn
          {profile.briefer.flow === 'leads' ? ' (a step’s lead is offered among others, and the team still chooses)' : ''}, the mission planner builds to what the step says, and the game master
          keeps the world ready for it. A step a mission went out to and did not finish is left to the game master, who may follow it up or go on. The plan
          says what is coming, so nothing of it is ever shown to the players or told to the enemy commander.
        </p>
        {progress && (
          <p>
            Sessions played: {progress.sessionsGoneOut}
            {draft.sessions ? ` of ${draft.sessions.min === draft.sessions.max ? draft.sessions.max : `${draft.sessions.min} to ${draft.sessions.max}`}` : ''}. {progress.due ? `Due now: step ${draft.steps.findIndex((s) => s.id === progress.due!.id) + 1}, ${typeLabel(progress.due.missionType)}.` : progress.over ? 'The planned sessions are played.' : 'No step is due now.'}
          </p>
        )}
      </section>

      <ObjectivePanel campaign={campaign} />

      <section className="panel">
        <h1>Draft From Your Words</h1>
        <p className="muted">
          Describe the campaign you want in your own words: how long, what the team is sent to do and in what order, how the enemy reacts. The AI drafts a plan from
          it, the app checks every part, and anything it could not fit is listed. Nothing is used until you save the plan.
          {progress ? ' With a plan already here, say what to change: steps already given to the team are kept as they are.' : ''}
        </p>
        <textarea rows={6} maxLength={MAX_PLAN_WORDS} value={words} onChange={(e) => setWords(e.target.value)} placeholder="A 4 to 6 session campaign: the team is inserted to watch vehicle traffic on the main supply route, then taps a telephone line…" />
        <div className="button-row">
          <button onClick={() => void draftFromWords()} disabled={drafting || words.trim() === ''}>
            {drafting ? <Busy>The game master is drafting the plan…</Busy> : view.draft ? 'Draft It Again' : 'Draft the Plan'}
          </button>
        </div>
        {wordsNote && wordsNote.text && <p className={wordsNote.ok ? 'muted' : 'issues error'}>{wordsNote.ok ? wordsNote.text : `✗ ${wordsNote.text}`}</p>}
        {view.draft && (
          <div>
            <h2>The draft</h2>
            {view.draft.summary && <p>{view.draft.summary}</p>}
            <ol>
              {view.draft.plan.steps.map((s) => (
                <li key={s.id}>
                  {typeLabel(s.missionType)}: {s.about}
                  {s.map ? ` (${mapLabel(s.map)}${s.grid ? ` ${s.grid}` : ''})` : ''}
                  {s.session ? `, not before session ${s.session}` : ''}
                  {s.duringRon ? ', given in the field during the night out of the step before' : ''}
                </li>
              ))}
            </ol>
            {view.draft.plan.sessions && <p>Length: {view.draft.plan.sessions.min === view.draft.plan.sessions.max ? view.draft.plan.sessions.max : `${view.draft.plan.sessions.min} to ${view.draft.plan.sessions.max}`} sessions.</p>}
            {view.draft.plan.rules.length > 0 && (
              <>
                <h3>Directions</h3>
                <ul>
                  {view.draft.plan.rules.map((r) => (
                    <li key={r.id}>
                      {r.text}
                      {r.enforce?.forbidSystems ? ` (the app refuses ${r.enforce.forbidSystems.map((x) => systemFor('instruction', x)?.label ?? x).join(', ')} in every mission)` : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Object.keys(view.draft.plan.settings).length > 0 && (
              <>
                <h3>System settings</h3>
                <ul>
                  {Object.entries(view.draft.plan.settings).flatMap(([type, values]) =>
                    Object.entries(values).map(([key, value]) => {
                      const setting = systemFor('instruction', type)?.settings.find((x) => x.key === key)
                      return <li key={`${type}.${key}`}>{systemFor('instruction', type)?.label ?? type}: {setting?.label || key} = {String(value)}</li>
                    })
                  )}
                </ul>
              </>
            )}
            {view.draft.plan.world.trim() && <p>The world must hold: {view.draft.plan.world}</p>}
            {view.draft.notPossible.length > 0 && (
              <>
                <h3>Not possible yet</h3>
                <ul>
                  {view.draft.notPossible.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </>
            )}
            <div className="button-row">
              <button onClick={useDraft}>Use This Draft</button>
              <button className="secondary" onClick={() => void discardDraft()}>Discard Draft</button>
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <h1>Length</h1>
        <p className="muted">A session is one mission day that went out, whichever team played it. Once the most are played no new mission is given. Leave it off for no limit.</p>
        <div className="field-row">
          <label>
            <input type="checkbox" checked={draft.sessions !== undefined} onChange={(e) => setDraft({ ...draft, sessions: e.target.checked ? { min: 4, max: 6 } : undefined })} /> Planned length
          </label>
          {draft.sessions && (
            <>
              <input type="number" min={1} max={PLAN_LIMITS.sessions} value={draft.sessions.min} onChange={(e) => setDraft({ ...draft, sessions: { ...draft.sessions!, min: Number(e.target.value) } })} />
              <span>to</span>
              <input type="number" min={1} max={PLAN_LIMITS.sessions} value={draft.sessions.max} onChange={(e) => setDraft({ ...draft, sessions: { ...draft.sessions!, max: Number(e.target.value) } })} />
              <span>sessions</span>
            </>
          )}
        </div>
      </section>

      <section className="panel">
        <h1>Steps</h1>
        <p className="muted">Taken in order. A step with a session waits until then; the sessions before it run from the intel.</p>
        {draft.steps.length === 0 && <p className="muted">No steps.</p>}
        {draft.steps.map((step, i) => (
          <article key={step.id || `new-${i}`} className="journal-entry">
            <header>
              <strong>Step {i + 1}</strong>
              {statusOf(step.id) && <span className="muted"> · {STATUS_WORDS[statusOf(step.id)!]}</span>}
              <span className="spacer" />
              <button className="link" disabled={i === 0} onClick={() => moveStep(i, -1)}>Up</button>
              <button className="link" disabled={i === draft.steps.length - 1} onClick={() => moveStep(i, 1)}>Down</button>
              <button className="link" onClick={() => setStep(i, { dropped: !step.dropped })}>{step.dropped ? 'Bring Back' : 'Drop'}</button>
              <button className="link" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, n) => n !== i) })}>Remove</button>
            </header>
            <div className="field-row">
              <label className="field">
                <span>Mission type</span>
                <select value={step.missionType} onChange={(e) => setStep(i, { missionType: e.target.value })}>
                  {!types.some((t) => t.id === step.missionType) && <option value={step.missionType}>{typeLabel(step.missionType)}</option>}
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </label>
              {campaign.maps.length > 1 && (
                <label className="field">
                  <span>Map</span>
                  <select value={step.map ?? ''} onChange={(e) => setStep(i, { map: e.target.value || undefined })}>
                    <option value="">Any</option>
                    {campaign.maps.map((m) => (
                      <option key={m} value={m}>{mapLabel(m)}</option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                <span>Grid (optional)</span>
                <input value={step.grid ?? ''} placeholder="0345 1290" onChange={(e) => setStep(i, { grid: e.target.value || undefined })} />
              </label>
              <label className="field">
                <span>Not before session</span>
                <input type="number" min={1} max={PLAN_LIMITS.sessions} value={step.session ?? ''} onChange={(e) => setStep(i, { session: e.target.value ? Number(e.target.value) : undefined })} />
              </label>
            </div>
            {i > 0 && (
              <label title="When the step before goes out and the team remains overnight, this is sent to them in the field as a FRAGO for the next day. If they come home instead, it comes as the next session's mission.">
                <input type="checkbox" checked={step.duringRon === true} onChange={(e) => setStep(i, { duringRon: e.target.checked || undefined })} /> Give it during the night out of the step before (a FRAGO)
              </label>
            )}
            <label className="field">
              <span>What it is about</span>
              <textarea rows={2} maxLength={PLAN_LIMITS.about} value={step.about} placeholder="For example: watch and report vehicle traffic on the main supply route through the valley." onChange={(e) => setStep(i, { about: e.target.value })} />
            </label>
          </article>
        ))}
        <div className="button-row">
          <button className="secondary" disabled={draft.steps.length >= PLAN_LIMITS.steps || types.length === 0} onClick={() => setDraft({ ...draft, steps: [...draft.steps, { id: 0, missionType: types[0]!.id, about: '' }] })}>
            Add Step
          </button>
        </div>
      </section>

      <section className="panel">
        <h1>Directions for this campaign</h1>
        <p className="muted">
          Given to the game master as rules, for this campaign only, beside your Rules of Play. Write each as an instruction. An app check is optional, in the
          same form as a rule&apos;s <code>enforce</code> block (forbidSystems, alone, cover, near or maxCount), for example{' '}
          <code>{'{"cover": {"systems": ["reinforcements"], "withinMetres": 1000}}'}</code>.
        </p>
        {draft.rules.map((rule, i) => (
          <article key={rule.id || `new-${i}`} className="journal-entry">
            <header>
              <strong>Direction {i + 1}</strong>
              <span className="spacer" />
              <button className="link" onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, n) => n !== i) })}>Remove</button>
            </header>
            <label className="field">
              <span>Instruction to the game master</span>
              <textarea rows={2} maxLength={PLAN_LIMITS.rule} value={rule.text} onChange={(e) => setDraft({ ...draft, rules: draft.rules.map((r, n) => (n === i ? { ...r, text: e.target.value } : r)) })} />
            </label>
            <label className="field">
              <span>App check (optional, JSON)</span>
              <textarea rows={2} value={rule.check} onChange={(e) => setDraft({ ...draft, rules: draft.rules.map((r, n) => (n === i ? { ...r, check: e.target.value } : r)) })} />
            </label>
          </article>
        ))}
        <div className="button-row">
          <button className="secondary" disabled={draft.rules.length >= PLAN_LIMITS.rules} onClick={() => setDraft({ ...draft, rules: [...draft.rules, { id: 0, text: '', check: '' }] })}>
            Add Direction
          </button>
        </div>
      </section>

      <section className="panel">
        <h1>System settings for this campaign</h1>
        <p className="muted">Laid over the author&apos;s settings on every instruction the AI drafts. For example Static Defense&apos;s Spawn mode set to detected brings the guns up once the team is spotted.</p>
        {settingRows.map((row, i) => (
          <SettingRow key={`${row.type}.${row.key}`} row={row} onChange={(next) => setSettings(settingRows.map((r, n) => (n === i ? next : r)))} onRemove={() => setSettings(settingRows.filter((_, n) => n !== i))} />
        ))}
        <NewSetting taken={settingRows} onAdd={(row) => setSettings([...settingRows, row])} />
      </section>

      <section className="panel">
        <h1>What the world must hold</h1>
        <p className="muted">For the game master as it lays out and moves the world on: what must be there for the steps to happen, such as a road with traffic to watch, a telephone line, a cache.</p>
        <textarea rows={4} maxLength={PLAN_LIMITS.world} value={draft.world} onChange={(e) => setDraft({ ...draft, world: e.target.value })} />
      </section>

      <section className="panel">
        <div className="button-row">
          <button onClick={() => void save()}>Save Plan</button>
          {progress && (
            <button className="secondary" onClick={() => void save(EMPTY_PLAN)}>
              No Plan
            </button>
          )}
        </div>
        {note && <p className={note.ok ? 'muted' : 'issues error'}>{note.ok ? note.text : `✗ ${note.text}`}</p>}
      </section>
    </>
  )
}

function valueInput(type: string, key: string, value: SettingValue, onChange: (v: SettingValue) => void) {
  const setting = systemFor('instruction', type)?.settings.find((s) => s.key === key)
  if (!setting) return null
  if (setting.type === 'bool') return <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
  if (setting.type === 'number') return <input type="number" value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(Number(e.target.value))} />
  if (setting.type === 'list') return <input value={Array.isArray(value) ? value.join(', ') : ''} placeholder="one, two" onChange={(e) => onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />
  if (setting.allowed) {
    return (
      <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {setting.allowed.map((a) => (
          <option key={a} value={a}>{a}</option>
        ))}
      </select>
    )
  }
  return <input value={String(value)} onChange={(e) => onChange(e.target.value)} />
}

function SettingRow({ row, onChange, onRemove }: { row: { type: string; key: string; value: SettingValue }; onChange: (r: { type: string; key: string; value: SettingValue }) => void; onRemove: () => void }) {
  const system = systemFor('instruction', row.type)
  const setting = system?.settings.find((s) => s.key === row.key)
  return (
    <div className="field-row">
      <span>
        {system?.label ?? row.type}: {setting?.label || row.key}
      </span>
      {valueInput(row.type, row.key, row.value, (value) => onChange({ ...row, value }))}
      <button className="link" onClick={onRemove}>Remove</button>
      {setting?.help && <span className="muted">{setting.help}</span>}
    </div>
  )
}

function NewSetting({ taken, onAdd }: { taken: { type: string; key: string }[]; onAdd: (r: { type: string; key: string; value: SettingValue }) => void }) {
  const [type, setType] = useState(SYSTEMS[0] ?? '')
  const keys = (systemFor('instruction', type)?.settings ?? []).filter((s) => s.type !== 'unknown' && s.key !== 'debug' && !taken.some((t) => t.type === type && t.key === s.key))
  const [key, setKey] = useState('')
  const chosen = keys.find((k) => k.key === key) ?? keys[0]
  return (
    <div className="field-row">
      <select value={type} onChange={(e) => { setType(e.target.value); setKey('') }}>
        {SYSTEMS.map((id) => (
          <option key={id} value={id}>{systemFor('instruction', id)?.label ?? id}</option>
        ))}
      </select>
      <select value={chosen?.key ?? ''} onChange={(e) => setKey(e.target.value)}>
        {keys.map((k) => (
          <option key={k.key} value={k.key}>{k.label || k.key}</option>
        ))}
      </select>
      <button className="secondary" disabled={!chosen} onClick={() => chosen && onAdd({ type, key: chosen.key, value: chosen.default })}>
        Add Setting
      </button>
    </div>
  )
}
