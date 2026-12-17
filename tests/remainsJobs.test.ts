import { describe, expect, it } from 'vitest'
import { taskingOutcome } from '../src/shared/afterAction'
import { callOutRequest, readCallOut, toCallOut } from '../src/shared/aiCallOut'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { prepareCallOut, prepareMission } from '../src/shared/briefing'
import type { CampaignSummary } from '../src/shared/campaign'
import { getGuidance, missionTypesFor, RECOVERY } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { emptyRemains, mergeRemains, propagandaMaps, remainsTruth, sessionsInField, type FallenSaid, type RemainsTruth } from '../src/shared/remains'
import { readExport } from '../src/shared/rw2/exportDocument'
import { ruleIssues } from '../src/shared/rules'
import { emptyWorld } from '../src/shared/world'

// The recovery of the fallen and the enemy (docs/REMAINS_PROPOSAL.md, build steps 3 and 4): a mission offered only
// while the unit's fallen lie on that map, judged by the remains brought home; the staff get the team's word, the game
// master the truth, the enemy commander nothing.

const MAP = 'rtbf_tien_giang'
const OTHER = 'rtbf_oscar_eight'
const sog = { id: 'RW_TEST', name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: [MAP, OTHER], cycle: 4, gameTime: '1968-02-10T06:00' } as unknown as CampaignSummary
const seal = { ...sog, profileId: 'seal', aggressorId: 'vc' } as unknown as CampaignSummary
const now = new Date('2026-12-11T12:00:00Z')
const said: FallenSaid[] = [{ name: 'SSG Hale', map: MAP, gridTheTeamGave: '04520873', leftOnMission: 3 }]
const truth: RemainsTruth[] = [{ kind: 'bag', map: MAP, grid: '04610881', sessionsInField: 3, enemyHasFoundThem: true }]

describe('the recovery of the fallen as a mission type', () => {
  it('is offered only while the fallen lie in the field', () => {
    for (const profile of ['sog', 'seal'] as const) {
      expect(missionTypesFor(getGuidance(profile), undefined).map((t) => t.id)).not.toContain(RECOVERY)
      expect(missionTypesFor(getGuidance(profile), undefined, [MAP]).map((t) => t.id)).toContain(RECOVERY)
    }
  })

  it('is refused on a map where none lie when the AI proposes it, and left to the game master by hand', () => {
    const lead = (map: string) => ({ missionType: RECOVERY, target: 'Remains of SSG Hale', summary: 'Bring him home.', map, grid: '0452 0873' })
    expect(prepareMission(lead(MAP), sog, [], 4, now, [MAP])).toHaveProperty('value')
    expect(prepareMission(lead(OTHER), sog, [], 4, now, [MAP])).toEqual({ problem: 'None of the unit’s fallen lie in the field on that map.' })
    expect(prepareMission(lead(OTHER), sog, [], 4, now)).toHaveProperty('value')
  })

  it('is judged by the remains brought home, with no task of its own', () => {
    const mission = emptyMission(5, MAP)
    expect(taskingOutcome(mission, undefined, undefined, { recovery: { home: 1 } })).toEqual({ complete: true, unfinished: [] })
    expect(taskingOutcome(mission, undefined, undefined, { recovery: { home: 0 } })).toEqual({ complete: false, unfinished: ['Recovery of the fallen: no remains were brought home.'] })
    // A mission built to it needs no player task.
    const patrol = { id: 'p', type: 'footPatrol', label: 'Trail patrol', grid: '04520873', extra: {}, overrides: {} } as never
    const needsTask = (history: object) => ruleIssues([patrol], 'sog', history as never).some((i) => i.message.includes('no task of its own'))
    expect(needsTask({})).toBe(true)
    expect(needsTask({ judgedWithoutTask: true })).toBe(false)
  })
})

