import { useEffect, useState, type ReactNode } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { wordsOf, type OtherSideView, type SitePlace, type Words } from '../../shared/otherSide'
import { getProfile } from '../../shared/profiles'
import { campaignChanged } from '../campaignChanged'
import { Busy } from '../Hourglass'
import type { Mode } from '../navigation'
import { OtherSidePageView, type FramedPart } from '../OtherSideView'
import { useUnsaved } from '../unsaved'

// The Other Side (docs/CAMPAIGN_ENDING_PROPOSAL.md section 7): what the enemy really had, beside what the players believed.
// The players read the copy the game master released, and the main process gives them nothing else. In Dev mode the game
// master prepares the page here, reads it, changes its words, leaves parts out, releases it and takes it back. The page itself
// is drawn by OtherSideView.tsx, as it is on the players' web site.

type Said = { ok: boolean; message: string }

export function OtherSideScreen({ campaign, mode }: { campaign: CampaignSummary; mode: Mode }) {
  // null: the campaign is running.
  const [view, setView] = useState<OtherSideView | null>()
  const load = async () => setView((await window.rwbm.otherSide(campaign.id)) ?? null)
  useEffect(() => {
    let current = true
    setView(undefined)
    void window.rwbm.otherSide(campaign.id).then((v) => current && setView(v ?? null))
    return () => {
      current = false
    }
  }, [campaign.id, mode])

  if (view === undefined) return <section className="panel">Loading…</section>
  if (view === null)
    return (
      <section className="panel">
        <h1>The Other Side</h1>
        <p className="muted">The campaign is still running. What the enemy had, and what it thought, can be shown once it has ended.</p>
      </section>
    )
  if (mode === 'dev' && view.gm) return <Workroom campaign={campaign} view={view} onChanged={load} />
  if (!view.released)
    return (
      <section className="panel">
        <h1>The Other Side</h1>
        <p className="muted">The game master has not released the enemy&apos;s side of this campaign.</p>
      </section>
    )
  return <OtherSidePageView name={campaign.name} title={getProfile(campaign.profileId).summaries.otherSide} page={view.released.page} several={campaign.maps.length > 1} label={mapLabel} />
}

// What a release does about the players' web site.
const SITE_WORDS: Record<SitePlace, string> = {
  shown: 'It also goes on your players’ web site with the next Publish, because this campaign is shown there. The site is open to anyone who has its address, not only your players.',
  hidden: 'This campaign is not shown on your players’ web site, so it does not go there now. If you ever turn on Show on the site, it goes there too, and the site is open to anyone who has its address.',
  none: 'You have no web site for your players yet. If you set one up and show this campaign on it, this goes there too, and the site is open to anyone who has its address.'
}

// --- The game master's: preparing, reading, changing, releasing -----------------------------------------------------------

