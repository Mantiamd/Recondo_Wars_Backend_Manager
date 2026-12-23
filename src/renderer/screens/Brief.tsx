import { useEffect, useState } from 'react'
import { briefText, orderLines } from '../../shared/aiBrief'
import type { CampaignSummary } from '../../shared/campaign'
import { titleCase } from '../../shared/titleCase'
import { getGuidance } from '../../shared/guidance'
import { kindWords, targetKind } from '../../shared/recipes'
import { dayOf, MAX_BRIEF_TITLE, type Frago, type Mission, type MissionBrief } from '../../shared/mission'
import { followOnFor, type MissionItem } from '../../shared/briefing'
import { getProfile, type CampaignProfile } from '../../shared/profiles'
import { Busy } from '../Hourglass'
import { OrderPhotos } from '../BoardView'
import type { PhotoView } from '../../shared/photos'
import { useUnsaved } from '../unsaved'

// The mission brief: what the team reads before it goes. The game master can write or edit it by hand in the
// Mission Builder; the S-3 Shop (screens/MissionRoom.tsx) shows the same brief to the team.

export function BriefBody({ brief, photos = [] }: { brief: MissionBrief; photos?: PhotoView[] }) {
  return (
    <div className="brief-doc">
      <h2>{brief.title}</h2>
      {brief.sections.map((section) => (
        <section key={section.heading}>
          <h3>{section.heading}</h3>
          <div className="order-body">
            {orderLines(section.body).map((line, i) => (
              <p key={i} className={`order-line depth-${line.depth}`}>
                {line.text}
              </p>
            ))}
          </div>
        </section>
      ))}
      <OrderPhotos photos={photos} />
    </div>
  )
}

export function CopyButton({ brief }: { brief: MissionBrief }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="secondary"
      onClick={async () => {
        await navigator.clipboard.writeText(briefText(brief))
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}
    >
      {copied ? 'Copied' : 'Copy as Text'}
    </button>
  )
}

// The director's panel on the Operations screen: write the brief with the AI, read it, change it, copy it out.
export function BriefPanel({
  campaign,
  profile,
  mission,
  photos,
  beforeWriting,
  reload
}: {
  campaign: CampaignSummary
  profile: CampaignProfile
  mission: Mission
  // The order's photographs (MissionView.photos).
  photos?: PhotoView[]
  // Saves any unsaved changes to the draft, so the brief is written from the mission as it stands. Returns false
  // if that failed.
  beforeWriting: () => Promise<boolean>
  // Reloads the mission after the brief has changed.
  reload: () => Promise<void>
}) {
  const brief = mission.brief
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<MissionBrief>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const name = getGuidance(campaign.profileId).order.document
  useUnsaved(`the ${name}`, editing !== undefined && JSON.stringify(editing) !== JSON.stringify(brief))

  const write = async () => {
    setMessage(undefined)
    if (!(await beforeWriting())) return
    setBusy(true)
    const result = await window.rwbm.aiWriteOpord(campaign.id)
    setBusy(false)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    await reload()
    setEditing(undefined)
    setMessage(result.message ? { ok: true, text: result.message } : undefined)
  }

  const save = async (next: MissionBrief | null) => {
    if (!(await beforeWriting())) return
    const result = await window.rwbm.setMissionBrief(campaign.id, next)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    await reload()
    setEditing(undefined)
    setMessage({ ok: true, text: next ? 'Brief saved.' : 'Brief removed.' })
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h1>The {name}</h1>
        <span className="button-row">
          <button onClick={() => void write()} disabled={busy || mission.instructions.length === 0}>
            {busy ? <Busy>{`The ${profile.briefer.title} is writing…`}</Busy> : brief ? 'Write It Again' : `Ask the AI to Write the ${titleCase(name)}`}
          </button>
          {brief && !editing && <CopyButton brief={brief} />}
          {brief && !editing && (
            <button className="secondary" onClick={() => setEditing(brief)}>
              Edit
            </button>
          )}
        </span>
      </div>
      <p className="muted">
        What the team reads before it goes, written as the {profile.briefer.fullTitle} from your own side&apos;s picture only: the task organization, your intel reports, the{' '}
        {profile.briefer.item} and the tasks. Enemy positions in the mission are not given to it, so it cannot give them away. Billed to your API key. The team
        sees it in the S-3 Shop.
      </p>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}

      {editing ? (
        <>
          <label className="field">
            <span>Heading</span>
            <textarea rows={4} value={editing.title} maxLength={MAX_BRIEF_TITLE} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
          </label>
          {editing.sections.map((section, index) => (
            <label key={section.heading} className="field">
              <span>{section.heading}</span>
              <textarea
                rows={Math.min(12, Math.max(3, Math.ceil(section.body.length / 110)))}
                value={section.body}
                onChange={(e) => setEditing({ ...editing, sections: editing.sections.map((s, i) => (i === index ? { ...s, body: e.target.value } : s)) })}
              />
            </label>
          ))}
          <div className="button-row">
            <button onClick={() => void save(editing)}>Save Brief</button>
            <button className="secondary" onClick={() => setEditing(undefined)}>
              Cancel
            </button>
            <span className="spacer" />
            <button className="secondary" onClick={() => void save(null)}>
              Remove the Brief
            </button>
          </div>
        </>
      ) : brief ? (
        <>
          <BriefBody brief={brief} photos={photos} />
          {brief.directorNotes && (
            <div className="brief-card">
              <strong>For you only, not shown to the team</strong>
              <p>{brief.directorNotes}</p>
            </div>
          )}
          <p className="muted">Written {new Date(brief.writtenAt).toLocaleString()}. If the mission changes, write it again or edit it.</p>
        </>
      ) : (
        <p className="muted">{mission.instructions.length === 0 ? 'Build or draft the mission first; then it can be briefed.' : 'Not written yet.'}</p>
      )}
    </section>
  )
}

