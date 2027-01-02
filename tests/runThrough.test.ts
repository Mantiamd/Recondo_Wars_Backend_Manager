import { describe, expect, it } from 'vitest'
import type { AiJob, AiRun, AiView } from '../src/shared/aiJobs'
import type { AiResult, MissionResult, MissionView } from '../src/shared/api'
import { buildWorld, closeCycle, prepareMission, remainOvernight, type Api } from '../src/shared/runThrough'

// A stand-in for the app: it records which jobs were asked for and behaves as the real one does in outline.
// No model is called.
function fake(start: { activeItems?: number; cycle?: number; ready?: boolean; worldDue?: boolean; instructions?: number; errors?: number; brief?: boolean; status?: string; results?: number; ran?: AiJob[]; fail?: AiJob; emptyPlans?: number; choice?: { live: number; selected: boolean; wanted: number }; leadsAdded?: number; missionType?: string; callOut?: boolean; answered?: number; followOn?: 'none' | 'given'; targetsMissing?: number } = {}) {
  const calls: string[] = []
  let emptyPlans = start.emptyPlans ?? 0
  const cycle = start.cycle ?? 0
  const runs: AiRun[] = (start.ran ?? []).map((job, i) => ({ id: i + 1, job, status: 'ok', cycle, cost: 0.1 }) as AiRun)
  const state = {
    worldDue: start.worldDue ?? false,
    instructions: start.instructions ?? 0,
    errors: start.errors ?? 0,
    brief: start.brief ?? false,
    status: start.status ?? 'draft',
    results: start.results ?? 0,
    // Leads (SEAL Teams): what the team has to choose from, as MissionView.choice.
    choice: start.choice ? { ...start.choice } : undefined,
    // A night out: whether the staff are still to be asked for a follow-on, whether they gave one, and whether its FRAGO
    // is still to be written.
    followOnDue: false,
    followOnGiven: false,
    fragoDue: false
  }
  const ai = (): AiView => ({ ready: start.ready ?? true, notReady: start.ready === false ? 'No API key is saved. Add one under Settings.' : undefined, worldDue: state.worldDue, followOnDue: state.followOnDue, fragoDue: state.fragoDue, model: 'test', runs, proposals: [], cycle, cycleCost: 0, cycleLimit: null })
  const mission = (): MissionView =>
    ({
      campaign: { id: 'RW_TEST', cycle },
      mission: { cycle: cycle + 1, status: state.status, instructions: Array.from({ length: state.instructions }, () => ({})), ...(state.brief ? { brief: {} } : {}), ...(start.missionType ? { missionType: start.missionType } : {}), ...(start.answered ? { callOut: start.answered } : {}) },
      issues: Array.from({ length: state.errors }, () => ({ level: 'error', message: 'x' })),
      activeItems: start.activeItems ?? 0,
      ...(start.targetsMissing ? { targetsMissing: start.targetsMissing } : {}),
      ...(state.choice ? { choice: { ...state.choice } } : {}),
      ...(start.callOut ? { callOut: { id: 7, missionType: 'bright-light', target: 'Covey 2 down', grid: '04521873', summary: 'An O-2 went down west of the river.', answered: false } } : {}),
      results: Array.from({ length: state.results }, () => ({}))
    }) as unknown as MissionView
  const job = (name: AiJob, cost: number, then: () => void) => async (): Promise<AiResult> => {
    calls.push(name)
    if (start.fail === name) return { ok: false, message: `${name} failed.` }
    runs.push({ id: runs.length + 1, job: name, status: 'ok', cycle, cost } as AiRun)
    then()
    return { ok: true, ...ai() }
  }
  const api: Api = {
    aiView: async () => ai(),
    mission: async () => mission(),
    aiSettle: async () => {
      calls.push('settle')
      return { ok: true, ...ai() }
    },
    aiAdvanceWorld: job('advanceWorld', 0.2, () => (state.worldDue = false)),
    aiFindOpportunities: job('findOpportunities', 0.1, () => {
      // The staff were asked once for this mission's choice, so no more are wanted whatever came in.
      if (state.choice) state.choice = { ...state.choice, live: state.choice.live + (start.leadsAdded ?? 2), wanted: 0 }
    }),
    aiDraftMission: job('draftMission', 0.16, () => {
      state.instructions = emptyPlans-- > 0 ? 0 : 9
      if (state.followOnGiven) state.fragoDue = true
    }),
    aiFollowOn: job('followOn', 0.02, () => {
      state.followOnDue = false
      state.followOnGiven = start.followOn === 'given'
    }),
    aiWriteFrago: job('writeFrago', 0.03, () => (state.fragoDue = false)),
    aiWriteOpord: job('writeOpord', 0.08, () => (state.brief = true)),
    aiSetupCampaign: job('setupCampaign', 0.33, () => {}),
    aiEvaluateResults: job('evaluateResults', 0.04, () => {}),
    aiWriteBackstory: job('writeBackstory', 0.05, () => {}),
    aiWriteStory: job('writeDigest', 0.03, () => {}),
    aiCallOut: job('callOut', 0.01, () => {}),
    ronMission: async (): Promise<MissionResult> => {
      calls.push('ron')
      if (state.status !== 'results') return { ok: false, message: 'Paste the day’s results first. The next day is built from them.' }
      state.status = 'draft'
      state.worldDue = true
      state.followOnDue = start.followOn !== undefined
      return { ok: true, ...mission(), mission: { ...mission().mission, day: 2 } } as MissionResult
    },
    closeMission: async (): Promise<MissionResult> => {
      calls.push('close')
      if (state.status !== 'issued' && state.status !== 'results') return { ok: false, message: 'There is no mission in play to debrief.' }
      state.status = 'draft'
      return { ok: true, ...mission() }
    }
  }
  return { api, calls, jobs: () => calls.filter((c) => c !== 'settle') }
}

