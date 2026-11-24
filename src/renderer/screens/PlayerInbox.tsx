import { useEffect, useState } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import type { CloudflareStatus, PlayerAccessView } from '../../shared/playerAccess'
import { boardTime } from '../BoardView'
import { campaignChanged } from '../Guide'
import { Busy } from '../Hourglass'

// The players' inbox (docs/PLAYER_ACCESS_PROPOSAL.md sections 6 and 10.3): a free Cloudflare Worker the app puts up,
// where team boards send spot reports. The app collects it every few minutes while it is open, and on Check inbox.
export function PlayerInbox({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const [cloudflare, setCloudflare] = useState<CloudflareStatus>()
  const [token, setToken] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState<string>()

  useEffect(() => {
    void window.rwbm.cloudflareStatus().then(setCloudflare)
  }, [])

  const saveToken = async (value: string | null) => {
    const result = await window.rwbm.setCloudflareToken(campaign.id, value)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setCloudflare(result.cloudflare)
    setToken('')
    setMessage({ ok: true, text: value === null ? 'Token removed.' : 'Token saved, encrypted on this PC.' })
  }
  const setUp = async () => {
    setBusy('Putting the inbox up on Cloudflare…')
    setMessage(undefined)
    const result = await window.rwbm.setupInbox(campaign.id)
    setBusy(undefined)
    if (result.ok) onView(result.view)
    setMessage({ ok: result.ok, text: result.message })
  }
  const collect = async () => {
    setBusy('Collecting the inbox…')
    setMessage(undefined)
    const result = await window.rwbm.collectInbox(campaign.id)
    setBusy(undefined)
    setMessage({ ok: result.ok, text: result.message })
    const fresh = await window.rwbm.playerAccess(campaign.id)
    if (fresh) onView(fresh)
    campaignChanged()
  }

  return (
    <section className="panel">
      <h2>Inbox for spot reports</h2>
      <p className="muted">
        Players send spot reports from their board to a small inbox on Cloudflare&apos;s free plan. The inbox only keeps them until this app collects them;
        it holds nothing of your campaign. Each report is signed with the player&apos;s code, so the app takes in only real ones. A report becomes a spot
        report held by S-2, applied on its own unless you hold Player reports for review under Approvals.
      </p>
      <details>
        <summary>Setting up, once (about ten minutes)</summary>
        <ol>
          <li>
            Make a free account at <strong>cloudflare.com</strong>. No card is needed.
          </li>
          <li>
            In the Cloudflare dashboard open <strong>Workers &amp; Pages</strong> once. If it asks you to choose a <strong>workers.dev</strong> name, choose one.
          </li>
          <li>
            Make a token: your profile (top right) → <strong>API Tokens</strong> → Create Token → use the template <strong>Edit Cloudflare Workers</strong> →
            Account Resources: your account; Zone Resources: All zones (it is not used) → Continue → Create Token. Copy it.
          </li>
          <li>Paste it below, then press Set up the inbox.</li>
          <li>Publish, so the boards carry the inbox&apos;s address. Players then see a Send a spot report form under their board.</li>
        </ol>
      </details>

      <h3>Cloudflare token: {cloudflare ? (cloudflare.hasToken ? `saved (${cloudflare.hint})` : 'none') : '…'}</h3>
      <p className="muted">Kept encrypted on this PC for every campaign, never in a campaign file. Used only to put the inbox up.</p>
      <div className="field-row">
        <label className="field">
          {cloudflare?.hasToken ? 'New token' : 'Token'}
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <div className="button-row">
          <button onClick={() => void saveToken(token)} disabled={token.trim() === ''}>
            Save token
          </button>
          {cloudflare?.hasToken && (
            <button className="danger" onClick={() => window.confirm('Remove the Cloudflare token from this PC? The inbox keeps working.') && void saveToken(null)}>
              Remove
            </button>
          )}
        </div>
      </div>

      {view.inbox && (
        <p>
          Inbox: <strong>{view.inbox}</strong>
        </p>
      )}
      <div className="button-row">
        <button className="secondary" onClick={() => void setUp()} disabled={!cloudflare?.hasToken || !view.url || busy !== undefined}>
          {view.inbox ? 'Set up the inbox again' : 'Set up the inbox'}
        </button>
        <button onClick={() => void collect()} disabled={!view.inbox || busy !== undefined}>
          Check inbox
        </button>
      </div>
      {!view.url && <p className="muted">Set up publishing first: the inbox takes reports only from your boards&apos; site.</p>}
      {busy && <Busy>{busy}</Busy>}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {view.lastCollect && (
        <p className="muted">
          Last checked {boardTime(view.lastCollect.at)}: {view.lastCollect.message}
        </p>
      )}
      {view.lastBrought && view.lastBrought.at !== view.lastCollect?.at && (
        <p className="muted">
          Last brought in {boardTime(view.lastBrought.at)}: {view.lastBrought.message}
        </p>
      )}
    </section>
  )
}
