import { describe, expect, it } from 'vitest'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance, missionTypesFor } from '../src/shared/guidance'
import rules from '../src/shared/rules.json'

// The SEALs' cache search (the user, 14 December 2026): the cache is a Destroy objective, so the type is offered only
// while the enemy fields one, and the planner and the staff are told what it is.
describe('a SEAL cache search', () => {
  const assets = startingCampaignAssets('nva_vc')
  it('is offered only while the enemy fields the Destroy objective', () => {
    expect(missionTypesFor(getGuidance('seal'), assets).map((t) => t.id)).toContain('cache-search')
    const without = assets.map((f) => ({ unusedSystems: [...f.unusedSystems, 'destroy'] }))
    expect(missionTypesFor(getGuidance('seal'), without).map((t) => t.id)).not.toContain('cache-search')
  })
  it('is described to the planner and to the staff', () => {
    const all = Object.values(rules).flatMap((v) => (Array.isArray(v) ? v : [])) as { id?: string; role?: string; scope?: string }[]
    expect(all.find((r) => r.id === 'seal-cache-search-planner')).toMatchObject({ role: 'gameMaster', scope: 'seal' })
    expect(all.find((r) => r.id === 'seal-cache-search-toc')).toMatchObject({ role: 'bluforToc', scope: 'seal' })
  })
})
