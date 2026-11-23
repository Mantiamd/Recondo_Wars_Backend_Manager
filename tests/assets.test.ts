import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { campaignClassnames, cleanCampaignAssets, FACTION_SYSTEMS, roleNeeded, startingAssets, startingCampaignAssets } from '../src/shared/assets/campaign'
import { cleanNewCampaign } from '../src/shared/campaign'
import { ASSET_ROLES, assetsFor, classnameSettings, classnamesFor, EXCLUDED_SYSTEMS, FACTION_ASSETS, roleFor, SHARED_CLASSNAME_SETTINGS } from '../src/shared/assets'
import { draftableFor } from '../src/shared/aiDraft'
import { checkMission, emptyMission } from '../src/shared/mission'
import { REGISTRY } from '../src/shared/rw2/registry'

const exists = (setting: string) => REGISTRY.systems.some((system) => system.settings.some((s) => `${system.id}.${s.key}` === setting))

describe('systems the backend never uses', () => {
  it('lists the Radio and Smarter AA modules', () => {
    expect(EXCLUDED_SYSTEMS).toEqual(['radio', 'smarterAA'])
  })

  it.each(['radio', 'smarterAA'])('%s is never offered, never drafted and never written', (id) => {
    // Not in the wizard's or the Enemy Assets screen's list of systems, and no role asks for its classnames.
    expect(FACTION_SYSTEMS.map((s) => s.id)).not.toContain(id)
    expect(ASSET_ROLES.flatMap((r) => r.settings).filter((s) => s.startsWith(`${id}.`))).toEqual([])
    expect(classnameSettings().filter((s) => s.startsWith(`${id}.`))).toEqual([])
    expect(draftableFor('sog').map((s) => s.id)).not.toContain(id)
    expect(draftableFor('seal').map((s) => s.id)).not.toContain(id)
    // The mission check refuses it as a settings section.
    const mission = { ...emptyMission(1, 'rtbf_oscar_eight'), sections: { [id]: { debug: true } } }
    const issues = checkMission(mission, { campaign: { id: 'RW_X', maps: ['rtbf_oscar_eight'] }, assets: startingCampaignAssets('nva_vc') })
    expect(issues.map((i) => i.message)).toContain(`The app does not write the '${id}' settings section.`)
  })
})

describe('asset roles', () => {
  it('every classname setting in the registry is filled by one role or marked as shared', () => {
    // When the mod gains a classname setting this fails until the setting is given a role or added to `shared`.
    const unplaced = classnameSettings().filter((s) => !roleFor(s) && !SHARED_CLASSNAME_SETTINGS.includes(s))
    expect(unplaced).toEqual([])
  })

  it('names only settings that exist, each in one place', () => {
    const named = [...ASSET_ROLES.flatMap((r) => r.settings), ...SHARED_CLASSNAME_SETTINGS]
    expect(named.filter((s) => !exists(s))).toEqual([])
    expect(named.filter((s, i) => named.indexOf(s) !== i)).toEqual([])
  })

  it('fills the settings the mod asks for', () => {
    expect(roleFor('footPatrol.unitClassnames')?.id).toBe('infantry')
    expect(roleFor('convoy.vehicleClassnames')?.id).toBe('trucks')
    expect(roleFor('civilianActivity.civilianClassnames')).toBeUndefined()
  })
})

