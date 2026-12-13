import { describe, expect, it } from 'vitest'
import { afterActionReport, taskingOutcome } from '../src/shared/afterAction'
import { draftableFor, draftMissionRequest, draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { cardView, clearRadiusFor, COMPOSITION_CARDS, COMPOSITION_FILES, COMPOSITIONS, compositionById, compositionFields, compositionsFor, compositionsIn, GENERIC_COMPOSITION, SITE_GAP } from '../src/shared/compositions'
import { checkMission, cleanMission, emptyMission } from '../src/shared/mission'
import { isObjective, taskType } from '../src/shared/rules'
import { systemFor } from '../src/shared/rw2/registry'
import { parseSqf } from '../src/shared/sqf/codec'
import { entitySites, recentMissions } from '../src/shared/variety'
import { emptyWorld } from '../src/shared/world'

describe('the composition library', () => {
  it('has one card for every file and one file for every card', () => {
    expect([...COMPOSITION_FILES].sort()).toEqual([...COMPOSITION_CARDS].sort())
    expect(COMPOSITIONS.length).toBeGreaterThan(40)
  })

  it('holds only object lists the mod will read', () => {
    for (const c of COMPOSITIONS) {
      expect(c.objects.length, c.id).toBeGreaterThan(0)
      for (const o of c.objects) {
        expect([3, 4], c.id).toContain(o.length)
        expect(typeof o[0] === 'string' && o[0] !== '', c.id).toBe(true)
        expect(o[1].length === 3 && o[1].every((n) => Number.isFinite(n)) && Number.isFinite(o[2]), c.id).toBe(true)
      }
    }
  })

  it('has cards the app can act on', () => {
    for (const c of COMPOSITIONS) {
      expect(c.id, c.id).toMatch(/^[a-z0-9]+\/[a-z0-9_]+\/[a-z0-9_]+$/)
      expect(c.name !== '' && c.description !== '', c.id).toBe(true)
      expect(['intact', 'destroyed', 'abandoned'], c.id).toContain(c.state)
      // Every system named takes a composition, and any setting asked of it is one it has.
      for (const system of c.fits) expect(systemFor('instruction', system)?.fields, `${c.id} fits ${system}`).toContain('composition')
      for (const [system, settings] of Object.entries(c.settings ?? {})) {
        expect(c.fits, `${c.id} settings for ${system}`).toContain(system)
        for (const key of Object.keys(settings)) expect(systemFor('instruction', system)?.settings.map((s) => s.key), `${c.id} ${system}.${key}`).toContain(key)
      }
      // A target is an object of the composition.
      for (const target of c.targets ?? []) expect(c.objects.some((o) => o[0] === target), `${c.id} target ${target}`).toBe(true)
      for (const profile of c.profiles ?? []) expect(['sog', 'seal'], c.id).toContain(profile)
      // What is left of something says what it comes after, and names only compositions that exist.
      if (c.state !== 'intact') expect(c.follows ?? '', c.id).not.toBe('')
      for (const id of c.replaces ?? []) expect(compositionById(id)?.state, `${c.id} replaces ${id}`).toBe('intact')
    }
  })

  it('offers a campaign only what its enemy and its profile may use', () => {
    const forVc = compositionsFor('destroy', ['vc']).map((c) => c.id)
    expect(forVc).toContain('vc/cache/cache_01')
    expect(forVc.some((id) => id.startsWith('nva/'))).toBe(false)
    expect(compositionsFor('hvt', ['vc']).map((c) => c.id)).toContain('vc/shack/shack_06')
    expect(compositionsFor('hvt', ['nva'])).toEqual([])
    // Sites of no side go to either.
    expect(compositionsFor('camp', ['nva']).map((c) => c.id)).toContain('any/camp/camp_11_tents')
    // What is left of a destroyed site is never the site of an objective with defenders, but may be photographed.
    expect(compositionsFor('generic', ['nva', 'vc']).every((c) => c.state === 'intact')).toBe(true)
    expect(compositionsFor('destroy', ['nva', 'vc']).every((c) => c.state === 'intact')).toBe(true)
    expect(compositionsFor('photograph', ['nva']).map((c) => c.id)).toEqual(expect.arrayContaining(['nva/aftermath/destroyed_btr', 'nva/trail_works/trail_construction_01']))
    // The 1980s site is kept and never used, whatever it is asked for.
    expect(compositionsIn(['nva', 'vc']).some((c) => c.faction === '80s')).toBe(false)
    expect(compositionsFor('destroyComms', ['nva', 'vc'])).toEqual([])
    // The market is for SEAL campaigns only.
    expect(compositionsIn(['vc'], 'seal').map((c) => c.id)).toContain('civilian/village/market')
    expect(compositionsIn(['vc'], 'sog').map((c) => c.id)).not.toContain('civilian/village/market')
    // A Generic Composition may be any of them.
    expect(compositionsFor(GENERIC_COMPOSITION.id, ['nva', 'vc'], 'seal')).toEqual(compositionsIn(['nva', 'vc'], 'seal'))
  })

  it('measures each one, clears the ground to its size and names the target', () => {
    const gun = compositionById('nva/guns/aa_gun_position')!
    expect(gun.radius).toBe(14)
    expect(clearRadiusFor(gun)).toBe(17)
    expect(cardView(gun, ['destroy', 'generic'])).toMatchObject({ id: gun.id, radiusMetres: 14, forSystems: ['destroy', 'generic'], targets: ['vn_o_nva_static_zpu4', 'vn_o_ammobox_full_06'] })
    expect(cardView(gun, ['generic'])).not.toHaveProperty('targets')
    expect(compositionFields(gun, 'destroy').overrides).toEqual({ clearRadius: 17, targetClass: 'vn_o_nva_static_zpu4' })
    expect(compositionFields(gun, 'destroy', 'vn_o_ammobox_full_06').overrides).toMatchObject({ targetClass: 'vn_o_ammobox_full_06' })
    // A target the card does not list is not taken from the model.
    expect(compositionFields(gun, 'destroy', 'Land_House_F').overrides).toMatchObject({ targetClass: 'vn_o_nva_static_zpu4' })
    expect(compositionFields(gun, 'generic').overrides).toEqual({ clearRadius: 17 })
    expect(parseSqf(compositionFields(gun, 'destroy').extra.composition!)).toEqual(gun.objects)
  })

  it('sets truck parks back from the road, far enough that their cleared ground stops short of it', () => {
    const offRoad = COMPOSITIONS.filter((c) => c.offRoad)
    expect(offRoad.map((c) => c.id).sort()).toEqual([
      'nva/aftermath/destroyed_air_raid_pulloff',
      'nva/aftermath/destroyed_logistics_trucks',
      'nva/aftermath/destroyed_logistics_trucks_02',
      'nva/vehicles/air_raid_pulloff',
      'nva/vehicles/logistics_trucks',
      'nva/vehicles/logistics_trucks_pulloff',
      'nva/vehicles/refuel_point'
    ])
    for (const c of offRoad) {
      // The edge stays the gap from the road: radius + gap + half the widest road (8 m) must fit within 40 m and
      // the 5 m the spot may lie beyond it.
      expect(c.radius + SITE_GAP + 4, c.id).toBeLessThanOrEqual(c.offRoad! + 5)
      expect(cardView(c, ['destroy']).placement).toContain(`${c.offRoad} m off`)
    }
    expect(cardView(compositionById('nva/cache/heavy_weapons_cache')!, ['destroy'])).not.toHaveProperty('placement')
    expect(SITE_GAP).toBe(5)
  })

  it('marks which one is the target when the composition holds several alike', () => {
    const trucks = compositionById('nva/vehicles/logistics_trucks')!
    expect(trucks.targets).toEqual(['vn_o_wheeled_z157_02', 'vn_o_ammobox_06'])
    const asTrucks = parseSqf(compositionFields(trucks, 'destroy').extra.composition!) as unknown[][]
    expect(asTrucks.filter((o) => o[0] === 'vn_o_wheeled_z157_02')).toHaveLength(3)
    expect(asTrucks.filter((o) => o[3] === true).map((o) => o[0])).toEqual(['vn_o_wheeled_z157_02'])
    // The ammunition box is the only one of its kind, so nothing needs marking.
    const asBox = parseSqf(compositionFields(trucks, 'destroy', 'vn_o_ammobox_06').extra.composition!) as unknown[][]
    expect(asBox.some((o) => o.length === 4)).toBe(false)
  })

  it('gives a helicopter wreck a helicopter’s crash type', () => {
    const wreck = compositionById('any/crash/ch47_crash')!
    expect(compositionFields(wreck, 'brightlight').overrides).toMatchObject({ crashType: 'uh1' })
    expect(compositionFields(wreck, 'generic').overrides).not.toHaveProperty('crashType')
  })
})

describe('the game master choosing a composition', () => {
  const assets = startingCampaignAssets('nva_vc')
  const state = emptyWorld()
  state.entity.push({ id: 7, values: { name: 'Truck park', side: 'opfor', map: '', status: 'destroyed' }, createdAt: '', updatedAt: '' })
  // What an air strike left of a BTR the day before the mission.
  state.entity.push({
    id: 8,
    values: { name: 'Burnt BTR', kind: 'wreck', side: 'opfor', map: '', grid: '11100900', status: 'destroyed', destroyedAt: '1964-01-24T06:00', how: 'airStrike', layout: 'site', composition: '', destroyedObjects: [], remains: ['apc'], radius: 12 },
    createdAt: '',
    updatedAt: ''
  })
  const current = { ...emptyMission(2, 'rtbf_oscar_eight'), guidance: 'Hit a cache.' }
  const campaign = { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }
  const reply = (instructions: Partial<DraftReply['instructions'][number]>[]): DraftReply => ({
    title: 'Cache',
    concept: 'A cache.',
    instructions: instructions.map((i) => ({ system: 'destroy', name: 'Cache', grid: '11000900', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'Hidden.', ...i }))
  })
  const context = { campaign: { id: 'RW_X', maps: ['rtbf_oscar_eight'] }, assets, worldSizes: { rtbf_oscar_eight: 20480 } }

  it('shows the model the cards, never the object lists, and lets the answer name one', () => {
    const request = draftMissionRequest({ campaign, mission: current, assets, state, profileId: 'sog', sites: { 7: 'nva/vehicles/logistics_trucks' } })
    const view = JSON.parse(request.user.slice(request.user.indexOf('{'))) as {
      systemsYouMayUse: { id: string; isAnObjective: boolean }[]
      compositionLibrary: { id: string; forSystems: string[]; state?: string; replaces?: string[] }[]
      world: { entities: { id: number; siteLastGiven?: string }[] }
    }
    const card = (id: string) => view.compositionLibrary.find((c) => c.id === id)
    expect(card('nva/bivouac/bivouac_03')?.forSystems).toEqual(['destroy', 'generic'])
    // The hand-made destroyed compositions are not offered: wreckage is built by the app. The abandoned ones are.
    expect(view.compositionLibrary.filter((c) => c.state === 'destroyed')).toEqual([])
    expect(view.compositionLibrary.some((c) => c.state === 'abandoned')).toBe(true)
    // Not in a MACV-SOG campaign: the market, and anything only for a system its rules forbid.
    expect(card('civilian/village/market')).toBeUndefined()
    expect(card('eighties/comms/comms_tower_01')).toBeUndefined()
    // An object of a composition that is none of its targets (the camps' shelters now are: a Photograph's).
    expect(request.user).not.toContain('Land_Axe_F')
    // The Generic Composition is offered as a system of its own, and is not an objective.
    expect(view.systemsYouMayUse.find((s) => s.id === GENERIC_COMPOSITION.id)).toMatchObject({ label: 'Generic Composition', isAnObjective: false })
    // A site is shown with what it was last time.
    expect(view.world.entities.find((e) => e.id === 7)?.siteLastGiven).toBe('nva/vehicles/logistics_trucks')
    const schema = request.schema as { properties: { instructions: { items: { required: string[]; properties: { system: { enum: string[] }; composition: { enum: string[] } } } } } }
    expect(schema.properties.instructions.items.required).toEqual(expect.arrayContaining(['composition', 'compositionTarget']))
    expect(schema.properties.instructions.items.properties.system.enum).toContain(GENERIC_COMPOSITION.id)
    expect(schema.properties.instructions.items.properties.composition.enum).toEqual(expect.arrayContaining(['', 'vc/cache/cache_01']))
    expect(schema.properties.instructions.items.properties.composition.enum).not.toContain('nva/aftermath/destroyed_btr')
    for (const words of ['Compositions.', 'A site keeps its look.', 'emptied and not destroyed', 'Wreckage.', 'Generic Composition.', 'Battle damage assessment.']) expect(request.system).toContain(words)
  })

  it('puts the chosen composition, its cleared ground and its target into the instruction', () => {
    const { mission, dropped } = draftToMission(reply([{ composition: 'nva/guns/aa_gun_position', compositionTarget: null, faction: 'nva' }, { system: 'hvt', name: 'Cadre', composition: 'vc/shack/shack_06' }]), current, assets, state)
    expect(dropped).toEqual([])
    const [gun, shack] = mission.instructions
    expect(gun).toMatchObject({ type: 'destroy', composition: 'nva/guns/aa_gun_position', overrides: { targetClass: 'vn_o_nva_static_zpu4', clearRadius: 17 } })
    expect(parseSqf(gun!.extra.composition!)).toEqual(compositionById('nva/guns/aa_gun_position')!.objects)
    expect(shack).toMatchObject({ type: 'hvt', composition: 'vc/shack/shack_06', overrides: { clearRadius: 21 } })
    expect(shack!.overrides).not.toHaveProperty('targetClass')
    expect(checkMission(mission, context).filter((i) => /composition|clearRadius|targetClass/i.test(i.message))).toEqual([])
    // The choice is kept with the mission and shown again when the draft is revised.
    expect(cleanMission(JSON.parse(JSON.stringify(mission)), 2)?.instructions[0]?.composition).toBe('nva/guns/aa_gun_position')
    expect(draftMissionRequest({ campaign, mission, assets, state }).user).toContain('"composition": "nva/guns/aa_gun_position"')
  })

  it('keeps the instruction and says so when the composition does not fit', () => {
    const { mission, dropped } = draftToMission(
      reply([
        { name: 'Wrong kind', composition: 'vc/shack/shack_06' },
        { name: 'Not there', composition: 'vc/cache/cache_99' },
        { name: 'Wreckage', system: 'generic', composition: 'nva/aftermath/destroyed_btr' },
        { name: 'Plain', composition: null }
      ]),
      current,
      assets,
      state
    )
    expect(mission.instructions.map((i) => [i.label, i.composition, i.extra.composition])).toEqual([
      ['Wrong kind', undefined, undefined],
      ['Not there', undefined, undefined],
      ['Wreckage', undefined, undefined],
      ['Plain', undefined, undefined]
    ])
    expect(dropped).toHaveLength(3)
    expect(dropped[0]).toContain("'vc/shack/shack_06' does not fit Destroy")
    expect(dropped[1]).toContain('is not in the library')
    // A hand-made wreck is no longer given to the planner; one named anyway is left out and the mod's own site used.
    expect(dropped[2]).toContain('is a hand-made wreck')
    // A campaign against the Viet Cong alone is not given the NVA's sites, nor a MACV-SOG campaign the market.
    const vcOnly = assets.filter((f) => f.faction === 'vc')
    expect(draftToMission(reply([{ composition: 'nva/bivouac/bivouac_03' }]), current, vcOnly, state).dropped).toHaveLength(1)
    expect(draftToMission(reply([{ system: GENERIC_COMPOSITION.id, name: 'Market', composition: 'civilian/village/market' }]), current, assets, state, 'sog')).toMatchObject({ mission: { instructions: [] }, dropped: [expect.stringContaining('may not be used')] })
    expect(draftToMission(reply([{ system: GENERIC_COMPOSITION.id, name: 'Market', composition: 'civilian/village/market' }]), current, assets, state, 'seal').mission.instructions).toHaveLength(1)
  })

  it('places a Generic Composition with no defenders, and never as a task or an objective', () => {
    const { mission, dropped } = draftToMission(
      reply([
        { system: GENERIC_COMPOSITION.id, name: 'Village market', composition: 'vc/shack/shack_06', faction: 'nva' },
        { system: GENERIC_COMPOSITION.id, name: 'Nothing', composition: null },
        { system: 'photograph', name: 'BDA', composition: null, entityId: 8, faction: 'nva' }
      ]),
      current,
      assets,
      state,
      undefined,
      undefined,
      { now: '1964-01-25T06:00' }
    )
    expect(dropped).toEqual(['Nothing: a Generic Composition needs a composition from the library.'])
    const [site, bda] = mission.instructions
    expect(site).toMatchObject({ type: 'generic', id: 'generic_2_1', scenery: true, faction: '', composition: 'vc/shack/shack_06', overrides: { ...GENERIC_COMPOSITION.settings } })
    expect(Object.keys(site!.overrides).some((k) => /classnames/i.test(k))).toBe(false)
    expect(checkMission(mission, context).filter((i) => i.message.includes('Village market'))).toEqual([])
    // The settings that leave its defenders out are ones the mod's Generic objective has.
    for (const key of Object.keys(GENERIC_COMPOSITION.settings)) expect(systemFor('instruction', GENERIC_COMPOSITION.builtAs)?.settings.map((s) => s.key)).toContain(key)
    // It is not an objective, and the team is not sent to it; the battle damage assessment is both.
    expect(isObjective(taskType(site!))).toBe(false)
    expect(isObjective(taskType(bda!))).toBe(true)
    expect(taskingOutcome({ ...mission, instructions: [site!] }, undefined).unfinished).toEqual(['The game confirmed no task done.'])
    // A prisoner snatch is judged by the debrief alone until RW_2 reports prisoners (the user, 2026-12-04).
    expect(taskingOutcome({ ...mission, instructions: [site!] }, undefined, { prisoners: 1 })).toEqual({ complete: true, unfinished: [] })
    expect(taskingOutcome({ ...mission, instructions: [site!] }, undefined, { prisoners: 0 })).toEqual({ complete: false, unfinished: ['Prisoner snatch: the team brought no prisoner back.'] })
    const report = afterActionReport(mission, { results: new Map([[site!.id, new Map<string, unknown>([['type', 'generic'], ['status', 'spawned']])]]) } as never)
    expect(report.tasks).toEqual([])
    // It survives the trip to the main process and is shown to the model as what it is.
    const kept = cleanMission(JSON.parse(JSON.stringify(mission)), 2)!
    expect(kept.instructions[0]?.scenery).toBe(true)
    expect(draftMissionRequest({ campaign, mission: kept, assets, state }).user).toContain(`"system": "${GENERIC_COMPOSITION.id}"`)
    expect(draftableFor('sog').map((s) => s.id)).toContain(GENERIC_COMPOSITION.id)
  })

  describe('wreckage', () => {
    const now = '1964-01-25T06:00'
    const draft = (instructions: Parameters<typeof reply>[0], options: Parameters<typeof draftToMission>[6] = {}, world = state) => draftToMission(reply(instructions), current, assets, world, 'sog', undefined, { now, ...options })
    const objects = (i: { extra: Record<string, string> }) => parseSqf(i.extra.composition!) as [string, number[], number, boolean?][]

    it('a battle damage assessment photographs the main wreck, where the wreck lies', () => {
      const { mission, dropped } = draft([{ system: 'photograph', name: 'BDA', composition: null, entityId: 8, grid: '12000900', faction: 'nva' }])
      expect(dropped).toEqual([])
      const [bda] = mission.instructions
      expect(bda).toMatchObject({ type: 'photograph', entity: 8, grid: '11100900', label: 'BDA' })
      expect(bda!.composition).toBeUndefined()
      expect(['vn_armor_btr50pk_01_wreck', 'vn_armor_btr50pk_02_wreck', 'vn_armor_btr50pk_03_wreck']).toContain(bda!.overrides.targetClass)
      // The strike left a crater, and the next morning it is still smouldering.
      expect(objects(bda!).some((o) => ['CraterLong', 'Land_vn_crater_02_02'].includes(o[0]))).toBe(true)
      expect(objects(bda!).some((o) => o[0] === 'vn_ground_embers_01')).toBe(true)
      expect(checkMission(mission, context).filter((i) => i.level === 'error')).toEqual([])
    })

    it('a destroyed entity with no wreck site of its own is shown as what is left of the site it last had', () => {
      const sites = { 7: 'nva/vehicles/logistics_trucks' }
      // Named with no composition, or with its old one: both give the wreckage, never the trucks standing.
      for (const composition of [null, 'nva/vehicles/logistics_trucks']) {
        const { mission, dropped } = draft([{ system: GENERIC_COMPOSITION.id, name: 'Burnt trucks', composition, entityId: 7, faction: 'nva' }], { sites })
        expect(dropped).toEqual([])
        const [site] = mission.instructions
        expect(site).toMatchObject({ type: 'generic', scenery: true, entity: 7, grid: '11000900', faction: '' })
        expect(site!.composition).toBeUndefined()
        const classes = objects(site!).map((o) => o[0])
        expect(classes.filter((c) => /z157_01_wreck|m54_01_wreck/.test(c))).toHaveLength(3)
        expect(classes).not.toContain('vn_o_wheeled_z157_02')
      }
      // A hand-made wreck named for it gives way to the built wreckage too.
      const handMade = draft([{ system: GENERIC_COMPOSITION.id, name: 'Burnt trucks', composition: 'nva/aftermath/destroyed_logistics_trucks', entityId: 7, faction: 'nva' }], { sites })
      expect(handMade.mission.instructions[0]).toMatchObject({ entity: 7, scenery: true })
    })

    it('is never an objective with defenders', () => {
      const { mission, dropped } = draft([{ system: 'destroy', name: 'Again', composition: null, entityId: 8, faction: 'nva' }])
      expect(mission.instructions).toEqual([])
      expect(dropped).toEqual(['Again: wreckage is shown only as a Generic Composition or photographed for a battle damage assessment.'])
    })

    it('a site partly destroyed keeps its composition less what was lost, with those wrecks where they stood', () => {
      const world = emptyWorld()
      world.entity.push(...state.entity)
      world.entity.push({ id: 9, values: { name: 'Truck park', kind: 'installation', side: 'opfor', map: '', grid: '11200900', status: 'active' }, createdAt: '', updatedAt: '' })
      world.entity.push({
        id: 10,
        values: { name: 'One truck burned', kind: 'wreck', side: 'opfor', map: '', grid: '11200900', status: 'destroyed', destroyedAt: '1964-01-24T06:00', how: 'smallArms', layout: 'site', composition: 'nva/vehicles/logistics_trucks', destroyedObjects: ['7'], remains: [], radius: 20, from: 9 },
        createdAt: '',
        updatedAt: ''
      })
      const { mission, dropped } = draft([{ system: 'destroy', name: 'Truck park', composition: 'nva/vehicles/logistics_trucks', entityId: 9, grid: '11200900', faction: 'nva' }, { system: GENERIC_COMPOSITION.id, name: 'The burned truck', composition: null, entityId: 10 }], {}, world)
      expect(dropped).toEqual(['The burned truck: these wrecks are part of a site that still stands, and are shown with it.'])
      const [park] = mission.instructions
      expect(park).toMatchObject({ composition: 'nva/vehicles/logistics_trucks', overrides: { targetClass: 'vn_o_wheeled_z157_02' } })
      const placed = objects(park!)
      expect(placed.filter((o) => o[0] === 'vn_o_wheeled_z157_02')).toHaveLength(2)
      const wreck = placed.find((o) => /z157_01_wreck|m54_01_wreck/.test(o[0]))!
      expect(Math.hypot(wreck[1][0]! - 0.52, wreck[1][1]! + 7.04)).toBeLessThan(3)
      // The planner is told which is which.
      const view = JSON.parse(draftMissionRequest({ campaign, mission: current, assets, state: world }).user.split('\n\n').slice(1).join('\n\n')) as { world: { entities: { id: number; partlyDestroyed?: string; wreckage?: Record<string, unknown> }[] } }
      const seen = (id: number) => view.world.entities.find((e) => e.id === id)!
      expect(seen(9).partlyDestroyed).toBe('Part of it was destroyed (1 truck). Give it the composition it had: the app leaves those out and puts their wrecks where they stood.')
      expect(seen(10).wreckage).toMatchObject({ whatIsLeft: '1 truck', how: 'smallArms', remainsOfEntityId: 9, partOfAStandingSite: true })
      expect(seen(8).wreckage).toEqual({ whatIsLeft: '1 armoured car or APC', age: 'destroyed within the last day: still smouldering', how: 'airStrike' })
    })
  })

  it('remembers which site an objective and an entity were given', () => {
    const done = { ...draftToMission(reply([{ composition: 'vc/cache/cache_03', entityId: 7 }]), current, assets, state).mission, status: 'closed' as const, closedAt: '2026-01-01T00:00:00Z' }
    expect(recentMissions([done], emptyMission(3, 'rtbf_oscar_eight'))[0]?.objectives).toEqual([{ kind: 'Destroy', square: '1109', site: 'vc/cache/cache_03' }])
    const later = { ...draftToMission(reply([{ composition: 'vc/cache/cache_05', entityId: 7 }]), emptyMission(4, 'rtbf_oscar_eight'), assets, state).mission }
    expect(entitySites([later, done])).toEqual({ 7: 'vc/cache/cache_05' })
    expect(entitySites([{ ...later, status: 'void' }, done])).toEqual({ 7: 'vc/cache/cache_03' })
  })
})

describe('compositions that need another mod', () => {
  it('names the mod for every object that is not from the base game or the mods the campaign always has', () => {
    for (const c of COMPOSITIONS) {
      const unsung = c.objects.some(([name]) => /^land_uns_/i.test(name))
      expect(unsung, `${c.id} has Unsung objects`).toBe((c.requires ?? []).includes('unsung'))
    }
  })
})
