import { useState } from 'react'
import { type AfterActionReport, isEmptyReport } from '../../shared/afterAction'
import { CREDIBILITY, LIMITS, RELIABILITY, type Credibility, type Reliability } from '../../shared/briefing'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { getGuidance } from '../../shared/guidance'
import { dayOf, firstCycleOf, partyOf, supportOf } from '../../shared/mission'
import { getProfile } from '../../shared/profiles'
import { closeCycle, remainOvernight, type RunResult } from '../../shared/runThrough'
import { nameOf, WORLD } from '../../shared/world'
import { campaignChanged } from '../Guide'
import { LANDING_QUESTIONS } from '../../shared/habits'
import { STRIKE_QUESTION } from '../../shared/strikes'
import { DebriefForm } from '../DebriefForm'
import { TeamPatch, usePatches } from '../TeamPatch'
import { LateDebriefs, TeamDebriefs, useTeamDebriefs } from '../TeamDebriefs'
import type { DebriefAnswers } from '../../shared/debrief'
import { useWorld } from '../WorldRecords'
import { useRun, type Note } from '../runs'
import { useAfterActionDraft } from '../afterActionDraft'
import { useUnsaved } from '../unsaved'
import { type Props, Message, usePlay, Working } from './playParts'
import { PartyPicker } from './PartyPicker'

// One of the player's three screens (decision B19). The user plays in the missions, so it shows nothing of what the enemy
// has or does; the game master's work runs behind its buttons and its detail lives under Game Master, in Dev mode.

const OUTCOME_CLASS = { done: 'ok', partly: 'warning-text', notDone: 'muted', failed: 'issues error' } as const

