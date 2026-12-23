// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { getProfile } from '../src/shared/profiles'
import { AggressorScreen, KnowledgeScreen, TaskOrganizationScreen } from '../src/renderer/screens/World'
import { button, CAMPAIGN, close, press, show, worldOf } from './screenHarness'

// What the S-2 Shop and Task Organization show in Player mode: the enemy's own names, what the enemy believes and the
// game master's areas are never on them, in a list or in a form.
const SECRET = /SECRET/
const world = worldOf({
  theater: [{ name: 'The Delta', status: 'active', maps: ['rtbf_tien_giang'] }],
  area: [{ name: 'SECRET base area', map: 'rtbf_tien_giang' }],
  entity: [
    { name: 'SECRET arms cache', side: 'opfor', kind: 'site', status: 'active', area: 1 },
    { name: 'Dong Tam', side: 'blufor', kind: 'base', status: 'active', area: 1, map: 'rtbf_tien_giang' }
  ],
  knowledge: [
    { side: 'blufor', belief: 'Men carrying crates by the canal.', status: 'believed', subject: 1 },
    { side: 'opfor', belief: 'SECRET: the Americans land at dawn.', status: 'believed' }
  ],
  team: [{ name: 'Alpha Squad', status: 'active' }],
  person: [{ name: 'Miller', team: 1, status: 'active' }]
})
const api = { world: () => world, teamPatches: () => ({}), changeWorld: () => ({ ok: true, ...world }) }
const profile = getProfile('seal')

afterEach(close)

describe('the S-2 Shop', () => {
  it('shows a player the report and never the enemy record it is tied to', async () => {
    const { box, calls } = await show(<KnowledgeScreen campaign={CAMPAIGN} profile={profile} mode="player" />, api)
    expect(box.textContent).toContain('Men carrying crates')
    expect(box.innerHTML).not.toMatch(SECRET)

    await press([...box.querySelectorAll('td')].find((c) => c.textContent?.includes('crates'))!)
    expect(box.querySelector('textarea')?.value).toContain('crates')
    expect(box.innerHTML).not.toMatch(SECRET)
    expect(calls.some((c) => c.name === 'changeWorld')).toBe(false)

    await press(button(box, /^Submit Spot Report/))
    expect(box.innerHTML).not.toMatch(SECRET)
  })

  it('still names the record in Dev mode', async () => {
    const { box } = await show(<KnowledgeScreen campaign={CAMPAIGN} profile={profile} mode="dev" />, api)
    await press(button(box, /^Submit Spot Report/))
    expect(box.innerHTML).toContain('SECRET arms cache')
  })
})

describe('Task Organization', () => {
  it('shows a player their own bases, and no area of the game master’s', async () => {
    const { box } = await show(<TaskOrganizationScreen campaign={CAMPAIGN} profile={profile} mode="player" />, api)
    for (const words of ['Dong Tam', 'Miller', 'Alpha Squad']) expect(box.textContent).toContain(words)
    await press([...box.querySelectorAll('td')].find((c) => c.textContent === 'Dong Tam')!)
    expect(box.innerHTML).not.toMatch(SECRET)
  })
})

describe('the Aggressor screen', () => {
  it('shows the game master the enemy as it is', async () => {
    const { box } = await show(<AggressorScreen campaign={CAMPAIGN} mode="dev" />, api)
    expect(box.textContent).toContain('SECRET arms cache')
  })
})
