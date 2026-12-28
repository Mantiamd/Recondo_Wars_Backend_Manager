import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TeamBoard } from '../shared/board'
import type { LiveMark, MapMark } from '../shared/mapMark'
import { campaignFile, deriveKeys, ENDING_TAB, INDEX_FILE, normalizeCode, OTHER_SIDE_TAB, otherSideFile, SITE_FORMAT, type CampaignFile, type OtherSideFile, type SignInKeys, type SiteEntry, type SiteIndex } from '../shared/boardCrypto'
import { BoardView } from '../renderer/BoardView'
import { EndingPageView } from '../renderer/EndingView'
import { OtherSidePageView } from '../renderer/OtherSideView'
import { DebriefSend, draftKey } from './DebriefSend'
import { SpotReportForm } from './SpotReportForm'
import { sendToInbox } from './send'
import { ErrorBoundary } from '../renderer/ErrorScreen'
import '../renderer/styles.css'

// The players' page (docs/OPEN_BOARDS_PROPOSAL.md section 5), published to GitHub Pages beside the boards. It opens on
// the list of campaigns shown on the site; a campaign opens on its first team's board, with a tab per team. Anyone
// with the address reads everything here. Sign in to write asks for the player's own code, checks it with the inbox,
// and shows the forms that send spot reports, map marks and debriefs.
//
// The address says what is open: #<campaign>, #<campaign>/<team>, and #<campaign>/<team>/order, which opens the board
// at the order (Discord's "Read the Order" link). A finished campaign opens on how it ended, which is also
// #<campaign>/ending; #<campaign>/other-side is the enemy's side, there only while the game master has it released.
//
// This file and everything it imports are published in the clear, so it may import only the board's types, the
// signing, the spot report rules, BoardView and the forms. tests/webBundle.test.ts checks this.

const REMEMBER = 'rwbm-code'

const remembered = (): string => {
  try {
    return localStorage.getItem(REMEMBER) ?? ''
  } catch {
    return ''
  }
}
const remember = (code: string | undefined) => {
  try {
    if (code) localStorage.setItem(REMEMBER, code)
    else localStorage.removeItem(REMEMBER)
  } catch {
    // Private windows may refuse storage; signing in still works.
  }
}

// A published file, never from the browser's cache, so a newer Publish is read at once.
const read = async <T,>(path: string): Promise<T | undefined> => {
  try {
    const response = await fetch(path, { cache: 'no-store' })
    return response.ok ? ((await response.json()) as T) : undefined
  } catch {
    return undefined
  }
}

// How often an open board asks the inbox for new live marks, while the page is in view.
const LIVE_SECONDS = 30

// The live marks for a campaign: those players sent that the Game Master's app has not yet published. 'off' when the
// inbox does not keep them (one set up before live marks); undefined when it could not be read this time.
const readLive = async (inbox: string, campaign: string): Promise<LiveMark[] | 'off' | undefined> => {
  try {
    const response = await fetch(`${inbox}/live?campaign=${encodeURIComponent(campaign)}`, { cache: 'no-store' })
    if (response.status === 404) return 'off'
    if (!response.ok) return undefined
    const data = (await response.json()) as { ok?: boolean; marks?: LiveMark[] }
    return data.ok && Array.isArray(data.marks) ? data.marks : undefined
  } catch {
    return undefined
  }
}

interface Place {
  campaign?: string
  team?: number
  tab?: typeof ENDING_TAB | typeof OTHER_SIDE_TAB
  order: boolean
}

