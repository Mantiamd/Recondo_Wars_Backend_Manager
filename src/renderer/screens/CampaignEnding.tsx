import { useState } from 'react'
import type { MissionResult } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { PLAN_LIMITS } from '../../shared/campaignPlan'
import { END_REASON_TEXT, ENEMY_SIDE_READ_TEXT, SIGN_TEXT, type EndingView, type ReopenChoice } from '../../shared/ending'
import { BUTTONS } from '../../shared/guide'
import { formatGameTime } from '../../shared/mission'
import { getProfile } from '../../shared/profiles'
import { campaignChanged } from '../campaignChanged'
import { Busy } from '../Hourglass'

// Ending a campaign, playing on and reopening it (docs/CAMPAIGN_ENDING_PROPOSAL.md sections 4 and 8): the game master's,
// in Dev mode. On Campaign Setup always, and on the Dashboard once something says the campaign could end. It says nothing
// of the enemy: both screens are the players' too.

type Note = { ok: boolean; text: string }

export function CampaignEnding({ campaign, ending, onChanged, onGo }: { campaign: CampaignSummary; ending: EndingView; onChanged?: () => Promise<void>; onGo: (screen: string) => void }) {
  // What the menu calls the two pages of this campaign once it has ended.
  const { summaries } = getProfile(campaign.profileId)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  // The inbox could not be read: ending without it is offered.
  const [inbox, setInbox] = useState(false)
  const [note, setNote] = useState<Note>()
  const [writing, setWriting] = useState(false)
  const [moving, setMoving] = useState(false)

  const act = async (call: () => Promise<MissionResult & { inbox?: true }>, done: string): Promise<boolean> => {
    let ok = false
    setBusy(true)
    setNote(undefined)
    try {
      const result = await call()
      setNote(result.ok ? { ok: true, text: done } : { ok: false, text: result.message })
      setInbox(!result.ok && result.inbox === true)
      if (result.ok) setAsking(false)
      ok = result.ok
    } finally {
      setBusy(false)
    }
    await onChanged?.()
    campaignChanged()
    return ok
  }

  // Once it has ended, the final chapter is written. The end stands whatever becomes of that.
  const end = async (withoutInbox?: true) => {
    if (!(await act(() => (withoutInbox ? window.rwbm.endCampaign(campaign.id, true) : window.rwbm.endCampaign(campaign.id)), 'The campaign has ended.'))) return
    setWriting(true)
    try {
      const written = await window.rwbm.writeEnding(campaign.id)
      setNote(written.ok ? { ok: true, text: `The campaign has ended. ${written.message}` } : { ok: false, text: `The campaign has ended. ${written.message} You can have the final chapter written, or write it yourself, on the ${summaries.ended} screen.` })
    } finally {
      setWriting(false)
    }
    campaignChanged()
  }
  // Reopened with the enemy to move first: its turn is run at once. The campaign stays open whatever becomes of it, and the
  // turn is then due before the next mission is planned.
  const reopen = async (choice: ReopenChoice) => {
    if (!(await act(() => window.rwbm.reopenCampaign(campaign.id, choice), 'The campaign is open again.')) || !choice.enemyFirst) return
    setMoving(true)
    try {
      const moved = await window.rwbm.aiAdvanceWorld(campaign.id)
      const settled = moved.ok ? await window.rwbm.aiSettle(campaign.id) : moved
      setNote(settled.ok ? { ok: true, text: 'The campaign is open again, and the enemy has had its move. See Approvals for what changed and what waits for you.' } : { ok: false, text: `The campaign is open again, but the enemy has not moved yet: ${settled.message} It moves before the next mission is planned, or when you press Run the Enemy\u2019s Turn on Approvals.` })
    } finally {
      setMoving(false)
    }
    campaignChanged()
  }
  const said = note && <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.text}</p>

  if (ending.ended)
    return (
      <section className="panel">
        <h1>The campaign has ended</h1>
        <p>
          It ended on {formatGameTime(campaign.gameTime)}. {END_REASON_TEXT[ending.ended.why]}
        </p>
        <p className="muted">
          Everything in it can still be read, journal entries can be edited and a past result corrected. Nothing else changes, and nothing more is taken in from the site. Reopen it at any time: the enemy, the clock and the teams go on from where they stood, how it came out is worked out afresh at the next end, and the final chapter stays in the journal.{ending.released ? ' The enemy’s side is locked again at once, and leaves your players’ web site with the next Publish if it is there.' : ''}
        </p>
        <div className="button-row">
          <button className="secondary" onClick={() => onGo('ending')}>
            {BUTTONS.readEnding(summaries.ended)}
          </button>
          <button className="secondary" onClick={() => onGo('otherside')}>
            {summaries.otherSide}
          </button>
        </div>
        <p className="muted">{ending.released ? `The enemy’s side is released. The ${summaries.otherSide} screen says where your players can read it.` : `The enemy’s side is locked. You can prepare it for your players, read it and release it on the ${summaries.otherSide} screen.`}</p>
        <Reopen key={JSON.stringify([ending.reopen ?? {}, ending.enemySideRead ?? false])} reopen={ending.reopen} read={ending.enemySideRead === true} busy={busy || writing} onReopen={(choice) => void reopen(choice)} />
        {writing && (
          <p>
            <Busy>The final chapter is being written, which can take a minute…</Busy>
          </p>
        )}
        {said}
      </section>
    )

  return (
    <section className="panel">
      {moving && (
        <p>
          <Busy>The campaign is open again, and the enemy is moving. This can take a few minutes…</Busy>
        </p>
      )}
      <h1>{ending.signs.length > 0 ? 'The campaign could end here' : 'End the campaign'}</h1>
      {ending.signs.map((s) => (
        <p key={s.mark}>
          <strong>{SIGN_TEXT[s.why]}</strong>
        </p>
      ))}
      <p className="muted">
        Ending it stops the campaign as it stands: no more missions, enemy moves, leads or reports, and nothing more is taken in from the site. It can still be read, and you can reopen it at any time.
      </p>
      {ending.blocked && <p className="warning-text">{ending.blocked}</p>}
      {asking ? (
        <>
          <p>What players have sent from the site is taken in first, and a snapshot of the campaign is kept. If the AI is switched on, it then writes the final chapter of the journal and your own account of the end, billed to your API key. End it now?</p>
          <div className="button-row">
            <button onClick={() => void end()} disabled={busy || ending.blocked !== undefined}>
              {busy ? 'Ending…' : 'Yes, End It'}
            </button>
            {inbox && (
              <button className="secondary" onClick={() => void end(true)} disabled={busy}>
                End Without the Inbox
              </button>
            )}
            <button
              className="secondary"
              onClick={() => {
                setAsking(false)
                setInbox(false)
                setNote(undefined)
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="button-row">
          <button
            className={ending.signs.length > 0 ? undefined : 'secondary'}
            onClick={() => {
              setNote(undefined)
              setAsking(true)
            }}
            disabled={busy || ending.blocked !== undefined}
          >
            {BUTTONS.endCampaign}
          </button>
          {ending.signs.length > 0 && (
            <button className="secondary" onClick={() => void act(() => window.rwbm.playOn(campaign.id), 'The campaign goes on.')} disabled={busy} title="Hides this until something else says the campaign could end.">
              {BUTTONS.playOn}
            </button>
          )}
          {ending.signs.some((s) => s.why === 'objective') && (
            <button className="secondary" onClick={() => onGo('plan')} disabled={busy}>
              Set a New Objective
            </button>
          )}
        </div>
      )}
      {!asking && ending.signs.some((s) => s.why !== 'objective') && (
        <p className="muted">Playing on past an end date or the plan&apos;s last session gives no new missions until you change the date on Campaign Setup, or the length on Campaign Plan.</p>
      )}
      {said}
    </section>
  )
}

// What reopening needs: a new end date or length where the old one is used up, or it would be over again at once; and, once
// the players may have read the enemy's side, whether the enemy moves first.
function Reopen({ reopen, read, busy, onReopen }: { reopen: EndingView['reopen']; read: boolean; busy: boolean; onReopen: (choice: ReopenChoice) => void }) {
  const [date, setDate] = useState('')
  const [noDate, setNoDate] = useState(false)
  const [sessions, setSessions] = useState('')
  const [noLength, setNoLength] = useState(false)
  const [first, setFirst] = useState<boolean>()
  const played = reopen?.played
  const longer = Number(sessions)
  const dateGiven = reopen?.after === undefined || noDate || date >= reopen.after
  const lengthGiven = played === undefined || noLength || (Number.isInteger(longer) && longer > played && longer <= PLAN_LIMITS.sessions)
  return (
    <>
      {reopen?.after !== undefined && (
        <div className="field-row">
          <label>
            New end date <input type="date" value={date} min={reopen.after} onChange={(e) => setDate(e.target.value)} disabled={noDate} />
          </label>
          <label>
            <input type="checkbox" checked={noDate} onChange={(e) => setNoDate(e.target.checked)} /> No end date
          </label>
        </div>
      )}
      {played !== undefined && (
        <div className="field-row">
          <label>
            New length in sessions ({played} played) <input type="number" value={sessions} min={played + 1} max={PLAN_LIMITS.sessions} onChange={(e) => setSessions(e.target.value)} disabled={noLength} />
          </label>
          <label>
            <input type="checkbox" checked={noLength} onChange={(e) => setNoLength(e.target.checked)} /> No set length
          </label>
        </div>
      )}
      {read && (
        <fieldset>
          <legend>{ENEMY_SIDE_READ_TEXT}</legend>
          <p>
            <label>
              <input type="radio" name="enemy-first" checked={first === false} onChange={() => setFirst(false)} /> Go on as it is: the enemy stays where it was.
            </label>
          </p>
          <p>
            <label>
              <input type="radio" name="enemy-first" checked={first === true} onChange={() => setFirst(true)} /> Let the enemy move first: in one world turn, billed to your API key, the AI moves what could have moved. Villages, bases, routes and tunnel complexes stay.
            </label>
          </p>
        </fieldset>
      )}
      <div className="button-row">
        <button
          onClick={() => onReopen({ ...(read ? { enemyFirst: first === true } : {}), ...(reopen?.after !== undefined ? { endDate: noDate ? '' : date } : {}), ...(played !== undefined ? { sessions: noLength ? null : longer } : {}) })}
          disabled={busy || !dateGiven || !lengthGiven || (read && first === undefined)}
        >
          {BUTTONS.reopen}
        </button>
        {!dateGiven && <span className="muted">Give a new end date, or none.</span>}
        {!lengthGiven && <span className="muted">Give a new length, or none.</span>}
        {read && first === undefined && <span className="muted">Choose what the enemy does.</span>}
      </div>
    </>
  )
}
