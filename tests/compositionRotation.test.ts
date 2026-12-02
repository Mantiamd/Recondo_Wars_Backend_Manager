import { describe, expect, it } from 'vitest'
import { compositionsIn } from '../src/shared/compositions'
import { countSent, nextInRotation, rotationGuidance, rotationLibrary } from '../src/shared/e2e/compositionRotation'

describe('the composition rotation for e2e campaign runs', () => {
  const library = rotationLibrary(compositionsIn(['vc'], 'seal'))

  it('never offers a hand-made wreck, which the planner is not given', () => {
    expect(library.length).toBeGreaterThan(10)
    expect(library.every((c) => c.state !== 'destroyed')).toBe(true)
  })

  it('asks for the least sent first, each a different kind of site, and works through the whole library', () => {
    const first = nextInRotation(library, {})
    expect(first).toHaveLength(4)
    expect(new Set(first.map((c) => c.id.split('/').slice(0, 2).join('/'))).size).toBe(4)
    let counts = {}
    const seen = new Set<string>()
    for (let run = 0; run < Math.ceil(library.length / 4) + 2; run++) {
      const chosen = nextInRotation(library, counts)
      // Asked for and sent (as if the planner took them all): the rotation must reach every composition.
      chosen.forEach((c) => seen.add(c.id))
      counts = countSent(counts, chosen.map((c) => c.id))
    }
    expect(seen.size).toBe(library.length)
    // A composition already sent waits behind those never sent.
    const sentOnce = countSent({}, [library[0]!.id])
    expect(nextInRotation(library, sentOnce).map((c) => c.id)).not.toContain(library[0]!.id)
  })

  it('counts each composition once per mission, and the guidance names each by its id', () => {
    expect(countSent({ a: 1 }, ['a', 'a', undefined, 'b'])).toEqual({ a: 2, b: 1 })
    const chosen = nextInRotation(library, {})
    const text = rotationGuidance(chosen)
    for (const c of chosen) expect(text).toContain(c.id)
    expect(rotationGuidance([])).toBe('')
  })
})
