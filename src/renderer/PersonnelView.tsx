import { useEffect, useState } from 'react'
import type { BoardPerson, BoardPersonPage, BoardWallEntry } from '../shared/board'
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

// The board's Roster (the user, 13 December 2026: the Roster, the player pages and The Wall as one): everyone in the
// group, this team first, with their picture, team, position and status in this campaign and the times each has been
// killed across all campaigns. A row with a player page opens it. Pages and The Wall are joined by name, as the board
// carries no roster ids; someone on The Wall with no part in this campaign still has a row. A board without pages
// (no roster behind the campaign) lists the team as before.
export function RosterTable({ team, roster, pages, wall }: { team: string; roster: BoardPerson[]; pages?: BoardPersonPage[]; wall?: BoardWallEntry[] }) {
  const [open, setOpen] = useState<number>()
  // /me in Discord links to the board with #people (the Roster's place now).
  useEffect(() => {
    if (location.hash === '#people') document.getElementById('people')?.scrollIntoView()
  }, [])
  const killed = new Map((wall ?? []).map((w) => [w.name, w.killed]))
  interface Row {
    key: string
    name: string
    rank: string
    team: string
    position: string
    status: string
    killed?: number
    picture?: string
    page?: BoardPersonPage
  }
  const rows: Row[] = pages
    ? pages.map((p) => ({ key: `p${p.person}`, name: p.name, rank: p.rank, team: p.team, position: p.position, status: p.status, killed: killed.get(p.name) ?? p.career.killed, ...(p.picture ? { picture: p.picture } : {}), page: p }))
    : roster.map((p, i) => ({ key: `r${i}`, name: p.name, rank: p.rank, team, position: p.role, status: p.status, ...(killed.has(p.name) ? { killed: killed.get(p.name)! } : {}) }))
  const named = new Set(rows.map((r) => r.name))
  for (const [i, w] of (wall ?? []).entries()) if (!named.has(w.name)) rows.push({ key: `w${i}`, name: w.name, rank: '', team: w.team, position: '', status: '', killed: w.killed, ...(w.picture ? { picture: w.picture } : {}) })
  const order = (r: Row) => (r.team === team ? 0 : r.team ? 1 : 2)
  rows.sort((a, b) => order(a) - order(b) || a.team.localeCompare(b.team) || a.name.localeCompare(b.name))
  if (rows.length === 0) return <p className="muted">Nobody yet.</p>
  const shown = rows.find((r) => r.page && r.page.person === open)?.page
  return (
    <>
      {shown && <PersonPage page={shown} onClose={() => setOpen(undefined)} />}
      <table className="the-wall">
        <thead>
          <tr>
            <th />
            <th>Name</th>
            <th>Team</th>
            <th>Position</th>
            <th>Status</th>
            <th>Times killed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.page ? 'clickable' : undefined} style={r.page ? { cursor: 'pointer' } : undefined} onClick={r.page ? () => setOpen(r.page!.person === open ? undefined : r.page!.person) : undefined} title={r.page ? 'Open their page' : undefined}>
              <td>
                <PlayerPicture src={r.picture} name={r.name} size={28} />
              </td>
              <td>
                {r.page ? <button className="link">{[r.rank, r.name].filter(Boolean).join(' ')}</button> : [r.rank, r.name].filter(Boolean).join(' ')}
                {r.page && r.page.roles.length > 0 && <span className="muted"> · {r.page.roles.join(' · ')}</span>}
              </td>
              <td className="muted">{r.team || '—'}</td>
              <td>{r.position || '—'}</td>
              <td>{r.status || '—'}</td>
              <td>{r.killed ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
