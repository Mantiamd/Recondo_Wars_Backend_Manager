import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RosterService } from '../src/main/roster'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { RosterStore } from '../src/main/storage/rosterStore'
import { WorldStore } from '../src/main/storage/worldStore'
import type { Mission } from '../src/shared/mission'
import { careerOf, serviceLine, serviceOf, shortTitle, timesBecame } from '../src/shared/personnel'
import { cleanMember, cleanRoles, isPicture } from '../src/shared/roster'

const MAP = 'rtbf_tien_giang'
const human = { actor: 'human' as const }

describe('player pages', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let store: RosterStore
  let days: Record<string, Mission[]>
  let roster: RosterService

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-personnel-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    store = new RosterStore(join(dir, 'roster.sqlite'))
    days = {}
    roster = new RosterService(campaigns, store, {}, (id) => days[id] ?? [])
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const day = (cycle: number, status: Mission['status'], extra: Partial<Mission>): Mission => ({ cycle, status, title: `Op ${cycle}`, map: MAP, guidance: '', instructions: [], sections: {}, notes: '', ...extra })

  it('counts missions once, the days out, RON nights and support, and deaths from the history', () => {
    const id = campaigns.create({ name: 'Delta', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', role: 'Point', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'update', table: 'person', id: 1, values: { status: 'wounded' } }, human)
    world.apply(id, { op: 'update', table: 'person', id: 1, values: { status: 'KIA' } }, human)
    const wrong = world.apply(id, { op: 'update', table: 'person', id: 1, values: { status: 'MIA' } }, human)
    if (!wrong.ok) throw new Error(wrong.message)
    // Set to MIA by mistake and corrected: neither counts.
    world.correct(id, wrong.event.id, { actor: 'human', reason: 'Typed the wrong status.' })
    const missions = [
      day(1, 'closed', { team: 1, party: [1], ron: true, brief: { title: 'Two nights out', sections: [], directorNotes: '', writtenAt: '' } }),
      day(2, 'closed', { team: 1, party: [1], firstCycle: 1, day: 2 }),
      day(3, 'closed', { team: 1, party: [], support: [1] }),
      day(4, 'draft', { team: 1, party: [1] }),
      day(5, 'void', { team: 1, party: [1] })
    ]
    const events = world.events(id)
    expect(timesBecame(events, 1, 'KIA')).toBe(1)
    expect(timesBecame(events, 1, 'MIA')).toBe(0)
    const here = serviceOf(campaigns.get(id)!, world.state(id)!, events, missions, 1)!
    expect(here).toMatchObject({ personName: 'Miller', rank: 'PO2', team: 'Alpha', position: 'Point', status: 'KIA', kind: 'campaign' })
    expect(here.counts).toEqual({ missions: 1, days: 2, ronNights: 1, support: 1, wounded: 1, killed: 1, missing: 0 })
    expect(here.missions).toEqual([
      { mission: 1, title: 'Two nights out', team: 1, days: 2, as: 'team' },
      { mission: 3, title: 'Op 3', team: 1, days: 1, as: 'support' }
    ])
    expect(serviceLine('PO2 Miller', 'Alpha', ['Point'], careerOf([here]))).toBe(
      '**PO2 Miller**, Alpha. Roles: Point. 1 mission (2 days in the field, 1 RON night), 1 support sortie, wounded 1×, killed 1× across 1 campaign.'
    )
  })

  it('names a mission by its operation, not the order’s whole title line', () => {
    expect(shortTitle("PATROL LEADER'S ORDER. Operation STOP THE BOATS AT THE FORK: destruction of the cache, grid 04840634. Issued 010600H")).toBe('Operation STOP THE BOATS AT THE FORK')
    expect(shortTitle('Two nights out')).toBe('Two nights out')
    expect(shortTitle('x'.repeat(100))).toHaveLength(80)
  })

  it('keeps roles, picture and page notes through an edit that does not give them, and checks them', () => {
    expect(cleanRoles([' RTO ', 'rto', 'Medic', '', 7, 'x'.repeat(40)])).toEqual(['RTO', 'Medic', 'x'.repeat(30)])
    expect(isPicture('data:image/jpeg;base64,AAAA')).toBe(true)
    expect(isPicture('data:image/png;base64,AAAA')).toBe(false)
    const made = roster.saveMember({ name: 'Miller', roles: ['RTO'], pageNotes: 'Carries the radio.' })
    if (!made.ok) throw new Error(made.message)
    const member = made.view.members[0]!
    expect(roster.setPicture(member.id, 'data:image/jpeg;base64,AAAA')).toMatchObject({ ok: true })
    // A name edit (as the roster screen, a link or a campaign's edit sends it) keeps the page.
    expect(roster.saveMember({ id: member.id, name: 'Miller J.', team: null, notes: 'private', inGroup: true })).toMatchObject({ ok: true })
    expect(roster.roster().members[0]).toMatchObject({ name: 'Miller J.', roles: ['RTO'], pageNotes: 'Carries the radio.', picture: 'data:image/jpeg;base64,AAAA', notes: 'private' })
    const checked = cleanMember({ id: member.id, name: 'Miller J.', roles: [] }, roster.roster())
    expect('value' in checked && checked.value.roles).toEqual([])
  })

  it('adds a player’s record up across campaigns, keeps a deleted campaign’s part, and builds The Wall', () => {
    const made = roster.saveMember({ name: 'Miller' })
    if (!made.ok) throw new Error(made.message)
    const member = made.view.members[0]!.id
    roster.saveMember({ name: 'Ruiz' })
    const campaignWith = (name: string, killed: boolean) => {
      const id = campaigns.create({ name, profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
      expect(roster.addToCampaign(id, [member], 'none')).toMatchObject({ ok: true })
      const person = world.state(id)!.person[0]!.id
      days[id] = [day(1, 'closed', { party: [person] })]
      if (killed) world.apply(id, { op: 'update', table: 'person', id: person, values: { status: 'KIA' } }, human)
      return id
    }
    // Private fields never reach a page.
    roster.saveMember({ id: member, name: 'Miller', team: null, notes: 'PRIVATE ROSTER NOTE', inGroup: true })
    const first = campaignWith('First', true)
    const second = campaignWith('Second', true)
    expect(roster.careers().get(member)!.counts).toMatchObject({ missions: 2, killed: 2 })
    expect(roster.careers().get(member)!.campaigns).toBe(2)

    const personnel = roster.personnel(second)!
    expect(personnel.pages).toHaveLength(1)
    expect(personnel.pages[0]!.here.counts.killed).toBe(1)
    expect(personnel.pages[0]!.career.counts.killed).toBe(2)
    expect(personnel.wall.map((w) => [w.name, w.killed])).toEqual([
      ['Miller', 2],
      ['Ruiz', 0]
    ])

    // A change since the record was last read is seen at once.
    const ruiz = roster.roster().members.find((m) => m.name === 'Ruiz')!.id
    expect(roster.addToCampaign(second, [ruiz], 'none')).toMatchObject({ ok: true })
    const ruizHere = world.state(second)!.person.find((p) => p.values.member === ruiz)!.id
    world.apply(second, { op: 'update', table: 'person', id: ruizHere, values: { status: 'KIA', notes: 'PRIVATE PERSON NOTE' } }, human)
    expect(roster.careers().get(ruiz)!.counts.killed).toBe(1)
    expect(roster.personnel(second)!.wall.map((w) => [w.name, w.killed])).toEqual([
      ['Miller', 2],
      ['Ruiz', 1]
    ])

    // The first campaign is deleted from this PC: its part of the record stays.
    rmSync(campaigns.fileFor(first)!)
    expect(roster.careers().get(member)!.counts.killed).toBe(2)

    // /me: only paired accounts, with the rank they have in this campaign.
    expect(roster.matchDiscord({ [member]: { id: '300000000000000001', username: 'miller' } })).toMatchObject({ ok: true })
    expect(Object.keys(roster.meLines(second))).toEqual(['300000000000000001'])
    const pages = JSON.stringify(roster.personnel(second))
    for (const secret of ['PRIVATE ROSTER NOTE', 'PRIVATE PERSON NOTE', '300000000000000001', 'miller"']) expect(pages, secret).not.toContain(secret)
    expect(roster.meLines(second)['300000000000000001']).toContain('killed 2×')
  })
})
