import { useId } from 'react'
import type { BoardPersonPage } from '../shared/board'
import type { EndingMission, EndingPage } from '../shared/endingPage'
import type { PlayersOutcome } from '../shared/outcome'
import { mapSheet } from './mapImages'
import { PlayerPicture } from './PersonnelView'
import { MarkLabels, placeLabels, SheetCut } from './sheetCut'

// How a campaign came out, for the players (docs/CAMPAIGN_ENDING_PROPOSAL.md sections 5 and 9): the outcome's table, which the
// app's Ending screen shares, and the ending page of the players' web site. It is published with that page, so it may import
// only types and the map sheets (tests/webBundle.test.ts).

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <tr>
    <th scope="row">{label}</th>
    <td>{children}</td>
  </tr>
)

// How it came out for the players.
export function OutcomePanel({ outcome: o }: { outcome: PlayersOutcome }) {
  const brought = o.fallen.filter((f) => f.home).map((f) => f.name)
  const out = o.fallen.filter((f) => !f.home).map((f) => f.name)
  return (
    <section className="panel">
      <h1>{o.objective ? (o.objective.met ? 'Objective met' : 'Objective not met') : 'End of tour'}</h1>
      {o.objective && <p style={{ whiteSpace: 'pre-wrap' }}>{o.objective.words}</p>}
      <div className="wide">
      <table>
        <tbody>
          <Line label="Missions run">{o.missions}</Line>
          <Line label="Tasks done">{o.tasks.given > 0 ? `${o.tasks.done} of ${o.tasks.given}` : 'none were given'}</Line>
          <Line label="Days in the field">{o.days}</Line>
          <Line label="Nights out">{o.nights}</Line>
          <Line label="Enemy killed">{o.enemyKilled}</Line>
          <Line label="Prisoners brought in">{o.prisoners}</Line>
          <Line label="Civilians killed">{o.civiliansKilled}</Line>
          <Line label="Times wounded">{o.wounded}</Line>
          <Line label="Times killed">{o.killed}</Line>
          {o.missing.length > 0 && <Line label="Missing">{o.missing.join(', ')}</Line>}
          {brought.length > 0 && <Line label="Left in the field, brought home since">{brought.join(', ')}</Line>}
          {out.length > 0 && <Line label="Still in the field">{out.join(', ')}</Line>}
        </tbody>
      </table>
      </div>
      <p className="muted">Counted from the after action reports, the debriefs and the unit&apos;s own records. A result corrected later changes it.</p>
    </section>
  )
}

const prose = (text: string) => <p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>