const WORDS = { briefer: 'Ops Officer', order: 'Operation Order' }
const DEBRIEF = { notes: 'Compromised on exfil.', people: [], entities: [], hours: 24 }

describe('getting the next mission', () => {
  it('runs reports, the plan and the order in turn, settling after each, and says only that the order is ready', async () => {
    const { api, calls } = fake()
    const lines: string[] = []
    const result = await prepareMission(api, 'RW_TEST', WORDS, (line) => lines.push(line))
    expect(result).toEqual({ ok: true, message: 'The Operation Order is ready.', cost: 0.34 })
    expect(calls).toEqual(['settle', 'findOpportunities', 'settle', 'draftMission', 'settle', 'writeOpord', 'settle'])
    // What the player is shown while it works gives nothing away.
    expect(lines.join(' ')).not.toMatch(/enemy|aggressor|opfor/i)
  })

  it('moves the world on first when time has passed, without saying whose turn it is', async () => {
    const { api, jobs } = fake({ cycle: 1, worldDue: true })
    const lines: string[] = []
    await prepareMission(api, 'RW_TEST', WORDS, (line) => lines.push(line))
    expect(jobs()).toEqual(['advanceWorld', 'findOpportunities', 'draftMission', 'writeOpord'])
    expect(lines[0]).toBe('Bringing the situation up to date… this can take a few minutes')
  })

  it('picks up where it left off, so a stage is not paid for twice', async () => {
    const { api, jobs } = fake({ activeItems: 1, instructions: 9 })
    expect(await prepareMission(api, 'RW_TEST', WORDS, () => {})).toMatchObject({ ok: true, cost: 0.08 })
    expect(jobs()).toEqual(['writeOpord'])
  })

  it('stops at the stage that failed and reports what was spent so far', async () => {
    const { api, jobs } = fake({ fail: 'draftMission' })
    expect(await prepareMission(api, 'RW_TEST', WORDS, () => {})).toEqual({ ok: false, message: 'draftMission failed.', cost: 0.1 })
    expect(jobs()).toEqual(['findOpportunities', 'draftMission'])
  })

  it('plans once more when a plan comes back empty, and asks the player to try again only after two', async () => {
    const once = fake({ activeItems: 1, emptyPlans: 1 })
    const lines: string[] = []
    expect(await prepareMission(once.api, 'RW_TEST', WORDS, (line) => lines.push(line))).toMatchObject({ ok: true, message: 'The Operation Order is ready.' })
    expect(once.jobs()).toEqual(['draftMission', 'draftMission', 'writeOpord'])
    expect(lines).toContain('The first plan came back empty. Planning again…')
    const twice = fake({ activeItems: 1, emptyPlans: 2 })
    expect(await prepareMission(twice.api, 'RW_TEST', WORDS, () => {})).toMatchObject({ ok: false, message: 'No mission could be planned. Try again.' })
    expect(twice.jobs()).toEqual(['draftMission', 'draftMission'])
  })

  it('stops a plan that does not hold what the team is sent against, before any order, and says nothing of it', async () => {
    const { api, jobs } = fake({ activeItems: 1, targetsMissing: 1 })
    const result = await prepareMission(api, 'RW_TEST', WORDS, () => {})
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/does not hold what the team is being sent against.*Mission Builder/) })
    expect(jobs()).toEqual(['draftMission'])
    expect(result.message).not.toMatch(/\d{4}|patrol|boat|ledger|foot/i)
  })

  it('sends a mission with problems to the game master rather than describing them', async () => {
    const { api, jobs } = fake({ activeItems: 1, instructions: 9, errors: 2 })
    const result = await prepareMission(api, 'RW_TEST', WORDS, () => {})
    expect(result.ok).toBe(false)
    expect(result.message).toContain('2 things in it have to be fixed')
    expect(result.message).toContain('Mission Builder')
    expect(jobs()).toEqual([])
  })

  it('does nothing without the AI, or once the mission is in play', async () => {
    const off = fake({ ready: false })
    expect(await prepareMission(off.api, 'RW_TEST', WORDS, () => {})).toEqual({ ok: false, message: 'No API key is saved. Add one under Settings.', cost: 0 })
    const playing = fake({ status: 'issued' })
    expect(await prepareMission(playing.api, 'RW_TEST', WORDS, () => {})).toMatchObject({ ok: false, message: 'The mission is already in play.' })
    expect([...off.calls, ...playing.calls]).toEqual([])
  })
})

