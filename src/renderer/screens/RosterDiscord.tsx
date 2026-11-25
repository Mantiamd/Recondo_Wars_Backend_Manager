import { useEffect, useState } from 'react'
import type { DiscordPerson, DiscordStatus, RosterView } from '../../shared/roster'

// Discord for the roster (docs/ROSTER_PROPOSAL.md section 5): the app's bot, the server it is on, and which Discord
// account each player is, so their invites can be sent to them in a direct message. Discord names and ids are kept in
// the roster only, never in a campaign.
export function RosterDiscord({ roster, onView }: { roster: RosterView; onView: (view: RosterView) => void }) {
  const [status, setStatus] = useState<DiscordStatus>()
  const [token, setToken] = useState('')
  const [server, setServer] = useState('')
  const [people, setPeople] = useState<DiscordPerson[]>()
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)

  // Asked again whenever the app comes back to the front: adding the bot to a server happens in the browser.
  const refresh = () =>
    void window.rwbm.rosterDiscord().then((s) => {
      setStatus(s)
      if (s.servers?.length === 1) setServer((now) => now || s.servers![0]!.id)
    })
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  const saveToken = async (value: string | null) => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.setRosterBot(value)
    setBusy(false)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setStatus(result.status)
    setToken('')
    if (result.status.servers?.length === 1) setServer(result.status.servers[0]!.id)
    setMessage({ ok: true, text: value === null ? 'Bot token removed.' : 'Bot token saved, encrypted on this PC.' })
  }
  const load = async () => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.discordMembers(server)
    setBusy(false)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setPeople(result.members)
    setPicks(Object.fromEntries(roster.members.map((m) => [m.id, m.discordId || result.suggested[m.id] || ''])))
  }
  const save = async () => {
    if (!people) return
    const changes: Record<string, { id: string; username: string } | null> = {}
    for (const m of roster.members) {
      const pick = picks[m.id] ?? ''
      if (pick === (m.discordId || '')) continue
      const account = people.find((p) => p.id === pick)
      changes[m.id] = account ? { id: account.id, username: account.username } : null
    }
    setBusy(true)
    const result = await window.rwbm.matchDiscord(changes)
    setBusy(false)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    onView(result.view)
    setMessage({ ok: true, text: 'Saved.' })
  }
  if (!status) return null
  const label = (p: DiscordPerson) => (p.names[0] && p.names[0] !== p.username ? `${p.names[0]} (@${p.username})` : `@${p.username}`)
  const matched = roster.members.filter((m) => m.discordId).length

  return (
    <section className="panel">
      <h2>Discord</h2>
      <p className="muted">
        Pair each player with their Discord account, and Send invites (on Player Access, in a campaign) sends each their code in a direct message.
        {matched > 0 ? ` ${matched} of ${roster.members.length} paired.` : ''}
      </p>
      <details open={!status.hasBot}>
        <summary>Setting up the bot, once (about ten minutes)</summary>
        <ol>
          <li>
            Open <strong>discord.com/developers/applications</strong>. Use the application you made for the slash commands, or make one (New Application).
          </li>
          <li>
            On <strong>Bot</strong>: switch on <strong>Server Members Intent</strong> and save. Press <strong>Reset Token</strong>, copy it, and paste it below.
          </li>
          <li>Open the install link that appears below and add the application to your server. It joins as a bot with no permissions in any channel.</li>
          <li>Choose the server, press Load Members, check the pairs, and save.</li>
        </ol>
      </details>
      {!status.hasBot ? (
        <div className="field-row">
          <label className="field">
            Bot token
            <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <button disabled={busy || token.trim() === ''} onClick={() => void saveToken(token)}>
            Save Token
          </button>
        </div>
      ) : (
        <>
          {status.message && <p className="issues error">✗ {status.message}</p>}
          {status.app && (
            <p>
              Bot: <strong>{status.app.name}</strong>. Install link (open it in your browser, once): <code style={{ userSelect: 'all' }}>{status.app.install}</code>
            </p>
          )}
          {status.servers && status.servers.length === 0 && (
            <p className="warning-text">
              The bot is on no server yet. Open the install link above in your browser, choose your server and authorize, then come back here (or press Check
              again).
            </p>
          )}
          {status.servers && status.servers.length > 0 && (
            <div className="field-row">
              <label className="field">
                Server
                <select value={server} onChange={(e) => setServer(e.target.value)}>
                  <option value="">Choose…</option>
                  {status.servers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy || server === ''} onClick={() => void load()}>
                Load Members
              </button>
            </div>
          )}
          <div className="button-row">
            <button className="secondary" disabled={busy} onClick={refresh}>
              Check Again
            </button>
            <button className="danger" disabled={busy} onClick={() => window.confirm('Remove the bot token from this PC? Pairs already saved are kept.') && void saveToken(null)}>
              Remove Bot Token
            </button>
          </div>
        </>
      )}
      {people && (
        <>
          <table>
            <thead>
              <tr>
                <th>Player</th>
                <th>Discord account</th>
              </tr>
            </thead>
            <tbody>
              {roster.members
                .filter((m) => m.inGroup)
                .map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td>
                      <select value={picks[m.id] ?? ''} onChange={(e) => setPicks({ ...picks, [m.id]: e.target.value })}>
                        <option value="">Not on Discord</option>
                        {[...people]
                          .sort((a, b) => label(a).localeCompare(label(b)))
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {label(p)}
                            </option>
                          ))}
                      </select>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div className="button-row">
            <button disabled={busy} onClick={() => void save()}>
              Save Pairs
            </button>
          </div>
        </>
      )}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