// `title` is what the campaign's profile calls the page. `pages`: the players' pages on the team boards, for their pictures.
export function EndingPageView({ name, title, page, pages = [] }: { name: string; title: string; page: EndingPage; pages?: BoardPersonPage[] }) {
  const pictures = new Map(pages.map((p) => [p.name, p.picture]))
  const several = page.maps.length > 1
  const { journal } = page
  // A campaign with no roster behind it has nobody's record.
  const counted = page.served.some((p) => p.here)
  return (
    <>
      <section className="panel">
        <h1>{name}: {title}</h1>
        <p>The campaign ended on {page.endedOn}. It stays here to read; nothing more can be sent to it.</p>
      </section>
      <OutcomePanel outcome={page.outcome} />
      {page.chapter && (
        <section className="panel">
          <h1>{page.chapter.title}</h1>
          {prose(page.chapter.text)}
        </section>
      )}
      {page.missions.length > 0 && (
        <section className="panel">
          <h1>Every mission</h1>
          {page.maps.map((m) => (
            <MissionsMap key={m.worldName} map={m} heading={several} missions={page.missions.filter((x) => x.map.toLowerCase() === m.worldName.toLowerCase())} />
          ))}
          <div className="wide">
          <table>
            <thead>
              <tr>
                <th>On the map</th>
                <th>Mission</th>
                <th>Team</th>
                <th>Went out</th>
                <th>Days</th>
                <th>Tasks done</th>
              </tr>
            </thead>
            <tbody>
              {page.missions.map((m) => (
                <tr key={m.number}>
                  <td>{m.number}</td>
                  <td>{m.title}</td>
                  <td>{m.team || '—'}</td>
                  <td>{m.when || '—'}</td>
                  <td>{m.days}</td>
                  <td>{m.tasks ? `${m.tasks.done} of ${m.tasks.given}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}
      {(journal.background || journal.entries.length > 0) && (
        <section className="panel">
          <h1>Unit Journal</h1>
          {[...(journal.background ? [journal.background] : []), ...journal.entries].map((e, n) => (
            <div key={n} className="result">
              <h3>{e.title}</h3>
              {prose(e.text)}
            </div>
          ))}
        </section>
      )}
      {page.served.length > 0 && (
        <section className="panel">
          <h1>Who served</h1>
          <div className="wide">
          <table className="the-wall">
            <thead>
              <tr>
                <th />
                <th>Name</th>
                <th>Team</th>
                <th>Position</th>
                {counted && (
                  <>
                    <th>Missions</th>
                    <th>Days</th>
                    <th>Times wounded</th>
                    <th>Times killed</th>
                  </>
                )}
                <th>At the end</th>
              </tr>
            </thead>
            <tbody>
              {page.served.map((p, n) => (
                <tr key={n}>
                  <td>
                    <PlayerPicture src={pictures.get(p.name)} name={p.name} size={28} />
                  </td>
                  <td>{[p.rank, p.name].filter(Boolean).join(' ')}</td>
                  <td className="muted">{p.team || '—'}</td>
                  <td>{p.position || '—'}</td>
                  {counted && (
                    <>
                      <td>{p.here?.missions ?? '—'}</td>
                      <td>{p.here?.days ?? '—'}</td>
                      <td>{p.here?.wounded ?? '—'}</td>
                      <td>{p.here?.killed ?? '—'}</td>
                    </>
                  )}
                  <td>{p.status || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}
    </>
  )
}

// Every mission on one map, each by its number at the 1 km squares its tasks were in. At least this much of the map shows.
const LEAST = 5000

function MissionsMap({ map, heading, missions }: { map: EndingPage['maps'][number]; heading: boolean; missions: EndingMission[] }) {
  const caption = useId()
  const placed = missions.flatMap((m) => m.areas.map((area) => ({ ...area, label: String(m.number), title: m.title })))
  if (missions.length === 0) return null
  if (!mapSheet(map.worldName) || placed.length === 0) return heading ? <p className="muted">{map.label}: no map to show.</p> : null
  return (
    <figure className="sides-map">
      <SheetCut
        map={map.worldName}
        metres={map.worldSize}
        points={placed.flatMap((p) => [p.sw, p.ne])}
        least={LEAST}
        caption={caption}
        draw={(u, down) => {
          const marks = placed.map((p) => ({ ...p, x: (p.sw[0] + p.ne[0]) / 2, y: down((p.sw[1] + p.ne[1]) / 2) }))
          return (
            <>
              {marks.map((m, n) => (
                <g key={n} className="mission-area">
                  <title>{`${m.label}. ${m.title}`}</title>
                  <rect x={m.sw[0]} y={down(m.ne[1])} width={m.ne[0] - m.sw[0]} height={m.ne[1] - m.sw[1]} strokeWidth={u * 0.35} />
                  <circle cx={m.x} cy={m.y} r={u * 0.8} />
                </g>
              ))}
              <MarkLabels marks={placeLabels(marks, u)} u={u} />
            </>
          )
        }}
      />
      <figcaption id={caption}>
        <span>
          {heading && <strong>{map.label}. </strong>}
          Each number is a mission in the list below, at the 1 km squares its tasks were in.
        </span>
      </figcaption>
    </figure>
  )
}
