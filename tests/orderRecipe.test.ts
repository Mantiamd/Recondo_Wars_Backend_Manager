import { describe, expect, it } from 'vitest'
import { aboutFor, writeFragoRequest, writeOpordRequest } from '../src/shared/aiBrief'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import type { MissionItem } from '../src/shared/briefing'
import { getGuidance } from '../src/shared/guidance'
import { markHolds, OWN_TARGET } from '../src/shared/leadTarget'
import { emptyMission, newInstruction, type Mission, type MissionInstruction } from '../src/shared/mission'
import { orderPhotos } from '../src/shared/photos'
import { getProfile, type ProfileId } from '../src/shared/profiles'
import rules from '../src/shared/rules.json'
import { emptyWorld } from '../src/shared/world'

// Build step 4 of docs/MISSION_RECIPES_PROPOSAL.md: the order. The order writer is told what each lead, tasking,
// follow-on or single mission is about in the players' words, the recipe's task, and what never to promise; the
// target the mission is built to is a task of the order even when it is no task of its own, placed by the lead's
// square; a source meet's informant is named with his photo.

const MAP = 'rtbf_tien_giang'
const assets = startingCampaignAssets('vc')

const lead = (over: Partial<MissionItem>): MissionItem => ({
  id: 7,
  kind: 'leads',
  cycle: 1,
  missionType: 'ambush',
  targetKind: 'party',
  target: 'The tax party on the dike trail',
  grid: '0450 0850',
  summary: 'A party walks the dike at dusk.',
  status: 'accepted',
  createdAt: '',
  updatedAt: '',
  ...over
})

function mission(add: (m: Mission) => MissionInstruction[]): Mission {
  const m = { ...emptyMission(2, MAP), title: 'Dike' }
  return { ...m, instructions: add(m) }
}
const placed = (m: Mission, type: string, label: string, grid: string, over: Partial<MissionInstruction> = {}): MissionInstruction => ({ ...newInstruction(type, m, assets, 'vc')!, label, grid, ...over })

const input = (m: Mission, items: MissionItem[], profileId: ProfileId = 'seal') => ({
  campaign: { name: 'Game Warden', cycle: 2, gameTime: '1968-02-10T06:00' },
  profile: getProfile(profileId),
  guidance: getGuidance(profileId),
  mission: m,
  state: emptyWorld(),
  reports: [],
  items,
  places: []
})

const tasksOf = (user: string): Record<string, unknown>[] => JSON.parse(user.slice(user.indexOf('{'))).whatTheTeamIsSentToDo