describe('a Bright Light for the remains (MACV-SOG)', () => {
  const input = {
    campaign: { name: 'Rhino', cycle: 4, gameTime: '1968-02-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' },
    guidance: getGuidance('sog'),
    maps: [MAP],
    bases: [],
    missionsSinceLastCallOut: 3,
    justFinished: { map: MAP, title: 'Area recon' },
    state: emptyWorld(),
    rules: []
  }

  it('is offered with the fallen, answered with recovery, and made a recovery call-out', () => {
    expect(JSON.stringify(callOutRequest(input).schema)).not.toContain('recovery')
    const request = callOutRequest({ ...input, fallen: { said, truth } })
    expect(request.schema).toMatchObject({ required: expect.arrayContaining(['recovery']) })
    const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
    expect(view.thePlayersFallenInTheField.whereTheRemainsTrulyLie[0].grid).toBe('04610881')
    expect(view.thePlayersFallenInTheField.aBrightLightForTheirRemains.kind).toBe('Recovery of the fallen')
    const reply = readCallOut(`{"comes":true,"recovery":true,"map":"${MAP}","grid":"0452 0873","target":"Remains of SSG Hale","summary":"Bring him home.","reason":"Three sessions out."}`)!
    const item = toCallOut(reply, getGuidance('sog'), 1)
    expect(item.missionType).toBe(RECOVERY)
    expect(prepareCallOut(item, sog, [], now, [MAP])).toHaveProperty('value.missionType', RECOVERY)
    expect(prepareCallOut(item, sog, [], now, [OTHER])).toEqual({ problem: 'None of the unit’s fallen lie in the field on that map.' })
    // An aircrew Bright Light needs no fallen.
    expect(prepareCallOut({ ...item, missionType: 'bright-light' }, sog, [], now, [])).toHaveProperty('value.missionType', 'bright-light')
    // The SEAL Teams' call-out is only ever a mortar hunt.
    expect(prepareCallOut(item, seal, [], now, [MAP])).toHaveProperty('problem')
    expect(JSON.stringify(callOutRequest({ ...input, guidance: getGuidance('seal'), fallen: { said, truth } }).schema)).not.toContain('recovery')
  })
})

describe('who is told what of the fallen', () => {
  const state = emptyWorld()
  const world: WorldInput = { campaign: { name: 'Rhino', cycle: 4, gameTime: '1968-02-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets: startingCampaignAssets('nva'), state, remains: { said, truth } }

  it('the game master sees where the remains truly lie; the enemy commander is never told', () => {
    const gm = JSON.parse(advanceWorldRequest(world, { assessment: 'Hold.', intents: [] }).user.replace(/^[^{]*/, ''))
    expect(gm.thePlayersFallenInTheField.whereTheRemainsTrulyLie).toEqual(truth)
    expect(gm.thePlayersFallenInTheField.whatTheTeamSaid).toEqual(said)
    const opfor = opforTurnRequest(world).user
    for (const secret of ['04610881', '04520873', 'Hale', 'Fallen', 'fallen', 'remains']) expect(opfor, secret).not.toContain(secret)
  })

  it('the staff get the team’s word and the enemy’s propaganda, never the true grid', () => {
    const request = findOpportunitiesRequest({ ...world, guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1, fallen: said, propaganda: [MAP] })
    const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
    expect(view.theUnitsFallenInTheField).toEqual([{ name: 'SSG Hale', whereTheTeamLeftThem: '04520873', leftOnTheMissionOfCycle: 3 }])
    expect(view.enemyPropaganda).toHaveLength(1)
    expect(request.user).not.toContain('04610881')
    expect(view.missionTypes.map((t: { id: string }) => t.id)).toContain(RECOVERY)
    expect(request.user).not.toContain('needsFallen')
    // With none out, no recovery is offered and nothing is said.
    const quiet = findOpportunitiesRequest({ ...world, remains: undefined, guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1 })
    expect(quiet.user).not.toContain(RECOVERY)
    expect(quiet.user).not.toContain('theUnitsFallenInTheField')
  })
})

describe('the sessions in the field and the enemy’s propaganda', () => {
  const doc = (inField: string) =>
    readExport(`[["header",[["type","export"],["campaignId","RW_TEST"],["map","${MAP}"],["cycle",3],["formatVersion",1]]],["results",[["remains",[["type","remains"],["remains",[${inField}]],["removed",[]]]]]]]`).doc!
  const bag = '[["id","rm1"],["kind","bag"],["class","ACE_bodyBagObject"],["pos",[4615,8815,0]],["dir",0]]'

  it('counts the mission days issued since they were left, and past two the enemy has found them', async () => {
    const { remainsFrom } = await import('../src/shared/remains')
    const store = mergeRemains(emptyRemains(), MAP, remainsFrom(doc(bag))!, 3, '1968-01-01T00:00:00.000Z')
    const issued = (n: number) => Array.from({ length: n }, (_, i) => `1968-01-0${i + 2}T00:00:00.000Z`)
    expect(sessionsInField(store.remains[0]!, [])).toBe(1)
    // Issued before they were left: not counted.
    expect(sessionsInField(store.remains[0]!, ['1967-12-31T00:00:00.000Z'])).toBe(1)
    expect(remainsTruth(store, issued(1))[0]).toEqual({ kind: 'bag', map: MAP, grid: '04610881', sessionsInField: 2, enemyHasFoundThem: false })
    expect(remainsTruth(store, issued(2))[0]!.enemyHasFoundThem).toBe(true)
    expect(propagandaMaps(remainsTruth(store, issued(2)))).toEqual([MAP])
    expect(remainsTruth(store, issued(2), [OTHER])).toEqual([])
    // Never the row or the loadout.
    expect(JSON.stringify(remainsTruth(store, []))).not.toContain('ACE_bodyBagObject')
  })
})