const placeOf = (hash: string): Place => {
  const [campaign, team, order] = hash.replace(/^#/, '').split('/')
  const n = Number(team)
  return { ...(campaign ? { campaign } : {}), ...(team && Number.isInteger(n) ? { team: n } : {}), ...(team === ENDING_TAB || team === OTHER_SIDE_TAB ? { tab: team } : {}), order: order === 'order' }
}

interface Writer {
  keys: SignInKeys
  name: string
  team?: string
  // The name their marks are signed with in each campaign (by its key) where it is not `name`.
  as?: Record<string, string>
}

// Sign in to write: the code, the keys made from it with the site's salt, and the inbox's word that it is known.
function SignIn({ index, writer, onWriter }: { index: SiteIndex; writer: Writer | undefined; onWriter: (w: Writer | undefined) => void }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState(remembered)
  const [keep, setKeep] = useState(remembered() !== '')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const supported = typeof globalThis.crypto?.subtle !== 'undefined'

  const signIn = async (typed: string, quiet = false) => {
    if (!index.inbox) return setMessage('The Game Master has not set up the inbox yet, so nothing can be sent from here.')
    const normal = normalizeCode(typed)
    if (!normal) return setMessage('A code is 12 letters and numbers, like K7QM-4XZP-9TRB.')
    setBusy(true)
    setMessage(undefined)
    try {
      const keys = await deriveKeys(normal, index.salt, index.iterations)
      const response = await fetch(`${index.inbox}/known?lookup=${encodeURIComponent(keys.lookup)}`, { cache: 'no-store' })
      // Not an answer about the code: the inbox itself is in trouble.
      if (!response.ok) throw new Error(`the inbox answered ${response.status}`)
      const known = (await response.json()) as { ok: boolean; name?: string; team?: string; as?: Record<string, string> }
      if (!known.ok || !known.name) {
        if (!quiet) setMessage('That code is not known. Check it, or ask the Game Master for a new one.')
        return
      }
      remember(keep ? typed : undefined)
      onWriter({ keys, name: known.name, ...(known.team ? { team: known.team } : {}), ...(known.as && typeof known.as === 'object' ? { as: known.as } : {}) })
      setOpen(false)
    } catch {
      if (!quiet) setMessage('The inbox could not be reached. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (supported && remembered() !== '' && index.inbox) void signIn(remembered(), true)
    // Only on first load, with a remembered code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!index.inbox || !supported) return null
  if (writer) {
    return (
      <div className="button-row">
        <span className="muted">
          Signed in to write as <strong>{writer.name}</strong>
          {writer.team ? ` (${writer.team})` : ''}.
        </span>
        <button
          className="secondary"
          onClick={() => {
            remember(undefined)
            setCode('')
            onWriter(undefined)
          }}
        >
          Sign Out
        </button>
      </div>
    )
  }
  if (!open) {
    return (
      <div className="button-row">
        <button className="secondary" onClick={() => setOpen(true)}>
          Sign in to Write
        </button>
        <span className="muted">Your code is needed only to send a spot report, a debrief or a mark on the map.</span>
      </div>
    )
  }
  return (
    <section className="panel">
      <label className="field">
        Your code
        <input value={code} autoComplete="off" placeholder="XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !busy && void signIn(code)} />
      </label>
      <label>
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Remember me on this device
      </label>
      <div className="button-row">
        <button onClick={() => void signIn(code)} disabled={busy || code.trim() === ''}>
          {busy ? 'Checking…' : 'Sign In'}
        </button>
        <button className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {message && <p className="issues error">✗ {message}</p>}
    </section>
  )
}

function CampaignRows({ campaigns }: { campaigns: SiteEntry[] }) {
  return (
    <ul>
      {campaigns.map((c) => (
        <li key={c.key} style={{ margin: '0.5em 0' }}>
          <a href={`#${c.key}`}>
            <strong>{c.name}</strong>
          </a>{' '}
          <span className="muted">
            {c.finished ? 'Finished · ' : ''}
            {c.single ? 'single mission · ' : ''}
            {c.profile} · {c.maps.join(', ')} · {c.finished ? `ended ${c.finished}` : c.gameTimeText}
          </span>
        </li>
      ))}
    </ul>
  )
}

function CampaignList({ index }: { index: SiteIndex }) {
  const running = index.campaigns.filter((c) => !c.finished)
  const finished = index.campaigns.filter((c) => c.finished)
  return (
    <section className="panel">
      <h1>Team Boards</h1>
      {index.campaigns.length === 0 ? (
        <p className="muted">No campaign is on the site yet.</p>
      ) : (
        <>
          {running.length > 0 && <CampaignRows campaigns={running} />}
          {finished.length > 0 && (
            <>
              <h2>Finished campaigns</h2>
              <CampaignRows campaigns={finished} />
            </>
          )}
        </>
      )}
      <p className="muted">Published {new Date(index.publishedAt).toLocaleString()}.</p>
    </section>
  )
}

// What a finished campaign's two pages are called, on their tabs and as their headings.
const endingName = (entry: SiteEntry): string => entry.tabs?.ended ?? 'How It Ended'
const otherSideName = (entry: SiteEntry): string => entry.tabs?.otherSide ?? 'The Other Side'

// The enemy's side of a finished campaign. Its file is read only when the tab is opened, and again with each newer site: a
// page the game master has taken back is gone from the next one.
function OtherSideTab({ entry, version }: { entry: SiteEntry; version: number }) {
  const [file, setFile] = useState<OtherSideFile | null>()
  useEffect(() => {
    let current = true
    void read<OtherSideFile>(otherSideFile(entry.key)).then((f) => current && setFile(f && f.format === SITE_FORMAT ? f : null))
    return () => {
      current = false
    }
  }, [entry.key, version])
  if (file === undefined) return <section className="panel">Loading the other side…</section>
  if (file === null) return <section className="panel">The other side of {entry.name} could not be read. Press Check for Newer Boards in a moment.</section>
  return <OtherSidePageView name={entry.name} title={otherSideName(entry)} page={file.page} several={file.maps.length > 1} label={(map) => file.maps.find((m) => m.worldName.toLowerCase() === map.toLowerCase())?.label ?? map} />
}

function Page() {
  const [index, setIndex] = useState<SiteIndex | null>()
  const [file, setFile] = useState<CampaignFile | null>()
  const [place, setPlace] = useState<Place>(() => placeOf(window.location.hash))
  const [writer, setWriter] = useState<Writer>()

  const load = async () => {
    const got = await read<SiteIndex>(INDEX_FILE)
    setIndex(got && got.format === SITE_FORMAT ? got : null)
  }
  useEffect(() => {
    void load()
    const follow = () => setPlace(placeOf(window.location.hash))
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  // A newer site for the same campaign replaces the file without clearing it first, so the board stays up (and the
  // map keeps what a player has drawn but not sent).
  const [fileOf, setFileOf] = useState<string>()
  useEffect(() => {
    if (place.campaign !== fileOf) setFile(undefined)
    setFileOf(place.campaign)
    if (place.campaign) {
      const campaign = place.campaign
      void read<CampaignFile>(campaignFile(campaign)).then((f) => {
        if (f && f.format === SITE_FORMAT) setFile(f)
        else if (campaign !== fileOf) setFile(null)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.campaign, index?.version])

  const entry = index?.campaigns.find((c) => c.key === place.campaign)
  // A finished campaign opens on how it ended; an address that names a team still opens its board.
  const tab: Place['tab'] = file?.ending && place.team === undefined ? (place.tab === OTHER_SIDE_TAB && entry?.otherSide ? OTHER_SIDE_TAB : ENDING_TAB) : undefined
  const board: TeamBoard | undefined = file && !tab ? (file.boards.find((b) => b.team.id === place.team) ?? file.boards[0]) : undefined
  const onBoard = board ? `${board.site ?? ''} ${board.team.id}` : ''

  // The live marks: read when a board opens, every LIVE_SECONDS while the page is in view, when it comes back into
  // view, and just after this player sends one.
  // A read that fails keeps the marks last read; only an inbox without live marks turns them off. A mark settled in a
  // newer site than this page holds means a Publish has gone out: the site is read again (GitHub may take ten minutes
  // to hand it over, so this repeats on each read until it does).
  const [live, setLive] = useState<LiveMark[]>()
  // The timer's reads outlive a render: they ask the board's version here, as it stands now.
  const boardVersion = useRef<number | undefined>(undefined)
  boardVersion.current = board?.version
  const liveFrom = board?.inbox && board.site ? { inbox: board.inbox, campaign: board.site } : undefined
  const refreshLive = async () => {
    if (!liveFrom) return
    const got = await readLive(liveFrom.inbox, liveFrom.campaign)
    if (got === 'off') return setLive(undefined)
    if (got === undefined) return
    setLive(got)
    const version = boardVersion.current
    if (version !== undefined && got.some((m) => m.settled !== undefined && m.settled > version)) void load()
  }
  useEffect(() => {
    setLive(undefined)
    if (!liveFrom) return
    void refreshLive()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshLive()
    }, LIVE_SECONDS * 1000)
    const back = () => {
      if (document.visibilityState === 'visible') void refreshLive()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveFrom?.inbox, liveFrom?.campaign])

  // Once per browser session after signing in to write: tells the Game Master's app a code worked (the setup wizard's
  // "see it work"). It carries nothing but the signature.
  useEffect(() => {
    if (!writer || !board?.inbox) return
    let told = false
    try {
      told = sessionStorage.getItem('rwbm-opened') !== null
      sessionStorage.setItem('rwbm-opened', '1')
    } catch {
      // No storage: tell it anyway.
    }
    if (!told) void sendToInbox(board, writer.keys, 'opened', {}).catch(() => undefined)
  }, [writer, board])

  // #…/order opens the board at the order once it is drawn.
  useEffect(() => {
    if (board && place.order) requestAnimationFrame(() => document.getElementById('order')?.scrollIntoView({ block: 'start' }))
  }, [board, place.order])

  if (index === undefined) return <main style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>Loading…</main>
  if (index === null) {
    return (
      <main style={{ maxWidth: 520, margin: '10vh auto', padding: 16 }}>
        <section className="panel">
          <h1>Team Boards</h1>
          <p>Nothing has been published here yet, or it was published by a newer version of the app. Reload the page in a few minutes.</p>
        </section>
      </main>
    )
  }
  // Nothing is sent to a campaign that has ended: the app would not take it in.
  const writing = board?.ended ? undefined : writer
  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>
      <div className="button-row">
        {place.campaign && <a href="#">◀ All campaigns</a>}
        <button className="secondary" onClick={() => void load()}>
          Check for Newer Boards
        </button>
      </div>
      <SignIn index={index} writer={writer} onWriter={setWriter} />
      {!place.campaign && <CampaignList index={index} />}
      {place.campaign && !entry && <section className="panel">That campaign is not on the site. <a href="#">See the campaigns</a>.</section>}
      {entry && file === undefined && <section className="panel">Loading {entry.name}…</section>}
      {entry && file === null && <section className="panel">{entry.name} could not be read. Press Check for Newer Boards in a moment.</section>}
      {entry && file && (file.ending || file.boards.length > 1) && (
        <nav className="tab-row" aria-label={entry.name}>
          {file.ending && (
            <a href={`#${entry.key}/${ENDING_TAB}`} className={tab === ENDING_TAB ? 'button' : 'button secondary'} aria-current={tab === ENDING_TAB ? 'page' : undefined}>
              {endingName(entry)}
            </a>
          )}
          {file.ending && entry.otherSide && (
            <a href={`#${entry.key}/${OTHER_SIDE_TAB}`} className={tab === OTHER_SIDE_TAB ? 'button' : 'button secondary'} aria-current={tab === OTHER_SIDE_TAB ? 'page' : undefined}>
              {otherSideName(entry)}
            </a>
          )}
          {file.boards.map((b) => (
            <a key={b.team.id} href={`#${entry.key}/${b.team.id}`} className={b.team.id === board?.team.id ? 'button' : 'button secondary'} aria-current={b.team.id === board?.team.id ? 'page' : undefined}>
              {b.team.name}
            </a>
          ))}
        </nav>
      )}
      {entry && file?.ending && place.tab === OTHER_SIDE_TAB && !entry.otherSide && <section className="panel">The other side of this campaign is not on the site.</section>}
      {entry && file?.ending && tab === ENDING_TAB && <EndingPageView name={entry.name} title={endingName(entry)} page={file.ending} pages={file.boards[0]?.personnel ?? []} />}
      {entry && tab === OTHER_SIDE_TAB && <OtherSideTab key={entry.key} entry={entry} version={index.version} />}
      {entry && file && board && (
        <>
          {board.ended && (
            <section className="panel">
              <p>This campaign has ended. It stays here to read; nothing more can be sent to it.</p>
            </section>
          )}
          {/* Each team's tab is a page of its own (the keys): nothing written for one team may show, or be sent, for another. */}
          <BoardView
            key={`board ${onBoard}`}
            board={board}
            {...(live ? { live } : {})}
            {...(writer ? { me: (board.site && writer.as?.[board.site]) || writer.name } : {})}
            {...(writing && board.inbox
              ? {
                  onMark: async (mark: MapMark) => {
                    try {
                      await sendToInbox(board, writing.keys, 'map', mark)
                      void refreshLive()
                      return { ok: true, message: live ? 'Sent. It is on the map for everyone now.' : 'Sent. It shows on the map once the Game Master’s app has taken it in and published.' }
                    } catch (error) {
                      return { ok: false, message: `Not sent: ${error instanceof Error ? error.message : String(error)}. Try again in a moment.` }
                    }
                  }
                }
              : {})}
          />
          {writing && <SpotReportForm key={`spot ${onBoard}`} board={board} keys={writing.keys} />}
          {writing && <DebriefSend key={draftKey(board)} board={board} keys={writing.keys} />}
        </>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary what="This page" safe="Everything already sent is safe. What was written and not sent may have to be written again." onAgain={() => window.location.reload()}>
      <Page />
    </ErrorBoundary>
  </StrictMode>
)