function Workroom({ campaign, view, onChanged }: { campaign: CampaignSummary; view: OtherSideView; onChanged: () => Promise<void> }) {
  const [asPlayers, setAsPlayers] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [note, setNote] = useState<Said>()
  const draft = view.gm?.draft
  const words = draft ? wordsOf(draft.page) : []

  const act = async (what: string, call: () => Promise<Said>, quiet = false) => {
    setBusy(what)
    setNote(undefined)
    try {
      const result = await call()
      if (!quiet || !result.ok) setNote(result)
      return result.ok
    } finally {
      setBusy(undefined)
      await onChanged()
      campaignChanged()
    }
  }
  const takeBack = view.released && (
    <button className="secondary" onClick={() => void act('Taking it back…', () => window.rwbm.takeBackOtherSide(campaign.id))} disabled={busy !== undefined}>
      Take It Back
    </button>
  )
  const prepare = () => act('The page is being prepared. With the AI switched on it writes an account of each mission, which can take a few minutes…', () => window.rwbm.prepareOtherSide(campaign.id))
  const title = (cycle: number) => draft?.page.missions.find((m) => m.cycle === cycle)?.title ?? `Mission, cycle ${cycle}`
  // An order's title can be a whole line; enough of it to know the mission by.
  const short = (words: string) => (words.length > 60 ? `${words.slice(0, 60).trimEnd()}…` : words)
  const names = (cycles: number[]) => cycles.map((c) => `“${short(title(c))}”`).join(', ')

  return (
    <>
      <section className="panel">
        <h1>The Other Side</h1>
        <p>
          What the enemy really had on each mission, beside what your players believed, and how the campaign looked from the other side.{' '}
          {view.released ? (
            <strong>
              Released {new Date(view.released.at).toLocaleString()}: your players can read it in Player mode{view.gm?.site === 'shown' && !view.gm.appOnly ? ', and anyone can read it on your players’ web site once that is published' : ''}.
            </strong>
          ) : (
            <strong>Locked: only you can read it.</strong>
          )}
        </p>
        {!draft && (
          <>
            {view.gm?.outOfDate && <p className="warning-text">The page you prepared belongs to an earlier end of this campaign. Prepare it again: the accounts, your changes and what you left out are kept wherever they still fit.</p>}
            <p className="muted">Preparing it builds the page from the campaign&apos;s record. If the AI is switched on, it then writes a short account of each mission from both sides, billed to your API key. Nobody but you sees any of it until you release it.</p>
            <div className="button-row">
              <button onClick={() => void prepare()} disabled={busy !== undefined}>
                Prepare the Enemy&apos;s Side
              </button>
              {takeBack}
            </div>
          </>
        )}
        {draft && (
          <>
            <p className="muted">
              Prepared {new Date(draft.preparedAt).toLocaleString()}. Read all of it: your players get exactly this, as it stands when you release it. You can change any of the words, and leave out a mission or a part of one. Steam and Discord accounts, notes on people, debrief answers meant for you, and your own guidance and orders are never on it.
            </p>
            {draft.noAccount.length > 0 && <p className="warning-text">No account is written for {names(draft.noAccount)}.</p>}
            {draft.inDoubt.length > 0 && <p className="warning-text">The record has changed since you wrote the account of {names(draft.inDoubt)}. Check that it still holds.</p>}
            {view.gm?.appOnly && <p className="warning-text">You released this before a release covered your players&apos; web site, so it can be read in this app only. Release it again if you want it on the site too.</p>}
            {view.released && !draft.isReleased && !view.gm?.appOnly && <p className="warning-text">Your players still have the page as it was when you released it. Release it again to give them this one.</p>}
            {asking ? (
              <>
                <p>
                  <strong>Release the enemy&apos;s side?</strong> Anyone who opens this campaign in Player mode in this app will be able to read it, exact places and all.
                </p>
                <p>{SITE_WORDS[view.gm?.site ?? 'none']}</p>
                <p>You can take it back at any time, but what has been read or copied cannot be taken back.</p>
                <div className="button-row">
                  <button onClick={() => void act('Releasing…', () => window.rwbm.releaseOtherSide(campaign.id, draft.preparedAt)).then(() => setAsking(false))} disabled={busy !== undefined}>
                    Yes, Release It
                  </button>
                  <button className="secondary" onClick={() => setAsking(false)} disabled={busy !== undefined}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <div className="button-row">
                {!draft.isReleased && (
                  <button onClick={() => setAsking(true)} disabled={busy !== undefined}>
                    {view.released ? 'Release It Again' : 'Release the Enemy’s Side'}
                  </button>
                )}
                <button className="secondary" onClick={() => setAsPlayers(!asPlayers)}>
                  {asPlayers ? 'Go On Working on It' : 'See It as Your Players Will'}
                </button>
                <button className="secondary" onClick={() => void prepare()} disabled={busy !== undefined} title="Builds the page again from the record as it now stands. Accounts, your changes and what you left out are kept wherever they still fit.">
                  Prepare It Again
                </button>
                {takeBack}
              </div>
            )}
          </>
        )}
        {busy && (
          <p>
            <Busy>{busy}</Busy>
          </p>
        )}
        {note && <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.message}</p>}
      </section>
      {draft && (
        <OtherSidePageView
          key={asPlayers ? 'players' : 'work'}
          name={campaign.name}
          title={getProfile(campaign.profileId).summaries.otherSide}
          page={asPlayers ? draft.asReleased : draft.page}
          several={campaign.maps.length > 1}
          label={mapLabel}
          {...(asPlayers ? {} : { left: draft.left, frame: (part) => <Part key={part.name} campaignId={campaign.id} work={{ left: draft.left, busy: busy !== undefined, act }} words={words} {...part} /> })}
        />
      )}
    </>
  )
}