describe('faction assets', () => {
  it.each(FACTION_ASSETS)('$label has a list of valid classnames for every role and no others', (faction) => {
    expect(Object.keys(faction.roles).sort()).toEqual(ASSET_ROLES.map((r) => r.id).sort())
    const roleIds = ASSET_ROLES.map((r) => r.id)
    for (const roles of [faction.roles, ...faction.tiers.map((t) => t.roles)]) {
      for (const [role, classnames] of Object.entries(roles)) {
        expect(roleIds).toContain(role)
        for (const name of classnames) expect(name, `${role}: ${name}`).toMatch(/^[A-Za-z0-9_]+$/)
      }
    }
    for (const system of faction.unusedSystems) expect(REGISTRY.systems.map((s) => s.id)).toContain(system)
  })

  it("a tier uses its own classnames where it has them and the faction's otherwise", () => {
    const vc = assetsFor('vc')!
    expect(classnamesFor(vc, 'infantry', 'localForce')[0]).toBe('O_hssn_nlf68_squadleader_ak_localforce')
    expect(classnamesFor(vc, 'infantry', 'regionalForce')[0]).toBe('O_hssn_nlf68_squadleader_ak_regionalforce')
    expect(classnamesFor(vc, 'antiTank', 'mainForce')).toHaveLength(2)
    expect(classnamesFor(vc, 'boatCrew')).toEqual(classnamesFor(vc, 'infantry', 'localForce'))
    expect(classnamesFor(vc, 'mortars', 'mainForce')).toEqual(vc.roles.mortars)
    expect(classnamesFor(vc, 'trucks')).toEqual([])
    expect(vc.unusedSystems).toEqual(['convoy', 'mountedQrf', 'tracker'])
    const nva = assetsFor('nva')!
    expect(classnamesFor(nva, 'officers', 'nva68')).toEqual(['O_hssn_pavn68_officer_field'])
    expect(nva.tiers[1]!.roles.infantry).toEqual(nva.tiers[0]!.roles.infantry!.map((c) => c.replace('pavn65', 'pavn68')))
  })
})

describe('campaign assets', () => {
  it('start from the faction files for each force of the Aggressor profile', () => {
    expect(startingCampaignAssets('vc').map((f) => f.faction)).toEqual(['vc'])
    const [nva, vc] = startingCampaignAssets('nva_vc')
    // The NVA variant is a campaign choice, so the campaign holds one variant's classnames and no tiers.
    expect(nva).toMatchObject({ faction: 'nva', variant: 'nva65', tiers: [] })
    expect(nva!.roles.officers).toEqual(['O_hssn_pavn65_officer_field'])
    expect(nva!.unusedSystems).toContain('boatRoute')
    // The Viet Cong tier is chosen per target, so the campaign keeps all three.
    expect(vc!.variant).toBeUndefined()
    expect(vc!.tiers.map((t) => t.id)).toEqual(['localForce', 'regionalForce', 'mainForce'])
    expect(campaignClassnames(vc!, 'antiTank', 'mainForce')).toHaveLength(2)
    expect(campaignClassnames(vc!, 'mortars', 'mainForce')).toEqual(['vn_o_nva_static_mortar_type53'])
  })

  it("choosing NVA '68 gives the '68 classnames", () => {
    const nva68 = startingAssets(assetsFor('nva')!, 'nva68')
    expect(nva68.variant).toBe('nva68')
    expect(nva68.roles.infantry![0]).toBe('O_hssn_pavn68_squadleader_type56')
    expect(nva68.roles.trucks![0]).toBe('vn_o_wheeled_z157_01')
  })

  it('a role is needed only while a system that asks for it is in use', () => {
    const trucks = ASSET_ROLES.find((r) => r.id === 'trucks')!
    expect(roleNeeded(trucks, ['convoy'])).toBe(true)
    expect(roleNeeded(trucks, ['convoy', 'logisticsRoute'])).toBe(false)
    expect(FACTION_SYSTEMS.map((s) => s.id)).toContain('footPatrol')
    expect(FACTION_SYSTEMS.map((s) => s.id)).not.toContain('weather')
  })

  it('are checked before they are stored', () => {
    const good = startingCampaignAssets('nva_vc')
    expect(cleanCampaignAssets(good, 'nva_vc')).toEqual({ assets: good })
    const problem = (change: (assets: ReturnType<typeof startingCampaignAssets>) => unknown, aggressor: 'nva' | 'vc' | 'nva_vc' = 'nva_vc') => {
      const result = cleanCampaignAssets(change(structuredClone(good)), aggressor)
      return 'problem' in result ? result.problem : undefined
    }
    expect(problem((a) => a.slice(0, 1))).toMatch(/Viet Cong are missing|assets for Viet Cong/)
    expect(problem((a) => ((a[0]!.roles.infantry = ['bad name; drop']), a))).toMatch(/not a classname/)
    expect(problem((a) => ((a[0]!.variant = 'nva70'), a))).toMatch(/Choose which NVA/)
    expect(problem((a) => ((a[1]!.unusedSystems = ['teleporter']), a))).toMatch(/unused systems/)
    expect(problem((a) => ((a[1]!.roles = { ...a[1]!.roles, wizards: [] }), a))).toMatch(/not a role/)
    expect(problem(() => 'nope')).toMatch(/expected form/)
    // A role may be empty, and classnames may repeat.
    const edited = structuredClone(good)
    edited[0]!.roles.trucks = []
    edited[1]!.tiers[0]!.roles.infantry = ['a_1', 'a_1']
    expect(cleanCampaignAssets(edited, 'nva_vc')).toEqual({ assets: edited })
  })

  it('wizard input without assets gets the faction defaults; bad assets are refused', () => {
    const base = { name: 'X', profileId: 'sog', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }
    expect(cleanNewCampaign(base)).toMatchObject({ campaign: { assets: startingCampaignAssets('vc') } })
    expect(cleanNewCampaign({ ...base, assets: [] })).toEqual({ problem: 'The assets for Viet Cong are missing.' })
  })
})

