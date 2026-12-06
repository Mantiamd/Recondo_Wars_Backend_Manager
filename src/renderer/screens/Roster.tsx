import { Fragment, useEffect, useRef, useState } from 'react'
import type { Career } from '../../shared/personnel'
import { PAGE_NOTES_LIMIT, ROLE_LENGTH, ROLES_LIMIT, type RosterMemberView, type RosterResult, type RosterView } from '../../shared/roster'
import { RosterDiscord } from './RosterDiscord'
import { makePatch, makePicture, TeamPatch } from '../TeamPatch'
import { PlayerPicture } from '../PersonnelView'

// The roster on the main menu (docs/ROSTER_PROPOSAL.md): the group's teams and members, kept on this PC and shared
// by every campaign and single mission. A name or team changed here changes in every campaign the member is in
// (shown in each campaign's Duty Log as from the roster); status stays each campaign's own.
export function RosterScreen({ onBack }: { onBack: () => void }) {
  const [view, setView] = useState<RosterView>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [newTeam, setNewTeam] = useState('')
  const [newMember, setNewMember] = useState({ name: '', team: '' })
  const [showLeft, setShowLeft] = useState(false)
  // The player whose page is open, and every player's record (worked out from the campaigns on this PC).
  const [page, setPage] = useState<string>()
  const [careers, setCareers] = useState<Record<string, Career>>({})

  useEffect(() => {
    void window.rwbm.roster().then(setView)
    void window.rwbm.careers().then(setCareers)
  }, [])

  const run = async (call: () => Promise<RosterResult>, done?: () => void) => {
    setMessage(undefined)
    const result = await call()
    if (!result.ok) return setMessage({ ok: false, text: result.message })
    setView(result.view)
    done?.()
  }
  if (!view) return <section className="panel">Loading…</section>

  const members = view.members.filter((m) => showLeft || m.inGroup)
  const saveMember = (m: RosterMemberView, change: Partial<RosterMemberView>) =>
    void run(() => window.rwbm.saveRosterMember({ id: m.id, name: m.name, team: m.team, notes: m.notes, inGroup: m.inGroup, ...change }))

  return (
    <div className="start">
      <header className="start-title">
        <div>
          <h1>Roster</h1>
          <p className="muted">
            Your group&apos;s teams and players, for every campaign and single mission. Change a name or team here and it changes in every campaign they are
            in. Whether someone is wounded or killed stays each campaign&apos;s own.
          </p>
        </div>
        <button className="secondary" onClick={onBack}>
          ◀ Back
        </button>
      </header>

      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}

      <section className="panel">
        <h2>Teams</h2>
        <p className="muted">
          A team&apos;s patch shows beside its name in every campaign, on its board on the web, and on its posts in its Discord channel. A square PNG with a
          transparent background looks best; it is shrunk to 256 pixels.
        </p>
        {view.teams.length === 0 && <p className="muted">No teams yet.</p>}
        <table>
          <tbody>
            {view.teams.map((t) => (
              <tr key={t.id}>
                <td>
                  {t.patch ? <TeamPatch src={t.patch} size={40} name={t.name} /> : <span className="muted">No patch</span>}
                </td>
                <td>
                  <PatchUpload
                    label={t.patch ? 'Change patch' : 'Upload patch'}
                    onPicked={(file) =>
                      void makePatch(file)
                        .then((patch) => run(() => window.rwbm.setTeamPatch(t.id, patch)))
                        .catch((error: unknown) => setMessage({ ok: false, text: error instanceof Error ? error.message : 'That picture could not be read.' }))
                    }
                  />{' '}
                  {t.patch && (
                    <button className="link" onClick={() => void run(() => window.rwbm.setTeamPatch(t.id, null))}>
                      Remove Patch
                    </button>
                  )}
                </td>
                <td>
                  <input
                    defaultValue={t.name}
                    aria-label="Team name"
                    onBlur={(e) => e.target.value.trim() !== t.name && void run(() => window.rwbm.saveRosterTeam({ ...t, name: e.target.value }))}
                  />
                </td>
                <td className="muted">
                  {t.members} {t.members === 1 ? 'player' : 'players'}
                </td>
                <td>
                  <button className="link" disabled={t.members > 0} title={t.members > 0 ? 'Move its players to another team first.' : undefined} onClick={() => void run(() => window.rwbm.removeRosterTeam(t.id))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="field-row">
          <input value={newTeam} maxLength={60} placeholder="New team's name" onChange={(e) => setNewTeam(e.target.value)} />
          <button disabled={newTeam.trim() === ''} onClick={() => void run(() => window.rwbm.saveRosterTeam({ name: newTeam }), () => setNewTeam(''))}>
            Add Team
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>Players</h2>
        <label>
          <input type="checkbox" checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} /> Show those who have left the group
        </label>
        {members.length === 0 && <p className="muted">No players yet.</p>}
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Team</th>
              <th>Discord</th>
              <th>In campaigns</th>
              <th>Page</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <Fragment key={m.id}>
              <tr className={m.inGroup ? undefined : 'muted'}>
                <td>
                  <input defaultValue={m.name} aria-label="Name" onBlur={(e) => e.target.value.trim() !== m.name && saveMember(m, { name: e.target.value })} />
                </td>
                <td>
                  <select value={m.team ?? ''} aria-label="Team" onChange={(e) => saveMember(m, { team: e.target.value || null })}>
                    <option value="">No team</option>
                    {view.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="muted">{m.discordName || '—'}</td>
                <td className="muted">{m.campaigns.length === 0 ? '—' : m.campaigns.map((c) => `${c.name} (${c.status})`).join(', ')}</td>
                <td>
                  <button className="link" onClick={() => setPage(page === m.id ? undefined : m.id)}>
                    {page === m.id ? 'Close Page' : 'Edit Page'}
                  </button>
                </td>
                <td>
                  <label title="Someone who has left keeps their place in old campaigns.">
                    <input type="checkbox" checked={m.inGroup} onChange={(e) => saveMember(m, { inGroup: e.target.checked })} /> In the group
                  </label>{' '}
                  {m.campaigns.length === 0 && (
                    <button className="link" onClick={() => window.confirm(`Remove ${m.name} from the roster?`) && void run(() => window.rwbm.removeRosterMember(m.id))}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
              {page === m.id && (
                <tr>
                  <td colSpan={6}>
                    <PageEditor member={m} career={careers[m.id]} onSave={(change) => saveMember(m, change)} onPicture={(picture) => void run(() => window.rwbm.setPlayerPicture(m.id, picture))} onProblem={(text) => setMessage({ ok: false, text })} />
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
        <div className="field-row">
          <input value={newMember.name} maxLength={60} placeholder="Player's name" onChange={(e) => setNewMember({ ...newMember, name: e.target.value })} />
          <select value={newMember.team} aria-label="Team" onChange={(e) => setNewMember({ ...newMember, team: e.target.value })}>
            <option value="">No team</option>
            {view.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            disabled={newMember.name.trim() === ''}
            onClick={() => void run(() => window.rwbm.saveRosterMember({ name: newMember.name, team: newMember.team || null }), () => setNewMember({ name: '', team: newMember.team }))}
          >
            Add Player
          </button>
        </div>
        <p className="muted">
          {view.members.filter((m) => m.inGroup).length} in the group, across {view.teams.length} {view.teams.length === 1 ? 'team' : 'teams'}
          {view.members.some((m) => m.inGroup && m.team === null) ? `; ${view.members.filter((m) => m.inGroup && m.team === null).length} with no team` : ''}.
        </p>
      </section>

      <RosterDiscord roster={view} onView={setView} />
    </div>
  )
}

// A player's page (docs/PLAYER_PAGES_PROPOSAL.md): picture, roles and notes, which every player reads in every
// campaign and on every board, and the record the app works out. The roster's own Notes are not on it.
function PageEditor({ member, career, onSave, onPicture, onProblem }: {
  member: RosterMemberView
  career: Career | undefined
  onSave: (change: Partial<RosterMemberView>) => void
  onPicture: (picture: string | null) => void
  onProblem: (text: string) => void
}) {
  const c = career?.counts
  return (
    <div className="person-page-head">
      <div style={{ flex: 'none' }}>
        <PlayerPicture src={member.picture || undefined} name={member.name} size={96} />
        <div>
          <PatchUpload
            label={member.picture ? 'Change Picture' : 'Upload Picture'}
            onPicked={(file) =>
              void makePicture(file)
                .then(onPicture)
                .catch((error: unknown) => onProblem(error instanceof Error ? error.message : 'That picture could not be read.'))
            }
          />
          {member.picture && (
            <button className="link" onClick={() => onPicture(null)}>
              Remove
            </button>
          )}
        </div>
      </div>
      <div>
        <label className="field">
          Roles <span className="muted">(tags, separated by commas: up to {ROLES_LIMIT}, e.g. RTO, Medic, Point)</span>
          <input
            key={member.roles.join(',')}
            defaultValue={member.roles.join(', ')}
            maxLength={ROLES_LIMIT * (ROLE_LENGTH + 2)}
            onBlur={(e) => {
              const roles = e.target.value.split(',').map((r) => r.trim()).filter(Boolean)
              if (roles.join(',') !== member.roles.join(',')) onSave({ roles })
            }}
          />
        </label>
        <label className="field">
          Notes on the page <span className="muted">(every player can read these, on every board)</span>
          <textarea key={member.pageNotes} defaultValue={member.pageNotes} rows={3} maxLength={PAGE_NOTES_LIMIT} onBlur={(e) => e.target.value.trim() !== member.pageNotes && onSave({ pageNotes: e.target.value })} />
        </label>
        {c && (
          <p className="muted">
            Record: {plural(c.missions, 'mission')}, {plural(c.days, 'day')} in the field, {plural(c.ronNights, 'RON night')}, {c.support} in support; wounded {c.wounded}×, killed {c.killed}×
            {c.missing > 0 ? `, missing ${c.missing}×` : ''}; {career.campaigns} {career.campaigns === 1 ? 'campaign' : 'campaigns'}
            {career.singles > 0 ? ` and ${career.singles} single ${career.singles === 1 ? 'mission' : 'missions'}` : ''}.
          </p>
        )}
      </div>
    </div>
  )
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

// A button that opens the file picker for a picture.
function PatchUpload({ label, onPicked }: { label: string; onPicked: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button className="secondary" onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onPicked(file)
        }}
      />
    </>
  )
}
