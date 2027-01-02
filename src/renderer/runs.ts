import { useEffect, useSyncExternalStore } from 'react'
import type { RunResult } from '../shared/runThrough'
import { campaignChanged } from './Guide'

export type Note = { ok: boolean; text: string }

// The long-running chains (runThrough.ts), one at a time per campaign. They are kept here and not in the screen that
// started them, so going to another screen and back never loses the progress or the result, and the rest of the window
// knows one is running: the team is not switched under it (each step of a chain works on the working team's mission).
interface Runs {
  // The line the chain is on, while one runs, and every line so far (Home lists them).
  busy?: string
  lines?: string[]
  // How each screen's last chain ended, until the screen is left.
  notes: Record<string, Note | undefined>
  // How many chains have ended, so a screen opened while one ran loads itself again.
  ended: number
}

// Said beside the ways to switch teams while a chain runs.
export const SWITCH_WAIT = 'The AI is working on this team’s mission. Wait for it to finish, then switch teams.'

const NONE: Runs = { notes: {}, ended: 0 }
const runs = new Map<string, Runs>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const runsOf = (campaignId: string): Runs => runs.get(campaignId) ?? NONE

function change(campaignId: string, next: Partial<Runs>): void {
  runs.set(campaignId, { ...runsOf(campaignId), ...next })
  listeners.forEach((listener) => listener())
}

function setNoteOf(campaignId: string, screen: string, note: Note | undefined): void {
  const { notes } = runsOf(campaignId)
  if (notes[screen] !== note) change(campaignId, { notes: { ...notes, [screen]: note } })
}

// The notes were about the team the user was working as.
export const clearNotes = (campaignId: string): void => change(campaignId, { notes: {} })

const withCost = (result: RunResult): Note => ({ ok: result.ok, text: result.cost > 0 ? `${result.message} (about $${result.cost.toFixed(2)})` : result.message })

export type Work = (say: (line: string) => void) => Promise<RunResult>

// Runs a chain and keeps where it is and how it ended. Undefined when one is running already, or when it broke off.
export async function runChain(campaignId: string, screen: string, work: Work): Promise<RunResult | undefined> {
  if (runsOf(campaignId).busy !== undefined) return undefined
  setNoteOf(campaignId, screen, undefined)
  change(campaignId, { busy: 'Starting…' })
  let note: Note | undefined
  try {
    const result = await work((busy) => change(campaignId, { busy, lines: [...(runsOf(campaignId).lines ?? []), busy] }))
    note = withCost(result)
    return result
  } catch (e) {
    note = { ok: false, text: (e as Error).message }
    return undefined
  } finally {
    const { ended, notes } = runsOf(campaignId)
    change(campaignId, { busy: undefined, lines: undefined, ended: ended + 1, notes: { ...notes, [screen]: note } })
    campaignChanged()
  }
}

export const useRuns = (campaignId: string | undefined): Runs => {
  const read = () => (campaignId === undefined ? NONE : runsOf(campaignId))
  return useSyncExternalStore(subscribe, read, read)
}

// The screens open now. One left with nothing running takes its note with it; one left while a chain runs finds the
// result when it is opened again. Looked at a moment later, since a screen drawn afresh is closed and opened at once.
const open = new Map<string, number>()

export function useRun(campaignId: string, screen: string): { busy: string | undefined; lines: string[]; note: Note | undefined; setNote: (note: Note | undefined) => void; run: (work: Work) => Promise<RunResult | undefined> } {
  const { busy, lines = [], notes } = useRuns(campaignId)
  useEffect(() => {
    const key = `${campaignId}:${screen}`
    open.set(key, (open.get(key) ?? 0) + 1)
    return () => {
      open.set(key, (open.get(key) ?? 1) - 1)
      setTimeout(() => {
        if ((open.get(key) ?? 0) === 0 && runsOf(campaignId).busy === undefined) setNoteOf(campaignId, screen, undefined)
      }, 0)
    }
  }, [campaignId, screen])
  return { busy, lines, note: notes[screen], setNote: (note) => setNoteOf(campaignId, screen, note), run: (work) => runChain(campaignId, screen, work) }
}
