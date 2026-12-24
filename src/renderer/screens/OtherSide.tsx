import { useEffect, useId, useState, type ReactNode } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { formatGameTime } from '../../shared/mission'
import { FATE_WORDS, MISSION_PARTS, missionKey, PART_WORDS, partKey, pointOfGrid, wordsOf, type OtherMission, type OtherSidePage, type OtherSideView, type OtherWhole, type PageLanding, type WholePart, type Words } from '../../shared/otherSide'
import { campaignChanged } from '../campaignChanged'
import { Busy } from '../Hourglass'
import { mapSheet } from '../mapImages'
import type { Mode } from '../navigation'
import { useUnsaved } from '../unsaved'

// The Other Side (docs/CAMPAIGN_ENDING_PROPOSAL.md section 7): what the enemy really had, beside what the players believed.
// The players read the copy the game master released, and the main process gives them nothing else. In Dev mode the game
// master prepares the page here, reads it, changes its words, leaves parts out, releases it and takes it back.

type Said = { ok: boolean; message: string }

const grid = (g: string) => `${g.slice(0, 4)} ${g.slice(4)}`
const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`)
const LANDING_WORDS: Record<PageLanding['use'], string> = { in: 'Put in', out: 'Picked up', feint: 'Feint' }
const FROM_LANDING: Record<PageLanding['use'], string> = { in: 'from where you were put in', out: 'from where you were picked up', feint: 'from a feint landing' }
const paragraphs = (text: string) => text.split(/\n{2,}/).map((p, i) => <p key={i} style={{ whiteSpace: 'pre-wrap' }}>{p}</p>)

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
  return <Page campaign={campaign} page={view.released.page} />
}

// --- The game master's: preparing, reading, changing, releasing -----------------------------------------------------------

function Workroom({ campaign, view, onChanged }: { campaign: CampaignSummary; view: OtherSideView; onChanged: () => Promise<void> }) {
  const [asPlayers, setAsPlayers] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [note, setNote] = useState<Said>()
  const draft = view.gm?.draft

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
            <strong>Released: your players can read it in Player mode since {new Date(view.released.at).toLocaleString()}.</strong>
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
            {view.released && !draft.isReleased && <p className="warning-text">Your players still have the page as it was when you released it. Release it again to give them this one.</p>}
            {asking ? (
              <>
                <p>
                  <strong>Release the enemy&apos;s side?</strong> Anyone who opens this campaign in Player mode in this app will be able to read it, exact places and all. It does not go on your players&apos; web page or to Discord. You can take it back at any time, but what has been read or copied cannot be taken back.
                </p>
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
      {draft && (asPlayers ? <Page campaign={campaign} page={draft.asReleased} /> : <Page campaign={campaign} page={draft.page} work={{ left: draft.left, busy: busy !== undefined, act }} />)}
    </>
  )
}

// --- The page itself -------------------------------------------------------------------------------------------------------------

interface Work {
  left: string[]
  busy: boolean
  act: (what: string, call: () => Promise<Said>, quiet?: boolean) => Promise<boolean>
}

function Page({ campaign, page, work }: { campaign: CampaignSummary; page: OtherSidePage; work?: Work }) {
  const words = work ? wordsOf(page) : []
  const several = campaign.maps.length > 1
  return (
    <>
      {!work && (
        <section className="panel">
          <h1>{campaign.name}: the other side</h1>
          <p>The campaign ended on {formatGameTime(page.endedOn)}. This is what the enemy really had, and what it made of you. The game keeps no track of where you walked, so nothing here says what you passed on the way.</p>
        </section>
      )}
      {page.missions.map((m) => (
        <MissionSection key={m.cycle} campaignId={campaign.id} mission={m} several={several} work={work} words={words} />
      ))}
      <WholeSection campaignId={campaign.id} whole={page.whole} several={several} work={work} words={words} />
    </>
  )
}

// One part under its heading. The game master may change its words, leave it out or put it back.
function Part({ campaignId, name, heading, work, words, extra, children }: { campaignId: string; name: string; heading: string; work?: Work; words: Words[]; extra?: ReactNode; children: ReactNode }) {
  const [editing, setEditing] = useState<Record<string, string>>()
  const mine = words.filter((w) => w.part === name)
  const changed = editing ? Object.fromEntries(Object.entries(editing).filter(([key, text]) => text !== mine.find((w) => w.key === key)?.text)) : {}
  useUnsaved(`the words of “${heading}”`, Object.keys(changed).length > 0)
  const out = work?.left.includes(name) === true
  const save = async () => {
    if (work && (await work.act('Saving…', () => window.rwbm.editOtherSide(campaignId, changed), true))) setEditing(undefined)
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
            <button onClick={() => void save()} disabled={work?.busy || Object.keys(changed).length === 0}>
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
      {work && !editing && (
        <div className="button-row">
          {!out && mine.length > 0 && (
            <button className="secondary" onClick={() => setEditing({})} disabled={work.busy} aria-label={`Change the words: ${heading}`}>
              Change the Words
            </button>
          )}
          {!out && extra}
          <button className="secondary" onClick={() => void work.act('Saving…', () => window.rwbm.leaveOutOfOtherSide(campaignId, name, !out), true)} disabled={work.busy} aria-label={`${out ? 'Put it back' : 'Leave this out'}: ${heading}`}>
            {out ? 'Put It Back' : 'Leave This Out'}
          </button>
        </div>
      )}
    </section>
  )
}

function MissionSection({ campaignId, mission: m, several, work, words }: { campaignId: string; mission: OtherMission; several: boolean; work?: Work; words: Words[] }) {
  const section = missionKey(m.cycle)
  const out = work?.left.includes(section) === true
  const shows = (part: (typeof MISSION_PARTS)[number]) => m[part] !== undefined && !work?.left.includes(partKey(section, part))
  const part = (name: (typeof MISSION_PARTS)[number], children: ReactNode, extra?: ReactNode) =>
    m[name] !== undefined && (
      <Part campaignId={campaignId} name={partKey(section, name)} heading={PART_WORDS[name]} work={work} words={words} extra={extra}>
        {children}
      </Part>
    )
  const untouched = (m.enemy ?? []).filter((e) => e.fate === 'untouched').length
  return (
    <section className="panel other-side">
      <Part campaignId={campaignId} name={section} heading={m.title} work={work} words={words}>
        <p className="muted">{[m.team, m.wentOut && `went out ${formatGameTime(m.wentOut)}`, m.days > 1 && `${m.days} days in the field`, several && mapLabel(m.map)].filter(Boolean).join(' · ')}</p>
      </Part>
      {!out && (
        <>
          {part(
            'account',
            m.account ? paragraphs(m.account) : <p className="muted">No account is written.</p>,
            work && (
              <button className="secondary" disabled={work.busy} title="Billed to your API key." onClick={() => void work.act('The account is being written, which can take a minute…', () => window.rwbm.writeOtherSideAccount(campaignId, m.cycle))}>
                {m.account ? 'Have It Written Again' : 'Have It Written'}
              </button>
            )
          )}
          <SidesMap mission={{ ...m, enemy: shows('enemy') ? m.enemy : undefined, believed: shows('believed') ? m.believed : undefined, spotted: shows('spotted') ? m.spotted : undefined, landings: shows('landings') ? m.landings : undefined }} />
          {part(
            'enemy',
            !m.enemy || m.enemy.length === 0 ? (
              <p className="muted">The enemy had nothing of its own on this mission.</p>
            ) : (
              <>
                {untouched > 0 && <p>{untouched === 1 ? 'One of these was there and never touched.' : `${untouched} of these were there and never touched.`}</p>}
                <table>
                  <thead>
                    <tr>
                      <th>On the map</th>
                      <th>What</th>
                      <th>Where</th>
                      <th>What became of it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.enemy.map((e, n) => (
                      <tr key={e.id}>
                        <td>E{n + 1}</td>
                        <td>
                          {e.name || e.what}
                          {e.name !== e.what && <span className="muted"> · {e.what}</span>}
                        </td>
                        <td>
                          {e.grids.length === 0 ? <span className="muted">not recorded</span> : e.grids.slice(0, 4).map(grid).join(', ')}
                          {e.grids.length > 4 ? ` and ${e.grids.length - 4} more` : ''}
                          {e.landing && shows('landings') && (
                            <span className="muted">
                              {' '}
                              · {metres(e.landing.metres)} {FROM_LANDING[e.landing.use]}
                            </span>
                          )}
                        </td>
                        <td>
                          {FATE_WORDS[e.fate]}
                          {e.lost ? `; lost ${e.lost}` : ''}
                          {e.killed ? `; killed ${e.killed} of yours` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )
          )}
          {part(
            'believed',
            !m.believed || m.believed.length === 0 ? (
              <p className="muted">You held nothing about this ground, before it or after it.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>On the map</th>
                    <th>What you believed</th>
                    <th>When</th>
                    <th>Where</th>
                  </tr>
                </thead>
                <tbody>
                  {m.believed.map((b, n) => (
                    <tr key={b.id}>
                      <td>{b.grid ? `B${n + 1}` : ''}</td>
                      <td>
                        {b.text} <span className="muted">({b.status})</span>
                      </td>
                      <td>{b.when === 'before' ? 'Before you went' : 'From this mission'}</td>
                      <td>
                        {b.grid ? grid(b.grid) : ''}
                        {b.off !== undefined && shows('enemy') && <span className="muted"> · {b.off <= 100 ? 'where it was' : `${metres(b.off)} from where it was`}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
          {part(
            'spotted',
            !m.spotted || m.spotted.length === 0 ? (
              <p>Nothing in the results shows that anyone spotted you.</p>
            ) : (
              <ul>
                {m.spotted.map((s, n) => (
                  <li key={n}>
                    S{n + 1}. By {s.by}
                    {s.clock ? ` at ${s.clock}` : ''}
                    {m.days > 1 ? ` on day ${s.day}` : ''}
                    {s.grid ? `, at ${grid(s.grid)}` : '; the place is not recorded'}.
                  </li>
                ))}
              </ul>
            )
          )}
          {part(
            'landings',
            !m.landings || m.landings.length === 0 ? (
              <p className="muted">No landings were given in the debrief.</p>
            ) : (
              <ul>
                {m.landings.map((l, n) => (
                  <li key={n}>
                    L{n + 1}. {[LANDING_WORDS[l.use], l.method && `by ${l.method.toLowerCase()}`, `at ${grid(l.grid)}`, l.time].filter(Boolean).join(', ')}.{' '}
                    {l.seenBy === undefined ? <span className="muted">Not judged.</span> : l.seenBy.length === 0 ? 'No enemy was near enough to notice.' : `Near enough to notice: ${l.seenBy.map((s) => `${s.name} (${metres(s.metres)})`).join(', ')}.`}
                  </li>
                ))}
              </ul>
            )
          )}
          {part('commander', !m.commander || m.commander.length === 0 ? <p className="muted">The enemy commander wrote nothing after this mission.</p> : m.commander.map((c, n) => <div key={n}>{paragraphs(c.text)}</div>))}
        </>
      )}
    </section>
  )
}

const STOOD_WORDS = { standing: 'Standing', withdrawn: 'Withdrawn', destroyed: 'Destroyed' } as const

function WholeSection({ campaignId, whole, several, work, words }: { campaignId: string; whole: OtherWhole; several: boolean; work?: Work; words: Words[] }) {
  const part = (name: WholePart, children: ReactNode) =>
    whole[name] !== undefined && (
      <Part campaignId={campaignId} name={partKey('whole', name)} heading={PART_WORDS[name]} work={work} words={words}>
        {children}
      </Part>
    )
  if (Object.keys(whole).length === 0) return null
  const o = whole.outcome
  return (
    <section className="panel other-side">
      <h1>The whole campaign</h1>
      {part('verdict', whole.verdict ? <p><strong>{whole.verdict}</strong></p> : <p className="muted">You have written none. It is written on the Ending screen, or here.</p>)}
      {part('background', whole.background ? paragraphs(whole.background) : <p className="muted">None was written.</p>)}
      {part(
        'outcome',
        o && (
          <>
            {o.goals.length > 0 && (
              <ul>
                {o.goals.map((g, i) => (
                  <li key={i}>
                    {g.goal} {g.counting ? `${g.counting}: ` : ''}
                    {g.soFar}
                    {g.target !== null ? ` of ${g.target}` : ''}. {g.reached === undefined ? '' : g.reached ? <strong>Reached.</strong> : 'Not reached.'}
                  </li>
                ))}
              </ul>
            )}
            <p>
              On the last day: {o.counts.standing} standing, {o.counts.withdrawn} withdrawn, {o.counts.destroyed} destroyed.
            </p>
            {o.places.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Kind</th>
                    <th>How it stood</th>
                    <th>Where</th>
                  </tr>
                </thead>
                <tbody>
                  {o.places.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.kind}</td>
                      <td>
                        {STOOD_WORDS[p.stood]}
                        {p.damaged ? ', damaged' : ''}
                      </td>
                      <td>{[p.grid && grid(p.grid), several && p.map ? mapLabel(p.map) : ''].filter(Boolean).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )
      )}
      {part(
        'plan',
        whole.plan && whole.plan.length > 0 ? (
          whole.plan.map((p) => (
            <div key={p.cycle}>
              <h3>{p.gameTime ? formatGameTime(p.gameTime) : `After cycle ${p.cycle}`}</h3>
              {paragraphs(p.text)}
            </div>
          ))
        ) : (
          <p className="muted">The enemy commander never wrote one.</p>
        )
      )}
      {part(
        'people',
        whole.people && whole.people.length > 0 ? (
          <dl>
            {whole.people.map((p) => (
              <div key={p.id}>
                <dt>
                  <strong>{p.name}</strong>
                </dt>
                <dd>
                  {p.role} <em>{p.became}.</em>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="muted">Nobody in the campaign was given a name.</p>
        )
      )}
    </section>
  )
}

// --- The map: both sides on one sheet -------------------------------------------------------------------------------------------------

type Mark = { at: [number, number]; kind: 'enemy' | 'untouched' | 'believed' | 'spotted' | 'landing'; label: string; title: string }

export function marksOf(m: OtherMission): Mark[] {
  const mark = (g: string | undefined, kind: Mark['kind'], label: string, title: string): Mark[] => {
    const at = g === undefined ? undefined : pointOfGrid(g)
    return at ? [{ at: [at[0], at[1]], kind, label, title }] : []
  }
  return [
    ...(m.believed ?? []).flatMap((b, n) => mark(b.grid, 'believed', `B${n + 1}`, `You believed: ${b.text}`)),
    ...(m.enemy ?? []).flatMap((e, n) => e.grids.flatMap((g) => mark(g, e.fate === 'met' ? 'enemy' : 'untouched', `E${n + 1}`, `${e.name || e.what}: ${FATE_WORDS[e.fate].toLowerCase()}`))),
    ...(m.landings ?? []).flatMap((l, n) => mark(l.grid, 'landing', `L${n + 1}`, `${LANDING_WORDS[l.use]}${l.time ? `, ${l.time}` : ''}`)),
    ...(m.spotted ?? []).flatMap((s, n) => mark(s.grid, 'spotted', `S${n + 1}`, `Spotted by ${s.by}${s.clock ? ` at ${s.clock}` : ''}`))
  ]
}

// Where each mark's label goes. A mark always stands on its own grid; where marks are close, its label is put on the side
// that is free of the other marks and labels. `u` is a hundredth of what is shown.
export function placeLabels<T extends { x: number; y: number; label: string }>(marks: T[], u: number): (T & { labelX: number; labelY: number })[] {
  type Box = { left: number; top: number; right: number; bottom: number }
  const high = u * 2.2
  const taken: Box[] = marks.map((m) => ({ left: m.x - u * 1.4, top: m.y - u * 1.4, right: m.x + u * 1.4, bottom: m.y + u * 1.4 }))
  const clash = (a: Box) => taken.filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).length
  return marks.map((m) => {
    const wide = m.label.length * u * 1.6
    const right = m.x + u * 1.7
    const left = m.x - u * 1.7 - wide
    const middle = m.x - wide / 2
    const spots = [[right, 0.9], [left, 0.9], [middle, -1.8], [middle, 3.8], [right, -1.6], [right, 3.4], [left, -1.6], [left, 3.4]].map(([x, down]) => {
      const y = m.y + down! * u
      return { x: x!, y, box: { left: x!, top: y - high, right: x! + wide, bottom: y } }
    })
    const spot = spots.reduce((best, s) => (clash(s.box) < clash(best.box) ? s : best))
    taken.push(spot.box)
    return { ...m, labelX: spot.x, labelY: spot.y }
  })
}

// The part of the map the mission was on: every mark on it, with ground round them, and never less than 2 km across.
const LEAST = 2000
const ROUND = 300

function SidesMap({ mission }: { mission: OtherMission }) {
  const caption = useId()
  const sheet = mapSheet(mission.map)
  const size = mission.metres
  const marks = marksOf(mission)
  if (!sheet || !size || marks.length === 0) return null
  const xs = marks.map((m) => m.at[0])
  const ys = marks.map((m) => size - m.at[1])
  const side = Math.min(size, Math.max(LEAST, Math.max(...xs) - Math.min(...xs) + 2 * ROUND, Math.max(...ys) - Math.min(...ys) + 2 * ROUND))
  const start = (all: number[]) => Math.max(0, Math.min(size - side, (Math.max(...all) + Math.min(...all)) / 2 - side / 2))
  const left = start(xs)
  const top = start(ys)
  const { frame } = sheet
  const width = size / (frame.right - frame.left)
  const height = size / (frame.bottom - frame.top)
  const u = side / 100
  const drawn = placeLabels(marks.map((m) => ({ ...m, x: m.at[0], y: size - m.at[1] })), u)
  const kinds: { kind: Mark['kind']; words: string }[] = [
    { kind: 'enemy', words: 'The enemy: you met' },
    { kind: 'untouched', words: 'The enemy: you never met' },
    { kind: 'believed', words: 'What you believed' },
    { kind: 'landing', words: 'Your landings' },
    { kind: 'spotted', words: 'Where you were spotted' }
  ]
  return (
    <figure className="sides-map">
      <svg viewBox={`${left} ${top} ${side} ${side}`} role="img" aria-labelledby={caption}>
        <image href={sheet.src} x={-frame.left * width} y={-frame.top * height} width={width} height={height} preserveAspectRatio="none" />
        {drawn.map((m, n) => (
          <g key={n} className={`side-mark ${m.kind}`} transform={`translate(${m.x} ${m.y})`}>
            <title>{m.title}</title>
            <Shape kind={m.kind} r={u * 1.3} />
          </g>
        ))}
        {/* The labels last, so that no mark covers one. */}
        {drawn.map((m, n) => (
          <text key={n} className="side-mark-label" x={m.labelX} y={m.labelY} fontSize={u * 2.6} strokeWidth={u * 0.6}>
            {m.label}
          </text>
        ))}
      </svg>
      <figcaption id={caption}>
        {kinds
          .filter((k) => marks.some((m) => m.kind === k.kind))
          .map((k) => (
            <span key={k.kind}>
              <svg viewBox="-2 -2 4 4" width={16} height={16} aria-hidden="true" className={`side-mark ${k.kind}`}>
                <Shape kind={k.kind} r={1.4} />
              </svg>{' '}
              {k.words}
            </span>
          ))}
        <span className="muted">{metres(Math.round(side / 100) * 100)} across</span>
      </figcaption>
    </figure>
  )
}

// Told apart by shape as well as colour: the enemy a diamond, filled where it and the team met; a belief a circle; a landing
// a triangle; a spotting a cross.
function Shape({ kind, r }: { kind: Mark['kind']; r: number }) {
  const line = { strokeWidth: r * 0.35 }
  if (kind === 'believed') return <circle r={r} {...line} />
  if (kind === 'landing') return <path d={`M0 ${r}L${-r} ${-r}H${r}Z`} {...line} />
  if (kind === 'spotted') return <path d={`M${-r} ${-r}L${r} ${r}M${-r} ${r}L${r} ${-r}`} strokeWidth={r * 0.55} />
  return <path d={`M0 ${-r * 1.2}L${r * 1.2} 0L0 ${r * 1.2}L${-r * 1.2} 0Z`} {...line} />
}
