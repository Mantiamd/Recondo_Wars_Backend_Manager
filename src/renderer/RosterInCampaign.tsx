import { useEffect, useState } from 'react'
import type { WorldView } from '../shared/api'
import type { CampaignSummary } from '../shared/campaign'
import { memberOf, rosterTeamOf, type LinkPlan, type Roster } from '../shared/roster'
import { BUTTONS } from '../shared/guide'
import { campaignChanged } from './Guide'

// The roster inside a campaign (docs/ROSTER_PROPOSAL.md), on Campaign Setup's team step and on Task Organization:
// Link to the roster for people typed in by hand (their records, ranks and statuses are kept), and Bring in from the
// roster for those not yet in this campaign.
export function RosterInCampaign({ campaign, world, onView }: { campaign: CampaignSummary; world: WorldView; onView: (view: WorldView) => void }) {
  const [plan, setPlan] = useState<LinkPlan & { roster: Roster }>()
  const [answers, setAnswers] = useState<{ teams: Record<string, string>; people: Record<string, string> }>({ teams: {}, people: {} })
  const [chosen, setChosen] = useState<string[]>([])
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)

  const load = () => void window.rwbm.rosterLinkPlan(campaign.id).then(setPlan)
  useEffect(load, [campaign.id, world.events.length])
  if (!plan) return null

  const after = async (result: { ok: true; message: string } | { ok: false; message: string }) => {
    setBusy(false)
    setMessage({ ok: result.ok, text: result.message })
    if (!result.ok) return
    const fresh = await window.rwbm.world(campaign.id)
    if (fresh) onView(fresh)
    setChosen([])
    load()
    campaignChanged()
  }
  const unlinked = plan.teams.length + plan.people.length
  const teamName = (id: string | null) => plan.roster.teams.find((t) => t.id === id)?.name ?? 'No team'
  // Two of one name are told apart by their team.
  const memberName = (id: string) => {
    const m = plan.roster.members.find((x) => x.id === id)
    return m ? `${m.name}, ${teamName(m.team)}` : id
  }
  const inCampaign = new Set(world.state.person.map(memberOf).filter(Boolean))
  const linkedTeams = world.state.team.some((t) => rosterTeamOf(t))
  const waiting = plan.roster.members.filter((m) => m.inGroup && !inCampaign.has(m.id))
  const teams = [...new Set(waiting.map((m) => m.team))]

  return (
    <section className="panel">
      <h2>Roster</h2>
      {unlinked > 0 && (
        <>
          <p>
            {unlinked} {unlinked === 1 ? 'record here is' : 'records here are'} not on the roster yet. Link them, and their names and teams are kept with the
            roster from then on; their ranks, statuses and missions stay as they are here.
          </p>
          <ul>
            {[...plan.teams.map((t) => ({ kind: 'teams' as const, ...t, names: (id: string) => teamName(id) })), ...plan.people.map((p) => ({ kind: 'people' as const, ...p, names: memberName }))].map((r) => (
              <li key={`${r.kind}${r.id}`}>
                <strong>{r.name}</strong>
                {r.kind === 'teams' ? ' (team)' : ''}:{' '}
                {r.candidates.length > 1 ? (
                  <select value={answers[r.kind][String(r.id)] ?? ''} onChange={(e) => setAnswers({ ...answers, [r.kind]: { ...answers[r.kind], [String(r.id)]: e.target.value } })}>
                    <option value="">Choose which one…</option>
                    {r.candidates.map((c, i) => (
                      <option key={c} value={c}>
                        {r.kind === 'teams' ? `${r.names(c)} (${i + 1})` : r.names(c)}
                      </option>
                    ))}
                    <option value="new">Someone new: add to the roster</option>
                  </select>
                ) : r.match ? (
                  <span className="muted">the roster&apos;s {r.names(r.match)}</span>
                ) : (
                  <span className="muted">added to the roster</span>
                )}
              </li>
            ))}
          </ul>
          <div className="button-row">
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void window.rwbm.linkToRoster(campaign.id, answers).then(after)
              }}
            >
              Link to the roster
            </button>
          </div>
        </>
      )}
      {unlinked === 0 && waiting.length > 0 && (
        <>
          <p className="muted">
            {linkedTeams || world.state.person.length > 0 ? 'On the roster but not in this campaign:' : 'Who is playing? Tick them and bring them in, with their teams.'}
          </p>
          {teams.map((team) => (
            <div key={team ?? 'none'}>
              <strong>{teamName(team)}</strong>
              {waiting
                .filter((m) => m.team === team)
                .map((m) => (
                  <label key={m.id} style={{ display: 'block' }}>
                    <input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m.id] : chosen.filter((c) => c !== m.id))} /> {m.name}
                  </label>
                ))}
            </div>
          ))}
          <div className="button-row">
            <button className="secondary" onClick={() => setChosen(waiting.map((m) => m.id))}>
              Tick everyone
            </button>
            <button
              disabled={busy || chosen.length === 0}
              onClick={() => {
                setBusy(true)
                void window.rwbm.addFromRoster(campaign.id, chosen).then(after)
              }}
            >
              {BUTTONS.bringIn}
            </button>
          </div>
        </>
      )}
      {unlinked === 0 && waiting.length === 0 && (
        <p className="muted">
          {plan.roster.members.length === 0 ? 'The roster is empty. Add your group under Roster on the main menu, or add people below and link them to the roster.' : 'Everyone on the roster is in this campaign.'}
        </p>
      )}
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
