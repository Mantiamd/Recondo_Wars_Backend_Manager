import { describe, expect, it } from 'vitest'
import { groundFindings, replayTime, stuckFindings, thinned, waterFrom, wetFindings, type Track, type TrackSample } from '../src/shared/groundChecks'
import { readSpawnLines } from '../src/shared/rw2/spawnLines'

// A canal 20 m wide running north along x = 1000.
const water = waterFrom([{ kind: 'canal', data: { avgWidth: 20, points: [[1000, 0], [1000, 5000]] } }])

const spawns = readSpawnLines(
  [
    ' 0:00:01 RW Spawn "C" 1 "MM_1" 2:1',
    ' 0:00:01 RW Spawn "C" 1 "AP_1" 2:2,2:3',
    ' 0:00:01 RW Spawn "C" 1 "CV_1" 2:4',
    ' 0:00:01 RW Spawn "C" 1 "QRF_1" 2:5'
  ].join('\n'),
  'C',
  1
)
const instructions = [
  { id: 'MM_1', type: 'mobileMortar' },
  { id: 'AP_1', type: 'areaPatrol' },
  { id: 'CV_1', type: 'convoy' },
  { id: 'QRF_1', type: 'mountedQrf' }
]

// Samples every 5 s from `from` to `to` seconds along a path given by a function of time.
function path(from: number, to: number, at: (t: number) => [number, number], extra: Partial<TrackSample> = {}): TrackSample[] {
  const out: TrackSample[] = []
  for (let t = from; t <= to; t += 5) out.push({ t, x: at(t)[0], y: at(t)[1], ...extra })
  return out
}
const track = (netId: string, kind: Track['kind'], samples: TrackSample[], isPlayer = false): Track => ({ netId, kind, isPlayer, samples })
const walking = (t: number): [number, number] => [2000 + t, 2000]

describe('ground checks', () => {
  it('reads water from the Map Index waterways', () => {
    expect(water([1005, 100])).toBe(true)
    expect(water([1011, 100])).toBe(false)
    expect(water([1000, 6000])).toBe(false)
  })

  it('finds a man standing in water, but not one in a boat or one who only crosses', () => {
    const findings = wetFindings({
      instructions,
      spawns,
      water,
      tracks: [
        // The mortar crewman stands in the canal for a minute.
        track('2:1', 'man', path(0, 60, () => [1002, 500])),
        // A patrolman wades across in 5 s.
        track('2:2', 'man', [...path(0, 20, (t) => [960 + t, 500]), ...path(25, 60, (t) => [1020 + t, 500])]),
        // A man in a boat on the canal is mounted.
        track('2:3', 'man', path(0, 60, () => [1000, 800], { mounted: true })),
        // A player in the water is never judged, nor a unit RW_2 did not spawn.
        track('9:1', 'man', path(0, 60, () => [1000, 900]), true),
        track('9:2', 'man', path(0, 60, () => [1000, 900]))
      ]
    })
    expect(findings).toEqual([
      { check: 'wet', instructionId: 'MM_1', system: 'mobileMortar', netIds: ['2:1'], from: 0, to: 60, grid: expect.any(String), text: expect.stringContaining('stood in water') }
    ])
  })

  it('finds a patrol that stops moving, but not one halted near players or a QRF that never set off', () => {
    const findings = stuckFindings({
      instructions,
      spawns,
      water,
      tracks: [
        // The patrol walks for two minutes, then stands for six.
        track('2:2', 'man', [...path(0, 120, walking), ...path(125, 480, () => walking(120))]),
        // The convoy halts for six minutes, but players are 100 m away: contact, not stuck.
        track('2:4', 'land', [...path(0, 120, (t) => [3000 + t, 3000]), ...path(125, 480, () => [3120, 3000])]),
        track('7:1', 'man', path(0, 480, () => [3120, 3100]), true),
        // The QRF waits at its spawn the whole time: it was never called.
        track('2:5', 'land', path(0, 900, () => [4000, 4000]))
      ]
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ check: 'stuck', instructionId: 'AP_1', system: 'areaPatrol', netIds: ['2:2'] })
    // At walking pace it was already within 15 m of where it stopped a few seconds before.
    expect(findings[0]!.from).toBeGreaterThanOrEqual(100)
    expect(findings[0]!.from).toBeLessThanOrEqual(120)
  })

  it('judges a QRF once it has set off', () => {
    const findings = stuckFindings({
      instructions,
      spawns,
      water,
      tracks: [track('2:5', 'land', [...path(0, 300, () => [4000, 4000]), ...path(305, 400, (t) => [4000 + (t - 300), 4000]), ...path(405, 800, () => [4100, 4000])])]
    })
    expect(findings).toMatchObject([{ instructionId: 'QRF_1', from: expect.any(Number) }])
    expect(findings[0]!.from).toBeGreaterThanOrEqual(305)
  })

  it('leaves out dead men and sorts findings by time, with a replay time to jump to', () => {
    const all = groundFindings({
      instructions,
      spawns,
      water,
      tracks: [track('2:1', 'man', path(0, 60, () => [1002, 500], { alive: false })), track('2:2', 'man', [...path(0, 120, walking), ...path(125, 480, () => walking(120))])]
    })
    expect(all.map((f) => f.check)).toEqual(['stuck'])
    expect(replayTime(3930)).toBe('1:05:30')
  })

  it('thins a track and keeps every change of state', () => {
    const t = track('2:1', 'man', [...path(0, 20, () => [0, 0]), { t: 21, x: 0, y: 0, mounted: true }, ...path(22, 30, () => [0, 0], { mounted: true })])
    expect(thinned(t, 10).samples.map((s) => s.t)).toEqual([0, 10, 20, 21])
  })
})

