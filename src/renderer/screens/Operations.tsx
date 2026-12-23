import { useEffect, useState } from 'react'
import type { MissionResult, MissionView } from '../../shared/api'
import { assetsFor } from '../../shared/assets'
import type { CampaignAssets } from '../../shared/assets/campaign'
import type { CampaignSummary } from '../../shared/campaign'
import { COMPOSITIONS, compositionById, compositionFields, GENERIC_COMPOSITION } from '../../shared/compositions'
import { mapLabel } from '../../shared/maps'
import {
  dayOf,
  DEFAULT_HOURS,
  extraFields,
  factionOverrides,
  formatGameTime,
  needsGrid,
  readClockTime,
  startClock,
  newInstruction,
  usesFaction,
  partyOf,
  supportOf,
  type Debrief,
  type Mission,
  type MissionInstruction
} from '../../shared/mission'
import { INSTRUCTION_SYSTEMS, systemFor, type RegistrySetting, type SettingValue } from '../../shared/rw2/registry'
import { forbiddenSystems, ruleContext } from '../../shared/rules'
import { nameOf, STRENGTHS, WORLD, type WorldState } from '../../shared/world'
import type { CampaignProfile } from '../../shared/profiles'
import { campaignChanged } from '../Guide'
import { BUTTONS } from '../../shared/guide'
import { EvaluateResults } from './AiScreens'
import { despawnWords } from '../../shared/rw2/spawnLines'
import { BriefPanel, FollowOnPanel } from './Brief'
import { Busy } from '../Hourglass'
import { useUnsaved } from '../unsaved'
import { SelectableBody } from '../SelectableBody'

// Operations: one cycle of the campaign, start to finish. Build the mission and write rw_import.txt, play it in
// Arma, paste the #rwexport text back, debrief, and close the cycle. Nothing here calls the AI: this is the loop
// by hand, and what the AI later drafts will arrive in the same form.

const STEP_LABELS = { draft: '1. Build the mission', issued: '2. In play', results: '3. Results and debrief', closed: 'Closed', void: 'Abandoned' } as const
const WEATHER = systemFor('section', 'weather')

const splitNames = (text: string) => text.split(/[\s,]+/).filter((n) => n !== '')

// A list of classnames, one per line. The box keeps the text as typed and follows the list only when it changes
// from outside, such as when another tier is chosen.
function ListInput({ names, onChange }: { names: string[]; onChange: (names: string[]) => void }) {
  const [text, setText] = useState(() => names.join('\n'))
  useEffect(() => {
    setText((current) => (splitNames(current).join('\n') === names.join('\n') ? current : names.join('\n')))
  }, [names])
  return (
    <textarea
      rows={Math.min(Math.max(names.length, 2), 8)}
      spellCheck={false}
      className="mono"
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(splitNames(e.target.value))
      }}
    />
  )
}

