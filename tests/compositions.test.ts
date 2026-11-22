import { describe, expect, it } from 'vitest'
import { afterActionReport, taskingOutcome } from '../src/shared/afterAction'
import { draftableFor, draftMissionRequest, draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { cardView, clearRadiusFor, COMPOSITION_CARDS, COMPOSITION_FILES, COMPOSITIONS, compositionById, compositionFields, compositionsFor, compositionsIn, GENERIC_COMPOSITION } from '../src/shared/compositions'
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
    expect(card('nva/aftermath/destroyed_logistics_trucks')).toMatchObject({ state: 'destroyed', forSystems: ['photograph'], replaces: ['nva/vehicles/logistics_trucks'] })
    // Not in a MACV-SOG campaign: the market, and anything only for a system its rules forbid.
    expect(card('civilian/village/market')).toBeUndefined()
    expect(card('eighties/comms/comms_tower_01')).toBeUndefined()
    expect(request.user).not.toContain('Land_vn_o_shelter_06')
    // The Generic Composition is offered as a system of its own, and is not an objective.
    expect(view.systemsYouMayUse.find((s) => s.id === GENERIC_COMPOSITION.id)).toMatchObject({ label: 'Generic Composition', isAnObjective: false })
    // A site is shown with what it was last time.
    expect(view.world.entities.find((e) => e.id === 7)?.siteLastGiven).toBe('nva/vehicles/logistics_trucks')
    const schema = request.schema as { properties: { instructions: { items: { required: string[]; properties: { system: { enum: string[] }; composition: { anyOf: { enum?: string[] }[] } } } } } }
    expect(schema.properties.instructions.items.required).toEqual(expect.arrayContaining(['composition', 'compositionTarget']))
    expect(schema.properties.instructions.items.properties.system.enum).toContain(GENERIC_COMPOSITION.id)
    expect(schema.properties.instructions.items.properties.composition.anyOf[0]!.enum).toContain('vc/cache/cache_01')
    for (const words of ['Compositions.', 'A site keeps its look.', 'Generic Composition.', 'Battle damage assessment.']) expect(request.system).toContain(words)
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
    // A campaign against the Viet Cong alone is not given the NVA's sites, nor a MACV-SOG campaign the market.
    const vcOnly = assets.filter((f) => f.faction === 'vc')
    expect(draftToMission(reply([{ composition: 'nva/bivouac/bivouac_03' }]), current, vcOnly, state).dropped).toHaveLength(1)
    expect(draftToMission(reply([{ system: GENERIC_COMPOSITION.id, name: 'Market', composition: 'civilian/village/market' }]), current, assets, state, 'sog')).toMatchObject({ mission: { instructions: [] }, dropped: [expect.stringContaining('may not be used')] })
    expect(draftToMission(reply([{ system: GENERIC_COMPOSITION.id, name: 'Market', composition: 'civilian/village/market' }]), current, assets, state, 'seal').mission.instructions).toHaveLength(1)
  })

  it('places a Generic Composition with no defenders, and never as a task or an objective', () => {
    const { mission, dropped } = draftToMission(
      reply([
        { system: GENERIC_COMPOSITION.id, name: 'Burnt trucks', composition: 'nva/aftermath/destroyed_logistics_trucks', entityId: 7, faction: 'nva' },
        { system: GENERIC_COMPOSITION.id, name: 'Nothing', composition: null },
        { system: 'photograph', name: 'BDA', composition: 'nva/aftermath/destroyed_btr', compositionTarget: 'vn_armor_btr50pk_02_wreck', faction: 'nva' }
      ]),
      current,
      assets,
      state
    )
    expect(dropped).toEqual(['Nothing: a Generic Composition needs a composition from the library.'])
    const [site, bda] = mission.instructions
    expect(site).toMatchObject({ type: 'generic', id: 'generic_2_1', scenery: true, entity: 7, faction: '', composition: 'nva/aftermath/destroyed_logistics_trucks', overrides: { ...GENERIC_COMPOSITION.settings, clearRadius: 19 } })
    expect(Object.keys(site!.overrides).some((k) => /classnames/i.test(k))).toBe(false)
    expect(checkMission(mission, context).filter((i) => i.message.includes('Burnt trucks'))).toEqual([])
    // The settings that leave its defenders out are ones the mod's Generic objective has.
    for (const key of Object.keys(GENERIC_COMPOSITION.settings)) expect(systemFor('instruction', GENERIC_COMPOSITION.builtAs)?.settings.map((s) => s.key)).toContain(key)
    // It is not an objective, and the team is not sent to it; the battle damage assessment is both.
    expect(isObjective(taskType(site!))).toBe(false)
    expect(isObjective(taskType(bda!))).toBe(true)
    expect(bda).toMatchObject({ type: 'photograph', overrides: { targetClass: 'vn_armor_btr50pk_02_wreck' } })
    expect(taskingOutcome({ ...mission, instructions: [site!] }, undefined).unfinished).toEqual(['The game confirmed no task done.'])
    const report = afterActionReport(mission, { results: new Map([[site!.id, new Map<string, unknown>([['type', 'generic'], ['status', 'spawned']])]]) } as never)
    expect(report.tasks).toEqual([])
    // It survives the trip to the main process and is shown to the model as what it is.
    const kept = cleanMission(JSON.parse(JSON.stringify(mission)), 2)!
    expect(kept.instructions[0]?.scenery).toBe(true)
    expect(draftMissionRequest({ campaign, mission: kept, assets, state }).user).toContain(`"system": "${GENERIC_COMPOSITION.id}"`)
    expect(draftableFor('sog').map((s) => s.id)).toContain(GENERIC_COMPOSITION.id)
  })

  it('remembers which site an objective and an entity were given', () => {
    const done = { ...draftToMission(reply([{ composition: 'vc/cache/cache_03', entityId: 7 }]), current, assets, state).mission, status: 'closed' as const, closedAt: '2026-01-01T00:00:00Z' }
    expect(recentMissions([done], emptyMission(3, 'rtbf_oscar_eight'))[0]?.objectives).toEqual([{ kind: 'Destroy', square: '1109', site: 'vc/cache/cache_03' }])
    const later = { ...draftToMission(reply([{ composition: 'vc/cache/cache_05', entityId: 7 }]), emptyMission(4, 'rtbf_oscar_eight'), assets, state).mission }
    expect(entitySites([later, done])).toEqual({ 7: 'vc/cache/cache_05' })
    expect(entitySites([{ ...later, status: 'void' }, done])).toEqual({ 7: 'vc/cache/cache_03' })
  })
})