describe('a SEAL team choosing its lead', () => {
  const SEAL = { briefer: 'NILO', order: "Patrol Leader's Order" }

  it('stops once the leads are in, before anything is planned', async () => {
    const { api, jobs } = fake({ choice: { live: 0, selected: false, wanted: 2 } })
    const result = await prepareMission(api, 'RW_TEST', SEAL, () => {})
    expect(result).toMatchObject({ ok: true, choose: true, message: expect.stringContaining('The NILO has 2 leads for you') })
    expect(jobs()).toEqual(['findOpportunities'])
  })

  it('plans the selected lead without asking for more', async () => {
    const { api, jobs } = fake({ choice: { live: 3, selected: true, wanted: 0 } })
    const result = await prepareMission(api, 'RW_TEST', SEAL, () => {})
    expect(result).toEqual({ ok: true, message: "The Patrol Leader's Order is ready.", cost: 0.24 })
    expect(jobs()).toEqual(['draftMission', 'writeOpord'])
  })

  it('lets the team choose from what it has when the staff cannot be asked for more', async () => {
    const { api, jobs } = fake({ choice: { live: 1, selected: false, wanted: 1 }, fail: 'findOpportunities' })
    const result = await prepareMission(api, 'RW_TEST', SEAL, () => {})
    expect(result).toMatchObject({ ok: true, choose: true, message: expect.stringContaining('one lead') })
    expect(jobs()).toEqual(['findOpportunities'])
    // With nothing on offer at all, the failure stops it as before.
    const none = fake({ choice: { live: 0, selected: false, wanted: 2 }, fail: 'findOpportunities' })
    expect(await prepareMission(none.api, 'RW_TEST', SEAL, () => {})).toMatchObject({ ok: false, message: 'findOpportunities failed.' })
  })

  it('plans a patrol with no lead behind it straight away: no leads asked for and none to choose (the user, 2026-12-04)', async () => {
    const seal = fake({ choice: { live: 3, selected: false, wanted: 0 }, missionType: 'patrol' })
    expect(await prepareMission(seal.api, 'RW_TEST', SEAL, () => {})).toEqual({ ok: true, message: "The Patrol Leader's Order is ready.", cost: 0.24 })
    expect(seal.jobs()).toEqual(['draftMission', 'writeOpord'])
    // A MACV-SOG team with no tasking is not sent to the Ops Officer for one either.
    const sog = fake({ activeItems: 0, missionType: 'patrol' })
    expect(await prepareMission(sog.api, 'RW_TEST', SEAL, () => {})).toMatchObject({ ok: true })
    expect(sog.jobs()).toEqual(['draftMission', 'writeOpord'])
  })

  it('plans with no lead when none came in, as before', async () => {
    const { api, jobs } = fake({ choice: { live: 0, selected: false, wanted: 2 }, leadsAdded: 0 })
    expect(await prepareMission(api, 'RW_TEST', SEAL, () => {})).toMatchObject({ ok: true })
    expect(jobs()).toEqual(['findOpportunities', 'draftMission', 'writeOpord'])
  })
})

describe('a team that already has its tasking', () => {
  it('is not sent for reports again, whatever another team has asked for this cycle', async () => {
    // Another team's reports were run this cycle; this team has no tasking of its own, so it still gets one.
    const without = fake({ ran: ['findOpportunities'] })
    await prepareMission(without.api, 'RW_TEST', WORDS, () => {})
    expect(without.jobs()).toEqual(['findOpportunities', 'draftMission', 'writeOpord'])
    const withOne = fake({ activeItems: 1 })
    await prepareMission(withOne.api, 'RW_TEST', WORDS, () => {})
    expect(withOne.jobs()).toEqual(['draftMission', 'writeOpord'])
  })
})

