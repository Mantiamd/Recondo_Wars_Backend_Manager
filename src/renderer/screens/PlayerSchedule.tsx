import { useEffect, useState } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import type { ScheduleStatus } from '../../shared/playerAccess'

// While the app is closed (docs/PLAYER_ACCESS_PROPOSAL.md section 10.2): a Windows scheduled task that starts the app
// with no window every hour, collects the inbox, publishes the boards where something changed, and exits. It never
// runs an AI job. It is the app's, for every campaign set up to publish, and is removed when turned off.
export function PlayerSchedule({ campaign }: { campaign: CampaignSummary }) {
  const [schedule, setSchedule] = useState<ScheduleStatus>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.rwbm.schedule().then(setSchedule)
  }, [])
  if (!schedule?.available) return null

  const set = async (on: boolean) => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.setSchedule(campaign.id, on)
    setBusy(false)
    if (result.ok) setSchedule(result.schedule)
    setMessage({ ok: result.ok, text: result.message })
  }

  return (
    <section className="panel">
      <h2>While the app is closed</h2>
      <p className="muted">
        Windows can start the app every hour with no window: it takes in what players sent and publishes the boards if anything changed, then closes. It runs
        only while this PC is on, plugged in (Windows skips it on battery) and you are signed in to Windows, and never asks the AI anything. It does this for every campaign set up to publish. If you
        open the app while it runs, the app simply opens.
      </p>
      <label>
        <input type="checkbox" checked={schedule.on} disabled={busy} onChange={(e) => void set(e.target.checked)} /> Collect and publish every hour while the app is
        closed
      </label>
      {schedule.on && schedule.command && (
        <p className="muted">
          Task Scheduler runs: <code>{schedule.command}</code>
        </p>
      )}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
