import { describe, expect, it } from 'vitest'
import { evaluateResultsRequest } from '../src/shared/aiJobs'
import { advanceWorldRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { answeredQuestions, cleanAnswers, questionsFor } from '../src/shared/debrief'
import { landingsFrom, teamHabits, timeOfDay, type Landing } from '../src/shared/habits'
import { emptyMission, type Mission } from '../src/shared/mission'
import { defaultTheater, emptyWorldData } from '../src/shared/world'

// The enemy learns from the players' habits (the user, 2026-12-04): the debrief records where, when and how each team
// went in and came out; the app counts what the unit keeps going back to and tells the game master only.
const MAP = 'rtbf_tien_giang'
const OTHER = 'rtbf_u_minh_forest'
let n = 0
const done = (landings: Landing[], more: Partial<Mission> = {}): Mission => {
  n += 1
  return { ...emptyMission(n, MAP), status: 'closed', closedAt: `1968-02-${String(n).padStart(2, '0')}T12:00:00Z`, landings, ...more }
}
const lz = (grid: string, time = '0530', method = 'helicopter', use: 'in' | 'out' = 'in'): Landing => ({ use, method, grid, time })

describe('landing points from the debrief', () => {
  it('are asked as rows, kept clean, and read back as the mission’s landings', () => {
    const questions = questionsFor('sog')
    expect(questions.find((q) => q.id === 'insertionPoints')?.kind).toBe('points')
    const answers = cleanAnswers(
      { insertionPoints: { rows: [{ method: 'UH-1', grid: '0452 1873', time: '0530' }, { method: 'boat', time: '0600' }] }, extractionPoints: { rows: [{ method: 'McGuire rig', grid: '04801900', time: '1745', junk: 'x' }] } },
      questions
    )
    expect(answers.extractionPoints?.rows).toEqual([{ method: 'McGuire rig', grid: '04801900', time: '1745' }])
    expect(landingsFrom(answers)).toEqual([
      { use: 'in', method: 'UH-1', grid: '04521873', time: '0530' },
      { use: 'out', method: 'McGuire rig', grid: '04801900', time: '1745' }
    ])
    expect(answeredQuestions(questions, answers).find((a) => a.id === 'insertionPoints')?.answer).toBe('UH-1 at 0452 1873 (0530). boat (0600).')
  })

  it('times of day are read from hours or words', () => {
    expect(timeOfDay('0530')).toBe('first light')
    expect(timeOfDay('05:45')).toBe('first light')
    expect(timeOfDay('1200')).toBe('day')
    expect(timeOfDay('1800')).toBe('last light')
    expect(timeOfDay('2300')).toBe('night')
    expect(timeOfDay('at dusk')).toBe('last light')
    expect(timeOfDay('soon')).toBeUndefined()
    expect(timeOfDay('0530H')).toBe('first light')
    expect(timeOfDay('0530hrs')).toBe('first light')
    expect(timeOfDay('05:30H')).toBe('first light')
    expect(timeOfDay('2215 hours')).toBe('night')
    expect(timeOfDay('1968')).toBeUndefined()
  })
})

describe('the unit’s habits', () => {
  it('a landing point used on several missions, and the hour the unit keeps to', () => {
    const missions = [
      done([lz('04521873'), lz('09000900', '1745', 'helicopter', 'out')]),
      done([lz('04551870', '0550')]),
      done([lz('04501875', '0610', 'boat')]),
      done([lz('07000700', '0520')]),
      // Not counted: void, a night out (counted on its last day), another map.
      done([lz('04521873')], { status: 'void' }),
      done([lz('04521873')], { ron: true }),
      done([lz('04521873')], { map: OTHER })
    ]
    const habits = teamHabits(missions, [MAP])
    expect(habits.missions).toBe(4)
    expect(habits.places).toHaveLength(1)
    expect(habits.places[0]!.summary).toBe("The point at 0450 1875 on Tien Giang was used on 3 of the unit's last 4 missions (3 insertions), by boat and helicopter, each time at first light.")
    expect(habits.patterns).toEqual(["4 of the unit's last 4 insertions with a time given were at first light."])
    // Nothing repeats on the other map.
    expect(teamHabits(missions, [OTHER])).toEqual({ missions: 1, places: [], patterns: [] })
  })

  it('reaches the game master’s world turn and evaluation, never the enemy commander', () => {
    const habits = teamHabits([done([lz('04521873')]), done([lz('04521873')])])
    const state = defaultTheater(emptyWorldData(), { name: 'Rhino', maps: [MAP], cycle: 1 }, new Date('2026-11-20T12:00:00Z'))!.data.state
    const input: WorldInput = { campaign: { name: 'Rhino', cycle: 3, gameTime: '1968-02-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets: startingCampaignAssets('nva'), state, teamHabits: habits }
    const opfor = opforTurnRequest(input)
    expect(opfor.user).not.toContain('0452')
    expect(opfor.user).not.toContain('teamHabits')
    const gm = advanceWorldRequest(input, { assessment: 'Hold.', intents: [] })
    expect(JSON.parse(gm.user.replace(/^[^{]*/, '')).teamHabits.places[0].grid).toBe('04521873')
    expect(gm.system).toContain('teamHabits')
    const evaluation = evaluateResultsRequest({ campaign: { name: 'Rhino', cycle: 3, gameTime: '1968-02-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: emptyMission(3, MAP), results: [], state, teamHabits: habits })
    expect(evaluation.user).toContain('teamHabits')
    // Nothing repeated: nothing said.
    expect(advanceWorldRequest({ ...input, teamHabits: teamHabits([]) }, { assessment: 'Hold.', intents: [] }).user).not.toContain('teamHabits')
  })
})