// What the game confirmed the team did and brought back. Only the team's own doing is in it.
function ReportPanel({
  cycle,
  days,
  report,
  team,
  party = [],
  support = [],
  patch
}: {
  cycle: number
  days: number
  report: AfterActionReport
  team?: string
  party?: { name: string; status: string }[]
  support?: { name: string; status: string; role: string }[]
  patch?: string
}) {
  return (
    <section className="panel">
      <h1>
        After action report, cycle {cycle}
        {days > 1 ? ` (${days} days)` : ''}
      </h1>
      {team && (
        <p>
          <TeamPatch src={patch} size={40} name={team} />
          <strong>{team}</strong>
          {party.length > 0 && (
            <>
              {': '}
              {party.map((p, i) => (
                <span key={p.name}>
                  {i > 0 ? ', ' : ''}
                  {p.name}
                  {p.status !== 'active' && <span className={p.status === 'wounded' ? 'warning-text' : 'issues error'}> ({p.status})</span>}
                </span>
              ))}
            </>
          )}
        </p>
      )}
      {support.length > 0 && (
        <p>
          In support:{' '}
          {support.map((p, i) => (
            <span key={p.name}>
              {i > 0 ? '; ' : ''}
              {p.name}
              {p.role ? <span className="muted">, {p.role}</span> : null}
              {p.status !== 'active' && <span className={p.status === 'wounded' ? 'warning-text' : 'issues error'}> ({p.status})</span>}
            </span>
          ))}
        </p>
      )}
      <p className="muted">What the game confirmed of your own doing. What it recorded about the enemy stays with the game master.</p>
      {isEmptyReport(report) && <p>The game confirmed nothing done or brought back.</p>}
      {report.tasks.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Grid</th>
              <th>Result</th>
              <th>Confirmed</th>
            </tr>
          </thead>
          <tbody>
            {report.tasks.map((t, i) => (
              <tr key={i}>
                <td>
                  {t.task}
                  {t.name && <div className="muted">{t.name}</div>}
                </td>
                <td className="mono">{t.grid}</td>
                <td>
                  <span className={OUTCOME_CLASS[t.outcome]}>{t.outcomeText}</span>
                </td>
                <td>
                  {t.details.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {report.broughtBack.length > 0 && (
        <>
          <h3>Brought back</h3>
          {report.broughtBack.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.prisoners ?? []).length > 0 && (
        <>
          <h3>Prisoners brought back</h3>
          {report.prisoners!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.remainsHome ?? []).length > 0 && (
        <>
          <h3>Our fallen brought home</h3>
          {report.remainsHome!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.recon ?? []).length > 0 && (
        <>
          <h3>Recon photos</h3>
          {report.recon!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.planted ?? []).length > 0 && (
        <>
          <h3>Rigged rounds</h3>
          {report.planted!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.feints ?? []).length > 0 && (
        <>
          <h3>Feint landings</h3>
          {report.feints!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.air ?? []).length > 0 && (
        <>
          <h3>Air support</h3>
          {report.air!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {report.told.length > 0 && (
        <>
          <h3>Told by residents</h3>
          {report.told.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.enemyKilled > 0 || report.civiliansKilled > 0) && (
        <>
          <h3>Losses inflicted</h3>
          {report.enemyKilled > 0 && <div>Enemy killed: {report.enemyKilled}</div>}
          {report.civiliansKilled > 0 && <div className="warning-text">Civilians killed: {report.civiliansKilled}</div>}
        </>
      )}
    </section>
  )
}

// A report from someone supporting the team from outside it: a Covey FAC, a relay site. A person writes it. It
// goes into the intelligence shop's reports, and the game master reads it with the day's results.
function EnablerReport({ campaign, map }: { campaign: CampaignSummary; map: string }) {
  const guidance = getGuidance(campaign.profileId)
  const sources = guidance.intelSources.filter((s) => guidance.enablers.includes(s.id))
  const [source, setSource] = useState(sources[0]?.id ?? '')
  const [subject, setSubject] = useState('')
  const [grid, setGrid] = useState('')
  const [body, setBody] = useState('')
  const [reliability, setReliability] = useState<Reliability>('B')
  const [credibility, setCredibility] = useState<Credibility>(2)
  const [note, setNote] = useState<Note>()
  useUnsaved('a report from an enabler', [subject, grid, body].some((t) => t.trim() !== ''))
  if (sources.length === 0) return null

  const send = async () => {
    const result = await window.rwbm.addIntelReport(campaign.id, { source, subject, body, grid, map, reliability, credibility })
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setSubject('')
    setGrid('')
    setBody('')
    setNote({ ok: true, text: `Report filed. It is in the ${getProfile(campaign.profileId).terms.intelShop} reports, and the game master will read it with the day’s results.` })
  }

  return (
    <section className="panel">
      <h1>Reports from enablers</h1>
      <p className="muted">
        For anyone supporting the team who is not out with it, such as a Covey FAC relaying that the team is in contact or has finished a task. Write what they
        reported to base. File as many as you need, at any time while the mission is in play.
      </p>
      <div className="record-fields">
        <label className="field">
          <span>From</span>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Grid (optional)</span>
          <input value={grid} maxLength={12} onChange={(e) => setGrid(e.target.value)} placeholder="1251 0461" />
        </label>
        <label className="field">
          <span>Source reliability</span>
          <select value={reliability} onChange={(e) => setReliability(e.target.value as Reliability)}>
            {RELIABILITY.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id}: {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Information credibility</span>
          <select value={credibility} onChange={(e) => setCredibility(Number(e.target.value) as Credibility)}>
            {CREDIBILITY.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}: {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field wide">
          <span>Subject</span>
          <input value={subject} maxLength={LIMITS.subject} onChange={(e) => setSubject(e.target.value)} placeholder="RT in contact, breaking east" />
        </label>
        <label className="field wide">
          <span>What they reported</span>
          <textarea rows={3} value={body} maxLength={LIMITS.body} onChange={(e) => setBody(e.target.value)} />
        </label>
      </div>
      <div className="button-row">
        <button onClick={() => void send()} disabled={subject.trim() === '' || body.trim() === ''}>
          File Report
        </button>
      </div>
      <Message note={note} />
    </section>
  )
}

// The statuses a body can be left behind in (remains.ts).
const LOST = ['KIA', 'MIA']
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// After Action: paste the day's results, then either remain overnight or return to base and debrief. The game
// master does the rest.
export function AfterAction({ campaign, onCampaign, onGo }: Props) {
  const { mission, reload } = usePlay(campaign)
  const patches = usePatches(campaign.id, mission)
  const [world, setWorld] = useWorld(campaign)
  const [paste, setPaste] = useState('')
  const [pasteNote, setPasteNote] = useState<Note>()
  const [reason, setReason] = useState('')
  const [draft, setDraft, dropDraft] = useAfterActionDraft(campaign.id, mission)
  const { changed, left, home, notes, hours, night, answers } = draft
  const setLeft = (next: Record<number, string>) => setDraft({ left: next })
  const setAnswers = (next: DebriefAnswers) => setDraft({ answers: next })
  useUnsaved('the pasted results', paste.trim() !== '')
  const { busy, note, setNote, run } = useRun(campaign.id, 'after')
  const playing = mission?.mission.status === 'issued' || mission?.mission.status === 'results'
  const debriefs = useTeamDebriefs(campaign.id, mission && (playing ? firstCycleOf(mission.mission) : mission.lastClosed))
  const [checking, setChecking] = useState(false)
  if (!mission || !world) return <div className="panel">Loading…</div>

  const m = mission.mission
  const day = dayOf(m)
  const inPlay = m.status === 'issued' || m.status === 'results'
  const hasResults = mission.results.length > 0
  // The team and anyone in support: a pilot can be shot down too.
  const people = [...new Set([...partyOf(m, world.state.person), ...supportOf(m, world.state.person)])].filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
  const statusOf = (id: number, now: string) => changed.find((p) => p.id === id)?.status ?? now
  const setPerson = (id: number, status: string, now: string) => {
    setDraft({
      changed: [...changed.filter((p) => p.id !== id), ...(status === now ? [] : [{ id, status }])],
      ...(!LOST.includes(status) && id in left ? { left: Object.fromEntries(Object.entries(left).filter(([k]) => Number(k) !== id)) } : {})
    })
  }
  // The people as they go to the overnight report and the debrief: each one left in the field with the grid given.
  // Only of those who went: someone unticked above after a casualty was entered was not there.
  const went = new Set(people.map((p) => p.id))
  const reported = () => [
    ...changed.filter((p) => went.has(p.id)).map((p) => (p.id in left ? { ...p, left: { grid: left[p.id]! } } : p)),
    ...Object.entries(left)
      .filter(([id]) => went.has(Number(id)) && !changed.some((p) => p.id === Number(id)))
      .map(([id, grid]) => ({ id: Number(id), status: String(world.state.person.find((p) => p.id === Number(id))?.values.status ?? 'KIA'), left: { grid } }))
  ]
  const fallen = mission.fallen
  const broughtHome = home ?? fallen?.guess ?? []

  const save = async () => {
    const result = await window.rwbm.pasteExport(campaign.id, paste)
    if (!result.ok) return setPasteNote({ ok: false, text: result.message })
    setPaste('')
    setPasteNote(result.message ? { ok: true, text: result.message } : undefined)
    await reload()
    campaignChanged()
  }
  // The same results from the host's RPT log (RW_2 0.9.20 or later writes them there).
  const fromLog = async () => {
    const result = await window.rwbm.exportFromRpt(campaign.id)
    if (!result.ok) return setPasteNote(result.canceled ? undefined : { ok: false, text: result.message })
    setPasteNote(result.message ? { ok: true, text: result.message } : undefined)
    await reload()
    campaignChanged()
  }
  const after = async (result: RunResult | undefined) => {
    if (result?.campaign) onCampaign(result.campaign)
    if (result?.ok) dropDraft()
    const next = await window.rwbm.world(campaign.id)
    if (next) setWorld(next)
    await reload()
  }
  // The landing questions a night's report asks too, since the enemy acts tonight on what it saw today. The team is still
  // out, so where it came out is not asked; any row given for it goes along. So do the air strikes it called in, where
  // the unit has them (strikes.ts): it is sent to assess them the next day.
  const nightForm = mission.debrief && { ...mission.debrief, questions: mission.debrief.questions.filter((q) => q.id === STRIKE_QUESTION || ['in', 'feint'].includes(LANDING_QUESTIONS[q.id] ?? '')) }
  const callsStrikes = nightForm?.questions.some((q) => q.id === STRIKE_QUESTION) === true
  const landings = Object.fromEntries([...Object.keys(LANDING_QUESTIONS), STRIKE_QUESTION].flatMap((id) => (answers[id] ? [[id, answers[id]]] : [])))
  const ron = async () => after(await run((say) => remainOvernight(window.rwbm, campaign.id, { people: reported(), hours: night, landings }, say)))
  const close = async () => {
    // A debrief a player sent a moment ago is looked for first: closed without it, it would come too late to count.
    setChecking(true)
    const arrived = await debriefs.check().catch(() => false)
    setChecking(false)
    if (arrived) return setNote({ ok: false, text: 'A debrief from the team boards has just come in, so the mission is still open. Look it over under Debrief, then close it.' })
    await after(await run((say) => closeCycle(window.rwbm, campaign.id, { notes, people: reported(), entities: [], hours, answers, ...(broughtHome.length > 0 ? { broughtHome } : {}) }, say)))
  }

  if (!inPlay) {
    return (
      <>
        <section className="panel">
          <h1>After Action</h1>
          <Working line={busy} />
          <Message note={note} />
          {day > 1 ? (
            <p>
              The team is in the field. Day {day} of the mission is ready: send it to the game from the{' '}
              <button className="link" onClick={() => onGo('blufor')}>
                S-3 Shop
              </button>
              , play it, then come back here with its results.
            </p>
          ) : (
            <p className="muted">
              No mission is in play. When you have played one, come back here to paste its results. To get the next mission, go to the{' '}
              <button className="link" onClick={() => onGo('blufor')}>
                S-3 Shop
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

  const casualties =
    people.length > 0 ? (
      <table>
        <thead>
          <tr>
            <th>Person</th>
            <th>Was</th>
            <th>Now</th>
            <th>Left in the field</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id}>
              <td>
                {String(p.values.rank ?? '')} {nameOf('person', p.values)}
              </td>
              <td>{String(p.values.status)}</td>
              <td>
                <select value={statusOf(p.id, String(p.values.status))} onChange={(e) => setPerson(p.id, e.target.value, String(p.values.status))}>
                  {WORLD.person.fields.find((f) => f.key === 'status')!.choices!.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </td>
              <td>
                {LOST.includes(statusOf(p.id, String(p.values.status))) && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={p.id in left}
                        onChange={(e) => setLeft(e.target.checked ? { ...left, [p.id]: '' } : Object.fromEntries(Object.entries(left).filter(([k]) => Number(k) !== p.id)))}
                      />{' '}
                      Body left behind
                    </label>
                    {p.id in left && (
                      <input className="mono" size={11} value={left[p.id]} onChange={(e) => setLeft({ ...left, [p.id]: e.target.value })} placeholder="Grid, e.g. 0452 0873" />
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="muted">No one is in the task organization. Add people under Team Room → Task Organization.</p>
    )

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
        <Message note={pasteNote} />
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
        {casualties}
        {Object.keys(left).some((id) => went.has(Number(id))) && (
          <p className="muted">
            Anyone whose body was left behind is listed as MIA until a team brings the remains home. The grid you give is where the Operations Map shows them.
          </p>
        )}
        {fallen && (fallen.leftBodies > 0 || fallen.leftBags > 0) && (
          <p className="muted">
            The game reports {[fallen.leftBodies > 0 ? plural(fallen.leftBodies, 'body', 'bodies') : '', fallen.leftBags > 0 ? plural(fallen.leftBags, 'body bag') : ''].filter(Boolean).join(' and ')} left
            outside the base on this mission. If they are your people, tick Body left behind beside each of them.
          </p>
        )}
        {fallen && fallen.out.length > 0 && (
          <>
            <h2>Brought home</h2>
            <p className="muted">
              Your fallen still in the field on this map. Tick each one whose remains this mission carried into the base.
              {fallen.recovered > 0 ? ` The game reports ${fallen.recovered} brought into the base on this mission.` : ''}
            </p>
            {fallen.out.map((f) => {
              const person = world.state.person.find((p) => p.id === f.person)
              return (
                <div key={f.person}>
                  <label>
                    <input
                      type="checkbox"
                      checked={broughtHome.includes(f.person)}
                      onChange={(e) => setDraft({ home: e.target.checked ? [...broughtHome, f.person] : broughtHome.filter((id) => id !== f.person) })}
                    />{' '}
                    {person ? `${String(person.values.rank ?? '')} ${nameOf('person', person.values)}`.trim() : `Person ${f.person}`}
                    {f.grid ? `, left at ${f.grid.slice(0, 4)} ${f.grid.slice(4)}` : ''}
                  </label>
                </div>
              )
            })}
          </>
        )}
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
            <button
              className="danger"
              onClick={async () => {
                const result = await window.rwbm.voidMission(campaign.id, reason)
                if (!result.ok) return setNote({ ok: false, text: result.message })
                dropDraft()
                onCampaign(result.campaign)
                await reload()
                campaignChanged()
                setNote({ ok: true, text: 'Session abandoned.' })
              }}
            >
              Abandon
            </button>
          </div>
        </details>
      </section>
    </>
  )
}