describe('the order and the lead’s target', () => {
  it('gives an ambush party as the team’s task, by the lead’s square and words, with what never to promise', () => {
    const m = mission((m) => [placed(m, 'footPatrol', 'VC patrol with the paymaster', '0461 0857', { leadTarget: 7 }), placed(m, 'camp', 'Hidden camp', '0470 0860')])
    const request = writeOpordRequest(input(m, [lead({})]))
    const tasks = tasksOf(request.user)
    expect(tasks).toEqual([
      { task: 'Kill every man of the party', about: 'An enemy party moving on foot along a trail', neverPromise: expect.stringMatching(/Never say a named man/), name: 'The tax party on the dike trail', grid: '0408' }
    ])
    // Never the planner's name for it, its grid or what builds it.
    expect(request.user).not.toContain('paymaster')
    expect(request.user).not.toContain('04610857')
    expect(request.user).not.toContain('Foot Patrol')
    expect(request.user).not.toContain('Hidden camp')
    // The lead itself carries the same words.
    expect(request.user).toContain('"theTeamsTask": "Kill every man of the party"')
  })

  it('words an HVT task as the lead says: capture or kill, or bring him back alive', () => {
    const hvt = (kind: string) => {
      const m = mission((m) => [placed(m, 'hvt', 'The district chief', '0452 0848', { leadTarget: 7, people: [{ face: 'x', name: 'Nguyen Van Ba', role: 'district chief', as: 'hvt' }] })])
      return tasksOf(writeOpordRequest(input(m, [lead({ missionType: 'raid', targetKind: kind })])).user)[0]!
    }
    expect(hvt('namedManEither')).toMatchObject({ task: 'Capture or kill the named man', what: 'HVT', name: 'The district chief', grid: '0408', who: [{ name: 'Nguyen Van Ba', role: 'district chief' }] })
    expect(hvt('namedManAlive')).toMatchObject({ task: 'Capture the named man and bring him back alive' })
  })

  it('names a source meet’s informant with his photo, but never an informant beside the team’s task', () => {
    const informant = { face: 'rtbf_cc_vn_young_01', name: 'Tran Van Loc', role: 'ferryman', as: 'informant' as const }
    const meet = mission((m) => [placed(m, 'kitCarson', 'The ferryman', '0455 0852', { leadTarget: 7, people: [informant], overrides: { face: informant.face } })])
    const request = writeOpordRequest(input(meet, [lead({ missionType: 'source-meet', targetKind: 'informant' })]))
    expect(tasksOf(request.user)[0]).toMatchObject({ task: 'Meet the source and hear what he knows', who: [expect.objectContaining({ name: 'Tran Van Loc', role: 'ferryman' })] })
    const written = { ...meet, brief: { title: 't', sections: [], directorNotes: '', writtenAt: '' } }
    expect(orderPhotos(written, (i) => markHolds('seal', written, i, [lead({ missionType: 'source-meet', targetKind: 'informant' })]) !== undefined).map((p) => p.name)).toEqual(['Tran Van Loc'])
    // Without knowing the mark holds, or with the lead withdrawn before the mission went out, no informant is shown.
    expect(orderPhotos(written)).toEqual([])
    expect(orderPhotos(written, (i) => markHolds('seal', written, i, [lead({ missionType: 'source-meet', targetKind: 'informant', status: 'cancelled' })]) !== undefined)).toEqual([])

    const beside = mission((m) => [placed(m, 'wiretap', 'The line', '0455 0852'), placed(m, 'kitCarson', 'The ferryman', '0460 0860', { people: [informant], overrides: { face: informant.face } })])
    const other = writeOpordRequest(input(beside, []))
    expect(other.user).not.toContain('Tran Van Loc')
    expect(orderPhotos({ ...beside, brief: { title: 't', sections: [], directorNotes: '', writtenAt: '' } })).toEqual([])
  })

  it('tells a single mission what it is about', () => {
    const m = { ...mission((m) => [placed(m, 'boatRoute', 'Sampans', '0450 0850', { leadTarget: OWN_TARGET })]), missionType: 'river-interdiction', targetKind: 'boats' }
    const request = writeOpordRequest({ ...input(m, []), standAlone: true })
    expect(request.user).toContain('"whatTheMissionIsAbout"')
    expect(tasksOf(request.user)[0]).toMatchObject({ task: 'Destroy every boat of the column', about: 'Enemy boats moving on a waterway', grid: '0408' })
    expect(request.user).not.toContain('Sampans')
  })

  it('never gives a mark that no longer holds: its name and square stay out of the order', () => {
    const party = (m: Mission, over: Partial<MissionInstruction> = {}) => placed(m, 'footPatrol', 'VC patrol with the paymaster', '0461 0857', { leadTarget: 7, ...over })
    const leaks = (request: { user: string }) => {
      expect(request.user).not.toContain('paymaster')
      expect(tasksOf(request.user)).toEqual([])
    }
    // The lead withdrawn or replaced after planning.
    leaks(writeOpordRequest(input(mission((m) => [party(m)]), [lead({ status: 'cancelled' })])))
    // A mark for an item the order is not given, or one with no kind.
    leaks(writeOpordRequest(input(mission((m) => [party(m)]), [])))
    leaks(writeOpordRequest(input(mission((m) => [party(m)]), [lead({ targetKind: undefined })])))
    // A single mission set back to the planner's choice, or to a kind the patrol does not build.
    leaks(writeOpordRequest({ ...input(mission((m) => [party(m, { leadTarget: OWN_TARGET })]), []), standAlone: true }))
    leaks(writeOpordRequest({ ...input({ ...mission((m) => [party(m, { leadTarget: OWN_TARGET })]), missionType: 'raid', targetKind: 'site' }, []), standAlone: true }))
    // A task with a stale mark keeps its own words, not the recipe's.
    const hvt = mission((m) => [placed(m, 'hvt', 'The chief', '0452 0848', { leadTarget: 7 })])
    expect(tasksOf(writeOpordRequest(input(hvt, [lead({ missionType: 'raid', targetKind: 'namedManEither', status: 'cancelled' })])).user)[0]).toMatchObject({ task: expect.not.stringMatching(/named man/) })
  })

  // In the real flow a follow-on whose target is no player task is still withdrawn at issue until step 5's judges, since
  // only a player task marks it `followOn` (leadTarget.ts); the FRAGO request is ready for it.
  it('gives a FRAGO its follow-on’s target when asked, and the order writer is told to keep to it', () => {
    const follow = lead({ id: 9, kind: 'tasking', followOn: { mission: 1, day: 2 } })
    const m = { ...mission((m) => [placed(m, 'footPatrol', 'Party', '0461 0857', { leadTarget: 9 })]), day: 2, firstCycle: 1 }
    const request = writeFragoRequest({ ...input(m, [follow]), followOn: follow })
    expect(request.user).toContain('"theTeamsTask": "Kill every man of the party"')
    expect(tasksOf(request.user)).toEqual([expect.objectContaining({ task: 'Kill every man of the party', grid: '0408' })])
    expect(rules.rules.some((r) => r.id === 'order-keeps-to-the-recipe' && r.role === 'bluforToc')).toBe(true)
  })

  it('has nothing to say of an item with no kind or no recipe', () => {
    expect(aboutFor('seal', 'ambush', undefined)).toBeUndefined()
    expect(aboutFor('seal', 'patrol', 'party')).toBeUndefined()
    expect(aboutFor('sog', 'road-watch', 'roadTraffic')).toMatchObject({ theTeamsTask: 'Watch the road unseen and report the traffic' })
  })
})
