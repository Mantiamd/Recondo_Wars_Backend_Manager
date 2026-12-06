import { describe, expect, it } from 'vitest'
import { readSpawnLines, silentInstructions, summarizeSpawns } from '../src/shared/rw2/spawnLines'

// Lines as RW_2 0.9.20 writes them (copied in shape from a dedicated-server run's RPT).
const rpt = [
  ' 1:48:33 RW Spawn "RW_Campaign1" 1 "L13_KC_Informant" 2:188',
  ' 1:48:33 RW Spawn "RW_Campaign1" 1 "L11_SR_Crash" 2:212,2:224',
  ' 1:48:33 Some other mod: RW Spawning nonsense',
  ' 1:49:58 RW Spawn "RW_Campaign1" 1 "L16_CA_Village" 2:309\r',
  ' 1:49:58 RW Spawn "RW_Campaign1" 1 "L16_CA_Village" 2:315',
  ' 1:50:48 RW Despawn "RW_Campaign1" 1 "L16_CA_Village" caDespawn 2:309',
  ' 1:50:49 RW Despawn "RW_Campaign1" 1 "L16_CA_Village" caDespawn 2:315',
  // Arma reuses a netId: the same one spawned again is a new unit.
  ' 1:55:00 RW Spawn "RW_Campaign1" 1 "L16_CA_Village" 2:309',
  // Another campaign and another cycle are not ours.
  ' 1:55:01 RW Spawn "Other" 1 "L16_CA_Village" 2:900',
  ' 1:55:02 RW Spawn "RW_Campaign1" 2 "L16_CA_Village" 2:901',
  // A despawn of a unit spawned under another instruction is stray.
  ' 1:56:00 RW Despawn "RW_Campaign1" 1 "L99_Nothing" deleted 2:188',
  // A new reason RW_2 may add later is kept as written.
  ' 1:57:00 RW Despawn "RW_Campaign1" 1 "L11_SR_Crash" somethingNew 2:212',
  // IDs with a quote inside, doubled.
  ' 1:58:00 RW Spawn "RW ""Q"" 7" 1 "My ""odd"" id" 2:5',
  ' 1:58:01 RW Spawn "RW_Campaign1" 1 broken'
].join('\n')

describe('RW_2 spawn and despawn lines', () => {
  it('ties each netId to its instruction with times and reasons', () => {
    const log = readSpawnLines(rpt, 'RW_Campaign1', 1)
    expect([...log.instructions.keys()]).toEqual(['L13_KC_Informant', 'L11_SR_Crash', 'L16_CA_Village'])
    expect(log.byNetId.get('2:224')).toMatchObject({ instructionId: 'L11_SR_Crash', spawnedAt: 1 * 3600 + 48 * 60 + 33 })
    expect(log.byNetId.get('2:212')).toMatchObject({ reason: 'somethingNew' })
    const village = log.instructions.get('L16_CA_Village')!
    expect(village.units.map((u) => [u.netId, u.reason])).toEqual([['2:309', 'caDespawn'], ['2:315', 'caDespawn'], ['2:309', undefined]])
    expect(log.byNetId.get('2:309')!.reason).toBeUndefined()
    expect(log.strayDespawns).toBe(1)
    expect(log.bad).toEqual(['RW Spawn "RW_Campaign1" 1 broken'])
  })

  it('summarizes each instruction and finds the ones that spawned nothing', () => {
    const log = readSpawnLines(rpt, 'RW_Campaign1', 1)
    expect(summarizeSpawns(log).find((s) => s.instructionId === 'L16_CA_Village')).toEqual({ instructionId: 'L16_CA_Village', spawned: 3, remaining: 1, reasons: { caDespawn: 2 } })
    expect(silentInstructions(log, ['L13_KC_Informant', 'L20_Convoy'])).toEqual(['L20_Convoy'])
  })

  it('reads quoted IDs', () => {
    const log = readSpawnLines(rpt, 'RW "Q" 7', 1)
    expect(log.byNetId.get('2:5')?.instructionId).toBe('My "odd" id')
  })
})