describe('building the campaign world', () => {
  it('lays it out and applies it without showing it', async () => {
    const { api, calls } = fake()
    const result = await buildWorld(api, 'RW_TEST', 'rtbf_oscar_eight', '', () => {})
    expect(result).toEqual({ ok: true, message: 'The campaign world is laid out. What is in it is for you to find out. The background you are briefed on is in the Unit Journal.', cost: 0.38 })
    // The characters the background proposes are applied like the rest.
    expect(calls).toEqual(['settle', 'setupCampaign', 'settle', 'writeBackstory', 'settle'])
  })

  it('keeps the world when the background cannot be written, and says where to write it', async () => {
    const { api } = fake({ fail: 'writeBackstory' })
    const result = await buildWorld(api, 'RW_TEST', 'rtbf_oscar_eight', '', () => {})
    expect(result.ok).toBe(true)
    expect(result.message).toContain('The campaign world is laid out.')
    expect(result.message).toContain('The background could not be written: writeBackstory failed.')
    expect(result.message).toContain('Game Master → Campaign Record')
  })
})

describe('a call-out', () => {
  it('stops before the leads and the plan until the team answers it or leaves it', async () => {
    const { api, jobs } = fake({ callOut: true, choice: { live: 0, selected: false, wanted: 2 } })
    const result = await prepareMission(api, 'RW_TEST', WORDS, () => {})
    expect(result).toMatchObject({ ok: true, callOut: true, message: 'Call-out: Covey 2 down. An O-2 went down west of the river.' })
    expect(jobs()).toEqual([])
  })

  it('gives a grid in its words as the square, never exactly', async () => {
    const { api } = fake({ callOut: true, choice: { live: 0, selected: false, wanted: 2 } })
    const mission = api.mission
    const exact = { ...api, mission: async (id: string) => { const view = (await mission(id))!; return { ...view, callOut: { ...view.callOut!, target: 'Crew at 0531 0632', summary: 'Down at 05310632.' } } } } as typeof api
    const result = await prepareMission(exact, 'RW_TEST', WORDS, () => {})
    expect(result.message.replace(/\s/g, '')).not.toContain('05310632')
    expect(result.message).toContain('0506')
  })

  it('once answered, is planned and ordered without asking for leads', async () => {
    const { api, jobs } = fake({ answered: 7, choice: { live: 0, selected: true, wanted: 0 } })
    expect(await prepareMission(api, 'RW_TEST', WORDS, () => {})).toMatchObject({ ok: true, message: 'The Operation Order is ready.' })
    expect(jobs()).toEqual(['draftMission', 'writeOpord'])
    // A tasking flow (no choice) asks for none either.
    const sog = fake({ answered: 7 })
    await prepareMission(sog.api, 'RW_TEST', WORDS, () => {})
    expect(sog.jobs()).toEqual(['draftMission', 'writeOpord'])
  })
})

describe('closing the cycle', () => {
  it('closes with the debrief first, then has the results and the debrief worked into the campaign', async () => {
    const { api, calls } = fake({ cycle: 1, status: 'results', results: 9 })
    const result = await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})
    expect(result).toMatchObject({ ok: true, message: 'Cycle 2 is closed. The results and your debrief have been worked into the campaign. The Unit Journal has an entry for it.', cost: 0.08, campaign: { id: 'RW_TEST' } })
    expect(calls).toEqual(['close', 'settle', 'evaluateResults', 'settle', 'writeDigest', 'settle', 'callOut', 'settle'])
  })

  it('asks last whether a call-out comes in, and the close stands when that fails', async () => {
    const { api, jobs } = fake({ cycle: 1, status: 'results', results: 9, fail: 'callOut' })
    const result = await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})
    expect(result).toMatchObject({ ok: true, message: 'Cycle 2 is closed. The results and your debrief have been worked into the campaign. The Unit Journal has an entry for it.' })
    expect(jobs()).toEqual(['close', 'evaluateResults', 'writeDigest', 'callOut'])
  })

  it('keeps the cycle closed and evaluated when the journal cannot be written', async () => {
    const { api } = fake({ cycle: 1, status: 'results', results: 9, fail: 'writeDigest' })
    const result = await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})
    expect(result.ok).toBe(true)
    expect(result.message).toContain('have been worked into the campaign.')
    expect(result.message).toContain('The journal could not be written up: writeDigest failed.')
  })

  it('still closes when no results were pasted, and asks the model nothing', async () => {
    const { api, calls } = fake({ cycle: 1, status: 'issued' })
    const result = await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})
    expect(result).toMatchObject({ ok: true, cost: 0 })
    expect(result.message).toContain('No results were pasted')
    expect(calls).toEqual(['close'])
  })

  it('keeps the cycle closed when the evaluation fails, and says where to run it again', async () => {
    const { api } = fake({ cycle: 1, status: 'results', results: 9, fail: 'evaluateResults' })
    const result = await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})
    expect(result.ok).toBe(true)
    expect(result.message).toContain('could not be worked into the campaign world: evaluateResults failed.')
    expect(result.message).toContain('Game Master → Approvals')
  })

  it('refuses when no mission is in play', async () => {
    const { api } = fake()
    expect(await closeCycle(api, 'RW_TEST', DEBRIEF, () => {})).toEqual({ ok: false, message: 'There is no mission in play to debrief.', cost: 0 })
  })
})

