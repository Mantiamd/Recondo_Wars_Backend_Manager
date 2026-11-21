import { useEffect, useState } from 'react'
import { briefText } from '../../shared/aiBrief'
import type { CampaignSummary } from '../../shared/campaign'
import { getGuidance } from '../../shared/guidance'
import type { Mission, MissionBrief } from '../../shared/mission'
import type { CampaignProfile } from '../../shared/profiles'

// The mission brief: what the team reads before it goes. The director writes or edits it on the Operations
// screen; the S-3 Shop shows the same brief with nothing else around it, and is safe to show in Player mode.

function BriefBody({ brief }: { brief: MissionBrief }) {
  return (
    <div className="brief-doc">
      <h2>{brief.title}</h2>
      {brief.sections.map((section) => (
        <section key={section.heading}>
          <h3>{section.heading}</h3>
          <p className="order-body">{section.body}</p>
        </section>
      ))}
    </div>
  )
}

function CopyButton({ brief }: { brief: MissionBrief }) {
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
      {copied ? 'Copied' : 'Copy as text'}
    </button>
  )
}

// The director's panel on the Operations screen: write the brief with the AI, read it, change it, copy it out.
export function BriefPanel({
  campaign,
  profile,
  mission,
  beforeWriting,
  reload
}: {
  campaign: CampaignSummary
  profile: CampaignProfile
  mission: Mission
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
            {busy ? `The ${profile.briefer.title} is writing…` : brief ? 'Write it again' : `Ask the AI to write the ${name}`}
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
        What the team reads before it goes, written as the {profile.briefer.fullTitle} from your own side&apos;s picture only: the roster, your intel reports, the{' '}
        {profile.briefer.item} and the tasks. Enemy positions in the mission are not given to it, so it cannot give them away. Billed to your API key. The team
        sees it in the S-3 Shop.
      </p>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}

      {editing ? (
        <>
          <label className="field">
            <span>Title</span>
            <input value={editing.title} maxLength={200} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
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
            <button onClick={() => void save(editing)}>Save brief</button>
            <button className="secondary" onClick={() => setEditing(undefined)}>
              Cancel
            </button>
            <span className="spacer" />
            <button className="secondary" onClick={() => void save(null)}>
              Remove the brief
            </button>
          </div>
        </>
      ) : brief ? (
        <>
          <BriefBody brief={brief} />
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

// S-3 Shop: the brief for the mission in hand, and nothing the team should not see.
export function S3Shop({ campaign, profile }: { campaign: CampaignSummary; profile: CampaignProfile }) {
  const [mission, setMission] = useState<Mission | null>()
  useEffect(() => {
    setMission(undefined)
    void window.rwbm.mission(campaign.id).then((view) => setMission(view?.mission ?? null))
  }, [campaign.id])

  if (mission === undefined) return <div className="panel">Loading…</div>
  const brief = mission?.brief
  return (
    <section className="panel">
      <div className="panel-head">
        <h1>S-3 Shop: {getGuidance(campaign.profileId).order.document}</h1>
        {brief && <CopyButton brief={brief} />}
      </div>
      {brief ? (
        <>
          <p className="muted">
            Cycle {mission!.cycle}, from the {profile.briefer.fullTitle}.
          </p>
          <BriefBody brief={brief} />
        </>
      ) : (
        <p className="muted">No {getGuidance(campaign.profileId).order.document} has been issued for the next mission yet.</p>
      )}
    </section>
  )
}
