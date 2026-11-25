import { useEffect, useState } from 'react'
import type { TeamBoard } from '../../shared/board'
import { openSite } from '../../shared/boardCrypto'
import type { CampaignSummary } from '../../shared/campaign'
import type { BoardsStatus, GitHubStatus, PlayerAccessView, InvitesResult, SetupSource } from '../../shared/playerAccess'
import { BoardView, boardTime } from '../BoardView'
import { Busy } from '../Hourglass'
import { ConnectionsCard } from '../Connections'
import { TeamPatch, usePatches } from '../TeamPatch'
import { PlayerDiscord } from './PlayerDiscord'
import { PlayerSchedule } from './PlayerSchedule'
import { PlayerInbox } from './PlayerInbox'
import { LEVELS, SETUP_LEVELS, type SetupLevel, type SetupStepView, type SetupView, type StepState } from '../../shared/playerSetup'

// Player Access (docs/PLAYER_ACCESS_PROPOSAL.md): the Game Master issues each player a personal code that opens
// their team's board in a browser, and publishes the boards to a GitHub Pages site. The try-out builds and
// encrypts every board exactly as a Publish would, and opens one with a code the same way the players' page does.

function Codes({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const patches = usePatches(campaign.id)
  // What the last invite did, for one person or many, shown in one place above the table.
  const [inviteResult, setInviteResult] = useState<InvitesResult>()
  const [inviting, setInviting] = useState(false)
  const inviteOne = async (id: number, name: string) => {
    if (!window.confirm(`Send ${name} a new invite? Their old code stops working at the next Publish, which this does.`)) return
    setInviting(true)
    setInviteResult(undefined)
    const sent = await window.rwbm.sendInvite(campaign.id, id)
    setInviting(false)
    setInviteResult(sent)
    if (sent.ok) onView(sent.view)
  }
  const [issued, setIssued] = useState<{ name: string; code: string }>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const issue = async (id: number, name: string) => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.issuePlayerCode(campaign.id, id)
    setBusy(false)
    if (!result.ok) return setMessage(result.message)
    onView(result.view)
    if (result.code) setIssued({ name, code: result.code })
  }
  const revoke = async (id: number) => {
    const result = await window.rwbm.revokePlayerCode(campaign.id, id)
    if (!result.ok) return setMessage(result.message)
    onView(result.view)
    setIssued(undefined)
  }

  return (
    <section className="panel">
      <h2>Codes</h2>
      <p className="muted">
        A code belongs to one person and opens the board of the team they are in. Give each player theirs privately. A code is shown once, when you issue it:
        the app keeps only keys made from it and cannot show it again. Issue a new one if a player loses theirs. Revoking a code, or issuing a new one, takes
        effect at the next Publish.
      </p>
      <Invites campaign={campaign} view={view} onView={onView} result={inviteResult} onResult={setInviteResult} busy={inviting} onBusy={setInviting} />
      {issued && (
        <div className="result">
          <h2>Code for {issued.name}</h2>
          <p style={{ fontFamily: 'monospace', fontSize: '1.6em', letterSpacing: '0.1em', margin: '0.3em 0' }}>{issued.code}</p>
          <p className="muted">Write it down or send it to {issued.name} now. It is not shown again.</p>
          <div className="button-row">
            <button className="secondary" onClick={() => void navigator.clipboard.writeText(issued.code)}>
              Copy
            </button>
            <button className="secondary" onClick={() => setIssued(undefined)}>
              Done
            </button>
          </div>
        </div>
      )}
      {view.people.length === 0 ? (
        <p>There is no one in the task organization yet. Add your people under Task Organization first.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Team</th>
              <th>Status</th>
              <th>Code</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {view.people.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>
                  {p.team !== undefined && <TeamPatch src={patches[p.team]} name={p.teamName} />}
                  {p.teamName ?? <span className="muted">No team</span>}
                </td>
                <td>{p.status}</td>
                <td>{p.issuedAt ? `Issued ${boardTime(p.issuedAt)}` : <span className="muted">None</span>}</td>
                <td>
                  <div className="button-row">
                    <button className="secondary" disabled={busy || p.team === undefined} onClick={() => void issue(p.id, p.name)}>
                      {p.issuedAt ? 'Issue a New Code' : 'Issue Code'}
                    </button>
                    <button
                      className="secondary"
                      disabled={busy || inviting || p.team === undefined || !['active', 'wounded'].includes(p.status)}
                      title="A new code, sent in a Discord direct message if they are paired on the roster; otherwise shown to hand over."
                      onClick={() => void inviteOne(p.id, p.name)}
                    >
                      Send Invite
                    </button>
                    {p.issuedAt && (
                      <button className="danger" onClick={() => window.confirm(`Revoke ${p.name}'s code? It stops opening the board at the next Publish.`) && void revoke(p.id)}>
                        Revoke
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {busy && <Busy>Making the code…</Busy>}
      {message && <p className="issues error">✗ {message}</p>}
    </section>
  )
}

// Send invites (docs/ROSTER_PROPOSAL.md section 5.3): a new code for each player, sent in a Discord direct message to
// those paired with a Discord account on the roster. Anyone it cannot reach is listed here with their invite, once.
function Invites({
  campaign,
  view,
  onView,
  result,
  onResult: setResult,
  busy,
  onBusy: setBusy
}: {
  campaign: CampaignSummary
  view: PlayerAccessView
  onView: (v: PlayerAccessView) => void
  result: InvitesResult | undefined
  onResult: (r: InvitesResult | undefined) => void
  busy: boolean
  onBusy: (b: boolean) => void
}) {
  const send = async (everyone: boolean) => {
    if (everyone && !window.confirm('Send everyone a new invite? Their old codes stop working at the next Publish.')) return
    setBusy(true)
    setResult(undefined)
    const sent = await window.rwbm.sendInvites(campaign.id, everyone)
    setBusy(false)
    setResult(sent)
    if (sent.ok) onView(sent.view)
  }
  const without = view.people.filter((p) => p.team !== undefined && p.issuedAt === undefined && ['active', 'wounded'].includes(p.status)).length
  return (
    <div className="result">
      <h3>Send invites</h3>
      <p className="muted">
        Each player gets a new code with the board&apos;s address, in a Discord direct message if they are paired with a Discord account under Roster on the main
        menu. Then the boards are published so the codes work.
      </p>
      <div className="button-row">
        <button disabled={busy || without === 0} onClick={() => void send(false)}>
          Send Invites{without > 0 ? ` (${without} without a code)` : ''}
        </button>
        <button className="secondary" disabled={busy} onClick={() => void send(true)}>
          Send New Invites to Everyone
        </button>
      </div>
      {busy && <Busy>Making codes and sending invites…</Busy>}
      {result && !result.ok && <p className="issues error">✗ {result.message}</p>}
      {result?.ok && (
        <>
          <p className="ok">✓ {result.message}</p>
          {result.sent.length > 0 && <p className="muted">By Discord: {result.sent.join(', ')}.</p>}
          {result.handOver.length > 0 && (
            <>
              <p className="warning-text">Hand these over yourself now. They are not shown again; closing this means sending that player a new invite.</p>
              {result.handOver.map((h) => (
                <div key={h.name} className="brief-card">
                  <strong>{h.name}</strong> <span className="muted">({h.reason})</span>
                  {h.code && (
                    <>
                      <pre style={{ whiteSpace: 'pre-wrap' }}>{h.text}</pre>
                      <button className="secondary" onClick={() => void navigator.clipboard.writeText(h.text)}>
                        Copy Invite
                      </button>
                    </>
                  )}
                </div>
              ))}
              <button className="secondary" onClick={() => setResult(undefined)}>
                Done
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}

function Publishing({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const [github, setGithub] = useState<GitHubStatus>()
  const [token, setToken] = useState('')
  const [repo, setRepo] = useState(view.repo ?? '')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState<string>()
  const [boards, setBoards] = useState<BoardsStatus>()

  useEffect(() => {
    void window.rwbm.githubStatus().then(setGithub)
  }, [])
  useEffect(() => {
    void window.rwbm.boardsStatus(campaign.id).then(setBoards)
  }, [campaign.id, view])

  const setAuto = async (on: boolean) => {
    const result = await window.rwbm.setAutoPublish(campaign.id, on)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setBoards(result.status)
  }

  const saveToken = async (value: string | null) => {
    const result = await window.rwbm.setGithubToken(campaign.id, value)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setGithub(result.github)
    setToken('')
    setMessage({ ok: true, text: value === null ? 'Token removed.' : 'Token saved, encrypted on this PC.' })
  }
  const saveRepo = async () => {
    const result = await window.rwbm.setPublishRepo(campaign.id, repo)
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    onView(result.view)
    setRepo(result.view.repo ?? '')
    setMessage({ ok: true, text: 'Repository saved.' })
  }
  const check = async () => {
    setBusy('Asking GitHub…')
    setMessage(undefined)
    const result = await window.rwbm.checkPublishing(campaign.id)
    setBusy(undefined)
    setMessage({ ok: result.ok, text: result.message })
  }
  const publish = async (overwrite = false) => {
    setBusy('Building, encrypting and sending the boards…')
    setMessage(undefined)
    const result = await window.rwbm.publishBoards(campaign.id, overwrite)
    setBusy(undefined)
    if (!result.ok && result.overwrite) {
      if (window.confirm(`${result.message}\n\nPublish anyway?`)) return publish(true)
      return setMessage({ ok: false, text: 'Not published.' })
    }
    if (result.ok) onView(result.view)
    setMessage({ ok: result.ok, text: result.message })
  }

  const ready = github?.hasToken === true && view.repo !== undefined

  return (
    <section className="panel">
      <h2>Publish to the web</h2>
      <p className="muted">
        The boards go to a GitHub Pages site: a free web page on GitHub. Everything about your campaign on it is encrypted; only your players&apos; codes open
        it. The page&apos;s own code and the map sheets are public.
      </p>
      <details>
        <summary>Setting up, once (about ten minutes)</summary>
        <ol>
          <li>
            Make a free account at <strong>github.com</strong> if you have none.
          </li>
          <li>
            Make a new <strong>public</strong> repository (the + at the top right, then New repository), for example <code>team-boards</code>. Tick{' '}
            <strong>Add a README file</strong>: GitHub cannot publish to an empty repository.
          </li>
          <li>
            Make a token: your picture at the top right → Settings → Developer settings → Personal access tokens → <strong>Fine-grained tokens</strong> →
            Generate new token. Give it a name, an expiry (up to a year), <strong>Only select repositories</strong> with your new repository, and under
            Repository permissions set <strong>Contents</strong> to <strong>Read and write</strong>. Nothing else. Generate it and copy it.
          </li>
          <li>Paste the token below and name the repository as owner/name, then press Check.</li>
          <li>Press Publish.</li>
          <li>
            Once, after the first Publish: in the repository, Settings → Pages → Build and deployment → <strong>Deploy from a branch</strong>, branch{' '}
            <strong>gh-pages</strong>, folder <strong>/ (root)</strong>, Save. The site is up about a minute later at the address shown here.
          </li>
        </ol>
      </details>

      <h3>GitHub token: {github ? (github.hasToken ? `saved (${github.hint})` : 'none') : '…'}</h3>
      <p className="muted">Kept encrypted on this PC for every campaign, never in a campaign file. The app uses it only to publish.</p>
      <div className="field-row">
        <label className="field">
          {github?.hasToken ? 'New token' : 'Token'}
          <input type="password" autoComplete="off" value={token} placeholder="github_pat_…" onChange={(e) => setToken(e.target.value)} />
        </label>
        <div className="button-row">
          <button onClick={() => void saveToken(token)} disabled={token.trim() === ''}>
            Save Token
          </button>
          {github?.hasToken && (
            <button className="danger" onClick={() => window.confirm('Remove the GitHub token from this PC?') && void saveToken(null)}>
              Remove
            </button>
          )}
        </div>
      </div>

      <h3>Repository</h3>
      <div className="field-row">
        <label className="field">
          owner/name
          <input value={repo} placeholder="myname/team-boards" onChange={(e) => setRepo(e.target.value)} />
        </label>
        <div className="button-row">
          <button className="secondary" onClick={() => void saveRepo()} disabled={repo.trim() === '' || repo.trim() === view.repo}>
            Save
          </button>
        </div>
      </div>
      {view.url && (
        <p>
          Players open: <strong>{view.url}</strong>
        </p>
      )}

      <div className="button-row">
        <button className="secondary" onClick={() => void check()} disabled={!ready || busy !== undefined}>
          Check
        </button>
        <button onClick={() => void publish()} disabled={!ready || busy !== undefined}>
          Publish
        </button>
      </div>
      {busy && <Busy>{busy}</Busy>}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      {boards && boards.version > 0 && (
        <label>
          <input type="checkbox" checked={boards.auto} onChange={(e) => void setAuto(e.target.checked)} /> Publish on my own: while the app is open, the boards go
          up a few minutes after anything players would see has changed (at most every six minutes)
        </label>
      )}
      {boards && boards.version > 0 && <p className="muted">{boards.upToDate ? 'The published boards are up to date.' : 'Something players would see has changed since the last Publish.'}</p>}
      {view.lastPublish && (
        <p className="muted">
          Last Publish {boardTime(view.lastPublish.at)}
          {view.lastPublish.automatic ? ' (automatic)' : ''} to {view.lastPublish.repo}: {view.lastPublish.ok ? view.lastPublish.message : `failed. ${view.lastPublish.message}`}
        </p>
      )}
    </section>
  )
}

function TryCode({ campaign }: { campaign: CampaignSummary }) {
  const [files, setFiles] = useState<Record<string, string>>()
  const [summary, setSummary] = useState<string>()
  const [code, setCode] = useState('')
  const [opened, setOpened] = useState<TeamBoard>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState<string>()

  const build = async () => {
    setBusy('Building and encrypting the boards…')
    setMessage(undefined)
    setOpened(undefined)
    const result = await window.rwbm.previewBoards(campaign.id)
    setBusy(undefined)
    if (!result.ok) return setMessage(result.message)
    setFiles(result.files)
    setSummary(`${result.boards} ${result.boards === 1 ? 'board' : 'boards'} for ${result.players} ${result.players === 1 ? 'player' : 'players'}, as they would be published now.`)
  }
  const open = async () => {
    if (!files) return
    setBusy('Opening the board with that code…')
    setMessage(undefined)
    setOpened(undefined)
    // The same steps the players' page takes, over the files just built.
    const result = await openSite(code, async (path) => files[path])
    setBusy(undefined)
    if (!result.ok) return setMessage(result.message)
    setOpened(result.board)
  }

  return (
    <>
      <section className="panel">
        <h2>Try a code</h2>
        <p className="muted">
          Builds every team&apos;s board and encrypts it exactly as a Publish would, without sending anything anywhere. Then type a code to open a board the way a
          player&apos;s browser will, and see below exactly what that player gets.
        </p>
        <div className="button-row">
          <button onClick={() => void build()} disabled={busy !== undefined}>
            {files ? 'Build the Boards Again' : 'Build the Boards'}
          </button>
          {summary && <span className="ok">✓ {summary}</span>}
        </div>
        {files && (
          <div className="field-row">
            <label className="field">
              Code
              <input value={code} placeholder="XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void open()} />
            </label>
            <div className="button-row">
              <button onClick={() => void open()} disabled={busy !== undefined || code.trim() === ''}>
                Open Board
              </button>
              {opened && (
                <button className="secondary" onClick={() => setOpened(undefined)}>
                  Close Board
                </button>
              )}
            </div>
          </div>
        )}
        {busy && <Busy>{busy}</Busy>}
        {message && <p className="issues error">✗ {message}</p>}
      </section>
      {opened && <BoardView board={opened} />}
    </>
  )
}

const MARK: Record<StepState, string> = { done: '✓', next: '▶', later: '·', optional: '○', attention: '✗' }
const STATE_WORD: Record<StepState, string> = { done: 'Done', next: 'Next', later: '', optional: 'Optional', attention: 'Needs attention' }

// What a step holds when it is open: its instructions and the panel that does it.
function StepBody({ step, campaign, view, onView, onSetup }: { step: SetupStepView; campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void; onSetup: (s: SetupView) => void }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  const act = async (call: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true)
    setMessage(undefined)
    const result = await call()
    setBusy(false)
    setMessage({ ok: result.ok, text: result.message })
    const fresh = await window.rwbm.playerAccess(campaign.id)
    if (fresh) onView(fresh)
  }
  const said = message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>
  switch (step.id) {
    case 'site': {
      // A repository of its own for each campaign, so two can run side by side.
      const repoName = `${campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'team'}-boards`
      return (
        <>
          <ol>
            <li>
              Make a free account at <strong>github.com</strong> if you have none.
            </li>
            <li>
              Make the site&apos;s repository: open <code style={{ userSelect: 'all' }}>{`https://github.com/new?name=${repoName}&visibility=public`}</code> in your
              browser, tick <strong>Add a README file</strong>, and press <strong>Create repository</strong>. Each campaign has its own.
            </li>
            <li>
              Make a token for it: open <code style={{ userSelect: 'all' }}>https://github.com/settings/personal-access-tokens/new</code>, name it, choose{' '}
              <strong>Only select repositories</strong> and your new repository, give it <strong>Contents: Read and write</strong>, and press{' '}
              <strong>Generate token</strong>. Copy it.
            </li>
            <li>
              Paste the token and the repository (your-name/{repoName}) below, press Check, then Publish. A token you made for another campaign can be edited on
              GitHub to include this repository too.
            </li>
          </ol>
          <Publishing campaign={campaign} view={view} onView={onView} />
        </>
      )
    }
    case 'codes':
      return (
        <>
          <p className="muted">
            Send invites gives each player a code with the board&apos;s address. Players paired with their Discord account (Roster on the main menu → Discord) get
            it in a direct message; for the rest it is shown here once, to hand over.
          </p>
          <Codes campaign={campaign} view={view} onView={onView} />
        </>
      )
    case 'seen':
      return (
        <>
          <ol>
            <li>Give yourself a code: Send invite on your own row in step 2, if you have none.</li>
            <li>Wait about ten minutes after the last Publish (GitHub keeps the old site that long).</li>
            <li>
              On your phone, open {view.url ? <strong>{view.url}</strong> : 'the site'} and sign in with your code. Tick Remember me.
            </li>
          </ol>
          <p className="muted">
            {view.inbox ? 'This ticks itself once a board has been opened and the app has collected the inbox (every five minutes, or Check inbox).' : 'Once you have seen your board, press the button.'}
          </p>
          <div className="button-row">
            <button className={view.inbox ? 'secondary' : ''} disabled={busy} onClick={() => void window.rwbm.confirmSeen(campaign.id).then((r) => 'steps' in r && onSetup(r))}>
              I Saw My Board
            </button>
            {view.inbox && (
              <button className="secondary" disabled={busy} onClick={() => void act(() => window.rwbm.collectInbox(campaign.id))}>
                Check Inbox
              </button>
            )}
          </div>
          {said}
        </>
      )
    case 'inbox':
      return (
        <>
          <PlayerInbox campaign={campaign} view={view} onView={onView} />
          <p className="muted">After setting it up, the boards are published on their own within a few minutes so they carry the inbox&apos;s address.</p>
        </>
      )
    case 'report':
      return (
        <>
          <ol>
            <li>Wait about ten minutes after the inbox was set up, then press Check for a Newer Board on your phone.</li>
            <li>Under the board, fill in Send a spot report (at least what you saw) and send it.</li>
            <li>Press Check inbox here. The report is then in the S-2 Shop, sent by you.</li>
          </ol>
          <div className="button-row">
            <button disabled={busy} onClick={() => void act(() => window.rwbm.collectInbox(campaign.id))}>
              Check Inbox
            </button>
          </div>
          {said}
        </>
      )
    case 'channels':
    case 'commands':
      return (
        <>
          <PlayerDiscord campaign={campaign} view={view} onView={onView} />
          {step.id === 'commands' && (
            <p className="muted">
              One Discord application answers the slash commands for one campaign at a time. For a second campaign running alongside, make another application.
            </p>
          )}
          {step.id === 'commands' && (
            <div className="button-row">
              <button className="secondary" disabled={busy} onClick={() => void window.rwbm.checkConnections(campaign.id).then(() => window.rwbm.playerSetup(campaign.id)).then((r) => r && onSetup(r))}>
                Check It Works
              </button>
            </div>
          )}
        </>
      )
    case 'schedule':
      return <PlayerSchedule campaign={campaign} />
  }
}

// Another campaign's setup, moved here (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 5.2): its site, inbox, Discord
// channels and slash commands. The other campaign stops publishing; players need new codes for this one.
function UseSetup({ campaign, onView, onDone }: { campaign: CampaignSummary; onView: (v: PlayerAccessView) => void; onDone: () => void }) {
  const [sources, setSources] = useState<SetupSource[]>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.rwbm.setupSources(campaign.id).then(setSources)
  }, [campaign.id])
  if (!sources || sources.length === 0) return message ? <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p> : null
  const take = async (source: SetupSource) => {
    if (
      !window.confirm(
        `Move ${source.name}'s team boards to ${campaign.name}?\n\nIts site, ${source.inbox ? 'inbox, ' : ''}${source.channels > 0 ? 'Discord channels, ' : ''}${source.commands ? 'slash commands ' : ''}come here, and ${source.name} stops publishing. Players then need new codes: send invites next.`
      )
    )
      return
    setBusy(true)
    const result = await window.rwbm.takeOverSetup(campaign.id, source.id)
    setBusy(false)
    setMessage({ ok: result.ok, text: result.message })
    if (result.ok) {
      onView(result.view)
      setSources([])
      onDone()
    }
  }
  return (
    <div className="brief-card">
      <h3>Use another campaign&apos;s setup</h3>
      <p className="muted">
        Starting this campaign in place of another? Move that campaign&apos;s team boards here in one step, rather than setting them up again. To run both at once,
        set this one up fresh below instead.
      </p>
      {sources.map((source) => (
        <div key={source.id} className="button-row">
          <button disabled={busy} onClick={() => void take(source)}>
            Use {source.name}&apos;s Setup
          </button>
          <span className="muted">
            {source.repo}
            {source.inbox ? ', inbox' : ''}
            {source.channels > 0 ? `, ${source.channels} Discord ${source.channels === 1 ? 'channel' : 'channels'}` : ''}
            {source.commands ? ', slash commands' : ''}
          </span>
        </div>
      ))}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </div>
  )
}

// The setup wizard (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 3): choose how much the group wants, then numbered
// steps, each ticked only when the app has checked it works. One is open at a time.
function SetupWizard({ campaign, view, onView }: { campaign: CampaignSummary; view: PlayerAccessView; onView: (v: PlayerAccessView) => void }) {
  const [setup, setSetup] = useState<SetupView>()
  const [open, setOpen] = useState<string>()
  const [choosing, setChoosing] = useState(false)
  const load = () => void window.rwbm.playerSetup(campaign.id).then(setSetup)
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, view])
  if (!setup) return null

  const choose = async (level: SetupLevel) => {
    const result = await window.rwbm.setSetupLevel(campaign.id, level)
    if ('steps' in result) setSetup(result)
    setChoosing(false)
  }
  if (!setup.level || choosing) {
    return (
      <section className="panel">
        {!view.repo && <UseSetup campaign={campaign} onView={onView} onDone={load} />}
        <h2>Set up Player Access</h2>
        <p className="muted">How much does your group want? You can change this later; nothing set up is lost by lowering it.</p>
        <div className="columns">
          {SETUP_LEVELS.map((level) => (
            <div key={level} className="brief-card">
              <h3>{LEVELS[level].label}</h3>
              <p>{LEVELS[level].what}</p>
              <p className="muted">
                Needs: {LEVELS[level].accounts}. About {LEVELS[level].minutes} minutes, once.
              </p>
              <button className={setup.level === level ? '' : 'secondary'} onClick={() => void choose(level)}>
                {setup.level === level ? 'Keep ' : 'Choose '}
                {LEVELS[level].label}
              </button>
            </div>
          ))}
        </div>
      </section>
    )
  }

  // The step open: the one asked for, else one needing attention, else the next.
  const current = setup.steps.find((s) => s.id === open) ?? setup.steps.find((s) => s.state === 'attention') ?? setup.steps.find((s) => s.state === 'next')
  return (
    <section className="panel">
      <h2>
        Setup: {LEVELS[setup.level].label}
        {setup.complete ? ' ✓ complete' : ''}
      </h2>
      <p className="muted">
        {setup.complete
          ? 'Everything for this level works. The Team boards card above shows if anything stops working.'
          : 'Each step ticks itself once the app has checked it works.'}{' '}
        <button className="link" onClick={() => setChoosing(true)}>
          Change Level
        </button>
      </p>
      <ol style={{ listStyle: 'none', padding: 0 }}>
        {setup.steps.map((step) => {
          const isOpen = current?.id === step.id && (!setup.complete || open === step.id)
          return (
            <li key={step.id} style={{ borderTop: '1px solid var(--line)', padding: '6px 0' }}>
              <button className="link" onClick={() => setOpen(isOpen ? '' : step.id)} style={{ textAlign: 'left' }}>
                <strong>
                  {MARK[step.state]} {step.n}. {step.title}
                </strong>
                {STATE_WORD[step.state] && <span className={step.state === 'attention' ? 'warning-text' : 'muted'}> · {STATE_WORD[step.state]}</span>}
              </button>
              {step.problem && <p className="warning-text">{step.problem}</p>}
              {isOpen && (
                <div>
                  <p className="muted">
                    {step.why} Done when {step.doneWhen}.
                  </p>
                  <StepBody step={step} campaign={campaign} view={view} onView={onView} onSetup={setSetup} />
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function PlayerAccess({ campaign }: { campaign: CampaignSummary }) {
  const [view, setView] = useState<PlayerAccessView>()

  useEffect(() => {
    void window.rwbm.playerAccess(campaign.id).then(setView)
  }, [campaign.id])

  return (
    <>
      <section className="panel">
        <h1>Player Access</h1>
        <p className="muted">
          Your players read their own team&apos;s board in a web browser: the order, leads or taskings, reports, the Operations Map, the after action report and the
          journal, and nothing of the enemy. Each board is encrypted, and only that team&apos;s codes open it.
        </p>
      </section>
      {view?.handedOver && (
        <section className="panel">
          <p className="warning-text">
            This campaign&apos;s team boards moved to <strong>{view.handedOver.name}</strong> on {boardTime(view.handedOver.at)}. Nothing here publishes or collects
            any more. To give it boards again, set it up fresh under Advanced.
          </p>
        </section>
      )}
      {view ? (
        <>
          <ConnectionsCard campaign={campaign} mode="dev" />
          {!view.handedOver && <SetupWizard campaign={campaign} view={view} onView={setView} />}
          <details className="panel">
            <summary>
              <strong>Advanced: every setting</strong> <span className="muted">(codes one by one, publishing, the inbox, Discord, the hourly run, and a try-out)</span>
            </summary>
            <Codes campaign={campaign} view={view} onView={setView} />
            <Publishing campaign={campaign} view={view} onView={setView} />
            <PlayerInbox campaign={campaign} view={view} onView={setView} />
            <PlayerDiscord campaign={campaign} view={view} onView={setView} />
            <PlayerSchedule campaign={campaign} />
            <TryCode campaign={campaign} />
          </details>
        </>
      ) : (
        <section className="panel">Loading…</section>
      )}
    </>
  )
}
