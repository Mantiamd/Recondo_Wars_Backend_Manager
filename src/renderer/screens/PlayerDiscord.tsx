import { useState } from 'react'
import { ANNOUNCE_KINDS, ANNOUNCE_LABELS, type AnnounceKind } from '../../shared/announce'
import type { DiscordResult, PlayerAccessView } from '../../shared/playerAccess'
import { boardTime } from '../BoardView'

// Discord (docs/OPEN_BOARDS_PROPOSAL.md section 5): the group's one channel. On each Publish the app posts what is new
// on the site, in words (announce.ts); the inbox posts a receipt when a report arrives. Nothing of the enemy is ever
// posted. Post the Order is on each campaign's Campaign Setup (PostOrders in OpenBoards.tsx).
export function PlayerDiscord({ view, onView }: { view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const [hook, setHook] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  const [app, setApp] = useState({ appId: view.discord.commands?.appId ?? '', publicKey: '', botToken: '' })
  const { discord } = view

  const run = async (call: () => Promise<DiscordResult>, after?: () => void) => {
    setBusy(true)
    setMessage(undefined)
    const result = await call()
    setBusy(false)
    if (result.ok) {
      onView(result.view)
      after?.()
    }
    setMessage({ ok: result.ok, text: result.message })
  }
  const toggle = (kind: AnnounceKind, on: boolean) => {
    const off = on ? discord.off.filter((k) => k !== kind) : [...discord.off, kind]
    void run(() => window.rwbm.setAnnounce({ off }))
  }

  return (
    <section className="panel">
      <h2>Discord</h2>
      <p className="muted">
        The group&apos;s channel is told when something is new on the site: a tasking or lead, an intel report, the order, the after action report, a
        journal entry, each in a line of words with a link to it. With the inbox set up, the channel also gets a receipt when someone sends a report.
        <strong> Post the Order</strong>, on each campaign&apos;s Campaign Setup, posts a link straight to a team&apos;s order on the site, only when you press it.
      </p>
      <details>
        <summary>Making a webhook for the group&apos;s channel</summary>
        <ol>
          <li>In Discord, open the channel&apos;s settings (the cog beside its name). You need Manage Webhooks on the server.</li>
          <li>
            <strong>Integrations</strong> → <strong>Webhooks</strong> → <strong>New Webhook</strong>. Name it (for example RW Backend) and pick the channel.
          </li>
          <li>
            <strong>Copy Webhook URL</strong>, paste it below and press Save. Then press Test to see it arrive.
          </li>
        </ol>
        <p className="muted">Anyone holding the address can post to that channel, so keep it to yourself. It is kept in the app&apos;s own data on this PC, never in a campaign file.</p>
      </details>

      <div className="field-row">
        <label className="field">
          <span>The group&apos;s channel: {discord.webhook ? `webhook saved (${discord.webhook})` : 'no webhook'}</span>
          <input type="password" autoComplete="off" placeholder="https://discord.com/api/webhooks/…" value={hook} onChange={(e) => setHook(e.target.value)} />
        </label>
        <div className="button-row">
          <button disabled={busy || hook.trim() === ''} onClick={() => void run(() => window.rwbm.setWebhook(hook.trim()), () => setHook(''))}>
            Save
          </button>
          {discord.webhook && (
            <>
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.rwbm.testWebhook())}>
                Test
              </button>
              <button className="danger" disabled={busy} onClick={() => window.confirm('Stop posting to the group\'s channel?') && void run(() => window.rwbm.setWebhook(null))}>
                Remove
              </button>
            </>
          )}
        </div>
      </div>

      <h3>What is posted</h3>
      {ANNOUNCE_KINDS.map((kind) => (
        <label className="check-line" key={kind}>
          <input type="checkbox" checked={!discord.off.includes(kind)} disabled={busy} onChange={(e) => toggle(kind, e.target.checked)} /> {ANNOUNCE_LABELS[kind]}
        </label>
      ))}
      <label className="check-line">
        <input type="checkbox" checked={discord.receipts} disabled={busy} onChange={(e) => void run(() => window.rwbm.setAnnounce({ receipts: e.target.checked }))} /> A
        receipt when a report reaches the inbox{view.inbox ? '' : ' (once the inbox is set up)'}
      </label>

      <h3>Slash commands</h3>
      <p className="muted">
        /board (the site&apos;s address), /status (how many reports wait for this app, and when the site was last published), /me (your service record) and /spotrep
        (where to send a spot report). The inbox answers them, so they work while this PC is off; only the one who asks sees the answer.
      </p>
      <details>
        <summary>Setting them up, once (about ten minutes)</summary>
        <ol>
          <li>Set up the inbox above and save the channel&apos;s webhook first.</li>
          <li>
            Open <strong>discord.com/developers/applications</strong> → New Application. Name it (for example RW Backend).
          </li>
          <li>
            On <strong>General Information</strong>, copy the Application ID and the Public Key below.
          </li>
          <li>
            On <strong>Bot</strong>, press Reset Token and copy the token below. It is used only to add the commands to your server and is kept encrypted on this
            PC.
          </li>
          <li>Open the install link that appears below in your browser and add the application to your server.</li>
          <li>Press Set up slash commands, then paste the address it gives you into Interactions Endpoint URL on General Information, and save.</li>
        </ol>
      </details>
      <div className="field-row">
        <label className="field">
          Application ID
          <input value={app.appId} onChange={(e) => setApp({ ...app, appId: e.target.value })} />
        </label>
        <label className="field">
          Public Key
          <input value={app.publicKey} placeholder={discord.commands ? 'saved; paste again to change' : ''} onChange={(e) => setApp({ ...app, publicKey: e.target.value })} />
        </label>
        <label className="field">
          Bot token {discord.hasBotToken ? '(saved)' : ''}
          <input type="password" autoComplete="off" value={app.botToken} onChange={(e) => setApp({ ...app, botToken: e.target.value })} />
        </label>
      </div>
      {/^\d{15,25}$/.test(app.appId.trim()) && (
        <p>
          Install link (open it in your browser): <code style={{ userSelect: 'all' }}>{`https://discord.com/oauth2/authorize?client_id=${app.appId.trim()}&scope=applications.commands`}</code>
        </p>
      )}
      <div className="button-row">
        <button disabled={busy || !view.inbox} onClick={() => void run(() => window.rwbm.setupCommands(app), () => setApp({ ...app, publicKey: '', botToken: '' }))}>
          Set Up Slash Commands
        </button>
      </div>
      {!view.inbox && <p className="muted">Set up the inbox first: it answers the commands.</p>}
      {discord.commands?.endpoint && (
        <p>
          Interactions Endpoint URL: <code style={{ userSelect: 'all' }}>{discord.commands.endpoint}</code>
        </p>
      )}

      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {discord.lastAnnounce && (
        <p className={discord.lastAnnounce.ok ? 'muted' : 'issues error'}>
          Last posted {boardTime(discord.lastAnnounce.at)}: {discord.lastAnnounce.message}
        </p>
      )}
      {view.inbox && discord.lastReceipts && (
        <p className={discord.lastReceipts.ok ? 'muted' : 'issues error'}>
          Receipts, {boardTime(discord.lastReceipts.at)}: {discord.lastReceipts.message}
        </p>
      )}
    </section>
  )
}