describe('remaining overnight', () => {
  const RON = { people: [], hours: 12 }

  it('ends the day, then works the day in, lets the night pass and adds to the next day, without saying what the enemy did', async () => {
    const { api, calls } = fake({ cycle: 1, status: 'results', results: 9, instructions: 9, brief: true })
    const lines: string[] = []
    const result = await remainOvernight(api, 'RW_TEST', RON, (line) => lines.push(line))
    expect(result).toMatchObject({ ok: true, message: 'The team remains overnight. Day 2 is ready. Issue its order on Home.', cost: 0.4 })
    expect(calls).toEqual(['ron', 'settle', 'evaluateResults', 'settle', 'advanceWorld', 'settle', 'draftMission', 'settle'])
    expect(lines).toEqual(['Settling in for the night…', 'The day is being accounted for… this can take a minute', 'The night passes… this can take a few minutes', 'First light… this can take a few minutes'])
    expect([...lines, result.message].join(' ')).not.toMatch(/enemy|aggressor|opfor|tracker|patrol/i)
  })

  it('asks the staff once for a follow-on, and writes the FRAGO after the day is planned when one was given', async () => {
    const none = fake({ cycle: 1, status: 'results', results: 9, instructions: 9, brief: true, followOn: 'none' })
    const quiet = await remainOvernight(none.api, 'RW_TEST', RON, () => {})
    expect(none.calls).toEqual(['ron', 'settle', 'evaluateResults', 'settle', 'advanceWorld', 'settle', 'followOn', 'settle', 'draftMission', 'settle'])
    expect(quiet.message).toBe('The team remains overnight. Day 2 is ready. Issue its order on Home.')

    const given = fake({ cycle: 1, status: 'results', results: 9, instructions: 9, brief: true, followOn: 'given' })
    const lines: string[] = []
    const result = await remainOvernight(given.api, 'RW_TEST', RON, (line) => lines.push(line))
    expect(given.calls).toEqual(['ron', 'settle', 'evaluateResults', 'settle', 'advanceWorld', 'settle', 'followOn', 'settle', 'draftMission', 'settle', 'writeFrago', 'settle'])
    expect(result.message).toBe('The team remains overnight. Day 2 is ready. The TOC has sent the team a FRAGO: it is with the order. Issue its order on Home.')
    // Nothing of the enemy, and nothing of the follow-on's task, in what the player reads.
    expect([...lines, result.message].join(' ')).not.toMatch(/enemy|aggressor|opfor|tracker|patrol|wiretap/i)
  })

  it('needs the day’s results first', async () => {
    const { api, calls } = fake({ cycle: 1, status: 'issued' })
    expect(await remainOvernight(api, 'RW_TEST', RON, () => {})).toEqual({ ok: false, message: 'Paste the day’s results first. The next day is built from them.', cost: 0 })
    expect(calls).toEqual(['ron'])
  })

  it('still gives a next day when the night cannot be worked through, or the AI is off', async () => {
    const failing = fake({ cycle: 1, status: 'results', results: 9, instructions: 9, brief: true, fail: 'advanceWorld' })
    const result = await remainOvernight(failing.api, 'RW_TEST', RON, () => {})
    expect(result.ok).toBe(true)
    expect(result.message).toContain('could not be fully worked through: advanceWorld failed. It can still be played as it stands.')
    const off = fake({ cycle: 1, status: 'results', results: 9, ready: false })
    const plain = await remainOvernight(off.api, 'RW_TEST', RON, () => {})
    expect(plain).toMatchObject({ ok: true, cost: 0 })
    expect(plain.message).toContain('as the mission stood')
    expect(off.calls).toEqual(['ron'])
  })
})