function SettingInput({ setting, value, onChange }: { setting: RegistrySetting; value: SettingValue; onChange: (value: SettingValue) => void }) {
  if (setting.type === 'bool') {
    return (
      <select value={value ? 'on' : 'off'} onChange={(e) => onChange(e.target.value === 'on')}>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    )
  }
  if (setting.type === 'number') return <input type="number" value={String(value)} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />
  if (setting.type === 'list') {
    return <ListInput names={Array.isArray(value) ? value : []} onChange={onChange} />
  }
  if (setting.allowed) {
    return (
      <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {setting.allowed.map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
    )
  }
  return <input value={String(value)} onChange={(e) => onChange(e.target.value)} />
}

function InstructionEditor({
  instruction,
  assets,
  world,
  onChange,
  onRemove
}: {
  instruction: MissionInstruction
  assets: CampaignAssets
  world?: WorldState
  onChange: (instruction: MissionInstruction) => void
  onRemove: () => void
}) {
  const system = systemFor('instruction', instruction.type)
  if (!system) return null
  const set = (change: Partial<MissionInstruction>) => onChange({ ...instruction, ...change })
  const setOverride = (key: string, value: SettingValue) => set({ overrides: { ...instruction.overrides, [key]: value } })
  const dropOverride = (key: string) => set({ overrides: Object.fromEntries(Object.entries(instruction.overrides).filter(([k]) => k !== key)) })
  const mine = assets.find((f) => f.faction === instruction.faction)
  const source = assetsFor(instruction.faction)
  const unset = system.settings.filter((s) => !(s.key in instruction.overrides))
  // Changing whose troops these are replaces the classnames and keeps every other setting the user changed.
  const refill = (faction: string, tier: string) => {
    const old = Object.keys(factionOverrides(system, assets, instruction.faction, instruction.tier))
    const kept = Object.fromEntries(Object.entries(instruction.overrides).filter(([k]) => !old.includes(k)))
    set({ faction, tier, overrides: { ...kept, ...factionOverrides(system, assets, faction, tier) } })
  }
  // The library's sites for this system. By hand any of them may be used, whatever the faction or state.
  // A Generic Composition takes any of them.
  const canBeScenery = system.id === GENERIC_COMPOSITION.builtAs
  const sites = COMPOSITIONS.filter((c) => (canBeScenery && instruction.scenery) || c.fits.includes(system.id))
  // Making it a Generic Composition takes its defenders out and stops it counting as a task; unmaking it puts the
  // mod's defaults back.
  const setScenery = (on: boolean) => {
    const rest = Object.fromEntries(Object.entries(instruction.overrides).filter(([k]) => !(k in GENERIC_COMPOSITION.settings)))
    onChange({ ...instruction, scenery: on || undefined, overrides: on ? { ...rest, ...GENERIC_COMPOSITION.settings } : rest })
  }
  const site = compositionById(instruction.composition)
  // Choosing one puts its object list and target into the instruction; choosing none takes both out again.
  const pickSite = (id: string) => {
    const chosen = compositionById(id)
    const { composition: _, ...extra } = instruction.extra
    // The settings the site in place brought with it (target, cleared ground) go when it does.
    const brought = site ? Object.keys(compositionFields(site, system.id).overrides) : []
    const overrides = Object.fromEntries(Object.entries(instruction.overrides).filter(([k]) => !brought.includes(k)))
    const fields = chosen ? compositionFields(chosen, system.id) : { extra: {}, overrides: {} }
    onChange({ ...instruction, composition: chosen?.id, extra: { ...extra, ...fields.extra }, overrides: { ...overrides, ...fields.overrides } })
  }

  return (
    <div className="record-form">
      <h2>
        {system.label} <span className="muted">· {system.description.split('. ')[0]}.</span>
      </h2>
      <div className="record-fields">
        <label className="field">
          <span>Your name for it</span>
          <input value={instruction.label} maxLength={120} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Camp on the ridge" />
        </label>
        <label className="field">
          <span>ID *</span>
          <input value={instruction.id} maxLength={40} onChange={(e) => set({ id: e.target.value })} />
          <span className="muted">Results come back under this ID.</span>
        </label>
        {needsGrid(system) && (
          <label className="field">
            <span>Grid *</span>
            <input value={instruction.grid} onChange={(e) => set({ grid: e.target.value })} placeholder="0452 1873" />
          </label>
        )}
        {world && (
          <label className="field">
            <span>Stands for</span>
            <select value={instruction.entity ?? ''} onChange={(e) => set({ entity: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">— nothing in the world —</option>
              {world.entity.map((r) => (
                <option key={r.id} value={r.id}>
                  {nameOf('entity', r.values)} ({String(r.values.side)})
                </option>
              ))}
            </select>
            <span className="muted">The world entity whose fate these results decide.</span>
          </label>
        )}
        {usesFaction(system) && (
          <label className="field">
            <span>Whose troops</span>
            <select value={instruction.faction} onChange={(e) => refill(e.target.value, '')}>
              {assets.map((f) => (
                <option key={f.faction} value={f.faction} disabled={f.unusedSystems.includes(system.id)}>
                  {assetsFor(f.faction)?.label ?? f.faction}
                  {f.unusedSystems.includes(system.id) ? ' (does not use this)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {usesFaction(system) && mine && mine.tiers.length > 0 && (
          <label className="field">
            <span>Tier</span>
            <select value={instruction.tier} onChange={(e) => refill(instruction.faction, e.target.value)}>
              <option value="">— default —</option>
              {mine.tiers.map((t) => (
                <option key={t.id} value={t.id}>
                  {source?.tiers.find((s) => s.id === t.id)?.label ?? t.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {canBeScenery && (
          <label className="field">
            <span>{GENERIC_COMPOSITION.label}</span>
            <span>
              <input type="checkbox" checked={instruction.scenery === true} onChange={(e) => setScenery(e.target.checked)} /> A place only: no defenders, and not a task for the team
            </span>
          </label>
        )}
        {sites.length > 0 && (
          <label className="field">
            <span>Composition</span>
            <select value={instruction.composition ?? ''} onChange={(e) => pickSite(e.target.value)}>
              <option value="">{instruction.extra.composition?.trim() && !instruction.composition ? '— your own, pasted below —' : '— the mod’s own —'}</option>
              {sites.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} ({c.radius} m{c.state === 'intact' ? '' : `, ${c.state}`})
                </option>
              ))}
            </select>
            <span className="muted">{site ? `${site.name}. ${site.description}` : 'A site from the composition library.'}</span>
          </label>
        )}
      </div>

      {extraFields(system).length > 0 && (
        <details>
          <summary>Other fields this instruction can carry ({extraFields(system).join(', ')})</summary>
          <p className="muted">{system.importNotes}</p>
          {extraFields(system).map((field) => (
            <label key={field} className="field">
              <span>
                <code>{field}</code> as SQF array text
              </span>
              <textarea rows={3} spellCheck={false} className="mono" value={instruction.extra[field] ?? ''} onChange={(e) => set({ extra: { ...instruction.extra, [field]: e.target.value } })} />
            </label>
          ))}
        </details>
      )}

      {instruction.note && (
        <p className="muted">
          <strong>Why the AI put it here:</strong> {instruction.note}
        </p>
      )}
      {(instruction.people ?? []).length > 0 && (
        <p className="muted">
          <strong>People:</strong> {instruction.people!.map((p) => `${p.name}${p.role ? `, ${p.role}` : ''} (${p.as})`).join('; ')}
        </p>
      )}
      <h2>Settings changed from the mod&apos;s defaults</h2>
      {Object.keys(instruction.overrides).length === 0 && <p className="muted">None: every setting is left to the mod.</p>}
      {system.settings
        .filter((s) => s.key in instruction.overrides)
        .map((s) => (
          // The button stays outside the label: inside it, a click on the setting's name would press it.
          <div key={s.key} className="field">
            <label className="field">
              <span>
                {s.label || s.key} <code>{s.key}</code>
              </span>
              <SettingInput setting={s} value={instruction.overrides[s.key]!} onChange={(value) => setOverride(s.key, value)} />
              {s.help && <span className="muted">{s.help}</span>}
            </label>
            <span>
              <button className="link" onClick={() => dropOverride(s.key)}>
                use the mod&apos;s default
              </button>
            </span>
          </div>
        ))}
      <div className="button-row">
        <select
          value=""
          onChange={(e) => {
            const setting = system.settings.find((s) => s.key === e.target.value)
            if (setting) setOverride(setting.key, setting.default)
          }}
        >
          <option value="">Change another setting…</option>
          {unset.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label || s.key}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button className="secondary" onClick={onRemove}>
          Remove This Instruction
        </button>
      </div>
    </div>
  )
}

export function Operations({ campaign, profile, onCampaign }: { campaign: CampaignSummary; profile: CampaignProfile; onCampaign: (campaign: CampaignSummary) => void }) {
  const [view, setView] = useState<MissionView>()
  const [draft, setDraft] = useState<Mission>()
  const [dirty, setDirty] = useState(false)
  const [assets, setAssets] = useState<CampaignAssets>([])
  const [world, setWorld] = useState<WorldState>()
  const [selected, setSelected] = useState<string>()
  // The systems this profile's rules forbid are not offered (those waiting on a detection still are; the
  // mission check warns about them), at the mission's date and on its map.
  const forbidden = forbiddenSystems(profile.id, { playersDetected: true, when: ruleContext(view?.time ?? campaign.gameTime, draft?.map ?? view?.mission.map ? [draft?.map ?? view!.mission.map] : campaign.maps) })
  const addable = INSTRUCTION_SYSTEMS.filter((s) => !forbidden.includes(s.id))
  const [addType, setAddType] = useState(addable[0]?.id ?? '')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [paste, setPaste] = useState('')
  const [reason, setReason] = useState('')
  const [debrief, setDebrief] = useState<Debrief>({ notes: '', people: [], entities: [], hours: DEFAULT_HOURS })
  const [openRow, setOpenRow] = useState<string>()
  const [drafting, setDrafting] = useState(false)
  useUnsaved('the mission draft', dirty)
  useUnsaved('the pasted results', paste.trim() !== '')
  useUnsaved('the debrief', debrief.notes.trim() !== '' || debrief.people.length > 0 || debrief.entities.length > 0)

  const refreshWorld = () => void window.rwbm.world(campaign.id).then((w) => setWorld(w?.state))
  useEffect(() => {
    setView(undefined)
    void window.rwbm.mission(campaign.id).then((loaded) => {
      setView(loaded)
      setDraft(loaded?.mission)
      setDirty(false)
    })
    void window.rwbm.campaignAssets(campaign.id).then((a) => setAssets(a ?? []))
    refreshWorld()
  }, [campaign.id])

  if (!view || !draft) return <div className="panel">Loading…</div>
  const mission = view.mission.status === 'draft' ? draft : view.mission

  const take = (result: MissionResult, done?: string): boolean => {
    if (!result.ok) {
      setMessage({ ok: false, text: result.message })
      return false
    }
    setView(result)
    setDraft(result.mission)
    setDirty(false)
    onCampaign(result.campaign)
    refreshWorld()
    campaignChanged()
    setMessage(result.message || done ? { ok: true, text: [done, result.message].filter(Boolean).join(' ') } : undefined)
    return true
  }

  const change = (next: Partial<Mission>) => {
    setDraft({ ...draft, ...next })
    setDirty(true)
    setMessage(undefined)
  }
  const changeInstruction = (id: string, next: MissionInstruction) => {
    change({ instructions: draft.instructions.map((i) => (i.id === id ? next : i)) })
    if (selected === id) setSelected(next.id)
  }
  const add = () => {
    const made = newInstruction(addType, draft, assets)
    if (!made) return
    change({ instructions: [...draft.instructions, made] })
    setSelected(made.id)
  }
  const save = async () => take(await window.rwbm.saveMission(campaign.id, draft), 'Draft saved.')
  // Asks the AI to draft the mission from the guidance. The guidance is saved first, the AI's draft replaces the
  // instructions, and the screen then reloads the draft for review.
  const draftWithAi = async () => {
    if (dirty && !take(await window.rwbm.saveMission(campaign.id, draft))) return
    setDrafting(true)
    const result = await window.rwbm.aiDraftMission(campaign.id)
    setDrafting(false)
    if (!result.ok) {
      setMessage({ ok: false, text: result.message })
      return
    }
    const loaded = await window.rwbm.mission(campaign.id)
    if (loaded) {
      setView(loaded)
      setDraft(loaded.mission)
      setDirty(false)
      setSelected(undefined)
    }
    setMessage(result.message ? { ok: true, text: result.message } : undefined)
    campaignChanged()
  }
  const issue = async (saveAs: boolean) => {
    if (dirty && !take(await window.rwbm.saveMission(campaign.id, draft))) return
    const result = await window.rwbm.issueMission(campaign.id, saveAs)
    if (!result.ok && result.canceled) return
    take(result, saveAs ? 'rw_import.txt saved. Put it into the mission folder under that name. The mission is in play.' : 'rw_import.txt written. The mission is in play.')
  }
  // The folder is kept apart from the mission, so what is typed in the draft stays as it is, still to be saved.
  const chooseFolder = async () => {
    const result = await window.rwbm.chooseMissionFolder(campaign.id, draft.map)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setView(result)
    setMessage(undefined)
    campaignChanged()
  }
  const saveCopy = async () => {
    const result = await window.rwbm.saveImportCopy(campaign.id)
    if (!result.ok && result.canceled) return
    setMessage({ ok: result.ok, text: result.message ?? 'Saved.' })
  }
  const current = draft.instructions.find((i) => i.id === selected)
  const errors = view.issues.filter((i) => i.level === 'error')

  // The debrief form starts from the people who went, or were in support, and the entities the mission stood for.
  const went = world ? new Set([...partyOf(view.mission, world.person), ...supportOf(view.mission, world.person)]) : undefined
  const people = [...(went ?? [])].filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
  const linked = world?.entity.filter((e) => view.mission.instructions.some((i) => i.entity === e.id)) ?? []
  const personStatus = (id: number, now: string) => debrief.people.find((p) => p.id === id)?.status ?? now
  const entityChange = (id: number) => debrief.entities.find((e) => e.id === id)
  const setPerson = (id: number, status: string, now: string) =>
    setDebrief({ ...debrief, people: [...debrief.people.filter((p) => p.id !== id), ...(status === now ? [] : [{ id, status }])] })
  const setEntity = (id: number, key: 'status' | 'strength', value: string, now: string) => {
    const rest = { ...(entityChange(id) ?? { id }) }
    if (value === now) delete rest[key]
    else rest[key] = value
    setDebrief({ ...debrief, entities: [...debrief.entities.filter((e) => e.id !== id), ...(Object.keys(rest).length > 1 ? [rest] : [])] })
  }
  const close = async () => {
    if (take(await window.rwbm.closeMission(campaign.id, debrief), 'Cycle closed.')) setDebrief({ notes: '', people: [], entities: [], hours: DEFAULT_HOURS })
  }

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>
            Cycle {mission.cycle}: {STEP_LABELS[view.mission.status]}
          </h1>
          <span className="muted">It is {formatGameTime(view.campaign.gameTime)}</span>
        </div>
        {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}

        {view.mission.status === 'draft' && (
          <>
            <div className="record-fields">
              <label className="field">
                <span>Mission title (optional)</span>
                <input value={draft.title} maxLength={120} onChange={(e) => change({ title: e.target.value })} placeholder="e.g. Recon of the canal junction" />
              </label>
              <label className="field">
                <span>Map *</span>
                <select value={draft.map} onChange={(e) => change({ map: e.target.value })}>
                  {campaign.maps.map((m) => (
                    <option key={m} value={m}>
                      {mapLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
              {dayOf(draft) === 1 && (
                <StartTimeField startTime={draft.startTime} clock={view.mission.time ?? view.campaign.gameTime} onChange={(startTime) => change({ startTime })} />
              )}
              <label className="field wide">
                <span>What you want from this mission (optional: left empty, the AI works from the open {profile.briefer.item}, or chooses the area and mission itself)</span>
                <textarea rows={3} value={draft.guidance} onChange={(e) => change({ guidance: e.target.value })} />
              </label>
              <div className="field wide">
                <div className="button-row">
                  <button onClick={() => void draftWithAi()} disabled={drafting}>
                    {drafting
                      ? <Busy>The AI is drafting… this can take a minute or two</Busy>
                      : draft.instructions.length > 0
                        ? 'Ask the AI to Revise This Draft'
                        : 'Ask the AI to Draft the Mission'}
                  </button>
                  <span className="muted">
                    It reads your guidance, the enemy picture and the map, and fills in the instructions below for you to review. Nothing is sent to the game.
                    Billed to your API key.
                  </span>
                </div>
                {draft.concept && (
                  <div className="brief-card">
                    <strong>The AI&apos;s concept</strong>
                    <p>{draft.concept}</p>
                  </div>
                )}
              </div>
              <label className="field wide">
                <span>
                  <input type="checkbox" checked={draft.debug === true} onChange={(e) => change({ debug: e.target.checked || undefined })} /> Turn on RW debug
                  for every instruction
                </span>
                <span className="muted">
                  Each system logs what it does to the server RPT and draws its map markers; an admin shows them with <code>#rwdebug</code>. Leave it off
                  for a real session.
                </span>
              </label>
              {WEATHER && (
                <label className="field wide">
                  <span>
                    <input
                      type="checkbox"
                      checked={draft.sections.weather !== undefined}
                      onChange={(e) => change({ sections: e.target.checked ? { weather: { defaultWeather: 'clear', defaultTime: 'none' } } : {} })}
                    />{' '}
                    Set the weather and time of day for this mission
                  </span>
                  {draft.sections.weather && (
                    <span className="check-row">
                      {WEATHER.settings
                        .filter((s) => s.key === 'defaultWeather' || s.key === 'defaultTime')
                        .map((s) => (
                          <SettingInput
                            key={s.key}
                            setting={s}
                            value={draft.sections.weather![s.key] ?? s.default}
                            onChange={(value) => change({ sections: { weather: { ...draft.sections.weather, [s.key]: value } } })}
                          />
                        ))}
                    </span>
                  )}
                </label>
              )}
            </div>

            <p>
              Mission folder for {mapLabel(draft.map)}: {view.folder ? <code>{view.folder}</code> : <span className="muted">none (optional)</span>}{' '}
              <button className="secondary" onClick={() => void chooseFolder()}>
                Choose Folder…
              </button>
            </p>
            {view.folderProblem && <p className="issues error">✗ {view.folderProblem}</p>}
            <p className="muted">
              Optional: the folder that holds <code>mission.sqm</code>. Without it, save <code>rw_import.txt</code> anywhere and put it into the mission folder
              yourself.
            </p>
            <p>
              This campaign&apos;s ID: <code>{campaign.id}</code>{' '}
              <button
                className="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(campaign.id)
                  setMessage({ ok: true, text: 'Campaign ID copied.' })
                }}
              >
                Copy
              </button>
            </p>
            {view.campaignIdProblem ? (
              <p className="issues error">✗ {view.campaignIdProblem}</p>
            ) : view.folder && !view.folderProblem ? (
              <p className="ok">✓ The mission&apos;s RW Core module is set to this campaign.</p>
            ) : (
              <p className="muted">
                In Eden, open the mission&apos;s RW Core module and type this into its Campaign ID field. The game refuses the file if the two differ. Once the
                mission folder is chosen, the app checks it for you.
              </p>
            )}
          </>
        )}

        {view.mission.status !== 'draft' && (
          <p>
            {mission.title || 'Untitled mission'} on {mapLabel(mission.map)}, {mission.instructions.length} instructions.
            {mission.guidance ? ` ${mission.guidance}` : ''}{' '}
            {(view.mission.status === 'issued' || view.mission.status === 'results') && (
              <button className="secondary" onClick={() => void saveCopy()}>
                {BUTTONS.saveCopy}
              </button>
            )}
          </p>
        )}
      </section>

      <section className="panel world-records">
        <div className="panel-head">
          <h1>Instructions</h1>
          {view.mission.status === 'draft' && (
            <span className="button-row">
              <select value={addType} onChange={(e) => setAddType(e.target.value)}>
                {addable.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.category})
                  </option>
                ))}
              </select>
              <button onClick={add}>Add</button>
            </span>
          )}
        </div>
        {mission.instructions.length === 0 ? (
          <p className="muted">None yet. Each instruction tells RW_2 to create one thing: a camp, a patrol, an objective.</p>
        ) : (
          <table className={view.mission.status === 'draft' ? 'selectable' : undefined}>
            <thead>
              <tr>
                <th>Name</th>
                <th>System</th>
                <th>ID</th>
                <th>Grid</th>
                <th>Troops</th>
                <th>Stands for</th>
                {view.mission.status === 'draft' && <th />}
              </tr>
            </thead>
            <tbody>
              {mission.instructions.map((i) => {
                const entity = world?.entity.find((e) => e.id === i.entity)
                const tier = assetsFor(i.faction)?.tiers.find((t) => t.id === i.tier)?.label
                return (
                  <tr key={i.id} className={selected === i.id ? 'selected' : undefined} onClick={() => view.mission.status === 'draft' && setSelected(i.id)}>
                    <td>{i.label}</td>
                    <td>{systemFor('instruction', i.type)?.label ?? i.type}</td>
                    <td>
                      <code>{i.id}</code>
                    </td>
                    <td>{i.grid}</td>
                    <td>{[assetsFor(i.faction)?.label, tier].filter(Boolean).join(', ')}</td>
                    <td>{entity ? nameOf('entity', entity.values) : ''}</td>
                    {view.mission.status === 'draft' && (
                      <td>
                        <button className="secondary" onClick={() => setSelected(i.id)}>
                          {selected === i.id ? 'Editing Below' : 'Edit'}
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {view.mission.status === 'draft' && mission.instructions.length > 0 && !current && (
          <p className="muted">Click Edit on a row to change its grid, name, troops or settings, read why the AI placed it, or remove it.</p>
        )}
        {view.mission.status === 'draft' && current && (
          <InstructionEditor
            key={current.id}
            instruction={current}
            assets={assets}
            world={world}
            onChange={(next) => changeInstruction(current.id, next)}
            onRemove={() => {
              change({ instructions: draft.instructions.filter((i) => i.id !== current.id) })
              setSelected(undefined)
            }}
          />
        )}
      </section>

      <BriefPanel
        campaign={campaign}
        profile={profile}
        mission={view.mission}
        photos={view.photos}
        beforeWriting={async () => !dirty || take(await window.rwbm.saveMission(campaign.id, draft))}
        reload={async () => {
          const loaded = await window.rwbm.mission(campaign.id)
          if (!loaded) return
          setView(loaded)
          setDraft(loaded.mission)
          setDirty(false)
          campaignChanged()
        }}
      />

      <FollowOnPanel
        campaign={campaign}
        mission={view.mission}
        beforeWriting={async () => !dirty || take(await window.rwbm.saveMission(campaign.id, draft))}
        reload={async () => {
          const loaded = await window.rwbm.mission(campaign.id)
          if (!loaded) return
          setView(loaded)
          setDraft(loaded.mission)
          setDirty(false)
          campaignChanged()
        }}
      />

      {view.mission.status === 'draft' && (
        <section className="panel">
          <h1>Check and send</h1>
          {dirty ? (
            <p className="muted">Save the draft to check it.</p>
          ) : mission.instructions.length === 0 ? (
            <p className="muted">
              Nothing to check yet. A mission is its instructions: ask the AI to draft it above, or add instructions yourself. A title and guidance are not
              needed to send a mission.
            </p>
          ) : view.issues.length === 0 ? (
            <p className="ok">✓ Nothing wrong. This mission can be written.</p>
          ) : (
            <ul className="issues">
              {view.issues.map((issue, i) => (
                <li key={i} className={issue.level}>
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
          <div className="button-row">
            <button className="secondary" onClick={() => void save()} disabled={!dirty}>
              Save Draft
            </button>
            {view.folder && !view.folderProblem && (
              <button onClick={() => void issue(false)} disabled={!dirty && errors.length > 0}>
                {BUTTONS.issue}
              </button>
            )}
            <button className={view.folder && !view.folderProblem ? 'secondary' : undefined} onClick={() => void issue(true)} disabled={!dirty && errors.length > 0}>
              {BUTTONS.saveAs}
            </button>
          </div>
          <p className="muted">
            {view.folder && !view.folderProblem
              ? `Either puts the mission in play as cycle ${mission.cycle}. “${BUTTONS.issue}” replaces any rw_import.txt already in the mission folder; “${BUTTONS.saveAs}” saves it wherever you choose.`
              : `Puts the mission in play as cycle ${mission.cycle} and saves rw_import.txt wherever you choose; put it into the mission folder under that name.`}
          </p>
        </section>
      )}

      {(view.mission.status === 'issued' || view.mission.status === 'results') && (
        <section className="panel">
          <h1>Results</h1>
          <p className="muted">
            Play the mission. When it is over, an admin types <code>#rwexport</code> in Arma&apos;s chat; copy all of the text from the window that opens and
            paste it here. Pasting again later replaces what was pasted before. Or read them from the host&apos;s RPT log (RW_2 0.9.20 or later writes them there
            as the mission goes; the newest copy is taken).
          </p>
          <textarea rows={4} className="mono" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the #rwexport text here" />
          <div className="button-row">
            <button
              onClick={async () => {
                if (take(await window.rwbm.pasteExport(campaign.id, paste), 'Results saved.')) setPaste('')
              }}
              disabled={paste.trim() === ''}
            >
              Save Results
            </button>
            <button
              className="secondary"
              onClick={async () => {
                const result = await window.rwbm.exportFromRpt(campaign.id)
                if (!result.ok && result.canceled) return
                take(result, 'Results saved.')
              }}
            >
              {BUTTONS.resultsFromLog}
            </button>
            {view.mission.status === 'issued' && (
              <button className="secondary" onClick={async () => take(await window.rwbm.reopenMission(campaign.id), 'Back to a draft. Write the file again when it is ready.')}>
                Back to a Draft
              </button>
            )}
          </div>

          <OnTheGround mission={view.mission} />
          {view.results.length > 0 && <EvaluateResults campaign={campaign} />}
          {view.results.length > 0 && (
            <>
              <p className="muted">
                Pasted {new Date(view.resultsPastedAt!).toLocaleString()} ({view.pastes} {view.pastes === 1 ? 'paste' : 'pastes'} this cycle). Click a row to read
                every field.
              </p>
              <table className="selectable">
                <thead>
                  <tr>
                    <th>Result</th>
                    <th>System</th>
                    <th>Status</th>
                    <th>Spotted you</th>
                    <th>Its losses</th>
                    <th>Killed of yours</th>
                    <th>Stands for</th>
                  </tr>
                </thead>
                <SelectableBody>
                  {view.results.flatMap((r) => [
                    <tr key={r.id} onClick={() => setOpenRow(openRow === r.id ? undefined : r.id)}>
                      <td>
                        {r.label || <code>{r.id}</code>}
                        {!r.known && <span className="tag">not from this mission</span>}
                      </td>
                      <td>{systemFor('instruction', r.type)?.label ?? r.type}</td>
                      <td>{r.status ?? ''}</td>
                      <td>{r.detected === undefined ? '' : r.detected ? 'yes' : 'no'}</td>
                      <td>{r.kia ?? ''}</td>
                      <td>{r.enemyKilled ?? ''}</td>
                      <td>{r.entityName ?? ''}</td>
                    </tr>,
                    openRow === r.id && (
                      <tr key={`${r.id}-fields`} className="detail">
                        <td colSpan={7}>
                          {r.fields.map(([key, value]) => (
                            <div key={key} className="mono">
                              {key}: {value}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )
                  ])}
                </SelectableBody>
              </table>
            </>
          )}
        </section>
      )}

      {(view.mission.status === 'issued' || view.mission.status === 'results') && (
        <section className="panel">
          <h1>Debrief</h1>
          <p className="muted">
            RW_2 reports nothing about your own people, so say here who came back in what state, and what became of the enemy things this mission stood for.
            Every change is written to the Duty Log.
          </p>
          {people.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Was</th>
                  <th>Now</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {String(p.values.rank ?? '')} {nameOf('person', p.values)}
                    </td>
                    <td>{String(p.values.status)}</td>
                    <td>
                      <select value={personStatus(p.id, String(p.values.status))} onChange={(e) => setPerson(p.id, e.target.value, String(p.values.status))}>
                        {WORLD.person.fields.find((f) => f.key === 'status')!.choices!.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {people.length === 0 && <p className="muted">No one is in the task organization yet. Add people under Team Room → Task Organization.</p>}
          {linked.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>World entity</th>
                  <th>Status</th>
                  <th>Strength</th>
                </tr>
              </thead>
              <tbody>
                {linked.map((e) => (
                  <tr key={e.id}>
                    <td>{nameOf('entity', e.values)}</td>
                    <td>
                      <select value={entityChange(e.id)?.status ?? String(e.values.status)} onChange={(ev) => setEntity(e.id, 'status', ev.target.value, String(e.values.status))}>
                        {WORLD.entity.fields.find((f) => f.key === 'status')!.choices!.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select value={entityChange(e.id)?.strength ?? String(e.values.strength ?? '')} onChange={(ev) => setEntity(e.id, 'strength', ev.target.value, String(e.values.strength ?? ''))}>
                        <option value="">—</option>
                        {STRENGTHS.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="record-fields">
            <label className="field wide">
              <span>Debrief notes</span>
              <textarea rows={3} value={debrief.notes} onChange={(e) => setDebrief({ ...debrief, notes: e.target.value })} />
            </label>
            <label className="field">
              <span>Hours until the next mission</span>
              <input type="number" min={1} value={debrief.hours} onChange={(e) => setDebrief({ ...debrief, hours: Number(e.target.value) })} />
            </label>
          </div>
          <div className="button-row">
            <button onClick={() => void close()} disabled={!(debrief.hours >= 1)}>
              Close Cycle {mission.cycle} and Advance Time
            </button>
            {view.mission.status === 'issued' && <span className="warning-text">No results pasted yet.</span>}
          </div>

          <details>
            <summary>Abandon this mission instead</summary>
            <p className="muted">For a crash or a session that never happened. Nothing in the world changes and the clock does not move.</p>
            <div className="button-row">
              <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
              <button className="danger" onClick={async () => take(await window.rwbm.voidMission(campaign.id, reason), 'Mission abandoned.')}>
                Abandon Mission
              </button>
            </div>
          </details>
        </section>
      )}
    </>
  )
}

// What RW_2 actually put on the ground, from its spawn lines (Mission.spawns, set when the results are read from the
// host's RPT). An instruction that made nothing was never reached, was skipped by RW_2, or is a system with no men or
// vehicles of its own. The enemy's side: Mission Builder only.
function OnTheGround({ mission }: { mission: Mission }) {
  const spawns = mission.spawns
  if (!spawns) {
    return (
      <p className="muted">
        Read the results with <strong>{BUTTONS.resultsFromLog}</strong> to see here what RW_2 actually put on the ground for each instruction (RW_2 0.9.20 or
        later).
      </p>
    )
  }
  const byId = new Map(spawns.instructions.map((s) => [s.id, s]))
  const sent = new Set(mission.instructions.map((i) => i.id))
  const others = spawns.instructions.filter((s) => !sent.has(s.id))
  const none = mission.instructions.filter((i) => !byId.has(i.id)).length
  return (
    <>
      <h2>On the ground</h2>
      <p className="muted">
        From RW_2&apos;s spawn lines in the log read {new Date(spawns.at).toLocaleString()}: the men and vehicles each instruction made, how many were still there
        when the log ends, and why the rest went.
        {none > 0 && ` ${none} made nothing: never reached, skipped by RW_2, or a system with no men or vehicles of its own.`}
      </p>
      <table>
        <thead>
          <tr>
            <th>Instruction</th>
            <th>Made</th>
            <th>Still there</th>
            <th>Gone</th>
          </tr>
        </thead>
        <tbody>
          {mission.instructions.map((i) => {
            const s = byId.get(i.id)
            return (
              <tr key={i.id} className={s ? undefined : 'muted'}>
                <td>
                  {i.label || i.id} <span className="muted">({i.type})</span>
                </td>
                <td>{s ? s.spawned : 'nothing'}</td>
                <td>{s ? s.remaining : ''}</td>
                <td>{s ? despawnWords(s.reasons) : ''}</td>
              </tr>
            )
          })}
          {others.map((s) => (
            <tr key={s.id}>
              <td>
                {s.id} <span className="muted">(not in this mission)</span>
              </td>
              <td>{s.spawned}</td>
              <td>{s.remaining}</td>
              <td>{despawnWords(s.reasons)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

// The hour day 1 starts at, chosen from a list on the 24-hour clock, with the date and time the game will start at
// shown beside it. A list, not a box to type in: a 12-hour time box once gave 1500 for 0300, and a typed box 1300.
const START_TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
function StartTimeField({ startTime, clock, onChange }: { startTime: string | undefined; clock: string; onChange: (startTime: string | undefined) => void }) {
  const times = startTime && !START_TIMES.includes(startTime) ? [...START_TIMES, startTime].sort() : START_TIMES
  return (
    <label className="field">
      <span>Game starts at (day 1, 24-hour clock)</span>
      <select value={startTime ?? ''} onChange={(e) => onChange(readClockTime(e.target.value))}>
        <option value="">At the campaign’s clock</option>
        {times.map((t) => (
          <option key={t} value={t}>
            {t.replace(':', '')}
          </option>
        ))}
      </select>
      <span className="muted">
        {startTime ? `The game starts ${formatGameTime(startClock(clock, startTime))}.` : `The game starts at the campaign’s clock, ${formatGameTime(clock)}.`} The planner chooses it; an hour earlier than the clock starts the next day.
      </span>
    </label>
  )
}
