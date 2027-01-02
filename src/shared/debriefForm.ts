// The debrief's questions and answers as the form holds them (debrief.ts has the rules). Kept apart and importing
// nothing, because the players' page shows the same form (DebriefForm.tsx) and is published in the clear.

export type QuestionKind = 'text' | 'choice' | 'counts' | 'sightings' | 'places' | 'destroyed' | 'points'

export interface DebriefQuestion {
  id: string
  section: string
  question: string
  kind: QuestionKind
  choices?: string[]
  counts?: { id: string; label: string }[]
  placeholder?: string
  // Told to the game master's evaluation only, not written into the unit journal.
  gameMasterOnly?: boolean
  // Asked only after a mission built to one of these mission types (missionBuiltTo in briefing.ts). Any mission when
  // not given.
  missionTypes?: string[]
  // What the app fills in from the game's results: broughtBack, enemyKilled, destroyedTasks.
  prefill?: 'broughtBack' | 'prisoners' | 'enemyKilled' | 'destroyedTasks'
  // Rows only: this question's own words for its columns, by field, and for the button that adds a row.
  columns?: Record<string, string>
  addRow?: string
  // Rows only: its name where it is one line until something is listed (Home's debrief).
  short?: string
}

// A row of a repeatable answer. sightings: size, activity, grid, unit, time, equipment. places: what, grid, note.
// destroyed: what (a wreck table key), count, grid, how, note. points (where the team went in or came out): method,
// grid, time.
export type DebriefRow = Record<string, string | number>

export interface DebriefAnswer {
  text?: string
  choice?: string
  counts?: Record<string, number>
  rows?: DebriefRow[]
}

export type DebriefAnswers = Record<string, DebriefAnswer>

export const ROW_FIELDS: Record<'sightings' | 'places' | 'destroyed' | 'points', { key: string; label: string; number?: boolean }[]> = {
  sightings: [
    { key: 'size', label: 'Size' },
    { key: 'activity', label: 'Activity' },
    { key: 'grid', label: 'Location (grid)' },
    { key: 'unit', label: 'Unit or uniform' },
    { key: 'time', label: 'Time' },
    { key: 'equipment', label: 'Equipment' }
  ],
  places: [
    { key: 'what', label: 'What' },
    { key: 'grid', label: 'Grid' },
    { key: 'note', label: 'Notes' }
  ],
  destroyed: [
    { key: 'what', label: 'What' },
    { key: 'count', label: 'How many', number: true },
    { key: 'grid', label: 'Grid' },
    { key: 'how', label: 'How' },
    { key: 'note', label: 'Notes' }
  ],
  points: [
    { key: 'method', label: 'How (helicopter, boat, on foot)' },
    { key: 'grid', label: 'Grid' },
    { key: 'time', label: 'Time' }
  ]
}

// The kinds answered in rows.
export const isRowKind = (kind: QuestionKind): kind is keyof typeof ROW_FIELDS => kind in ROW_FIELDS
