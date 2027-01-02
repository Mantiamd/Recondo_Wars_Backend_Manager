import { useState } from 'react'
import { type AfterActionReport, isEmptyReport } from '../../shared/afterAction'
import type { MissionResult, MissionView, WorldView } from '../../shared/api'
import { CREDIBILITY, LIMITS, RELIABILITY, type Credibility, type Reliability } from '../../shared/briefing'
import type { CampaignSummary } from '../../shared/campaign'
import type { DebriefAnswers } from '../../shared/debrief'
import { getGuidance } from '../../shared/guidance'
import { LANDING_QUESTIONS } from '../../shared/habits'
import { firstCycleOf, partyOf, supportOf } from '../../shared/mission'
import { getProfile } from '../../shared/profiles'
import { closeCycle, remainOvernight, type RunResult } from '../../shared/runThrough'
import { STRIKE_QUESTION } from '../../shared/strikes'
import { nameOf, WORLD } from '../../shared/world'
import { useAfterActionDraft } from '../afterActionDraft'
import { campaignChanged } from '../campaignChanged'
import { useRun, type Note } from '../runs'
import { useTeamDebriefs } from '../TeamDebriefs'
import { TeamPatch } from '../TeamPatch'
import { useUnsaved } from '../unsaved'
import { Message } from './playParts'

// What After Action and Home's Debrief share: taking in the results, who was hurt, ending the day either way, and the
// report that comes of it. They show nothing of what the enemy has or does.

const OUTCOME_CLASS = { done: 'ok', partly: 'warning-text', notDone: 'muted', failed: 'issues error' } as const

