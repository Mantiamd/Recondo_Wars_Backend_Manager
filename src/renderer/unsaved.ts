import { useEffect, useRef } from 'react'

// Work typed on a screen and not saved yet. A screen is thrown away when another is opened, so each form says here what
// it holds, and every way off a screen asks `mayLeave` first.
const held = new Map<object, string>()

// `what` names the work as the question will: "the mission draft", "a report".
export function useUnsaved(what: string, dirty: boolean): void {
  const key = useRef({}).current
  useEffect(() => {
    if (!dirty) return
    held.set(key, what)
    return () => {
      held.delete(key)
    }
  }, [key, what, dirty])
}

// Whether the screen may be left: nothing is unsaved, or the user says it may be lost.
export function mayLeave(): boolean {
  const what = [...new Set(held.values())]
  return what.length === 0 || window.confirm(`Not saved yet: ${what.join(', ')}. Go on without saving?`)
}
