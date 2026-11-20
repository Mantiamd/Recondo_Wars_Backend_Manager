import { describe, expect, it } from 'vitest'
import { ASSET_ROLES, assetsFor, classnameSettings, classnamesFor, FACTION_ASSETS, roleFor, SHARED_CLASSNAME_SETTINGS } from '../src/shared/assets'
import { REGISTRY } from '../src/shared/rw2/registry'

const exists = (setting: string) => REGISTRY.systems.some((system) => system.settings.some((s) => `${system.id}.${s.key}` === setting))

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
