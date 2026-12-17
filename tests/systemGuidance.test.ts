import { describe, expect, it } from 'vitest'
import { draftMissionRequest, draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { setupCampaignRequest } from '../src/shared/aiSetup'
import { advanceWorldRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { EXCLUDED_SYSTEMS } from '../src/shared/assets'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import catalog from '../src/shared/missionCatalog.json'
import { emptyMission } from '../src/shared/mission'
import { ruleIssues } from '../src/shared/rules'
import { REGISTRY } from '../src/shared/rw2/registry'
import { authorSettings, enemyKnowledge, gmSystemsView, guidanceFor, SYSTEM_GUIDANCE } from '../src/shared/systemGuidance'
import { emptyWorld } from '../src/shared/world'

const assets = startingCampaignAssets('nva_vc')

describe('the author’s guidance on the RW_2 systems', () => {
  it('covers every system the mod has, except the ones the app never uses, and names no other', () => {
    const ids = REGISTRY.systems.map((s) => s.id)
    for (const id of Object.keys(SYSTEM_GUIDANCE)) expect(ids, id).toContain(id)
    for (const id of ids.filter((i) => !EXCLUDED_SYSTEMS.includes(i))) expect(SYSTEM_GUIDANCE[id], `no guidance for ${id}: add it to guidance/systems.json`).toBeDefined()
  })

  it('sets only settings the system has, to values the mod allows', () => {
    for (const [id, g] of Object.entries(SYSTEM_GUIDANCE)) {
      const system = REGISTRY.systems.find((s) => s.id === id)!
      for (const values of [...Object.values(g.settings ?? {}), ...Object.values(g.supplement ?? {})]) {
        for (const [key, value] of Object.entries(values ?? {})) {
          const setting = system.settings.find((s) => s.key === key)
          expect(setting, `${id}.${key}`).toBeDefined()
          expect(Array.isArray(value) ? 'list' : typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'number' : 'text', `${id}.${key}`).toBe(setting!.type)
          if (typeof value === 'string' && setting!.allowed) expect(setting!.allowed.map((a: string) => a.toLowerCase()), `${id}.${key}`).toContain(value.toLowerCase())
        }
      }
    }
  })

  it('never lets the AI draft a system the user places by hand', () => {
    for (const s of catalog.systems) expect(SYSTEM_GUIDANCE[s.id]?.manualOnly, s.id).not.toBe(true)
    expect(guidanceFor('stabo', 'sog')).toEqual({})
  })

  it('a wiretap may follow trails, as the author wrote ("roads or trails"), not only the mod’s default roads and tracks', () => {
    // Oscar Eight's paths are unmarked trails (HIDE); its nearest road or track can be 13 km away, so with the mod's
    // default a wiretap there was skipped ("no road of its allowed types within 100 m", overnight test 2026-11-25).
    expect(authorSettings('wiretap', 'sog').roadTypes).toEqual(expect.arrayContaining(['trail', 'hidden', 'track', 'road']))
  })

  it('takes the profile’s own settings over the overall ones', () => {
    expect(authorSettings('staticDefense', 'sog')).toEqual({ spawnMode: 'timer', spawnDelay: 0 })
    expect(authorSettings('staticDefense', 'seal')).toEqual({ spawnMode: 'detected', safetyRadius: 200 })
    expect(authorSettings('convoy', 'seal')).toEqual({ spawnMode: 'timer', spawnDelay: 0 })
    expect(authorSettings('tracker', 'sog')).toEqual({})
  })

  it('in MACV-SOG a second Static Defense supplements the manned AA with guns that come up once the team is detected', () => {
    const gun = (sites: string[]) => ({ system: 'staticDefense', name: 'AA', grid: sites[0]!, targetGrid: null, sites, faction: 'nva', tier: null, entityId: null, reason: 'r' })
    const reply: DraftReply = { title: 'x', concept: 'y', instructions: [gun(['10000800', '10100800']), gun(['14000800', '14100800'])] }
    const built = (profile: 'sog' | 'seal') => draftToMission(reply, emptyMission(2, 'rtbf_oscar_eight'), assets, emptyWorld(), profile).mission.instructions.filter((i) => i.type === 'staticDefense')
    const [manned, supplement] = built('sog')
    expect(manned!.overrides).toMatchObject({ spawnMode: 'timer', spawnDelay: 0 })
    expect(supplement!.overrides).toMatchObject({ spawnMode: 'detected', safetyRadius: 200 })
    // SEAL Teams has no supplement: every gun already waits on a detection.
    expect(built('seal').map((i) => i.overrides.spawnMode)).toEqual(['detected', 'detected'])
    // The planner is told.
    expect(SYSTEM_GUIDANCE.staticDefense!.sog).toMatch(/second Static Defense/)
  })
})

describe('what each AI job is given', () => {
  const world = (): WorldInput => ({ campaign: { name: 'Rhino', cycle: 1, gameTime: '1968-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets, state: emptyWorld(), profileId: 'sog' })

  it('the mission planner gets the guidance with each system it may use, and the author’s settings are put on what it drafts', () => {
    const base = { campaign: { name: 'Rhino', cycle: 2, gameTime: '1968-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: emptyMission(2, 'rtbf_oscar_eight'), assets, state: emptyWorld(), profileId: 'sog' as const }
    const view = JSON.parse(draftMissionRequest(base).user.replace(/^[^{]*/, ''))
    const convoy = view.systemsYouMayUse.find((s: { id: string }) => s.id === 'convoy')
    expect(convoy).toMatchObject({ whatItStandsFor: SYSTEM_GUIDANCE.convoy!.standsFor, whenToUse: SYSTEM_GUIDANCE.convoy!.use })
    expect(view.systemsYouMayUse.find((s: { id: string }) => s.id === 'destroy').inThisKindOfCampaign).toBe(SYSTEM_GUIDANCE.destroy!.sog)
    const reply: DraftReply = {
      title: 'x',
      concept: 'y',
      instructions: [
        { system: 'convoy', name: 'Trucks', grid: '11000800', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'r' },
        { system: 'ambientSound', name: 'Monkeys', grid: '12000800', targetGrid: null, faction: null, tier: null, entityId: null, reason: 'r' }
      ]
    }
    const [convoyMade, sound] = draftToMission(reply, base.mission, assets, emptyWorld(), 'sog').mission.instructions
    expect(convoyMade!.overrides).toMatchObject({ spawnMode: 'timer', spawnDelay: 0 })
    expect(sound!.overrides).toMatchObject({ triggerSide: 'east', triggerTarget: 'ai' })
  })

  it('the game master’s world jobs get every system the campaign may use, with its guidance', () => {
    const systems = gmSystemsView('sog')
    expect(systems.map((s) => s.system)).toEqual(expect.arrayContaining(['convoy', 'staticDefense', 'tracker']))
    // Never-in-SOG and hand-placed systems are left out.
    for (const id of ['camp', 'hvt', 'destroyComms', 'stabo', 'homeBase']) expect(systems.map((s) => s.system), id).not.toContain(id)
    expect(systems.find((s) => s.system === 'staticDefense')).toMatchObject({ aiCanPlaceItInAMission: true })
    expect(systems.find((s) => s.system === 'stabo')).toBeUndefined()
    const advance = JSON.parse(advanceWorldRequest(world(), { assessment: 'a', intents: [] }).user.replace(/^[^{]*/, ''))
    expect(advance.rw2Systems).toEqual(systems)
    const setup = setupCampaignRequest({ campaign: world().campaign, map: { worldName: 'rtbf_oscar_eight', label: 'Oscar Eight', metresAcross: 20480 }, assets, state: emptyWorld(), places: [], profileId: 'seal' })
    expect(JSON.parse(setup.user.replace(/^[^{]*/, '')).rw2Systems).toEqual(gmSystemsView('seal'))
  })

  it('the enemy commander gets only what the enemy knows, in its own terms', () => {
    const request = opforTurnRequest(world())
    const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
    expect(view.whatYouKnowOfThisWar).toEqual(enemyKnowledge('sog', assets))
    const means = view.whatYouKnowOfThisWar.yourMeans.map((m: { name: string }) => m.name)
    const sought = view.whatYouKnowOfThisWar.whatTheAmericansComeFor.map((m: { name: string }) => m.name)
    expect(means).toEqual(expect.arrayContaining(['Tracker', 'Convoy', 'Static Defense']))
    expect(sought).toEqual(expect.arrayContaining(['Brightlight', 'Wiretap']))
    // Nothing a SOG campaign never uses, and nothing that has no enemy view.
    for (const name of ['Camp', 'HVT', 'POW', 'Soil Sample', 'Ambient Sound']) expect([...means, ...sought], name).not.toContain(name)
    // The game master's guidance never reaches it.
    for (const g of Object.values(SYSTEM_GUIDANCE)) {
      for (const text of [g.standsFor, g.use, g.avoid, g.notes, g.sog, g.seal]) if (text) expect(request.user).not.toContain(text)
    }
    expect(request.user).not.toMatch(/whatItStandsFor|whenToUse|authorsNotes|rw2Systems/)
    // A SEAL campaign's commander has no trackers and knows nothing of wiretaps.
    const seal = enemyKnowledge('seal', assets)
    expect(seal.yourMeans.map((m) => m.name)).not.toContain('Tracker')
    expect(seal.whatTheAmericansComeFor.map((m) => m.name)).toEqual(expect.arrayContaining(['HVT', 'POW']))
    expect(seal.whatTheAmericansComeFor.map((m) => m.name)).not.toContain('Wiretap')
  })
})

describe('the new checks', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })

  it('a Brightlight must be the only objective', () => {
    // MACV-SOG's: a Bright Light is never used in a SEAL Teams campaign (rule seal-not-used, 16 December 2026).
    // MACV-SOG also wants Reinforcements over every objective (sog-reinforcements-at-objectives), given here so only this rule speaks.
    const cover = (grid: string) => ins('reinforcements', 'Hunters', grid)
    expect(ruleIssues([ins('brightlight', 'Pilot', '1100 0800'), ins('areaPatrol', 'Patrol', '1150 0800'), cover('1100 0800')], 'sog')).toEqual([])
    const issues = ruleIssues([ins('brightlight', 'Pilot', '1100 0800'), ins('destroy', 'Cache', '1300 0800'), cover('1100 0800'), cover('1300 0800')], 'sog')
    expect(issues.map((i) => i.message)).toEqual([expect.stringMatching(/^Pilot: the mission has other objectives too \(Cache\)\. Rule: "A Brightlight is always the only objective/)])
  })

  it('SEAL: a camp lies within 2 km of the other objectives, and there are at most two', () => {
    const cache = ins('destroy', 'Cache', '1100 0800')
    expect(ruleIssues([cache, ins('camp', 'Camp', '1150 0800')], 'seal')).toEqual([])
    expect(ruleIssues([cache, ins('camp', 'Camp', '1101 0800')], 'seal')).toEqual([])
    expect(ruleIssues([cache, ins('camp', 'Camp', '1400 0800')], 'seal')[0]!.message).toMatch(/^Camp: it is 3000 m from the nearest objective\./)
    // A camp is itself an objective; it is never measured against itself, and with nothing else there is nothing to judge
    // but that it gives the team no task.
    expect(ruleIssues([ins('camp', 'Camp', '1100 0800')], 'seal').map((i) => i.message)).toEqual([expect.stringMatching(/^The mission gives the team no task of its own \(Camp /)])
    const three = [cache, ins('camp', 'A', '1150 0800'), ins('camp', 'B', '1100 0850'), ins('camp', 'C', '1050 0800')]
    expect(ruleIssues(three, 'seal').map((i) => i.message)).toContain('The mission has 3 of Camp, more than 2. Rule: "Place a camp within 2 kilometres of the mission\'s other objectives, and put no more than two camps in a mission."')
  })

  it('SEAL: a Kit Carson is never within 300 m of an objective', () => {
    expect(ruleIssues([ins('destroy', 'Cache', '1100 0800'), ins('kitCarson', 'Scout', '1120 0800')], 'seal')[0]!.message).toMatch(/^Scout: it is only 200 m from an objective\./)
    expect(ruleIssues([ins('destroy', 'Cache', '1100 0800'), ins('kitCarson', 'Scout', '1400 0800')], 'seal')).toEqual([])
  })
})
