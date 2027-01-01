import { useEffect, useState } from 'react'
import type { MissionView, WorldView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { isPatrolTeam, isSupportTeam, nameOf } from '../../shared/world'
import { campaignChanged } from '../Guide'
import { TeamPatch, usePatches } from '../TeamPatch'
import type { RosterView } from '../../shared/roster'
import type { Note } from '../runs'
import { useUnsaved } from '../unsaved'
import { Message } from './playParts'

// Who goes out: one team, and a tick for each person who goes. A team's own people are listed first and ticked
// when the team is chosen; anyone else active can go with them as a straphanger, from another team or from the
// roster (docs/ROSTER_PROPOSAL.md section 4; brought into the campaign first). Those in support (pilots, boat crews)
// are ticked apart: they do not go on the ground. A support team's people are listed there first, then anyone else who
// is not in the team going out, since a group's players may fly one session and walk the next (the user, 30 December
// 2026: JSAR plays as RT Ohio, and its pilots as Covey). Someone goes one way or the other, never both: a tick in one
// list takes them out of the other. Used before the mission on the S-3 Shop and after it on After Action, for someone
// who did not make the session.
export function PartyPicker({
  campaign,
  mission,
  world: given,
  onSaved,
  onWorld,
  locked
}: {
  campaign: CampaignSummary
  mission: MissionView
  world: WorldView
  onSaved: () => Promise<void>
  // The screen's own world, given the person brought in here so it lists them too (casualties, the next picker).
  onWorld?: (world: WorldView) => void
  locked?: string
}) {
  // The world as given, or as it is after someone was brought in from the roster here.
  const [broughtIn, setBroughtIn] = useState<WorldView>()
  const world = broughtIn ?? given
  const [roster, setRoster] = useState<RosterView>()
  useEffect(() => {
    void window.rwbm.roster().then(setRoster)
  }, [])
  const patches = usePatches(campaign.id)
  const teams = world.state.team.filter(isPatrolTeam)
  const supportTeams = new Set(world.state.team.filter((t) => t.values.status === 'active' && isSupportTeam(t)).map((t) => t.id))
  const fit = world.state.person.filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
  const m = mission.mission
  const [team, setTeam] = useState<number | undefined>(mission.workingTeam ?? m.team ?? (teams.length === 1 ? teams[0]!.id : undefined))
  const membersOf = (id: number | undefined) => fit.filter((p) => p.values.team === id).map((p) => p.id)
  const [party, setParty] = useState<number[]>(m.party ?? membersOf(team))
  const [support, setSupport] = useState<number[]>(m.support ?? [])
  const [note, setNote] = useState<Note>()
  const same = (a: number[], b: number[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  const saved = m.team === team && same(m.party ?? [], party) && same(m.support ?? [], support)
  // The ticks it opens with are the app's own until someone changes one.
  const [touched, setTouched] = useState(false)
  useUnsaved('who is going', touched && !saved && locked === undefined)

  if (teams.length === 0) {
    return <p className="warning-text">No active team in the task organization. Add one under Team Room → Task Organization.</p>
  }
  const own = fit.filter((p) => p.values.team === team)
  const flyers = fit.filter((p) => supportTeams.has(p.values.team as number))
  const others = fit.filter((p) => p.values.team !== team && !flyers.includes(p))
  const tick = (id: number, on: boolean) => {
    setTouched(true)
    setParty(on ? [...party, id] : party.filter((p) => p !== id))
    if (on) setSupport(support.filter((p) => p !== id))
  }
  const tickSupport = (id: number, on: boolean) => {
    setTouched(true)
    setSupport(on ? [...support, id] : support.filter((p) => p !== id))
    if (on) setParty(party.filter((p) => p !== id))
  }
  const row = (p: (typeof fit)[number], inSupport = false) => (
    <label key={p.id}>
      <input
        type="checkbox"
        checked={(inSupport ? support : party).includes(p.id)}
        disabled={locked !== undefined}
        onChange={(e) => (inSupport ? tickSupport : tick)(p.id, e.target.checked)}
      />{' '}
      {[p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ')}
      {p.values.role ? <span className="muted"> · {String(p.values.role)}</span> : null}
      {p.values.status === 'wounded' ? <span className="warning-text"> · wounded</span> : null}
    </label>
  )
  // Roster members in the group who are not in this campaign yet.
  const outside = (roster?.members ?? []).filter((r) => r.inGroup && !r.campaigns.some((c) => c.id === campaign.id))
  const bringIn = async (memberId: string) => {
    // A straphanger goes with the team without joining it, or any team.
    const result = await window.rwbm.addFromRoster(campaign.id, [memberId], 'none')
    if (!result.ok) return setNote({ ok: false, text: result.message })
    const fresh = await window.rwbm.world(campaign.id)
    if (fresh) {
      setBroughtIn(fresh)
      onWorld?.(fresh)
    }
    const person = fresh?.state.person.find((p) => p.values.member === memberId)
    if (person) tick(person.id, true)
    void window.rwbm.roster().then(setRoster)
    campaignChanged()
  }
  const save = async () => {
    if (team === undefined) return
    const result = await window.rwbm.setMissionParty(campaign.id, team, party, support)
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setNote({ ok: true, text: 'Saved.' })
    await onSaved()
    campaignChanged()
  }

  return (
    <div className="party">
      <label className="field">
        <span>
          <TeamPatch src={team !== undefined ? patches[team] : undefined} />
          Team
        </span>
        <select
          value={team ?? ''}
          disabled={locked !== undefined || mission.workingTeam !== undefined}
          title={mission.workingTeam !== undefined && teams.length > 1 ? 'Switch teams with “Working as” at the top of the window.' : undefined}
          onChange={(e) => {
            const id = Number(e.target.value)
            setTouched(true)
            setTeam(id)
            setParty(membersOf(id))
            // The new team's own people go with it, so none of them stays in support.
            setSupport(support.filter((p) => !membersOf(id).includes(p)))
          }}
        >
          {team === undefined && <option value="">Choose…</option>}
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {nameOf('team', t.values)}
            </option>
          ))}
        </select>
      </label>
      {team !== undefined && (
        <div className="check-column">
          {own.length > 0 ? own.map((p) => row(p)) : <p className="muted">No one is listed in this team. Tick who goes below, or add people under Task Organization.</p>}
          {others.length > 0 && (
            <details open={party.some((id) => others.some((p) => p.id === id))}>
              <summary>Straphangers from another team</summary>
              {others.map((p) => row(p))}
            </details>
          )}
          {flyers.length + others.length > 0 && (
            <details open={support.length > 0}>
              <summary>In support: pilots and boat crews{support.length > 0 ? ` (${support.length})` : ''}</summary>
              {[...flyers, ...others].map((p) => row(p, true))}
            </details>
          )}
          {outside.length > 0 && !locked && (
            <details>
              <summary>Straphangers from the roster, not in this campaign</summary>
              {outside.map((r) => (
                <div key={r.id}>
                  {r.name}{' '}
                  <button className="link" onClick={() => void bringIn(r.id)}>
                    Bring In and Tick
                  </button>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {locked ? (
        <p className="muted">{locked}</p>
      ) : (
        <div className="button-row">
          <button className={saved ? 'secondary' : undefined} onClick={() => void save()} disabled={team === undefined || party.length === 0 || saved}>
            {saved ? 'Saved' : 'Save Who Is Going'}
          </button>
        </div>
      )}
      <Message note={note} />
    </div>
  )
}
