import { useState } from 'react'
import { ANNOUNCE_KINDS, ANNOUNCE_LABELS, type AnnounceKind } from '../../shared/announce'
import type { CampaignSummary } from '../../shared/campaign'
import type { DiscordResult, PlayerAccessView } from '../../shared/playerAccess'
import { boardTime } from '../BoardView'
import { TeamPatch, usePatches } from '../TeamPatch'

// Discord (docs/PLAYER_ACCESS_PROPOSAL.md sections 8 and 10.3): a webhook per team. On each Publish the app posts
// what is new on that team's board, by kind and grid square only; the inbox posts a receipt when a team's report
// arrives. Nothing of a report, the order or the enemy is ever posted.
export function PlayerDiscord({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const patches = usePatches(campaign.id)
  const [hooks, setHooks] = useState<Record<number, string>>({})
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
    void run(() => window.rwbm.setAnnounce(campaign.id, { off }))
  }

  return (
    <section className="panel">
      <h2>Discord</h2>
      <p className="muted">
        Each team&apos;s channel is told when something is new on its board: a tasking or lead, an intel report, the order, the after action report, a
        journal entry. Only the kind and the 1 km grid square, never what it says. With the inbox set up, the channel also gets a receipt when one of the
        team sends a spot report. <strong>Post the Order</strong> beside a team is the one exception: it posts the order on that team&apos;s board, in full,
        as a text file, and only when you press it.
      </p>
      <details>
        <summary>Making a webhook for a team&apos;s channel</summary>
        <ol>
          <li>In Discord, open the team&apos;s channel settings (the cog beside its name). You need Manage Webhooks on the server.</li>
          <li>
            <strong>Integrations</strong> → <strong>Webhooks</strong> → <strong>New Webhook</strong>. Name it (for example RW Backend) and pick the channel.
          </li>
          <li>
            <strong>Copy Webhook URL</strong>, paste it beside the team below and press Save. Then press Test to see it arrive.
          </li>
        </ol>
        <p className="muted">Anyone holding the address can post to that channel, so keep it to yourself. It is kept in the campaign file.</p>
      </details>

      {discord.teams.length === 0 && <p className="muted">No active team yet.</p>}
      {discord.teams.map((team) => (
        <div className="field-row" key={team.id}>
          <label className="field">
            <span>
              <TeamPatch src={patches[team.id]} name={team.name} />
              {team.name}: {team.webhook ? `webhook saved (${team.webhook})` : 'no webhook'}
            </span>
            <input
              type="password"
              autoComplete="off"
              placeholder="https://discord.com/api/webhooks/…"
              value={hooks[team.id] ?? ''}
              onChange={(e) => setHooks({ ...hooks, [team.id]: e.target.value })}
            />
          </label>
          <div className="button-row">
            <button
              disabled={busy || (hooks[team.id] ?? '').trim() === ''}
              onClick={() => void run(() => window.rwbm.setWebhook(campaign.id, team.id, hooks[team.id]!.trim()), () => setHooks({ ...hooks, [team.id]: '' }))}
            >
              Save
            </button>
            {team.webhook && (
              <>
                <button className="secondary" disabled={busy} onClick={() => void run(() => window.rwbm.testWebhook(campaign.id, team.id))}>
                  Test
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  title="Posts the order on the team's board, with its FRAGOs and file photos, as a text file. Everyone who can read the channel can read it."
                  onClick={() =>
                    window.confirm(
                      `Post ${team.name}'s order to its Discord channel? Everyone who can read that channel can read the order, and Discord keeps it. Only the order as the team's board shows it is posted: never the director's notes or anything of the enemy.`
                    ) && void run(() => window.rwbm.postOrder(campaign.id, team.id))
                  }
                >
                  Post the Order
                </button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => window.confirm(`Stop posting to ${team.name}'s channel?`) && void run(() => window.rwbm.setWebhook(campaign.id, team.id, null))}
                >
                  Remove
                </button>
              </>
            )}
          </div>
        </div>
      ))}

      <h3>What is posted</h3>
      {ANNOUNCE_KINDS.map((kind) => (
        <label className="check-line" key={kind}>
          <input type="checkbox" checked={!discord.off.includes(kind)} disabled={busy} onChange={(e) => toggle(kind, e.target.checked)} /> {ANNOUNCE_LABELS[kind]}
        </label>
      ))}
      <label className="check-line">
        <input type="checkbox" checked={discord.receipts} disabled={busy} onChange={(e) => void run(() => window.rwbm.setAnnounce(campaign.id, { receipts: e.target.checked }))} /> A
        receipt when a team&apos;s spot report reaches the inbox{view.inbox ? '' : ' (once the inbox is set up)'}
      </label>

      <h3>Slash commands</h3>
      <p className="muted">
        /board (the board&apos;s address), /status (how many of the team&apos;s reports wait for this app, and when the boards were last published) and /spotrep
        (where to send a spot report). The inbox answers them, so they work while this PC is off; only the one who asks sees the answer.
      </p>
      <details>
        <summary>Setting them up, once (about ten minutes)</summary>
        <ol>
          <li>Set up the inbox above and save a webhook for each team first.</li>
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
        <button disabled={busy || !view.inbox} onClick={() => void run(() => window.rwbm.setupCommands(campaign.id, app), () => setApp({ ...app, publicKey: '', botToken: '' }))}>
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
