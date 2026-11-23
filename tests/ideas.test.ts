import { describe, expect, it } from 'vitest'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { IDEAS, ideasFor, ideaTexts } from '../src/shared/ideas'
import { getProfile } from '../src/shared/profiles'
import prompts from '../src/shared/prompts.json'
import { RULE_ROLES } from '../src/shared/rules'
import { emptyWorld } from '../src/shared/world'
import { AI_JOBS } from '../src/shared/aiJobs'

// Names, places and codes from the author's source documents (the Night Heron order, the REEDBED workbook). The
// documents are inspiration and their examples show a style only, so none of these may be handed to the AI.
const FROM_THE_SOURCES = [
  'Night Heron', 'BIG IRON', 'REEDBED', 'Ba Vinh', 'Sau Loc', 'Tu Nhan', 'Blackfin', 'BLACKFIN', 'TRIDENT', 'An Long Dong', 'Temple Island',
  'Hershey', 'Five Points', 'The Hook', 'Chiquita', 'Cua Muop', 'Luan', 'WET FEET', 'NIGHT LAMP', 'HOME PORT', 'Cell ALPHA', 'RED REED', 'Clerk', 'Uncle Hòa'
]

const input = (): WorldInput => ({
  campaign: { name: 'Rhino', cycle: 1, gameTime: '1969-06-01T06:00', blufor: 'SEAL Teams', enemy: 'VC' },
  hours: 24,
  assets: startingCampaignAssets('vc'),
  state: emptyWorld(),
  profileId: 'seal',
  ideas: { gameMaster: ideaTexts('seal', 'gameMaster'), bluforToc: ideaTexts('seal', 'bluforToc'), opforCommander: ideaTexts('seal', 'opforCommander') }
})

describe('the author’s ideas', () => {
  it('are well formed, and are never rules the app checks', () => {
    const ids = IDEAS.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const idea of IDEAS) {
      expect(['overall', 'sog', 'seal'], idea.id).toContain(idea.scope)
      expect(RULE_ROLES, idea.id).toContain(idea.role)
      expect(idea.text.trim(), idea.id).not.toBe('')
      expect(idea.from.trim(), idea.id).not.toBe('')
      expect(Object.keys(idea), idea.id).not.toContain('enforce')
      for (const job of idea.jobs ?? []) expect(AI_JOBS, idea.id).toContain(job)
    }
    // Every role has some, for both profiles. (The order writer, writeOpord, may have none.)
    for (const profile of ['sog', 'seal'] as const) for (const role of RULE_ROLES) expect(ideasFor(profile, role).length, `${profile} ${role}`).toBeGreaterThan(0)
  })

  it('apply overall and to their own profile, overall ones first', () => {
    for (const profile of ['sog', 'seal'] as const) {
      const scopes = ideasFor(profile).map((i) => i.scope)
      expect(new Set(scopes)).toEqual(new Set(['overall', profile]))
      expect(scopes.indexOf(profile)).toBeGreaterThan(scopes.lastIndexOf('overall'))
    }
    expect(ideasFor('sog').map((i) => i.id)).not.toContain('seal-waterways')
    expect(ideasFor('seal').map((i) => i.id)).not.toContain('sog-lead-example')
  })

  it('reuse nothing from the source documents', () => {
    const handedOver = JSON.stringify({ ideas: IDEAS.map((i) => i.text), prompts })
    for (const name of FROM_THE_SOURCES) expect(handedOver, name).not.toContain(name)
  })

  it('reach each role apart from its rules, and the enemy commander gets only its own', () => {
    const opfor = JSON.parse(opforTurnRequest(input()).user.replace(/^[^{]*/, ''))
    expect(opfor.ideasToDrawOn).toEqual(ideaTexts('seal', 'opforCommander'))
    expect(opfor.rulesFromTheCampaignAuthor).toEqual([])
    const opforText = JSON.stringify(opfor)
    for (const idea of [...ideasFor('seal', 'gameMaster'), ...ideasFor('seal', 'bluforToc')]) expect(opforText, idea.id).not.toContain(idea.text)

    const reply = { assessment: '', standingPlan: '', intents: [] }
    const gm = JSON.parse(advanceWorldRequest(input(), reply).user.replace(/^[^{]*/, ''))
    expect(gm.ideasToDrawOn).toEqual(ideaTexts('seal', 'gameMaster'))

    const toc = JSON.parse(findOpportunitiesRequest({ ...input(), guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 }).user.replace(/^[^{]*/, ''))
    expect(toc.ideasToDrawOn).toEqual(ideaTexts('seal', 'bluforToc'))
    for (const text of ideaTexts('seal', 'bluforToc')) expect(toc.rulesFromTheCampaignAuthor).not.toContain(text)
  })

  it('give the order writer only what is written for it, and keep campaign arcs out of a single mission', () => {
    // The order writer must invent no details, so the lead writer's ideas and examples never reach it.
    expect(ideasFor('seal', 'bluforToc', { job: 'writeOpord' }).map((i) => i.id)).toEqual(['seal-things-to-collect'])
    expect(ideasFor('sog', 'bluforToc', { job: 'writeOpord' })).toEqual([])
    expect(ideasFor('seal', 'bluforToc', { job: 'findOpportunities' }).map((i) => i.id)).toEqual(expect.arrayContaining(['search-areas', 'seal-lead-example', 'seal-things-to-collect']))
    const single = ideasFor('seal', 'gameMaster', { job: 'draftMission', standAlone: true }).map((i) => i.id)
    expect(single).not.toContain('continuing-problems')
    expect(single).not.toContain('seal-tour-shape')
    expect(single).toContain('seal-waterways')
    expect(ideasFor('seal', 'gameMaster', { job: 'draftMission' }).map((i) => i.id)).toContain('continuing-problems')
  })

  it('suit the profile they reach: nothing for MACV-SOG leans on what SOG never uses', () => {
    // Mines and short ambushes (Booby Trap Area, Near Ambush) are never used in SOG; the enemy commander is not given
    // the game master's rules, so its ideas must not suggest them.
    const sog = ideasFor('sog').map((i) => i.text).join(' ')
    expect(sog).not.toMatch(/(^|\W)mines?(\W|$)|ambushes at/)
    expect(ideasFor('sog').map((i) => i.id)).not.toContain('small-sharp-blows')
  })

  it('are left out of a request that is given none', () => {
    const { ideas: _none, ...without } = input()
    expect(opforTurnRequest(without).user).not.toContain('ideasToDrawOn')
  })

  it('are introduced to every job that gets them as ideas, not rules', () => {
    for (const job of ['evaluateResults', 'draftMission', 'opforTurn', 'advanceWorld', 'findOpportunities', 'writeOpord', 'setupCampaign', 'writeBackstory'] as const) {
      const system = prompts[job].system.join('\n')
      expect(system, job).toContain('ideasToDrawOn')
      expect(system, job).toMatch(/not (rules|orders) and do not outrank your judgement/)
    }
  })
})
