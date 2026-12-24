import { useEffect, useState } from 'react'
import type { OpenBoardsResult, OpenBoardsView } from '../../shared/openBoards'
import { isPatrolTeam, nameOf, type WorldRecord } from '../../shared/world'

// The open boards (docs/OPEN_BOARDS_PROPOSAL.md) on the main menu's Player Access: the web site, inbox and Discord
// channel, set up once for every campaign and single mission on this computer, and which of them are shown on the
// site. An older campaign's own setup may be copied in.
export function OpenBoards() {
  const [view, setView] = useState<OpenBoardsView>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.rwbm.siteSetup().then(setView)
  }, [])

  const take = (result: OpenBoardsResult) => {
    setMessage({ ok: result.ok, text: result.message })
    if (result.ok) setView(result.view)
  }

  if (!view) return <section className="panel">Loading…</section>
  if (!view.available) return <section className="panel">Not available here.</section>

  const shown = view.campaigns.filter((c) => c.shown)
  const yes = (on: boolean) => (on ? '✓' : '—')

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>The site</h1>
        </div>
        <p className="muted">
          One web site for every campaign shown on it, open to read with no sign-in; one Discord channel; one code per player, needed only to write.
        </p>
        {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}

        <h2>The app&apos;s setup</h2>
        <table>
          <tbody>
            <tr>
              <th>Site</th>
              <td>{view.repo ? <>{view.repo} {view.url && <code>{view.url}</code>}</> : <span className="muted">none</span>}</td>
            </tr>
            <tr>
              <th>Inbox</th>
              <td>{view.inbox ? <code>{view.inbox}</code> : <span className="muted">none</span>}</td>
            </tr>
            <tr>
              <th>Discord channel</th>
              <td>{view.webhook ? `webhook ${view.webhook}` : <span className="muted">none</span>}</td>
            </tr>
            <tr>
              <th>Slash commands</th>
              <td>{view.commands ? `application ${view.commands.appId}` : <span className="muted">none</span>}</td>
            </tr>
            <tr>
              <th>Tokens on this computer</th>
              <td>
                GitHub {yes(view.tokens.github)} · Cloudflare {yes(view.tokens.cloudflare)} · Discord bot {yes(view.tokens.bot)}
              </td>
            </tr>
            {view.copiedFrom && (
              <tr>
                <th>Copied from</th>
                <td>
                  {view.copiedFrom.name}, {new Date(view.copiedFrom.at).toLocaleString()}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {view.sources.length > 0 && (
          <>
            <h2>Copy a campaign&apos;s setup</h2>
            <p className="muted">
              Takes a campaign&apos;s site, inbox, Discord channel and slash commands (from before the open boards) as the app&apos;s, and shows that campaign
              on the site. Players need new codes afterwards: send the invites below.
            </p>
            <ul>
              {view.sources.map((s) => (
                <li key={s.id}>
                  <strong>{s.name}</strong>: {s.repo}
                  {s.inbox ? ', inbox' : ''}
                  {s.channels > 0 ? `, ${s.channels} Discord ${s.channels === 1 ? 'channel' : 'channels'}` : ''}
                  {s.commands ? ', slash commands' : ''}{' '}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      take(await window.rwbm.copySiteSetup(s.id))
                      setBusy(false)
                    }}
                  >
                    {view.copiedFrom?.campaign === s.id ? 'Copy Again' : `Use ${s.name}'s Setup`}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel">
        <h2>Shown on the site</h2>
        <p className="muted">
          A campaign is shown only once its Game Master turns on <strong>Show on the site</strong> on Campaign Setup (Dev mode); a single mission, in its own
          window. E2E test campaigns are never shown.
        </p>
        {shown.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul>
            {shown.map((c) => (
              <li key={c.id}>
                {c.name}
                {c.single ? ' (single mission)' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

// The Show on the site switch, for Campaign Setup (Dev mode) and the single mission's window; on Campaign Setup also
// Post the Order for each team (postOrders).
export function ShowOnSite({ campaignId, postOrders }: { campaignId: string; postOrders?: boolean }) {
  const [view, setView] = useState<OpenBoardsView>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  useEffect(() => {
    void window.rwbm.siteSetup().then(setView)
  }, [campaignId])
  const here = view?.campaigns.find((c) => c.id === campaignId)
  if (!view?.available || !here) return null
  return (
    <section className="panel">
      <h2>The open boards</h2>
      <label>
        <input
          type="checkbox"
          checked={here.shown}
          disabled={here.e2e}
          onChange={async (e) => {
            const result = await window.rwbm.setShownOnSite(campaignId, e.target.checked)
            setMessage({ ok: result.ok, text: result.message })
            if (result.ok) setView(result.view)
          }}
        />{' '}
        Show on the site
      </label>
      <p className="muted">
        {here.e2e
          ? 'An E2E test campaign is never shown.'
          : "Everyone with the site's address can read what players may see of it: orders, leads, reports, the map, the journal and Personnel, and how it came out once it has ended. The enemy's side only if you have released it at the end. Set up the site on the main menu's Player Access."}
      </p>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {postOrders && view.webhook && <PostOrders campaignId={campaignId} />}
    </section>
  )
}

// Post the Order to Discord beside the order in the S-3 Shop (the user, 11 December 2026), in either mode: a link to
// the team's order on the site. Shown only once the group's channel is saved and the campaign is shown on the site.
export function PostOrderButton({ campaignId, team }: { campaignId: string; team: number }) {
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string }>()
  useEffect(() => {
    void window.rwbm.siteSetup().then((v) => setReady(v?.webhook !== undefined && v.campaigns.some((c) => c.id === campaignId && c.shown)))
  }, [campaignId])
  if (!ready) return null
  return (
    <>
      <button
        className="secondary"
        disabled={busy}
        title="Posts a link to this order on the team boards site to the group's Discord channel."
        onClick={async () => {
          if (!window.confirm("Post a link to this order to the group's Discord channel? If the site is behind, it is published first.")) return
          setBusy(true)
          setSaid(undefined)
          const result = await window.rwbm.postOrder(campaignId, team)
          setBusy(false)
          setSaid({ ok: result.ok, text: result.message })
        }}
      >
        {busy ? 'Posting…' : 'Post to Discord'}
      </button>
      {said && <span className={said.ok ? 'ok' : 'issues error'}>{said.ok ? '✓' : '✗'} {said.text}</span>}
    </>
  )
}

// Post the Order (the user, 11 December 2026): a link to a team's order on the site, posted to the group's Discord
// channel, only when the Game Master presses it. Never the order itself as a file.
function PostOrders({ campaignId }: { campaignId: string }) {
  const [teams, setTeams] = useState<WorldRecord[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  useEffect(() => {
    void window.rwbm.world(campaignId).then((w) => setTeams(w ? w.state.team.filter(isPatrolTeam) : []))
  }, [campaignId])
  if (teams.length === 0) return null
  return (
    <>
      <h3>Post the Order to Discord</h3>
      <div className="button-row">
        {teams.map((team) => (
          <button
            key={team.id}
            className="secondary"
            disabled={busy}
            title="Posts a link that opens this team's order on the site. The site is published first if it is behind."
            onClick={async () => {
              if (!window.confirm(`Post a link to ${nameOf('team', team.values)}'s order to the group's Discord channel? It posts the order's title and a Read the Order link to it on the site; if the site is behind, it is published first.`)) return
              setBusy(true)
              const result = await window.rwbm.postOrder(campaignId, team.id)
              setBusy(false)
              setMessage({ ok: result.ok, text: result.message })
            }}
          >
            {nameOf('team', team.values)}
          </button>
        ))}
      </div>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </>
  )
}