// The FRAGOs the team was sent in the field, newest first, as the team reads them (the S-3 Shop and the Mission Builder).
export function FragoList({ fragos }: { fragos?: Frago[] }) {
  if (!fragos?.length) return null
  return (
    <>
      {[...fragos].reverse().map((f) => (
        <div key={f.item} className="brief-card">
          <p className="muted">Sent to the team in the field for day {f.day}. The order below still stands where the FRAGO does not change it.</p>
          <BriefBody brief={f.brief} />
        </div>
      ))}
    </>
  )
}

// Follow-ons in the Mission Builder (step 5 of docs/CAMPAIGN_PLAN_PROPOSAL.md): on a later day of a mission, the
// follow-on given to the team in the field for it (from the plan, the staff or the game master's own hand), giving one
// by hand when there is none, and its FRAGO. The task for it is placed like any other instruction: every player task new
// on that day is the follow-on's.
export function FollowOnPanel({ campaign, mission, beforeWriting, reload }: { campaign: CampaignSummary; mission: Mission; beforeWriting: () => Promise<boolean>; reload: () => Promise<void> }) {
  const [items, setItems] = useState<MissionItem[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const guidance = getGuidance(campaign.profileId)
  const types = guidance.missionTypes.filter((t) => !t.noLead && !t.callOutOnly)
  const [form, setForm] = useState({ missionType: types[0]?.id ?? '', targetKind: '', target: '', grid: '', summary: '' })
  useUnsaved('the follow-on', [form.target, form.grid, form.summary].some((t) => t.trim() !== ''))
  // What it is about: one of the type's target kinds (recipes.ts), the first until another is chosen.
  const kindsOfType = types.find((t) => t.id === form.missionType)?.targets ?? []
  const kindChosen = kindsOfType.some((k) => k.kind === form.targetKind) ? form.targetKind : (kindsOfType[0]?.kind ?? '')
  const load = async () => {
    const result = await window.rwbm.getBriefing(campaign.id)
    if (result.ok) setItems(result.briefing.missions)
  }
  useEffect(() => {
    void load()
  }, [campaign.id, mission.cycle])
  if (dayOf(mission) < 2 && !mission.fragos?.length) return null
  const followOn = dayOf(mission) > 1 ? followOnFor(items, mission) : undefined
  const tasks = followOn ? mission.instructions.filter((i) => i.followOn === followOn.id) : []
  const draft = mission.status === 'draft'
  const typeLabel = (id: string) => guidance.missionTypes.find((t) => t.id === id)?.label ?? id
  const after = async (result: { ok: boolean; message?: string }, done: string, then?: () => void) => {
    if (!result.ok) return setMessage({ ok: false, text: result.message ?? 'It could not be done.' })
    then?.()
    await reload()
    await load()
    setMessage({ ok: true, text: result.message ?? done })
  }

  return (
    <section className="panel">
      <h1>Follow-on and FRAGO</h1>
      <p className="muted">
        A new task for the team in the field, given during the night out for day {dayOf(mission)}, with a FRAGO. It comes from a campaign plan step marked for the night out, from the
        staff now and then, or from you here. Place its task like any other instruction: every task new on this day is the follow-on&apos;s, and is judged with it, not with the
        mission&apos;s own {getProfile(campaign.profileId).briefer.item}.
      </p>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {followOn ? (
        <div className="brief-card">
          <strong>
            {typeLabel(followOn.missionType)}{kindWords(followOn.targetKind) ? ` (${kindWords(followOn.targetKind)})` : ''}: {followOn.target}
            {followOn.grid ? ` at ${followOn.grid}` : ''}
          </strong>
          <p>{followOn.summary}</p>
          <p className="muted">{tasks.length === 0 ? 'No task placed for it yet: place one, or it is not played.' : `Its task: ${tasks.map((t) => t.label || t.type).join(', ')}.`}</p>
          {draft && tasks.length > 0 && (
            <div className="button-row">
              <button
                disabled={busy}
                onClick={async () => {
                  if (!(await beforeWriting())) return
                  setBusy(true)
                  const result = await window.rwbm.aiWriteFrago(campaign.id)
                  setBusy(false)
                  await after(result, 'The FRAGO is written.')
                }}
              >
                {busy ? <Busy>Writing the FRAGO…</Busy> : mission.fragos?.some((f) => f.item === followOn.id) ? 'Write the FRAGO Again' : 'Ask the AI to Write the FRAGO'}
              </button>
            </div>
          )}
        </div>
      ) : draft && dayOf(mission) > 1 ? (
        <>
          <div className="field-row">
            <label className="field">
              <span>Type</span>
              <select value={form.missionType} onChange={(e) => setForm({ ...form, missionType: e.target.value })}>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            {kindsOfType.length > 0 && (
              <label className="field">
                <span>About</span>
                <select value={kindChosen} onChange={(e) => setForm({ ...form, targetKind: e.target.value })}>
                  {kindsOfType.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {targetKind(k.kind)?.label ?? k.kind}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span>Target</span>
              <input value={form.target} maxLength={200} onChange={(e) => setForm({ ...form, target: e.target.value })} />
            </label>
            <label className="field">
              <span>Grid (optional)</span>
              <input value={form.grid} placeholder="0345 1290" onChange={(e) => setForm({ ...form, grid: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>What the team is to do</span>
            <textarea rows={2} value={form.summary} maxLength={2000} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          </label>
          <div className="button-row">
            <button disabled={!form.target.trim() || !form.summary.trim()} onClick={async () => (await beforeWriting()) && after(await window.rwbm.giveFollowOn(campaign.id, { ...form, targetKind: kindChosen }), 'The follow-on is given.', () => setForm({ ...form, target: '', grid: '', summary: '' }))}>
              Give the Team This Follow-on
            </button>
          </div>
        </>
      ) : (
        <p className="muted">No follow-on for this day.</p>
      )}
      {mission.fragos?.map((f) =>
        f.brief.directorNotes ? (
          <div key={`notes-${f.item}`} className="brief-card">
            <strong>For you only, not shown to the team (FRAGO for day {f.day})</strong>
            <p>{f.brief.directorNotes}</p>
          </div>
        ) : null
      )}
      <FragoList fragos={mission.fragos} />
    </section>
  )
}
