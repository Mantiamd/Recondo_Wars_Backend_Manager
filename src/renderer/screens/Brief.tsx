import { useState } from 'react'
import { briefText, orderLines } from '../../shared/aiBrief'
import type { CampaignSummary } from '../../shared/campaign'
import { titleCase } from '../../shared/titleCase'
import { getGuidance } from '../../shared/guidance'
import { MAX_BRIEF_TITLE, type Mission, type MissionBrief } from '../../shared/mission'
import type { CampaignProfile } from '../../shared/profiles'
import { Busy } from '../Hourglass'
import { OrderPhotos } from '../BoardView'
import type { PhotoView } from '../../shared/photos'

// The mission brief: what the team reads before it goes. The game master can write or edit it by hand in the
// Mission Builder; the S-3 Shop (screens/Play.tsx) shows the same brief to the team.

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
