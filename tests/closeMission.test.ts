import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { missionBuiltTo } from '../src/shared/briefing'
import { aiHarness } from './aiHarness'

const [HERE, THERE] = ['rtbf_tien_giang', 'rtbf_november_seven']

describe('closing a mission', () => {
  let h: Awaited<ReturnType<typeof aiHarness>>
  beforeAll(async () => void (h = await aiHarness()))
  afterAll(() => h.dispose())

  const inPlay = (options: Parameters<typeof h.campaign>[0] = {}) => {
    const c = h.campaign(options)
    const team = c.team('Alpha')
    c.missions.setWorkingTeam(c.id, team)
    return { ...c, alpha: team, issue: () => {
      const { mission } = c.missions.view(c.id)!
      expect(c.missions.saveDraft(c.id, { ...mission, instructions: [c.objective('The cache')] })).toMatchObject({ ok: true })
      expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    } }
  }
  const CLOSE = { notes: '', hours: 24, people: [], entities: [] }

  it('leaves a lead accepted on another map for a mission there', () => {
    const c = inPlay({ maps: [HERE, THERE] })
    const other = c.item({ status: 'accepted', team: c.alpha, map: THERE, target: 'A lead over there', missionType: 'raid' })
    const own = c.item({ status: 'accepted', team: c.alpha, map: HERE, target: 'The lead here' })
    c.issue()
    // What the mission was built to is the lead on its own map, whichever was given first.
    expect(missionBuiltTo(c.missions.view(c.id)!.mission, c.items())).toBe('area-recon')
    expect(c.missions.close(c.id, CLOSE)).toMatchObject({ ok: true })
    const statusOf = (id: number) => c.items().find((i) => i.id === id)!.status
    expect(statusOf(own)).toBe('cancelled')
    expect(statusOf(other)).toBe('accepted')
  })

  it('records casualties only of those who went or were in support', () => {
    const c = inPlay()
    const [miller, reyes, okoro] = [c.person('Miller', c.alpha), c.person('Reyes', c.alpha), c.person('Okoro', c.alpha)]
    expect(c.missions.setParty(c.id, c.alpha, [miller], new Date(), [okoro])).toMatchObject({ ok: true })
    c.issue()
    // Reyes was marked lost, then taken off the party.
    const people = [{ id: miller, status: 'wounded' }, { id: reyes, status: 'KIA', left: { grid: '05000600' } }, { id: okoro, status: 'MIA' }]
    expect(c.missions.close(c.id, { ...CLOSE, people })).toMatchObject({ ok: true })
    const statusOf = (id: number) => c.world.state(c.id)!.person.find((p) => p.id === id)!.values.status
    expect([miller, reyes, okoro].map(statusOf)).toEqual(['wounded', 'active', 'MIA'])
    // Nor is there a spot report of remains that are not there.
    expect(c.world.state(c.id)!.knowledge).toEqual([])
  })
})
