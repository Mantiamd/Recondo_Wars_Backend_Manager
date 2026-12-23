import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RosterService } from '../src/main/roster'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { RosterStore } from '../src/main/storage/rosterStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { cleanMember, cleanTeam, emptyRoster, isRosterId, linkPlan, memberOf, reconcilePlan, type Roster } from '../src/shared/roster'
import { emptyWorld, type WorldState } from '../src/shared/world'

const human = { actor: 'human' as const }

describe('the roster’s rules', () => {
  it('checks teams and members, with random ids', () => {
    const roster: Roster = emptyRoster()
    const team = cleanTeam({ name: ' Alpha ' }, roster)
    if ('problem' in team) throw new Error(team.problem)
    expect(team.value).toMatchObject({ name: 'Alpha', active: true })
    expect(isRosterId(team.value.id)).toBe(true)
    roster.teams.push(team.value)
    expect(cleanTeam({ name: 'alpha' }, roster)).toEqual({ problem: 'There is already a team called alpha.' })
    expect(cleanMember({ name: 'Miller', team: 'nope' }, roster)).toEqual({ problem: 'Choose one of the roster’s teams.' })
    expect(cleanMember({ name: 'Miller', team: team.value.id, discordId: 'abc' }, roster)).toEqual({ problem: 'A Discord user id is a long number.' })
    expect(cleanMember({ name: '' }, roster)).toEqual({ problem: 'Give their name.' })
  })

  it('brings a campaign into line, and leaves alone what the roster does not know', () => {
    const roster: Roster = {
      teams: [{ id: 'aaaaaaaaaaaaaaaa', name: 'Alpha', notes: '', active: true, patch: '' }, { id: 'bbbbbbbbbbbbbbbb', name: 'Bravo', notes: '', active: true, patch: '' }],
      members: [{ id: '1111111111111111', name: 'Miller', team: 'bbbbbbbbbbbbbbbb', notes: '', inGroup: true, discordName: '', discordId: '', picture: '', roles: [], pageNotes: '' }]
    }
    const state: WorldState = emptyWorld()
    const record = (id: number, values: Record<string, unknown>) => ({ id, values: values as never, createdAt: '', updatedAt: '' })
    state.team.push(record(1, { name: 'Alfa', status: 'active', rosterTeam: 'aaaaaaaaaaaaaaaa' }))
    state.person.push(record(2, { name: 'Millar', team: 1, status: 'active', member: '1111111111111111' }))
    // From another PC: links this roster does not know.
    state.team.push(record(3, { name: 'Other', status: 'active', rosterTeam: 'cccccccccccccccc' }))
    state.person.push(record(4, { name: 'Stranger', team: 3, status: 'active', member: '2222222222222222' }))
    // Miller is in Bravo now, which this campaign has no team for: he is taken out of Alpha here, and no team is made.
    expect(reconcilePlan(state, roster)).toEqual([
      { op: 'update', table: 'team', id: 1, values: { name: 'Alpha' } },
      { op: 'update', table: 'person', id: 2, values: { name: 'Miller', team: null } }
    ])
    expect(reconcilePlan(emptyWorld(), roster)).toEqual([])
    // An empty roster changes nothing at all.
    expect(reconcilePlan(state, emptyRoster())).toEqual([])
  })
})

