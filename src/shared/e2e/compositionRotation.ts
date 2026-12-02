import type { Composition } from '../compositions'

// The composition rotation for end-to-end campaign runs (docs/E2E_TESTS.md): the AI planner picks its own sites, so a
// run left to itself sends only a few of the author's compositions to the game. Before each mission is planned the
// driver asks, in the mission's guidance (the user's own notes to the planner, never given to the order), for the
// compositions sent least often so far across every run, and counts what went out. It is test tooling: nothing here is
// used by the app itself.

// How often each composition has been sent to the game, by id, across runs (e2e-runs/composition-coverage.json).
export type CompositionCounts = Record<string, number>

// The compositions the planner may be given (aiDraft's libraryFor: never the hand-made wrecks).
export const rotationLibrary = (usable: Composition[]): Composition[] => usable.filter((c) => c.state !== 'destroyed')

// The `count` compositions sent least often, fewest first, the library's own order breaking ties; each a different
// kind of site where the library allows, so one mission is not asked for four caches.
export function nextInRotation(library: Composition[], counts: CompositionCounts, count = 4): Composition[] {
  const order = [...library].sort((a, b) => (counts[a.id] ?? 0) - (counts[b.id] ?? 0))
  const kind = (c: Composition) => c.id.split('/').slice(0, 2).join('/')
  const chosen: Composition[] = []
  // Different kinds only among those sent least: one never sent always comes before one sent already.
  const least = Math.min(...order.map((c) => counts[c.id] ?? 0))
  for (const c of order) if (chosen.length < count && (counts[c.id] ?? 0) === least && !chosen.some((x) => kind(x) === kind(c))) chosen.push(c)
  for (const c of order) if (chosen.length < count && !chosen.includes(c)) chosen.push(c)
  return chosen
}

// The guidance that asks for them, in the planner's terms: each card by id, with the systems it may be the site of.
export function rotationGuidance(chosen: Composition[]): string {
  if (chosen.length === 0) return ''
  const lines = chosen.map((c) => `${c.id} (${c.name}${c.fits.length ? `; a site for ${c.fits.join(', ')}` : '; a Generic Composition'})`)
  return (
    'Work from the open tasking or lead as usual. This is an automated test that must cover the composition library: ' +
    `wherever your plan has a site that takes a composition, use one of these from compositionLibrary first, as many as fit: ${lines.join('; ')}. ` +
    'One that fits no system in your plan may go in as a Generic Composition near the objective.'
  )
}

// Counts what a mission sent, once per composition per mission.
export function countSent(counts: CompositionCounts, sent: (string | undefined)[]): CompositionCounts {
  const next = { ...counts }
  for (const id of new Set(sent.filter((x): x is string => !!x))) next[id] = (next[id] ?? 0) + 1
  return next
}