// What the game confirmed the team did and brought back. Only the team's own doing is in it.
export function ReportPanel({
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
export function EnablerReport({ campaign, map }: { campaign: CampaignSummary; map: string }) {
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

// The results of the session, pasted or read from a log. `said` is how the last try went; Home gives `tell` to say it
// on the page itself, since taking the results in moves it on to the next step.
export function useResults(campaign: CampaignSummary, reload: () => Promise<void>, tell?: (note: Note | undefined) => void) {
  const [paste, setPaste] = useState('')
  const [said, keepSaid] = useState<Note>()
  const setSaid = tell ?? keepSaid
  useUnsaved('the pasted results', paste.trim() !== '')
  const take = async (result: MissionResult): Promise<boolean> => {
    if (!result.ok) {
      setSaid(result.canceled ? undefined : { ok: false, text: result.message })
      return false
    }
    setSaid(result.message ? { ok: true, text: result.message } : undefined)
    await reload()
    campaignChanged()
    return true
  }
  return {
    paste,
    setPaste,
    said,
    save: async () => {
      const taken = await take(await window.rwbm.pasteExport(campaign.id, paste))
      if (taken) setPaste('')
      return taken
    },
    // The same results from the host's RPT log (RW_2 0.9.20 or later writes them there): one the user picks or, with
    // `newest`, this PC's own.
    fromLog: async (newest = false) => take(await (newest ? window.rwbm.exportFromRpt(campaign.id, true) : window.rwbm.exportFromRpt(campaign.id)))
  }
}

// The statuses a body can be left behind in (remains.ts).
const LOST = ['KIA', 'MIA']
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export type DebriefState = ReturnType<typeof useDebrief>

// The debrief as it is filled in, and the two ways a day ends. `screen` is where its progress and result are shown.
export function useDebrief({
  campaign,
  mission,
  world,
  setWorld,
  reload,
  onCampaign,
  screen
}: {
  campaign: CampaignSummary
  mission: MissionView | undefined
  world: WorldView | undefined
  setWorld: (world: WorldView) => void
  reload: () => Promise<void>
  onCampaign: (campaign: CampaignSummary) => void
  screen: string
}) {
  const [draft, setDraft, dropDraft] = useAfterActionDraft(campaign.id, mission)
  const { busy, note, setNote, run } = useRun(campaign.id, screen)
  const m = mission?.mission
  const playing = m?.status === 'issued' || m?.status === 'results'
  const debriefs = useTeamDebriefs(campaign.id, mission && (playing ? firstCycleOf(mission.mission) : mission.lastClosed))
  const [checking, setChecking] = useState(false)
  const { changed, left, home, notes, hours, night, answers } = draft
  const everyone = world?.state.person ?? []
  // The team and anyone in support: a pilot can be shot down too.
  const people = m ? [...new Set([...partyOf(m, everyone), ...supportOf(m, everyone)])].filter((p) => p.values.status === 'active' || p.values.status === 'wounded') : []
  // The people as they go to the overnight report and the debrief: each one left in the field with the grid given.
  // Only of those who went: someone unticked after a casualty was entered was not there.
  const went = new Set(people.map((p) => p.id))
  const reported = () => [
    ...changed.filter((p) => went.has(p.id)).map((p) => (p.id in left ? { ...p, left: { grid: left[p.id]! } } : p)),
    ...Object.entries(left)
      .filter(([id]) => went.has(Number(id)) && !changed.some((p) => p.id === Number(id)))
      .map(([id, grid]) => ({ id: Number(id), status: String(everyone.find((p) => p.id === Number(id))?.values.status ?? 'KIA'), left: { grid } }))
  ]
  const broughtHome = home ?? mission?.fallen?.guess ?? []
  // The landing questions a night's report asks too, since the enemy acts tonight on what it saw today. The team is still
  // out, so where it came out is not asked; any row given for it goes along. So do the air strikes it called in, where
  // the unit has them (strikes.ts): it is sent to assess them the next day.
  const nightForm = mission?.debrief && { ...mission.debrief, questions: mission.debrief.questions.filter((q) => q.id === STRIKE_QUESTION || ['in', 'feint'].includes(LANDING_QUESTIONS[q.id] ?? '')) }
  const landings = Object.fromEntries([...Object.keys(LANDING_QUESTIONS), STRIKE_QUESTION].flatMap((id) => (answers[id] ? [[id, answers[id]]] : [])))

  const after = async (result: RunResult | undefined) => {
    if (result?.campaign) onCampaign(result.campaign)
    if (result?.ok) dropDraft()
    const next = await window.rwbm.world(campaign.id)
    if (next) setWorld(next)
    await reload()
  }

  return {
    busy,
    note,
    setNote,
    draft,
    setDraft,
    dropDraft,
    setAnswers: (next: DebriefAnswers) => setDraft({ answers: next }),
    debriefs,
    checking,
    people,
    went,
    broughtHome,
    nightForm,
    callsStrikes: nightForm?.questions.some((q) => q.id === STRIKE_QUESTION) === true,
    ron: async () => after(await run((say) => remainOvernight(window.rwbm, campaign.id, { people: reported(), hours: night, landings }, say))),
    close: async () => {
      // A debrief a player sent a moment ago is looked for first: closed without it, it would come too late to count.
      setChecking(true)
      const arrived = await debriefs.check().catch(() => false)
      setChecking(false)
      if (arrived) return setNote({ ok: false, text: 'A debrief from the team boards has just come in, so the mission is still open. Look it over under Debrief, then close it.' })
      await after(await run((say) => closeCycle(window.rwbm, campaign.id, { notes, people: reported(), entities: [], hours, answers, ...(broughtHome.length > 0 ? { broughtHome } : {}) }, say)))
    },
    // A crash, or a session that never happened: nothing in the campaign changes.
    abandon: async (reason: string) => abandonSession(campaign, reason, { onCampaign, reload, setNote, dropDraft })
  }
}

export async function abandonSession(
  campaign: CampaignSummary,
  reason: string,
  { onCampaign, reload, setNote, dropDraft }: { onCampaign: (campaign: CampaignSummary) => void; reload: () => Promise<void>; setNote: (note: Note) => void; dropDraft?: () => void }
): Promise<void> {
  const result = await window.rwbm.voidMission(campaign.id, reason)
  if (!result.ok) return setNote({ ok: false, text: result.message })
  dropDraft?.()
  onCampaign(result.campaign)
  await reload()
  campaignChanged()
  setNote({ ok: true, text: 'Session abandoned. Nothing in the campaign changed, and the clock did not move.' })
}

// Who was hurt or lost, and whose body was left behind.
export function Casualties({ debrief }: { debrief: DebriefState }) {
  const { people, draft, setDraft } = debrief
  const { changed, left } = draft
  const setLeft = (next: Record<number, string>) => setDraft({ left: next })
  const without = (id: number) => Object.fromEntries(Object.entries(left).filter(([k]) => Number(k) !== id))
  const statusOf = (id: number, now: string) => changed.find((p) => p.id === id)?.status ?? now
  const setPerson = (id: number, status: string, now: string) => {
    setDraft({
      changed: [...changed.filter((p) => p.id !== id), ...(status === now ? [] : [{ id, status }])],
      ...(!LOST.includes(status) && id in left ? { left: without(id) } : {})
    })
  }
  if (people.length === 0) return <p className="muted">No one is in the task organization. Add people under Team Room → Task Organization.</p>
  return (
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
              <select aria-label={`${nameOf('person', p.values)} now`} value={statusOf(p.id, String(p.values.status))} onChange={(e) => setPerson(p.id, e.target.value, String(p.values.status))}>
                {WORLD.person.fields.find((f) => f.key === 'status')!.choices!.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </td>
            <td>
              {LOST.includes(statusOf(p.id, String(p.values.status))) && (
                <>
                  <label>
                    <input type="checkbox" checked={p.id in left} onChange={(e) => setLeft(e.target.checked ? { ...left, [p.id]: '' } : without(p.id))} /> Body left behind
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
  )
}

// What the game says of bodies, and whose remains the team brought home.
export function Fallen({ debrief, mission, world }: { debrief: DebriefState; mission: MissionView; world: WorldView }) {
  const { fallen } = mission
  const { went, draft, setDraft, broughtHome } = debrief
  return (
    <>
      {Object.keys(draft.left).some((id) => went.has(Number(id))) && (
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
    </>
  )
}
