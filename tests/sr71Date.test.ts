import { describe, expect, it } from 'vitest'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance, missionTypesFor } from '../src/shared/guidance'
import { fieldedAt, forbiddenSystems, ruleContext } from '../src/shared/rules'
import { singleTypes } from '../src/shared/single'

// The user, 16 December 2026: SR-71 recovery only from 1968, when SR-71s began flying over Vietnam (rule
// sr71-not-before-1968, until 1967-12-31).
describe('the SR-71 before 1968', () => {
  const assets = startingCampaignAssets('nva_vc')
  const offered = (time: string) => missionTypesFor(getGuidance('sog'), fieldedAt(assets, 'sog', ruleContext(time, ['rtbf_oscar_eight']))).map((t) => t.id)

  it('is never offered or placed before 1968, and is from then on', () => {
    expect(offered('1967-12-31T23:00')).not.toContain('sr71-recovery')
    expect(offered('1968-01-01T06:00')).toContain('sr71-recovery')
    expect(forbiddenSystems('sog', { playersDetected: true, when: ruleContext('1967-06-01T06:00', undefined) })).toContain('sr71')
    expect(forbiddenSystems('sog', { playersDetected: true, when: ruleContext('1969-06-01T06:00', undefined) })).not.toContain('sr71')
    expect(singleTypes('seal', fieldedAt(startingCampaignAssets('vc'), 'seal', ruleContext('1966-03-01T06:00', ['rtbf_tien_giang']))).map((t) => t.id)).not.toContain('sr71-recovery')
  })

  it('leaves a system waiting on detection on offer', () => {
    const before = missionTypesFor(getGuidance('sog'), assets).map((t) => t.id)
    const after = offered('1969-06-01T06:00')
    expect(after).toEqual(before)
  })
})
