import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PATROL } from '../src/shared/guidance'
import { reconcilePlan } from '../src/shared/roster'
import { writeOpordRequest } from '../src/shared/aiBrief'
import { getGuidance } from '../src/shared/guidance'
import { getProfile } from '../src/shared/profiles'
import { aiHarness } from './aiHarness'

// Report In on Home (the user, 1 January 2027): the callsign going out and who goes with it, from any group. And issuing
// the order accepts the tasking behind it.

// Roster groups, by the roster’s own ids.
const [FIRST, SECOND] = ['a'.repeat(16), 'b'.repeat(16)]
const CLOSE = { notes: '', hours: 24, people: [], entities: [] }

describe('reporting in under a callsign', () => {
  let h: Awaited<ReturnType<typeof aiHarness>>
  beforeAll(async () => void (h = await aiHarness()))
  afterAll(() => h.dispose())

  // Two groups brought in from the roster, as "Bring in from the roster" makes them, and a support team.
  const camp = (profileId: 'seal' | 'sog' = 'sog') => {
    const c = h.campaign({ profileId })
    const group = (name: string, rosterTeam?: string, kind = 'patrol') => {
      const made = c.world.apply(c.id, { op: 'create', table: 'team', values: { name, status: 'active', kind, ...(rosterTeam ? { rosterTeam } : {}) } }, { actor: 'app' })
      if (!made.ok) throw new Error(made.message)
      return made.event.recordId!
    }
    const [first, second, covey] = [group('First Platoon', FIRST), group('Second Platoon', SECOND), group('Covey', undefined, 'support')]
    const [harlan, pruitt, reyes, teague] = [c.person('Harlan', first), c.person('Pruitt', first), c.person('Reyes', second), c.person('Teague', covey)]
    const view = () => c.missions.view(c.id)!
    const teams = () => c.world.state(c.id)!.team
    const play = () => {
      expect(c.missions.saveDraft(c.id, { ...view().mission, instructions: [c.objective('The truck park')] })).toMatchObject({ ok: true })
      return c.missions.issue(c.id)
    }
    return { ...c, first, second, covey, harlan, pruitt, reyes, teague, view, teams, play, idOf: (name: string) => teams().find((t) => t.values.name === name)?.id }
  }

  it('makes a new callsign a team of the campaign alone, with whoever is ticked from any group', () => {
    const c = camp()
    const before = c.world.state(c.id)!.person.map((p) => p.values.team)
    expect(c.missions.reportIn(c.id, '  RT   Ohio ', [c.harlan, c.reyes], [c.teague])).toMatchObject({ ok: true, mission: { party: [c.harlan, c.reyes], support: [c.teague], status: 'draft' } })
    const ohio = c.teams().find((t) => t.values.name === 'RT Ohio')!
    expect(ohio.values).toMatchObject({ status: 'active', kind: 'patrol' })
    expect(c.view()).toMatchObject({ workingTeam: ohio.id, mission: { team: ohio.id } })
    // It is no roster group: nothing ties it to one, nobody changes group, and bringing the roster in line undoes nothing.
    expect(ohio.values.rosterTeam ?? '').toBe('')
    expect(c.world.state(c.id)!.person.map((p) => p.values.team)).toEqual(before)
    const team = (id: string, name: string) => ({ id, name, notes: '', active: true, patch: '' })
    expect(reconcilePlan(c.world.state(c.id)!, { teams: [team(FIRST, 'First Platoon'), team(SECOND, 'Second Platoon')], members: [] })).toEqual([])
  })

  it('offers the callsigns that went out, with who went last, and never a roster group that has not', () => {
    const c = camp()
    expect(c.view().callsigns).toEqual([])
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan, c.reyes], [c.teague])
    expect(c.view().callsigns).toMatchObject([{ name: 'RT Ohio', party: [], out: false }])
    expect(c.play()).toMatchObject({ ok: true })
    expect(c.view().callsigns).toMatchObject([{ name: 'RT Ohio', party: [c.harlan, c.reyes], support: [c.teague], out: true }])
    expect(c.missions.close(c.id, CLOSE)).toMatchObject({ ok: true })
    expect(c.view().callsigns).toMatchObject([{ name: 'RT Ohio', party: [c.harlan, c.reyes], out: false }])
  })

  it('carries on with a callsign used before, however it is typed', () => {
    const c = camp()
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan])
    c.missions.reportIn(c.id, 'RT Delaware', [c.reyes])
    const count = c.teams().length
    expect(c.missions.reportIn(c.id, 'rt ohio', [c.pruitt])).toMatchObject({ ok: true, workingTeam: c.idOf('RT Ohio'), mission: { party: [c.pruitt] } })
    expect(c.teams()).toHaveLength(count)
    // One that stood down is called up again.
    c.world.apply(c.id, { op: 'update', table: 'team', id: c.idOf('RT Delaware')!, values: { status: 'standing down' } }, { actor: 'human' })
    expect(c.missions.reportIn(c.id, 'RT Delaware', [c.reyes])).toMatchObject({ ok: true, workingTeam: c.idOf('RT Delaware') })
    // The mission in hand, still empty, went along each time: none is left behind under another name.
    expect(c.missions.allMissions(c.id)).toHaveLength(1)
  })

  it('takes over what the last callsign left open, and its mission folder', () => {
    const c = camp('seal')
    c.missions.reportIn(c.id, 'Whiskey Two', [c.harlan])
    const two = c.idOf('Whiskey Two')!
    const open = c.item({ status: 'open', team: two })
    const passed = c.item({ status: 'declined', team: two })
    const followOn = c.item({ status: 'accepted', team: two, followOn: { mission: 1, day: 2 } })
    c.missions.setFolder(c.id, 'rtbf_tien_giang', c.view().folder!)
    const folder = c.view().folder
    expect(c.missions.reportIn(c.id, 'Whiskey Three', [c.reyes])).toMatchObject({ ok: true, activeItems: 1, folder })
    const three = c.idOf('Whiskey Three')!
    const teamOf = (id: number) => c.items().find((i) => i.id === id)!.team
    expect([open, passed, followOn].map(teamOf)).toEqual([three, two, two])
  })

  it('leaves a callsign in the field its leads, and never puts its people on another’s mission', () => {
    const c = camp('seal')
    c.missions.reportIn(c.id, 'Whiskey Two', [c.harlan])
    const two = c.idOf('Whiskey Two')!
    const lead = c.item({ status: 'open', team: two })
    expect(c.play()).toMatchObject({ ok: true })
    // Another team of the unit's gets its own mission meanwhile.
    c.missions.setWorkingTeam(c.id, c.second)
    expect(c.missions.reportIn(c.id, 'Whiskey Three', [c.reyes])).toMatchObject({ ok: true })
    expect(c.items().find((i) => i.id === lead)!.team).toBe(two)
    expect(c.missions.reportIn(c.id, 'Whiskey Two', [c.reyes])).toMatchObject({ ok: false, message: expect.stringContaining('Whiskey Two is in the field') })
    expect(c.view()).toMatchObject({ workingTeam: c.idOf('Whiskey Three'), mission: { party: [c.reyes] } })
  })

  it('refuses what cannot go out, and then keeps nothing of it', () => {
    const c = camp()
    const count = c.teams().length
    const refused = (name: unknown, people: unknown, support: unknown = []) => c.missions.reportIn(c.id, name, people, support)
    expect(refused('  ', [c.harlan])).toMatchObject({ ok: false, message: 'Name the callsign going out.' })
    expect(refused('x'.repeat(41), [c.harlan])).toMatchObject({ ok: false })
    expect(refused('covey', [c.harlan])).toMatchObject({ ok: false, message: expect.stringContaining('support team') })
    expect(refused('RT Ohio', [])).toMatchObject({ ok: false, message: 'Tick at least one person who is going.' })
    expect(refused('RT Ohio', [c.harlan], [c.harlan])).toMatchObject({ ok: false })
    c.missions.aiWorking = () => 'working'
    expect(refused('RT Ohio', [c.harlan])).toMatchObject({ ok: false })
    c.missions.aiWorking = () => undefined
    expect(c.teams()).toHaveLength(count)
    expect(c.missions.allMissions(c.id)).toEqual([])
  })

  it('keeps the callsign once the order is written, while who goes can still be changed', () => {
    const c = camp()
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan])
    expect(c.play()).toMatchObject({ ok: true })
    expect(c.missions.reportIn(c.id, 'RT Delaware', [c.harlan])).toMatchObject({ ok: false, message: expect.stringContaining('The order is written') })
    expect(c.missions.reportIn(c.id, 'RT Ohio', [c.harlan, c.pruitt])).toMatchObject({ ok: true, mission: { status: 'issued', party: [c.harlan, c.pruitt] } })
  })

  it('names everyone on the ground with the callsign in the order, and those in support with their own', () => {
    const c = camp()
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan, c.reyes], [c.teague, c.pruitt])
    const { campaign, mission } = c.view()
    const request = writeOpordRequest({ campaign, mission, state: c.world.state(c.id)!, profile: getProfile('sog'), guidance: getGuidance('sog'), items: [], reports: [], places: [] } as unknown as Parameters<typeof writeOpordRequest>[0])
    const { friendly } = JSON.parse(request.user.slice(request.user.indexOf('{'))) as { friendly: Record<string, { name: string; team: string }[]> }
    expect(friendly.theTeamGoingOut).toBe('RT Ohio')
    expect(friendly.people!.map((p) => [p.name, p.team])).toEqual([['Harlan', 'RT Ohio'], ['Reyes', 'RT Ohio']])
    expect(friendly.inSupport!.map((p) => [p.name, p.team])).toEqual([['Pruitt', 'Covey'], ['Teague', 'Covey']])
  })

  it('accepts the tasking when the order is issued, so the team is judged on it', () => {
    const c = camp()
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan])
    const ohio = c.idOf('RT Ohio')!
    const [tasking, other, passed] = [c.item({ kind: 'taskings', status: 'open', team: ohio } as never), c.item({ status: 'open', team: c.second }), c.item({ status: 'declined', team: ohio })]
    expect(c.play()).toMatchObject({ ok: true })
    // Second Platoon never went out, so its tasking was RT Ohio's only if it had been handed over on reporting in.
    const statusOf = (id: number) => c.items().find((i) => i.id === id)!.status
    expect([tasking, other, passed].map(statusOf)).toEqual(['accepted', 'open', 'declined'])
  })

  it('makes a tasking of the campaign chain the team’s that goes out on it, and leaves another team its own', () => {
    const c = camp()
    c.missions.reportIn(c.id, 'RT Ohio', [c.harlan])
    const first = c.item({ kind: 'taskings', status: 'open', stage: 'find' } as never)
    expect(c.play()).toMatchObject({ ok: true })
    const folder = c.view().folder!
    const of = (id: number) => c.items().find((i) => i.id === id)!
    expect(of(first)).toMatchObject({ status: 'accepted', team: c.idOf('RT Ohio') })
    c.missions.setWorkingTeam(c.id, c.second)
    c.missions.reportIn(c.id, 'RT Delaware', [c.reyes])
    c.missions.setFolder(c.id, 'rtbf_tien_giang', folder)
    const second = c.item({ kind: 'taskings', status: 'open', stage: 'find' } as never)
    expect(c.play()).toMatchObject({ ok: true })
    expect(of(second)).toMatchObject({ status: 'accepted', team: c.idOf('RT Delaware') })
    expect(of(first)).toMatchObject({ team: c.idOf('RT Ohio') })
  })

  it('accepts nothing for a patrol, a lead not selected, or beside a tasking the team accepted itself', () => {
    const patrol = camp()
    patrol.missions.reportIn(patrol.id, 'RT Ohio', [patrol.harlan])
    const left = patrol.item({ status: 'open', team: patrol.idOf('RT Ohio') })
    patrol.missions.saveDraft(patrol.id, { ...patrol.view().mission, missionType: PATROL })
    expect(patrol.play()).toMatchObject({ ok: true })
    expect(patrol.items().find((i) => i.id === left)!.status).toBe('open')

    const seals = camp('seal')
    seals.missions.reportIn(seals.id, 'Whiskey Two', [seals.harlan])
    const lead = seals.item({ status: 'open', team: seals.idOf('Whiskey Two') })
    expect(seals.play()).toMatchObject({ ok: true })
    expect(seals.items().find((i) => i.id === lead)!.status).toBe('open')

    const own = camp()
    own.missions.reportIn(own.id, 'RT Ohio', [own.harlan])
    const [first, second] = [own.item({ status: 'accepted', team: own.idOf('RT Ohio') }), own.item({ status: 'open', team: own.idOf('RT Ohio') })]
    expect(own.play()).toMatchObject({ ok: true })
    expect([first, second].map((id) => own.items().find((i) => i.id === id)!.status)).toEqual(['accepted', 'open'])
  })
})
