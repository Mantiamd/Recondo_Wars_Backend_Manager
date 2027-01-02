import { useEffect, useState } from 'react'
import type { MissionView } from '../shared/api'
import type { DebriefAnswer, DebriefAnswers, DebriefRow } from '../shared/debriefForm'
import { DEFAULT_HOURS, RON_HOURS } from '../shared/mission'

// What the team has filled in on Home's Debrief and not sent yet, kept on this PC for the mission day it is about, so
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
  // The results the answers were last filled in from, and what those results filled in: when corrected results are pasted,
  // what the app filled in follows them and what the team gave stays.
  prefilled?: string
  prefill?: DebriefAnswers
}

const blank = (): AfterActionDraft => ({ changed: [], left: {}, notes: '', hours: DEFAULT_HOURS, night: RON_HOURS, answers: {} })

const sameRow = (a: DebriefRow, b: DebriefRow): boolean => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => a[k] === b[k])
const without = (rows: DebriefRow[], others: DebriefRow[]): DebriefRow[] => rows.filter((r) => !others.some((o) => sameRow(o, r)))

// One answer after corrected results: each part still as the last results filled it in becomes what the new ones say, or
// goes when they say nothing. A part changed by hand, a row added and a row removed all stay as the team left them.
function corrected(answer: DebriefAnswer, was: DebriefAnswer, now: DebriefAnswer): DebriefAnswer | undefined {
  const next: DebriefAnswer = { ...answer }
  if (answer.text === was.text) next.text = now.text
  if (was.counts || now.counts) {
    const counts = { ...answer.counts }
    for (const id of new Set([...Object.keys(was.counts ?? {}), ...Object.keys(now.counts ?? {})])) {
      if (counts[id] !== was.counts?.[id]) continue
      if (now.counts?.[id] === undefined) delete counts[id]
      else counts[id] = now.counts[id]
    }
    next.counts = Object.keys(counts).length > 0 ? counts : undefined
  }
  if (was.rows || now.rows) {
    const [before, after] = [was.rows ?? [], now.rows ?? []]
    const rows = [...without(answer.rows ?? [], without(before, after)), ...without(after, before)]
    next.rows = rows.length > 0 ? rows : undefined
  }
  const given = Object.entries(next).filter(([, v]) => v !== undefined)
  return given.length > 0 ? (Object.fromEntries(given) as DebriefAnswer) : undefined
}

// The answers with what new results fill in: every question not answered yet, and whatever earlier results filled in
// brought into line with these. An answer given by hand is never touched. `prefill` is what the app filled in this time.
export function fillIn(answers: DebriefAnswers, was: DebriefAnswers, now: DebriefAnswers): { answers: DebriefAnswers; prefill: DebriefAnswers } {
  const next = { ...answers }
  const prefill: DebriefAnswers = {}
  for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const mine = answers[id]
    if (mine && !was[id]) continue
    const filled = mine ? corrected(mine, was[id]!, now[id] ?? {}) : now[id]
    if (filled) next[id] = filled
    else delete next[id]
    if (now[id]) prefill[id] = now[id]
  }
  return { answers: next, prefill }
}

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
      // Results newly in, or corrected, fill the answers in, never over one given by hand.
      return results === undefined || draft.prefilled === results ? { key, draft } : { key, draft: { ...draft, ...fillIn(draft.answers, draft.prefill ?? {}, mission!.debrief!.prefill), prefilled: results } }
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
