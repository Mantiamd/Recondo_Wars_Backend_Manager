import type { SqfValue } from './codec'

// RW_2 writes maps as lists of ["key", value] pairs and reads them with RW_fnc_pairsToHashMap, which rejects
// anything that isn't exactly that shape. These helpers keep the same rule.

export type SqfPairs = Map<string, SqfValue>

export function isPairList(value: SqfValue | undefined): value is [string, SqfValue][] {
  return (
    Array.isArray(value) &&
    value.every((entry) => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string')
  )
}

// Returns undefined for anything RW_2 would reject. A repeated key keeps the last value, as a hashmap built from
// the list would.
export function toPairs(value: SqfValue | undefined): SqfPairs | undefined {
  if (!isPairList(value)) return undefined
  return new Map(value.map(([key, v]) => [key, v]))
}

export function fromPairs(entries: Iterable<[string, SqfValue]>): SqfValue[] {
  return [...entries].map(([key, value]) => [key, value])
}
