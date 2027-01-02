import { useState } from 'react'
import { BUTTONS } from '../../shared/guide'
import { dayOf } from '../../shared/mission'
import { DebriefForm } from '../DebriefForm'
import { LateDebriefs, TeamDebriefs } from '../TeamDebriefs'
import { usePatches } from '../TeamPatch'
import { useWorld } from '../WorldRecords'
import { Casualties, EnablerReport, Fallen, ReportPanel, useDebrief, useResults } from './debriefParts'
import { PartyPicker } from './PartyPicker'
import { type Props, Message, usePlay, Working } from './playParts'

// One of the player's three screens (decision B19). The user plays in the missions, so it shows nothing of what the enemy
// has or does; the game master's work runs behind its buttons and its detail lives under Game Master, in Dev mode. What
// it shares with Home's Debrief is in debriefParts.tsx.

// After Action: paste the day's results, then either remain overnight or return to base and debrief. The game
// master does the rest.
export function AfterAction({ campaign, onCampaign, onGo }: Props) {
  const { mission, reload } = usePlay(campaign)
  const patches = usePatches(campaign.id, mission)
  const [world, setWorld] = useWorld(campaign)
  const [reason, setReason] = useState('')
  const { paste, setPaste, said, save, fromLog } = useResults(campaign, reload)
  const debrief = useDebrief({ campaign, mission, world, setWorld, reload, onCampaign, screen: 'after' })
  const { busy, note, draft, setDraft, setAnswers, debriefs, checking, nightForm, callsStrikes, ron, close, abandon } = debrief
  if (!mission || !world) return <div className="panel">Loading…</div>

  const m = mission.mission
  const day = dayOf(m)
  const inPlay = m.status === 'issued' || m.status === 'results'
  const hasResults = mission.results.length > 0
  const { notes, hours, night, answers } = draft

  if (!inPlay) {
    return (
      <>
        <section className="panel">
          <h1>After Action</h1>
          <Working line={busy} />
          <Message note={note} />
          {day > 1 ? (
            <p>
              The team is in the field. Day {day} of the mission is ready: issue it from{' '}
              <button className="link" onClick={() => onGo('dashboard')}>
                Home
              </button>
              , play it, then bring its results in there or here.
            </p>
          ) : (
            <p className="muted">
              No mission is in play. To get the next mission, go to{' '}
              <button className="link" onClick={() => onGo('dashboard')}>
                Home
              </button>
              .
            </p>
          )}
        </section>
        {mission.afterAction && <ReportPanel {...mission.afterAction} patch={mission.afterAction.teamId !== undefined ? patches[mission.afterAction.teamId] : undefined} />}
        <LateDebriefs view={debriefs.view} />
      </>
    )
  }

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>
            1. Results from the game{day > 1 ? `, day ${day}` : ''}
          </h1>
          {hasResults && <span className="ok">✓ Received</span>}
        </div>
        <p className="muted">
          When the session is over, an admin types <code>#rwexport</code> in Arma&apos;s chat. Copy all of the text from the window that opens and paste it here.
          Do this after every session, whether the team comes home or stays out. Pasting again replaces what was pasted before.
        </p>
        <p className="muted">
          Or choose the RPT log of the machine that hosted the mission (a dedicated server writes it in its profiles folder; on your own PC it is in{' '}
          <code>%LOCALAPPDATA%\Arma 3</code>). With RW_2 0.9.20 or later the results are written there as the mission goes, so nobody has to remember{' '}
          <code>#rwexport</code>; the app takes the newest. RW_2 writes a copy 15 seconds after the last result and whenever a player leaves, so if the server is shut
          down at once, wait a little or have an admin type <code>#rwexport</code> first, or the very last results may not be in the log.
        </p>
        {hasResults && <p>Results received {new Date(mission.resultsPastedAt!).toLocaleString()}.</p>}
        <textarea rows={4} className="mono" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the #rwexport text here" />
        <div className="button-row">
          <button onClick={() => void save()} disabled={paste.trim() === ''}>
            {BUTTONS.results}
          </button>
          <button onClick={() => void fromLog()}>{BUTTONS.resultsFromLog}</button>
        </div>
        <Message note={said} />
      </section>

      <EnablerReport campaign={campaign} map={m.map} />

      <section className="panel">
        <h1>2. Who went, and casualties</h1>
        <p className="muted">
          Untick anyone who did not make the session, and tick anyone who stood in. Save it, then say below who was lost or hurt. The game reports nothing
          about your own people; this is recorded whichever way the day ends.
        </p>
        <PartyPicker key={`${m.cycle}-${(m.party ?? []).join(',')}-${(m.support ?? []).join(',')}`} campaign={campaign} mission={mission} world={world} onSaved={reload} onWorld={setWorld} />
        <h2>Casualties</h2>
        <Casualties debrief={debrief} />
        <Fallen debrief={debrief} mission={mission} world={world} />
      </section>

      {mission.debrief && (
        <section className="panel">
          <h1>3. Debrief</h1>
          <p className="muted">
            Fill this in when the team comes home; if it remains overnight, leave it for the last day, except where aircraft landed
            {callsStrikes ? ' and the targets you passed to air' : ''} (asked again under How the day ends). Every question is optional. What you saw becomes spot
            reports on the S-2 Shop, and what you destroyed is remembered: its wreckage is there when anyone passes that way again. The game master reads all of
            it with the results.{mission.results.length > 0 ? ' What the game confirmed of your own tasks is filled in already; change it if it is wrong.' : ''}
          </p>
          <TeamDebriefs debriefs={debriefs} questions={mission.debrief.questions} value={answers} onChange={setAnswers} />
          <DebriefForm form={mission.debrief} value={answers} onChange={setAnswers} />
        </section>
      )}

      <section className="panel">
        <h1>{mission.debrief ? '4' : '3'}. How the day ends</h1>
        <Working line={busy} />
        <Message note={note} />
        <div className="columns">
          <div className="brief-card">
            <strong>The team remains overnight (RON)</strong>
            <p className="muted">
              The mission is not over. No debrief and no after action report: the team is still out. Overnight the enemy acts on what it learned today, and day{' '}
              {day + 1} is made ready with what you finished kept finished, in that day&apos;s forecast weather, at the date and time the team&apos;s own clock has reached.
            </p>
            <label className="field">
              <span>Hours from the start of this day to the start of the next (24 is the same time tomorrow)</span>
              <input type="number" min={1} value={night} onChange={(e) => setDraft({ night: Number(e.target.value) })} />
            </label>
            {nightForm && nightForm.questions.length > 0 && (
              <>
                <p className="muted">
                  Where aircraft landed so far, real and feint. Tonight the enemy acts on the landings it noticed. What you give here is already filled in when you debrief.
                  {callsStrikes && ' Give today’s air strikes too, hit or not: the team is sent back tomorrow to assess the damage. Those are not asked for again.'}
                </p>
                <DebriefForm form={nightForm} value={answers} onChange={setAnswers} />
              </>
            )}
            <div className="button-row">
              <button onClick={() => void ron()} disabled={busy !== undefined || !hasResults || !(night >= 1)}>
                {BUTTONS.ron}
              </button>
              {!hasResults && <span className="warning-text">Paste the day&apos;s results first.</span>}
            </div>
          </div>

          <div className="brief-card">
            <strong>The team returns to base</strong>
            <p className="muted">
              The mission is over. Debrief in your own words; the game master reads it with the results. You then get the after action report for the whole
              mission{day > 1 ? `, all ${day} days` : ''}, and the cycle closes.
            </p>
            <label className="field">
              <span>Anything else, in your own words</span>
              <textarea
                rows={4}
                value={notes}
                onChange={(e) => setDraft({ notes: e.target.value })}
                placeholder="e.g. Inserted at first light, tapped the line, compromised on exfil by a patrol from the north. Left two claymores on the trail."
              />
            </label>
            <label className="field">
              <span>Hours until the next mission</span>
              <input type="number" min={1} value={hours} onChange={(e) => setDraft({ hours: Number(e.target.value) })} />
            </label>
            <div className="button-row">
              <button onClick={() => void close()} disabled={busy !== undefined || checking || !(hours >= 1)}>
                {BUTTONS.close(m.cycle)}
              </button>
              {!hasResults && <span className="warning-text">No results pasted yet: the campaign will learn nothing from this session.</span>}
            </div>
          </div>
        </div>

        <details>
          <summary>Abandon this session instead</summary>
          <p className="muted">For a crash or a session that never happened. Nothing in the campaign changes and the clock does not move.</p>
          <div className="button-row">
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
            <button className="danger" onClick={() => void abandon(reason)}>
              Abandon
            </button>
          </div>
        </details>
      </section>
    </>
  )
}
