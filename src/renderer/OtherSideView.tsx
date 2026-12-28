import { useId, type ReactNode } from 'react'
import { formatGameTime } from '../shared/gameTime'
import { FATE_WORDS, missionKey, PART_WORDS, partKey, type MissionPart, type OtherMission, type OtherSidePage, type OtherWhole, type PageLanding, type WholePart } from '../shared/otherSidePage'
import { mapSheet } from './mapImages'
import { cutOf, MarkLabels, placeLabels, SheetCut } from './sheetCut'

// The page of The Other Side as it is read (docs/CAMPAIGN_ENDING_PROPOSAL.md section 7): in the app by the players and in the
// game master's workroom (screens/OtherSide.tsx), and on the players' web site once released there (src/web/main.tsx). It
// draws what it is given and nothing else; who may be given it is otherSideOpen's to say. It is published with the players'
// page, so it may import only the page's types and words and the map sheets (tests/webBundle.test.ts).

const grid = (g: string) => `${g.slice(0, 4)} ${g.slice(4)}`
const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`)
const pointOf = (g: string): [number, number] | undefined => (/^\d{8}$/.test(g) ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined)
const LANDING_WORDS: Record<PageLanding['use'], string> = { in: 'Put in', out: 'Picked up', feint: 'Feint' }
const FROM_LANDING: Record<PageLanding['use'], string> = { in: 'from where you were put in', out: 'from where you were picked up', feint: 'from a feint landing' }
const paragraphs = (text: string) => text.split(/\n{2,}/).map((p, i) => <p key={i} style={{ whiteSpace: 'pre-wrap' }}>{p}</p>)

export type Label = (worldName: string) => string

// One part of the page under its heading. The workroom puts its buttons round it.
export interface FramedPart {
  name: string
  heading: string
  children: ReactNode
  // On the part that holds a mission's account.
  account?: { cycle: number; written: boolean }
}
export type Frame = (part: FramedPart) => ReactNode
const plain: Frame = ({ name, heading, children }) => (
  <section key={name} className="other-side-part">
    <h2>{heading}</h2>
    {children}
  </section>
)

interface Shown {
  several: boolean
  label: Label
  frame: Frame
  // The missions and parts the game master has left out, still on the page in the workroom.
  left: readonly string[]
}

// `title` is what the campaign's profile calls the page. `label` gives a map's name, and `several` says the campaign has more than one. `frame` and `left` are the game master's.
export function OtherSidePageView({ name, title, page, several, label, frame, left = [] }: { name: string; title: string; page: OtherSidePage; several: boolean; label: Label; frame?: Frame; left?: readonly string[] }) {
  const shown: Shown = { several, label, frame: frame ?? plain, left }
  return (
    <>
      {!frame && (
        <section className="panel">
          <h1>{name}: {title}</h1>
          <p>The campaign ended on {formatGameTime(page.endedOn)}. This is what the enemy really had, and what it made of you. The game keeps no track of where you walked, so nothing here says what you passed on the way.</p>
        </section>
      )}
      {page.missions.map((m) => (
        <MissionSection key={m.cycle} mission={m} {...shown} />
      ))}
      <WholeSection whole={page.whole} {...shown} />
    </>
  )
}

function MissionSection({ mission: m, several, label, frame, left }: { mission: OtherMission } & Shown) {
  const section = missionKey(m.cycle)
  const out = left.includes(section)
  const shows = (part: MissionPart) => m[part] !== undefined && !left.includes(partKey(section, part))
  const part = (name: MissionPart, children: ReactNode) => m[name] !== undefined && frame({ name: partKey(section, name), heading: PART_WORDS[name], children, ...(name === 'account' ? { account: { cycle: m.cycle, written: m.account !== '' } } : {}) })
  const untouched = (m.enemy ?? []).filter((e) => e.fate === 'untouched').length
  return (
    <section className="panel other-side">
      {frame({
        name: section,
        heading: m.title,
        children: <p className="muted">{[m.team, m.wentOut && `went out ${formatGameTime(m.wentOut)}`, m.days > 1 && `${m.days} days in the field`, several && label(m.map)].filter(Boolean).join(' · ')}</p>
      })}
      {!out && (
        <>
          {part('account', m.account ? paragraphs(m.account) : <p className="muted">No account is written.</p>)}
          <SidesMap mission={{ ...m, enemy: shows('enemy') ? m.enemy : undefined, believed: shows('believed') ? m.believed : undefined, spotted: shows('spotted') ? m.spotted : undefined, landings: shows('landings') ? m.landings : undefined }} />
          {part(
            'enemy',
            !m.enemy || m.enemy.length === 0 ? (
              <p className="muted">The enemy had nothing of its own on this mission.</p>
            ) : (
              <>
                {untouched > 0 && <p>{untouched === 1 ? 'One of these was there and never touched.' : `${untouched} of these were there and never touched.`}</p>}
                <div className="wide">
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
                </div>
              </>
            )
          )}
          {part(
            'believed',
            !m.believed || m.believed.length === 0 ? (
              <p className="muted">You held nothing about this ground, before it or after it.</p>
            ) : (
              <div className="wide">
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
              </div>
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

function WholeSection({ whole, several, label, frame }: { whole: OtherWhole } & Shown) {
  const part = (name: WholePart, children: ReactNode) => whole[name] !== undefined && frame({ name: partKey('whole', name), heading: PART_WORDS[name], children })
  if (Object.keys(whole).length === 0) return null
  const o = whole.outcome
  return (
    <section className="panel other-side">
      <h1>The whole campaign</h1>
      {part('verdict', whole.verdict ? <p><strong>{whole.verdict}</strong></p> : <p className="muted">You have written none. It is written on the campaign summary, or here.</p>)}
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
              <div className="wide">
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
                      <td>{[p.grid && grid(p.grid), several && p.map ? label(p.map) : ''].filter(Boolean).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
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
    const at = g === undefined ? undefined : pointOf(g)
    return at ? [{ at, kind, label, title }] : []
  }
  return [
    ...(m.believed ?? []).flatMap((b, n) => mark(b.grid, 'believed', `B${n + 1}`, `You believed: ${b.text}`)),
    ...(m.enemy ?? []).flatMap((e, n) => e.grids.flatMap((g) => mark(g, e.fate === 'met' ? 'enemy' : 'untouched', `E${n + 1}`, `${e.name || e.what}: ${FATE_WORDS[e.fate].toLowerCase()}`))),
    ...(m.landings ?? []).flatMap((l, n) => mark(l.grid, 'landing', `L${n + 1}`, `${LANDING_WORDS[l.use]}${l.time ? `, ${l.time}` : ''}`)),
    ...(m.spotted ?? []).flatMap((s, n) => mark(s.grid, 'spotted', `S${n + 1}`, `Spotted by ${s.by}${s.clock ? ` at ${s.clock}` : ''}`))
  ]
}

// The part of the map the mission was on, and never less than 2 km across.
const LEAST = 2000

function SidesMap({ mission }: { mission: OtherMission }) {
  const caption = useId()
  const marks = marksOf(mission)
  if (!mapSheet(mission.map) || !mission.metres || marks.length === 0) return null
  const across = cutOf(mission.metres, marks.map((m) => m.at), LEAST).side
  const kinds: { kind: Mark['kind']; words: string }[] = [
    { kind: 'enemy', words: 'The enemy: you met' },
    { kind: 'untouched', words: 'The enemy: you never met' },
    { kind: 'believed', words: 'What you believed' },
    { kind: 'landing', words: 'Your landings' },
    { kind: 'spotted', words: 'Where you were spotted' }
  ]
  const kept = kinds.filter((k) => marks.some((m) => m.kind === k.kind))
  return (
    <figure className="sides-map">
      <SheetCut
        map={mission.map}
        metres={mission.metres}
        points={marks.map((m) => m.at)}
        least={LEAST}
        caption={caption}
        draw={(u, down) => {
          const drawn = placeLabels(marks.map((m) => ({ ...m, x: m.at[0], y: down(m.at[1]) })), u)
          return (
            <>
              {drawn.map((m, n) => (
                <g key={n} className={`side-mark ${m.kind}`} transform={`translate(${m.x} ${m.y})`}>
                  <title>{m.title}</title>
                  <Shape kind={m.kind} r={u * 1.3} />
                </g>
              ))}
              <MarkLabels marks={drawn} u={u} />
            </>
          )
        }}
      />
      <figcaption id={caption}>
        {kept.map((k) => (
          <span key={k.kind}>
            <svg viewBox="-2 -2 4 4" width={16} height={16} aria-hidden="true" className={`side-mark ${k.kind}`}>
              <Shape kind={k.kind} r={1.4} />
            </svg>{' '}
            {k.words}
          </span>
        ))}
        <span className="muted">{metres(Math.round(across / 100) * 100)} across</span>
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
