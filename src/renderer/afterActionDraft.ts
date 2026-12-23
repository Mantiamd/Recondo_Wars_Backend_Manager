import { useEffect, useState } from 'react'
import type { MissionView } from '../shared/api'
import type { DebriefAnswers } from '../shared/debrief'
import { DEFAULT_HOURS, RON_HOURS } from '../shared/mission'

// What the team has filled in on After Action and not sent yet, kept on this PC for the mission day it is about, so
// going to another screen, switching teams or closing the app never loses a debrief. It goes when the day is ended.
export interface AfterActionDraft {
  // Who came back in what state: shared by the overnight report and the debrief.
  changed: { id: number; status: string }[]
  // Who the team left in the field, with the grid it gives (remains.ts), and whose remains it brought home (undefined
  // until the team changes it: then what the app ticked from the game's count).
  left: Record<number, string>
  home?: number[]
  notes: string
  hours: number
  night: number
  // The debrief's answers, started from what the game confirmed of the team's own tasks once the results are in.
  answers: DebriefAnswers
  // The results the answers were last filled in from.
  prefilled?: string
}

const blank = (): AfterActionDraft => ({ changed: [], left: {}, notes: '', hours: DEFAULT_HOURS, night: RON_HOURS, answers: {} })

const NAME = 'rwbm.afterAction:'

function read(key: string): AfterActionDraft | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(NAME + key) ?? 'null') as Partial<AfterActionDraft> | null
    return kept && typeof kept === 'object' ? { ...blank(), ...kept } : undefined
  } catch {
    return undefined
  }
}

const forget = (key: string): void => localStorage.removeItem(NAME + key)

export function useAfterActionDraft(campaignId: string, mission: MissionView | undefined): [AfterActionDraft, (next: Partial<AfterActionDraft>) => void, () => void] {
  const m = mission?.mission
  // The day it is about, while that day is in play.
  const key = m && (m.status === 'issued' || m.status === 'results') ? `${campaignId}:${m.cycle}:${m.issuedAt ?? ''}` : undefined
  const results = mission?.debrief ? `${m!.cycle}@${mission.resultsPastedAt ?? ''}` : undefined
  const [held, setHeld] = useState<{ key?: string; draft: AfterActionDraft }>(() => ({ draft: blank() }))

  useEffect(() => {
    setHeld((now) => {
      const draft = now.key === key ? now.draft : ((key ? read(key) : undefined) ?? blank())
      // Results newly in fill the answers in, never over one given by hand.
      return results === undefined || draft.prefilled === results ? { key, draft } : { key, draft: { ...draft, answers: { ...mission!.debrief!.prefill, ...draft.answers }, prefilled: results } }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, results])

  return [
    held.draft,
    (next) =>
      setHeld((now) => {
        const draft = { ...now.draft, ...next }
        if (now.key) localStorage.setItem(NAME + now.key, JSON.stringify(draft))
        return { ...now, draft }
      }),
    // The day is ended. Dropped by name, so it goes even when the screen was left while the AI worked.
    () => {
      if (key) forget(key)
      setHeld((now) => (now.key === key ? { key, draft: blank() } : now))
    }
  ]
}
