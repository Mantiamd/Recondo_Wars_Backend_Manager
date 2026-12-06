import { useEffect, useState } from 'react'
import type { BoardPersonPage, BoardWallEntry } from '../shared/board'
import type { Personnel, ServiceCounts } from '../shared/personnel'

// The players' pages and The Wall (docs/PLAYER_PAGES_PROPOSAL.md). The same view is the Personnel screen in the app
// and a part of the team boards on the players' page, so it may import only types (tests/webBundle.test.ts).

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function countsText(c: ServiceCounts): string {
  return [
    plural(c.missions, 'mission'),
    `${plural(c.days, 'day')} in the field`,
    ...(c.ronNights > 0 ? [plural(c.ronNights, 'RON night')] : []),
    ...(c.support > 0 ? [plural(c.support, 'support sortie')] : []),
    `wounded ${c.wounded}×`,
    `killed ${c.killed}×`,
    ...(c.missing > 0 ? [`missing ${c.missing}×`] : [])
  ].join(' · ')
}

// The app's pages in the board's shape, with every mission by name: the app is not a team's board.
export function pagesFromPersonnel(personnel: Personnel): BoardPersonPage[] {
  return personnel.pages.map((p) => ({
    person: p.person,
    name: p.here.personName,
    rank: p.here.rank,
    team: p.here.team,
    position: p.here.position,
    status: p.here.status,
    ...(p.member?.picture ? { picture: p.member.picture } : {}),
    roles: p.member?.roles ?? [],
    ...(p.member?.pageNotes ? { notes: p.member.pageNotes } : {}),
    here: p.here.counts,
    career: { ...p.career.counts, campaigns: p.career.campaigns },
    ...(p.here.missions.length > 0 ? { missions: p.here.missions.map((m) => ({ title: m.title, days: m.days, as: m.as })) } : {})
  }))
}

export function PlayerPicture({ src, name, size = 72 }: { src: string | undefined; name: string; size?: number }) {
  if (!src) {
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((w) => w[0]!.toUpperCase())
      .join('')
    return (
      <div className="player-picture empty" style={{ width: size, height: Math.round(size * 1.25) }} aria-hidden>
        {initials}
      </div>
    )
  }
  return <img className="player-picture" src={src} alt={name} width={size} height={Math.round(size * 1.25)} />
}

function PersonPage({ page, onClose }: { page: BoardPersonPage; onClose: () => void }) {
  return (
    <div className="person-page result">
      <div className="person-page-head">
        <PlayerPicture src={page.picture} name={page.name} size={120} />
        <div>
          <h3>{[page.rank, page.name].filter(Boolean).join(' ')}</h3>
          <p className="muted">
            {[page.team, page.position].filter(Boolean).join(' · ')} {page.status && `(${page.status})`}
          </p>
          {page.roles.length > 0 && (
            <p>
              {page.roles.map((r) => (
                <span key={r} className="role-tag">
                  {r}
                </span>
              ))}
            </p>
          )}
        </div>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
      {page.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{page.notes}</p>}
      <h4>This campaign</h4>
      <p>{countsText(page.here)}</p>
      <h4>Whole record{page.career.campaigns > 1 ? `, ${plural(page.career.campaigns, 'campaign')}` : ''}</h4>
      <p>{countsText(page.career)}</p>
      {page.missions && page.missions.length > 0 && (
        <>
          <h4>Missions</h4>
          <ul>
            {page.missions.map((m, i) => (
              <li key={i}>
                {m.title} ({plural(m.days, 'day')}
                {m.as === 'support' ? ', in support' : ''})
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

export function PersonnelPages({ pages }: { pages: BoardPersonPage[] }) {
  const [open, setOpen] = useState<number>()
  // /me in Discord links to the board with #people: bring the pages into view once the board is open.
  useEffect(() => {
    if (location.hash === '#people') document.getElementById('people')?.scrollIntoView()
  }, [])
  const teams = [...new Set(pages.map((p) => p.team))]
  if (pages.length === 0) return <p className="muted">Nobody in this campaign yet.</p>
  const shown = pages.find((p) => p.person === open)
  return (
    <>
      {shown && <PersonPage page={shown} onClose={() => setOpen(undefined)} />}
      {teams.map((team) => (
        <div key={team || '-'}>
          <h3>{team || 'No team'}</h3>
          <div className="person-cards">
            {pages
              .filter((p) => p.team === team)
              .map((p) => (
                <button key={p.person} className={`person-card${p.person === open ? ' open' : ''}`} onClick={() => setOpen(p.person === open ? undefined : p.person)}>
                  <PlayerPicture src={p.picture} name={p.name} />
                  <span className="person-card-name">{[p.rank, p.name].filter(Boolean).join(' ')}</span>
                  {p.roles.length > 0 && <span className="muted">{p.roles.join(' · ')}</span>}
                  <span className="muted">
                    {plural(p.career.missions, 'mission')}
                    {p.status && p.status !== 'active' ? ` · ${p.status}` : ''}
                  </span>
                </button>
              ))}
          </div>
        </div>
      ))}
    </>
  )
}

// The Wall: every player in the group and the times each has been killed, across all campaigns.
export function TheWall({ wall }: { wall: BoardWallEntry[] }) {
  if (wall.length === 0) return <p className="muted">Nobody on the roster yet.</p>
  return (
    <table className="the-wall">
      <thead>
        <tr>
          <th />
          <th>Name</th>
          <th>Team</th>
          <th>Times killed</th>
        </tr>
      </thead>
      <tbody>
        {wall.map((w, i) => (
          <tr key={i}>
            <td>
              <PlayerPicture src={w.picture} name={w.name} size={28} />
            </td>
            <td>{w.name}</td>
            <td className="muted">{w.team || '—'}</td>
            <td>{w.killed}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