describe('campaign asset storage', () => {
  let dir: string
  let store: CampaignStore
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-assets-'))
    store = new CampaignStore(dir)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('keeps what the wizard chose and what is saved later', () => {
    const assets = [startingAssets(assetsFor('nva')!, 'nva68')]
    assets[0]!.unusedSystems.push('tracker')
    const { id } = store.create({ name: 'Assets', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'], assets })
    expect(store.assets(id)).toEqual(assets)

    const changed = structuredClone(assets)
    changed[0]!.roles.scouts = ['O_my_scout']
    expect(store.setAssets(id, changed)).toEqual(changed)
    expect(store.assets(id)![0]!.roles.scouts).toEqual(['O_my_scout'])
  })

  it('a campaign made before assets existed uses the faction defaults', () => {
    const { id } = store.create({ name: 'Old', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] })
    store.withDb(id, (db) => db.exec('DELETE FROM faction_assets'))
    expect(store.assets(id)).toEqual(startingCampaignAssets('vc'))
    expect(store.assets('RW_MISSING_AAA')).toBeUndefined()
  })
})

describe('AA guns in two calibres', () => {
  it('SEAL takes a heavy gun 10% of the time, SOG 50%; one empty list falls back to the other', async () => {
    const { aaGunsOf, heavyPercent, pickAaGun } = await import('../src/shared/staticDefense')
    expect([heavyPercent('seal'), heavyPercent('sog')]).toEqual([10, 50])
    const guns = aaGunsOf(startingCampaignAssets('nva'), 'nva')
    expect(guns.light).toContain('uns_ZPU2_NVA')
    expect(guns.heavy).toEqual(['uns_S60_NVA', 'uns_Type74_NVA', 'uns_ZU23_NVA'])
    const roll = (...r: number[]) => () => r.shift() ?? 0
    expect(pickAaGun(guns, 'seal', roll(0.09, 0))).toBe('uns_S60_NVA')
    expect(pickAaGun(guns, 'seal', roll(0.11, 0))).toBe('uns_ZPU2_NVA')
    expect(pickAaGun(guns, 'sog', roll(0.49, 0.99))).toBe('uns_ZU23_NVA')
    expect(pickAaGun({ light: guns.light, heavy: [] }, 'sog', roll(0, 0))).toBe('uns_ZPU2_NVA')
    expect(pickAaGun({ light: [], heavy: [] }, 'sog')).toBeUndefined()
  })

  it('a campaign stored before the heavy list existed takes the faction file’s; one emptied on purpose stays empty', () => {
    const stored = startingCampaignAssets('nva_vc').map((f) => ({ ...f, roles: Object.fromEntries(Object.entries(f.roles).filter(([r]) => r !== 'heavyAaGuns')) }))
    const loaded = cleanCampaignAssets(stored, 'nva_vc')
    expect('assets' in loaded && loaded.assets.map((f) => f.roles.heavyAaGuns)).toEqual([assetsFor('vc')!.roles.heavyAaGuns, assetsFor('nva')!.roles.heavyAaGuns])
    const emptied = startingCampaignAssets('vc')
    emptied[0]!.roles.heavyAaGuns = []
    expect(cleanCampaignAssets(emptied, 'vc')).toEqual({ assets: emptied })
  })
})
