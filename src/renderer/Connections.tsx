import { useEffect, useState } from 'react'
import type { CampaignSummary } from '../shared/campaign'
import { ago, type ConnectionsView, type Health } from '../shared/connections'
import { BUTTONS } from '../shared/guide'
import { campaignChanged } from './Guide'
import type { Mode } from './navigation'

// The Connections card (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 4): a line per part of Player Access in use,
// green, amber or red, with one Fix where something needs the Game Master. On the Dashboard (with Fix leading to
// Player Access) and at the top of Player Access. Shows nothing of the campaign's content, so it is there in both
// modes; Fix and Publish work in Dev mode only.

const COLOUR: Record<Health, string> = { ok: '#3d8b3d', warn: '#c98a1b', bad: '#c0392b' }
const WORD: Record<Health, string> = { ok: 'working', warn: 'needs a look soon', bad: 'not working' }

export function ConnectionsCard({ campaign, mode, onFix }: { campaign: CampaignSummary; mode: Mode; onFix?: () => void }) {
  const [view, setView] = useState<ConnectionsView>()
  const [busy, setBusy] = useState<string>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()

  const load = () => void window.rwbm.connections(campaign.id).then(setView)
  useEffect(() => {
    load()
    // The first look may start a check in the background; look again once it has had time to finish.
    const again = setTimeout(load, 15_000)
    return () => clearTimeout(again)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id])

  if (!view || view.lines.length === 0) return null
  const checkAll = async () => {
    setBusy('Checking every connection…')
    setMessage(undefined)
    const fresh = await window.rwbm.checkConnections(campaign.id)
    setBusy(undefined)
    if (fresh) setView(fresh)
  }
  const publish = async (overwrite = false) => {
    setBusy('Publishing…')
    setMessage(undefined)
    const result = await window.rwbm.publishBoards(campaign.id, overwrite)
    setBusy(undefined)
    if (!result.ok && result.overwrite) {
      if (window.confirm(`${result.message}\n\nPublish anyway?`)) return publish(true)
      return setMessage({ ok: false, text: 'Not published.' })
    }
    setMessage({ ok: result.ok, text: result.message })
    load()
    campaignChanged()
  }
  const needsFix = view.lines.some((l) => l.fix)

  return (
    <section className="panel">
      <h1>Team boards</h1>
      <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 8px' }}>
        {view.lines.map((line) => (
          <li key={line.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '3px 0' }}>
            <span title={WORD[line.health]} aria-label={WORD[line.health]} style={{ flex: '0 0 auto', width: 10, height: 10, borderRadius: '50%', background: COLOUR[line.health], transform: 'translateY(1px)' }} />
            <span>
              <strong>{line.label}</strong>: {line.text}
            </span>
          </li>
        ))}
      </ul>
      <div className="button-row">
        {needsFix && onFix && (
          <button onClick={onFix} disabled={mode !== 'dev'}>
            {BUTTONS.fix}
          </button>
        )}
        <button className={needsFix ? 'secondary' : ''} onClick={() => void publish()} disabled={busy !== undefined || mode !== 'dev'}>
          {BUTTONS.publish}
        </button>
        <button className="secondary" onClick={() => void checkAll()} disabled={busy !== undefined}>
          Check everything
        </button>
        {mode !== 'dev' && <span className="muted">Fixing and publishing are done in Dev mode.</span>}
      </div>
      {busy && <p className="muted">{busy}</p>}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {view.checkedAt && <p className="muted">Checked {ago(view.checkedAt, new Date())}. The app checks every hour on its own; checks only read, and post nothing.</p>}
    </section>
  )
}
