import { useSyncExternalStore } from 'react'

// What a player has written or drawn on the players' page and not sent yet, kept by name for as long as the page is
// open. A form on a team's tab goes when another tab is opened; what it held is under that team's name, so it is there
// again on return and is never sent for another team. Changes may come from something still under way (a send that
// finishes after the tab was left), so the newest value is always the one here, not the one a form last drew.
//
// Published in the clear: imports only React.

const kept = new Map<string, unknown>()
const listeners = new Set<() => void>()
const listen = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

// `start` is what it is before anything is kept: pass the same value each time, never one made anew.
export function useKept<T>(name: string, start: T): [T, (next: T | ((now: T) => T)) => void] {
  const read = () => (kept.has(name) ? (kept.get(name) as T) : start)
  const value = useSyncExternalStore(listen, read)
  return [
    value,
    (next) => {
      kept.set(name, typeof next === 'function' ? (next as (now: T) => T)(read()) : next)
      for (const listener of listeners) listener()
    }
  ]
}
