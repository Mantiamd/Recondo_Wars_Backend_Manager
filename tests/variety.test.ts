import { describe, expect, it } from 'vitest'
import { draftMissionRequest } from '../src/shared/aiDraft'
import { findOpportunitiesRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission, type Mission, type MissionInstruction } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { ruleTexts } from '../src/shared/rules'
import { MISSIONS_REMEMBERED, recentMissions } from '../src/shared/variety'
import { emptyWorld } from '../src/shared/world'

const assets = startingCampaignAssets('nva')
const ins = (type: string, grid: string): MissionInstruction => ({ type, id: `${type}_${grid}`, label: type, entity: null, faction: '', tier: '', grid, overrides: {}, extra: {} })
const mission = (cycle: number, over: Partial<Mission>): Mission => ({ ...emptyMission(cycle, 'rtbf_oscar_eight'), ...over })

// Three finished missions, one of them two days long, one void, and the one in hand.
const wiretap = mission(1, { status: 'closed', title: 'Tap on Route 92', closedAt: '2026-01-01T10:00:00Z', time: '1968-03-01T06:00', team: 1, instructions: [ins('wiretap', '05120873'), ins('footPatrol', '05200880'), ins('footPatrol', '05000860'), ins('reinforcements', '05120873')] })
const dayOne = mission(2, { status: 'closed', ron: true, title: 'Truck park', closedAt: '2026-01-02T10:00:00Z', time: '1968-03-04T17:30', team: 2, instructions: [ins('destroy', '11000800')] })
const dayTwo = mission(3, { status: 'closed', title: 'Truck park', day: 2, firstCycle: 2, closedAt: '2026-01-03T10:00:00Z', team: 2, unfinished: ['Find and destroy the target'], instructions: [ins('destroy', '11000800'), ins('tracker', '11200810')] })
const voided = mission(4, { status: 'void', title: 'Called off', closedAt: '2026-01-04T10:00:00Z', instructions: [ins('photograph', '09000900')] })
const inHand = mission(5, { status: 'draft', team: 1 })
const all = [wiretap, dayOne, dayTwo, voided, inHand]

describe('mission variety memory', () => {
  it('remembers finished missions newest first, a mission of several days once', () => {
    const recent = recentMissions(all, inHand)
    expect(recent.map((m) => m.title)).toEqual(['Truck park', 'Tap on Route 92'])
    expect(recent[0]).toEqual({
      title: 'Truck park',
      map: 'rtbf_oscar_eight',
      wentOut: '4 Mar 1968, 1730',
      days: 2,
      byThisTeam: false,
      objectives: [{ kind: 'Destroy', square: '1108' }],
      enemyLayout: { Tracker: 1 },
      leftUnfinished: ['Find and destroy the target']
    })
    expect(recent[1]).toMatchObject({ days: 1, byThisTeam: true, objectives: [{ kind: 'Wiretap', square: '0508' }], enemyLayout: { 'Foot Patrol': 2, Reinforcements: 1 } })
  })

  it('leaves out the mission in hand, missions still under way and void ones, and keeps only the last few', () => {
    // On day 2 of the truck park mission, that mission is the one in hand.
    const stillOut = mission(3, { status: 'draft', title: 'Truck park', day: 2, firstCycle: 2, team: 2 })
    expect(recentMissions([wiretap, dayOne, stillOut], stillOut).map((m) => m.title)).toEqual(['Tap on Route 92'])
    // Another team's mission still in the field is not finished.
    expect(recentMissions([wiretap, dayOne, stillOut, inHand], inHand).map((m) => m.title)).toEqual(['Tap on Route 92'])
    const many = Array.from({ length: 9 }, (_, i) => mission(i + 1, { status: 'closed', title: `M${i + 1}`, closedAt: `2026-01-0${i + 1}T10:00:00Z` }))
    expect(recentMissions(many, mission(10, {})).map((m) => m.title)).toEqual(['M9', 'M8', 'M7', 'M6', 'M5'].slice(0, MISSIONS_REMEMBERED))
  })

  it('is given to the mission planner on the first day of a mission only, with the rule', () => {
    const base = { campaign: { name: 'Rhino', cycle: 5, gameTime: '1968-03-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, assets, state: emptyWorld(), profileId: 'sog' as const, rules: ruleTexts('sog', 'gameMaster'), recent: recentMissions(all, inHand) }
    const view = JSON.parse(draftMissionRequest({ ...base, mission: inHand }).user.replace(/^[^{]*/, ''))
    expect(view.recentMissions).toEqual(base.recent)
    expect(view.rulesFromTheCampaignAuthor.join(' ')).toContain('Do not build the same mission twice running')
    expect(draftMissionRequest({ ...base, mission: { ...inHand, day: 2, firstCycle: 4 } }).user).not.toContain('recentMissions')
    expect(draftMissionRequest({ ...base, mission: inHand, recent: [] }).user).not.toContain('recentMissions')
  })

  it('is given to the briefing officer’s staff without the enemy’s layout, and never to the enemy commander', () => {
    const input: WorldInput = { campaign: { name: 'Rhino', cycle: 5, gameTime: '1968-03-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets, state: emptyWorld(), profileId: 'sog' }
    const request = findOpportunitiesRequest({ ...input, guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1, recent: recentMissions(all, inHand) })
    const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
    expect(view.recentMissionsOfTheUnit.map((m: { title: string }) => m.title)).toEqual(['Truck park', 'Tap on Route 92'])
    expect(request.user).not.toContain('enemyLayout')
    expect(opforTurnRequest(input).user).not.toMatch(/recentMissions|Truck park|Tap on Route 92/)
  })
})