interface Work {
  left: string[]
  busy: boolean
  act: (what: string, call: () => Promise<Said>, quiet?: boolean) => Promise<boolean>
}

// One part under its heading, as the game master works on it: its words may be changed, and it may be left out or put back.
function Part({ campaignId, name, heading, work, words, account, children }: FramedPart & { campaignId: string; work: Work; words: Words[]; children: ReactNode }) {
  const [editing, setEditing] = useState<Record<string, string>>()
  const mine = words.filter((w) => w.part === name)
  const changed = editing ? Object.fromEntries(Object.entries(editing).filter(([key, text]) => text !== mine.find((w) => w.key === key)?.text)) : {}
  useUnsaved(`the words of “${heading}”`, Object.keys(changed).length > 0)
  const out = work.left.includes(name)
  const save = async () => {
    if (await work.act('Saving…', () => window.rwbm.editOtherSide(campaignId, changed), true)) setEditing(undefined)
  }
  return (
    <section className={out ? 'other-side-part left-out' : 'other-side-part'}>
      <h2>{heading}</h2>
      {out ? (
        <p className="muted">Left out: your players will not see this part, or that there is one.</p>
      ) : editing ? (
        <>
          {mine.map((w) => (
            <label className="field" key={w.key}>
              <span>{w.label}</span>
              {w.long ? (
                <textarea rows={Math.min(16, Math.max(2, Math.ceil((editing[w.key] ?? w.text).length / 100)))} maxLength={w.max} value={editing[w.key] ?? w.text} onChange={(e) => setEditing({ ...editing, [w.key]: e.target.value })} />
              ) : (
                <input maxLength={w.max} value={editing[w.key] ?? w.text} onChange={(e) => setEditing({ ...editing, [w.key]: e.target.value })} />
              )}
            </label>
          ))}
          <div className="button-row">
            <button onClick={() => void save()} disabled={work.busy || Object.keys(changed).length === 0}>
              Save the Words
            </button>
            <button className="secondary" onClick={() => setEditing(undefined)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        children
      )}
      {!editing && (
        <div className="button-row">
          {!out && mine.length > 0 && (
            <button className="secondary" onClick={() => setEditing({})} disabled={work.busy} aria-label={`Change the words: ${heading}`}>
              Change the Words
            </button>
          )}
          {!out && account && (
            <button className="secondary" disabled={work.busy} title="Billed to your API key." onClick={() => void work.act('The account is being written, which can take a minute…', () => window.rwbm.writeOtherSideAccount(campaignId, account.cycle))}>
              {account.written ? 'Have It Written Again' : 'Have It Written'}
            </button>
          )}
          <button className="secondary" onClick={() => void work.act('Saving…', () => window.rwbm.leaveOutOfOtherSide(campaignId, name, !out), true)} disabled={work.busy} aria-label={`${out ? 'Put it back' : 'Leave this out'}: ${heading}`}>
            {out ? 'Put It Back' : 'Leave This Out'}
          </button>
        </div>
      )}
    </section>
  )
}
