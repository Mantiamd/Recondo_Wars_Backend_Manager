import { describe, expect, it } from 'vitest'
import { findOpportunitiesRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { getProfile } from '../src/shared/profiles'
import { emptyWorld } from '../src/shared/world'
import catalog from '../src/shared/missionCatalog.json'
import type { ProfileId } from '../src/shared/profiles'
import { JUDGES, NEEDS, recipeSystems, TARGET_KINDS } from '../src/shared/recipes'
import { forbiddenSystems } from '../src/shared/rules'
import { REGISTRY } from '../src/shared/rw2/registry'

// Mission recipes, build step 1 (docs/MISSION_RECIPES_PROPOSAL.md): the data and its checks. Nothing reads them yet.

const PROFILES: ProfileId[] = ['seal', 'sog']

// Types on their way out or in, by the proposal's build order. Empty these lists as the steps are built.
// River patrol support is removed in step 7; until then it has no recipe.
const RETIRING = ['river-patrol-support']
// Player tasks whose new mission type comes in step 6: POW rescue for SEAL, SR-71 recovery for both, and SOG's find
// and strike (a bivouac or logistic hide located and destroyed by any means, the user's choice of 16 December 2026).
const TYPE_TO_COME: Record<ProfileId, string[]> = { seal: ['pow', 'sr71'], sog: ['sr71', 'destroy'] }
// Player tasks the planner may add beside a lead's target, but that no lead is about (the user's choice of
// 16 December 2026 for SEAL's Photograph).
const SIDE_TASKS_ONLY: Record<ProfileId, string[]> = { seal: ['photograph'], sog: [] }

const system = (id: string) => REGISTRY.systems.find((s) => s.id === id && s.kind === 'instruction')
const typeOf = (value: unknown) => (Array.isArray(value) ? 'list' : typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'number' : 'text')

describe('target kinds', () => {
  it('each has its words and only needs the app knows', () => {
    for (const [id, kind] of Object.entries(TARGET_KINDS)) {
      for (const words of [kind.label, kind.forStaff, kind.forPlayers, kind.orderNever]) expect(words.trim(), id).not.toBe('')
      for (const need of kind.needs) expect(NEEDS, `${id} needs ${need}`).toContain(need)
    }
  })

  it('each is used by some mission type', () => {
    const used = new Set(PROFILES.flatMap((p) => getGuidance(p).missionTypes.flatMap((t) => (t.targets ?? []).map((x) => x.kind))))
    for (const id of Object.keys(TARGET_KINDS)) expect(used.has(id), `${id} is used by no mission type`).toBe(true)
  })

  it('never names an RW_2 system in the words the players or the order are given', () => {
    // Only names that cannot be plain words: camelCase ids (footPatrol) and labels of two words or more (Foot Patrol).
    // "Destroy" or "Camp" alone are words a player may read.
    const names = REGISTRY.systems.flatMap((s) => [s.id, s.label]).filter((n) => /[a-z][A-Z]/.test(n) || /\s/.test(n.trim())).map((n) => n.toLowerCase())
    for (const [id, kind] of Object.entries(TARGET_KINDS)) {
      for (const words of [kind.forStaff, kind.forPlayers, kind.orderNever]) {
        for (const name of names) expect(words.toLowerCase().includes(name), `${id}: "${words}" names ${name}`).toBe(false)
      }
    }
  })
})

describe.each(PROFILES)('the %s staff', (profileId) => {
  it('are never given a recipe’s systems, settings or judges', () => {
    const campaign = { name: 'x', cycle: 2, gameTime: '1968-01-26T06:00', blufor: getProfile(profileId).label, enemy: 'NVA / Viet Cong' }
    const request = findOpportunitiesRequest({ campaign, hours: 24, assets: startingCampaignAssets('nva_vc'), state: emptyWorld(), profileId, guidance: getGuidance(profileId), briefer: getProfile(profileId).briefer, reports: [], items: [], room: 1 })
    const view = JSON.parse(request.user.slice(request.user.indexOf('{'))) as { missionTypes: { id: string; targetKinds?: { kind: string; about: string }[] }[] }
    expect(view.missionTypes.length).toBeGreaterThan(0)
    for (const type of view.missionTypes) {
      // Its id, its name, and each kind it may be about with the staff's words for it: nothing of what builds it.
      expect(Object.keys(type).sort(), type.id).toEqual(type.targetKinds ? ['id', 'label', 'targetKinds'] : ['id', 'label'])
      for (const k of type.targetKinds ?? []) expect(k, type.id).toEqual({ kind: k.kind, about: TARGET_KINDS[k.kind]!.forStaff })
    }
    for (const word of ['"systems"', '"judges"', '"settings"', '"documents"']) expect(request.user.includes(word), word).toBe(false)
  })
})

describe.each(PROFILES)('the %s recipes', (profileId) => {
  const guidance = getGuidance(profileId)
  const forbidden = forbiddenSystems(profileId)

  it('give every mission type a recipe', () => {
    for (const type of guidance.missionTypes) {
      if (RETIRING.includes(type.id)) continue
      expect(type.targets, `${type.id} has no recipe (targets)`).toBeDefined()
      if (!type.noLead) expect(type.targets!.length, `${type.id} has no target kind`).toBeGreaterThan(0)
    }
  })

  it('use only target kinds, judges and systems that exist, and systems the profile may use', () => {
    for (const type of guidance.missionTypes) {
      for (const target of type.targets ?? []) {
        const where = `${type.id} / ${target.kind}`
        expect(TARGET_KINDS[target.kind], `${where}: no such target kind in targetKinds.json`).toBeDefined()
        expect(target.judges.length, `${where}: no judge`).toBeGreaterThan(0)
        for (const judge of target.judges) expect(JUDGES, `${where}: no judge ${judge}`).toContain(judge)
        for (const id of [...target.systems, ...(target.sideTasks ?? [])]) {
          expect(system(id), `${where}: ${id} is not an RW_2 system`).toBeDefined()
          expect(forbidden, `${where}: ${id} is forbidden in ${profileId}`).not.toContain(id)
        }
        for (const id of target.sideTasks ?? []) expect(Object.keys(catalog.playerTasks), `${where}: side task ${id} is not a player task`).toContain(id)
        expect(target.task !== '' || type.callOutOnly, `${where}: no task words`).toBe(true)
      }
    }
  })

  it('set only settings the system has, with the type the mod expects', () => {
    for (const type of guidance.missionTypes) {
      for (const target of type.targets ?? []) {
        for (const [key, value] of Object.entries(target.settings ?? {})) {
          for (const id of target.systems) {
            const setting = system(id)!.settings.find((s) => s.key === key)
            expect(setting, `${type.id}: ${id} has no setting ${key}`).toBeDefined()
            expect(typeOf(value), `${type.id}: ${id}.${key}`).toBe(setting!.type)
          }
        }
      }
    }
  })

  it('put documents only on systems that can carry them, as intel items the mod knows', () => {
    for (const type of guidance.missionTypes) {
      for (const target of type.targets ?? []) {
        if (!target.documents) continue
        const key = target.documents.on === 'leader' ? 'intelCarriers' : 'cargoItems'
        for (const id of target.systems) {
          expect(system(id)!.settings.some((s) => s.key === key), `${type.id}: ${id} has no ${key}`).toBe(true)
          const known = system(id)!.settings.find((s) => s.key === 'intelItems')?.default
          for (const item of target.documents.items) expect(known, `${type.id}: ${item} is not one of ${id}'s intel items`).toContain(item)
        }
      }
    }
  })

  it('build from every system the type needed before recipes', () => {
    for (const type of guidance.missionTypes) {
      const systems = recipeSystems(type.targets ?? [])
      for (const id of type.needsSystems ?? []) expect(systems, `${type.id}: needs ${id} but no target kind builds from it`).toContain(id)
    }
  })

  it('make every player task the profile may use the target of some type, or a side task only', () => {
    const targets = new Set(guidance.missionTypes.flatMap((t) => (t.targets ?? []).flatMap((x) => [...x.systems, ...(x.sideTasks ?? [])])))
    for (const id of Object.keys(catalog.playerTasks)) {
      if (forbidden.includes(id) || TYPE_TO_COME[profileId].includes(id) || SIDE_TASKS_ONLY[profileId].includes(id)) continue
      expect(targets.has(id), `${id} is a player task in ${profileId} that no mission type is about: give it a type or list it as a side task only`).toBe(true)
    }
  })
})
