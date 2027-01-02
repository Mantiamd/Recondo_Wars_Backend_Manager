import { useReducer } from 'react'
import type { HomeMemory } from '../shared/home'
import type { IssuePart } from '../shared/issueOrder'
import type { Mission } from '../shared/mission'

// What Home remembers on this PC (localStorage), so leaving the page or closing the app never loses it: what Issue the
// Order did and what still has to be tried again, a day that is on the server already or debriefed without results, and
// the after action reports read.
// None of it is the campaign's: without it Home still knows which step the mission is on.

interface Day {
  parts?: IssuePart[]
  // The mission is where it is played, or packed for it: the PBO may be moved or deleted once it is uploaded.
  launched?: boolean
  noResults?: boolean
}
interface Kept {
  reportsRead: number[]
  days: Record<string, Day>
}

// How many days are kept: several teams may be out at once.
const DAYS = 8
const nameOf = (campaignId: string) => `rwbm.home:${campaignId}`

function read(campaignId: string): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(nameOf(campaignId)) ?? 'null') as Partial<Kept> | null
    return { reportsRead: Array.isArray(kept?.reportsRead) ? kept.reportsRead : [], days: kept?.days && typeof kept.days === 'object' ? kept.days : {} }
  } catch {
    return { reportsRead: [], days: {} }
  }
}

// A day as it was issued: one put back to a draft and issued again is another.
const dayKey = (m: Mission): string => `${m.cycle}@${m.issuedAt ?? ''}`

export interface HomeKept extends HomeMemory {
  parts: IssuePart[]
  launched: boolean
  // The mission is given, since the day just issued is not the one the page was drawn with.
  keepParts: (mission: Mission, parts: IssuePart[]) => void
  setToday: (day: Pick<Day, 'launched' | 'noResults'>) => void
  readReport: (cycle: number) => void
}

export function useHomeKept(campaignId: string, mission: Mission | undefined): HomeKept {
  // Read each time the page is drawn: work started on an earlier visit to Home writes here when it ends.
  const [, drawAgain] = useReducer((n: number) => n + 1, 0)
  const kept = read(campaignId)
  const change = (next: (now: Kept) => Kept) => {
    localStorage.setItem(nameOf(campaignId), JSON.stringify(next(read(campaignId))))
    drawAgain()
  }
  const setDay = (key: string, day: Day) =>
    change((now) => {
      const { [key]: was, ...others } = now.days
      return { ...now, days: Object.fromEntries([...Object.entries(others).slice(1 - DAYS), [key, { ...was, ...day }]]) }
    })
  const today = mission ? kept.days[dayKey(mission)] : undefined
  return {
    reportsRead: kept.reportsRead,
    noResults: today?.noResults === true,
    parts: today?.parts ?? [],
    launched: today?.launched === true,
    keepParts: (m, parts) => setDay(dayKey(m), { parts }),
    setToday: (day) => mission && setDay(dayKey(mission), day),
    readReport: (cycle) => change((now) => ({ ...now, reportsRead: [...now.reportsRead.filter((c) => c !== cycle), cycle] }))
  }
}