describe('the roster and campaigns', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let roster: RosterService
  let a: string
  let b: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-roster-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    roster = new RosterService(campaigns, new RosterStore(join(dir, 'roster.sqlite')))
    a = campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    b = campaigns.create({ name: 'Second Front', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
    // Operation Cherry as it is today: typed in by hand, not linked.
    world.apply(a, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    world.apply(a, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(a, { op: 'create', table: 'person', values: { name: 'Jones', team: 1, status: 'wounded' } }, human)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const people = (id: string) => world.state(id)!.person.map((p) => ({ id: p.id, name: p.values.name, team: p.values.team, status: p.values.status, linked: memberOf(p) !== undefined }))

  it('links an existing campaign by name, keeping every record’s id, rank and status', () => {
    expect(linkPlan(world.state(a)!, roster.roster()).people.map((p) => p.candidates)).toEqual([[], []])
    const linked = roster.link(a, {})
    expect(linked).toMatchObject({ ok: true, message: '3 linked to the roster.' })
    expect(people(a)).toEqual([
      { id: 1, name: 'Miller', team: 1, status: 'active', linked: true },
      { id: 2, name: 'Jones', team: 1, status: 'wounded', linked: true }
    ])
    expect(world.state(a)!.person[0]!.values.rank).toBe('PO2')
    expect(roster.view()).toMatchObject({ teams: [{ name: 'JSAR', members: 2 }], members: [{ name: 'Miller', campaigns: [{ name: 'Operation Cherry', status: 'active' }] }, { name: 'Jones' }] })
    // Linked once is linked: a second link finds nothing to do and writes nothing.
    const events = world.events(a).length
    expect(roster.link(a, {})).toMatchObject({ ok: true, message: '0 linked to the roster.' })
    expect(world.events(a).length).toBe(events)
  })

  it('asks rather than guesses when two roster members share a name', () => {
    roster.saveMember({ name: 'Miller' })
    roster.saveMember({ name: 'Miller' })
    const plan = roster.linkPlan(a)!
    expect(plan.people.find((p) => p.name === 'Miller')).toMatchObject({ candidates: [expect.any(String), expect.any(String)] })
    expect(plan.people.find((p) => p.name === 'Miller')!.match).toBeUndefined()
    roster.link(a, {})
    expect(people(a).find((p) => p.name === 'Miller')!.linked).toBe(false)
    // Answered, it links to the one chosen.
    const chosen = plan.people.find((p) => p.name === 'Miller')!.candidates[1]!
    roster.link(a, { people: { '1': chosen } })
    expect(world.state(a)!.person.find((p) => p.id === 1)!.values.member).toBe(chosen)
  })

  it('brings members into another campaign, and a rename or team move reaches both, with no echo', () => {
    roster.link(a, {})
    const members = roster.roster().members
    expect(roster.addToCampaign(b, members.map((m) => m.id))).toMatchObject({ ok: true, message: '2 brought in from the roster.' })
    expect(people(b).map((p) => [p.name, p.status, p.linked])).toEqual([
      ['Miller', 'active', true],
      ['Jones', 'active', true]
    ])
    // The team came with them, linked.
    expect(world.state(b)!.team.map((t) => t.values.name)).toEqual(['JSAR'])
    // Status is each campaign's own: Jones is wounded in one and well in the other.
    expect(people(a).find((p) => p.name === 'Jones')!.status).toBe('wounded')

    // Renamed on the Roster screen: both campaigns follow, in their Duty Logs as from the roster.
    const miller = members.find((m) => m.name === 'Miller')!
    roster.saveMember({ ...miller, name: 'Muller' })
    expect(people(a).find((p) => p.id === 1)!.name).toBe('Muller')
    expect(people(b).map((p) => p.name)).toContain('Muller')
    expect(world.events(b).at(-1)).toMatchObject({ actor: 'app', reason: 'From the roster.' })

    // Moved to another team from inside campaign A: the roster changes, and campaign B follows.
    world.apply(a, { op: 'create', table: 'team', values: { name: 'Bravo', status: 'active' } }, human)
    roster.link(a, {})
    const bravoA = world.state(a)!.team.find((t) => t.values.name === 'Bravo')!.id
    const moved = roster.applyFromCampaign(a, { op: 'update', table: 'person', id: 1, values: { team: bravoA, status: 'wounded' } }, human)
    expect(moved).toMatchObject({ ok: true })
    expect(roster.roster().members.find((m) => m.id === miller.id)!.team).toBe(roster.roster().teams.find((t) => t.name === 'Bravo')!.id)
    expect(people(a).find((p) => p.id === 1)).toMatchObject({ team: bravoA, status: 'wounded' })
    // Campaign B has no Bravo: Muller is there with no team, and no team is made behind anyone's back.
    expect(world.state(b)!.team.map((t) => t.values.name)).toEqual(['JSAR'])
    expect(people(b).find((p) => p.name === 'Muller')).toMatchObject({ team: null, status: 'active' })

    // In line everywhere: bringing them into line again writes nothing.
    const before = [world.events(a).length, world.events(b).length]
    roster.reconcileAll()
    expect([world.events(a).length, world.events(b).length]).toEqual(before)
  })

  it('adds a person or team made in a linked campaign to the roster, and never lets anyone set the links by hand', () => {
    roster.link(a, {})
    const made = roster.applyFromCampaign(a, { op: 'create', table: 'person', values: { name: 'Ortiz', team: 1, status: 'active' } }, human)
    expect(made).toMatchObject({ ok: true })
    expect(roster.roster().members.map((m) => m.name)).toContain('Ortiz')
    expect(roster.applyFromCampaign(a, { op: 'update', table: 'person', id: 1, values: { member: '0000000000000000' } }, human)).toEqual({ ok: false, message: 'That is kept by the app itself, so it cannot be set by hand.' })
    // A change that is the campaign's own (status) is not the roster's business.
    expect(roster.applyFromCampaign(a, { op: 'update', table: 'person', id: 1, values: { status: 'KIA' } }, human)).toBeUndefined()
  })

  it('leaves a campaign that is not linked exactly as it is', () => {
    roster.saveMember({ name: 'Miller' })
    roster.reconcileAll()
    expect(people(a).every((p) => !p.linked)).toBe(true)
    expect(roster.applyFromCampaign(a, { op: 'create', table: 'person', values: { name: 'Ortiz', team: 1, status: 'active' } }, human)).toBeUndefined()
  })

  it('keeps Discord names and ids out of every campaign file', () => {
    roster.link(a, {})
    const miller = roster.roster().members.find((m) => m.name === 'Miller')!
    roster.saveMember({ ...miller, discordName: 'SECRET_DISCORD_NAME', discordId: '987654321098765432' })
    roster.addToCampaign(b, [miller.id])
    for (const file of readdirSync(join(dir, 'campaigns'))) {
      const bytes = readFileSync(join(dir, 'campaigns', file)).toString('latin1')
      expect(bytes, file).not.toContain('SECRET_DISCORD_NAME')
      expect(bytes, file).not.toContain('987654321098765432')
    }
  })

  it('never links two records to one roster member, even when two here share a name', () => {
    world.apply(a, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, human)
    roster.saveMember({ name: 'Miller' })
    roster.link(a, {})
    const millers = world.state(a)!.person.filter((p) => p.values.name === 'Miller').map((p) => p.values.member)
    expect(new Set(millers).size).toBe(millers.length)
  })

  it('leaves the roster as it was when the campaign refuses a change', () => {
    roster.link(a, {})
    const before = roster.roster()
    // A team whose name the roster already has is refused, and nothing is added anywhere.
    expect(roster.applyFromCampaign(a, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)).toMatchObject({ ok: false })
    // A rename with a status the campaign does not know is refused before the roster hears of it.
    expect(roster.applyFromCampaign(a, { op: 'update', table: 'person', id: 1, values: { name: 'Renamed', status: 'nonsense' } }, human)).toMatchObject({ ok: false })
    expect(roster.roster()).toEqual(before)
    expect(people(a).find((p) => p.id === 1)!.name).toBe('Miller')
  })

  it('brings a straphanger in with no team, and a single mission’s people in the first one’s team', () => {
    roster.link(a, {})
    const bravo = roster.saveTeam({ name: 'Bravo' })
    if (!bravo.ok) throw new Error(bravo.message)
    const bravoId = bravo.view.teams.find((t) => t.name === 'Bravo')!.id
    roster.saveMember({ name: 'Ortiz', team: bravoId })
    const ortiz = roster.roster().members.find((m) => m.name === 'Ortiz')!
    roster.addToCampaign(a, [ortiz.id], 'none')
    expect(people(a).find((p) => p.name === 'Ortiz')).toMatchObject({ team: null, linked: true })
    expect(world.state(a)!.team.map((t) => t.values.name)).toEqual(['JSAR'])
    // A single mission from two teams: one team, the first one's, and the others with it.
    const miller = roster.roster().members.find((m) => m.name === 'Miller')!
    const single = campaigns.create({ name: 'One night', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'], kind: 'single' }).id
    roster.addToCampaign(single, [miller.id, ortiz.id], 'first')
    expect(world.state(single)!.team.map((t) => t.values.name)).toEqual(['JSAR'])
    expect(people(single).map((p) => [p.name, p.team])).toEqual([
      ['Miller', 1],
      ['Ortiz', null]
    ])
  })
})
