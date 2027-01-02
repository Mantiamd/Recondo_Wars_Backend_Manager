import { useEffect, useRef, useState } from 'react'
import type { MissionView, WorldView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import type { RosterView } from '../../shared/roster'
import { dayOf } from '../../shared/mission'
import { nameOf } from '../../shared/world'
import { campaignChanged } from '../campaignChanged'

// Who is going, on Home: everyone in the campaign and on the roster in one list, ticked as on the ground or in support
// and never both (the user, 1 January 2027: a callsign takes whoever plays that night, from any group). The group each
// belongs to is only a label. A roster member who is not in this campaign yet is brought in when sent out.

// A person of the campaign by record id, or a roster member not in it yet by roster id.
type Who = number | string
export interface Crew {
  ground: Who[]
  support: Who[]
}

interface Row {
  who: Who
  name: string
  group: string
  wounded: boolean
}

const fit = (world: WorldView) => world.state.person.filter((p) => p.values.status === 'active' || p.values.status === 'wounded')

export const noCrew: Crew = { ground: [], support: [] }

// A crew from record ids, without anyone who can no longer go.
export function crewOf(world: WorldView, ground: readonly number[], support: readonly number[]): Crew {
  const able = new Set(fit(world).map((p) => p.id))
  return { ground: ground.filter((id) => able.has(id)), support: support.filter((id) => able.has(id)) }
}

export function useRoster(campaign: CampaignSummary, world: WorldView): RosterView | undefined {
  const [roster, setRoster] = useState<RosterView>()
  // Asked again when someone joins the campaign: they are then no longer outside it.
  const count = world.state.person.length
  useEffect(() => {
    void window.rwbm.roster().then(setRoster)
  }, [campaign.id, count])
  return roster
}

function rowsOf(campaign: CampaignSummary, world: WorldView, roster: RosterView | undefined): Row[] {
  const teamName = new Map(world.state.team.map((t) => [t.id, nameOf('team', t.values)]))
  const inside = fit(world).map((p) => ({
    who: p.id as Who,
    name: [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '),
    group: teamName.get(p.values.team as number) ?? '',
    wounded: p.values.status === 'wounded'
  }))
  const members = new Set(world.state.person.map((p) => p.values.member).filter(Boolean))
  const groupName = new Map((roster?.teams ?? []).map((t) => [t.id, t.name]))
  const outside = (roster?.members ?? [])
    .filter((m) => m.inGroup && !members.has(m.id) && !m.campaigns.some((c) => c.id === campaign.id))
    .map((m) => ({ who: m.id as Who, name: m.name, group: (m.team && groupName.get(m.team)) || '', wounded: false }))
  // By group, those in none last, and by name within it.
  return [...inside, ...outside].sort((a, b) => Number(a.group === '') - Number(b.group === '') || a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
}

const WAYS = [
  { key: 'ground', label: 'On the ground' },
  { key: 'support', label: 'In support' }
] as const

export function CrewTable({ campaign, world, value, onChange }: { campaign: CampaignSummary; world: WorldView; value: Crew; onChange: (next: Crew) => void }) {
  const roster = useRoster(campaign, world)
  const rows = rowsOf(campaign, world, roster)
  if (rows.length === 0) return <p className="warning-text">No one is on the roster yet. Add your players on Campaign Setup.</p>
  const tick = (way: 'ground' | 'support', who: Who, on: boolean) => {
    const without = { ground: value.ground.filter((w) => w !== who), support: value.support.filter((w) => w !== who) }
    onChange(on ? { ...without, [way]: [...without[way], who] } : without)
  }
  // Two columns, so a whole platoon is seen at once.
  const half = rows.length > 5 ? Math.ceil(rows.length / 2) : rows.length
  return (
    <div className="home-grid">
      {[rows.slice(0, half), rows.slice(half)]
        .filter((list) => list.length > 0)
        .map((list, i) => (
          <table key={i} className="home-who">
            <thead>
              <tr>
                <th>Name</th>
                {WAYS.map((w) => (
                  <th key={w.key}>{w.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.who}>
                  <td>
                    {r.name} <span className="muted">{r.group}</span>
                    {r.wounded && <span className="warning-text"> wounded</span>}
                  </td>
                  {WAYS.map((w) => (
                    <td key={w.key}>
                      <label>
                        <input type="checkbox" aria-label={`${r.name}, ${w.label.toLowerCase()}`} checked={value[w.key].includes(r.who)} onChange={(e) => tick(w.key, r.who, e.target.checked)} />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </div>
  )
}

export type Mustered = { ok: true; ground: number[]; support: number[]; world?: WorldView } | { ok: false; message: string }

// The crew as record ids, with anyone not in the campaign yet brought in from the roster first. They go with the
// callsign without joining any team of the campaign.
export async function muster(campaignId: string, crew: Crew): Promise<Mustered> {
  const joining = [...crew.ground, ...crew.support].filter((w): w is string => typeof w === 'string')
  const numbers = (list: Who[], of: Map<unknown, number>) => list.flatMap((w) => (typeof w === 'number' ? [w] : of.has(w) ? [of.get(w)!] : []))
  if (joining.length === 0) return { ok: true, ground: numbers(crew.ground, new Map()), support: numbers(crew.support, new Map()) }
  const added = await window.rwbm.addFromRoster(campaignId, joining, 'none')
  if (!added.ok) return added
  const world = await window.rwbm.world(campaignId)
  const byMember = new Map((world?.state.person ?? []).map((p) => [p.values.member as unknown, p.id]))
  if (joining.some((id) => !byMember.has(id))) return { ok: false, message: 'Not everyone ticked could be brought in from the roster. Look at Task Organization, then try again.' }
  return { ok: true, ground: numbers(crew.ground, byMember), support: numbers(crew.support, byMember), ...(world ? { world } : {}) }
}

// Who goes on a mission already planned or played, each change kept at once: someone stood in, or did not make it.
export function CrewEditor({ campaign, mission, world, setWorld, reload }: { campaign: CampaignSummary; mission: MissionView; world: WorldView; setWorld: (world: WorldView) => void; reload: () => Promise<void> }) {
  const m = mission.mission
  // Someone lost on an earlier day is not in the list but stays in the mission's record; before day 1 they cannot go.
  const saved = (): Crew => (m.status === 'draft' && dayOf(m) === 1 ? crewOf(world, m.party ?? [], m.support ?? []) : { ground: m.party ?? [], support: m.support ?? [] })
  const [crew, setCrew] = useState<Crew>(saved)
  const [problem, setProblem] = useState<string>()
  // One change at a time, in the order they were made.
  const last = useRef<Promise<void>>(Promise.resolve())
  const save = async (next: Crew) => {
    const ready = await muster(campaign.id, next)
    const result = ready.ok ? await window.rwbm.setMissionParty(campaign.id, m.team ?? mission.workingTeam ?? 0, ready.ground, ready.support) : ready
    if (ready.ok && ready.world) setWorld(ready.world)
    if (!result.ok) {
      setProblem(result.message)
      setCrew(saved())
      return
    }
    setProblem(undefined)
    if (ready.ok) setCrew((now) => (now === next ? { ground: ready.ground, support: ready.support } : now))
    await reload()
    campaignChanged()
  }
  return (
    <>
      <CrewTable
        campaign={campaign}
        world={world}
        value={crew}
        onChange={(next) => {
          setCrew(next)
          last.current = last.current.then(() => save(next))
        }}
      />
      {problem && <p className="issues error">✗ {problem}</p>}
    </>
  )
}
