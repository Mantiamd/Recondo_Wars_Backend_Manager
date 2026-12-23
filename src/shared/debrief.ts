import { countOf, thingOfClass, WRECKS, UNKNOWN } from './aftermath'
import { airKillsFrom, prisonersTaken, type AfterActionReport } from './afterAction'
import { compositionById } from './compositions'
import common from './guidance/debrief.json'
import { getGuidance } from './guidance'
import { distance, type Point } from './mapSearch'
import type { Mission, MissionInstruction } from './mission'
import type { ProfileId } from './profiles'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import { systemFor } from './rw2/registry'
import { HOWS, theaterOfMap, type WorldRecord, type WorldState } from './world'
import { isRowKind, ROW_FIELDS, type DebriefAnswer, type DebriefAnswers, type DebriefQuestion, type DebriefRow, type QuestionKind } from './debriefForm'
import { isPlayerTask } from './tasks'
import { CONFIRMED_BY_PHOTO, photosConfirm, type PhotoRoll, type ReportClaim } from './reconPhotos'

// The team's debrief on return (docs/AFTERMATH_AND_DEBRIEF.md section 6): a short structured interview, the kind a
// recon team or SEAL platoon gave the S-2, followed by free notes. The questions are data (guidance/debrief.json and
// `debrief` in each profile's guidance). Every answer is the team's own account: what the unit believes, which may
// be wrong. Only the list of what was destroyed also changes the truth, because it is how the user records what
// happened in the game. Nothing here may show the players anything of the enemy's side: the pre-fill is made only
// from the tasks the team was given and what the after action report holds.

export { ROW_FIELDS, type DebriefAnswer, type DebriefAnswers, type DebriefQuestion, type DebriefRow, type QuestionKind } from './debriefForm'

// One answered question as it is kept on the closed mission and given to the AI: the question and the answer in
// plain words.
export interface AnsweredQuestion {
  id: string
  section: string
  question: string
  answer: string
  gameMasterOnly?: boolean
}


// The things a team can say it destroyed: the wreck table's, in its words, and "something else".
export const DESTROYED_THINGS: { id: string; label: string }[] = [...Object.entries(WRECKS.things).map(([id, t]) => ({ id, label: t.label })), { id: UNKNOWN, label: 'something else' }]
export const HOW_WORDS: Record<string, string> = { demolition: 'demolition charges', airStrike: 'air strike', artillery: 'artillery', smallArms: 'small arms', fire: 'fire', unknown: 'not sure' }

// A count a closed mission's debrief gave, read back from the answer as it is kept (answeredQuestions, "Prisoners
// brought back: 2"); 0 when the team gave none.
export function countAnswered(answers: readonly AnsweredQuestion[] | undefined, question: string, count: string): number {
  const label = questionsFor().find((q) => q.id === question)?.counts?.find((c) => c.id === count)?.label
  const answer = answers?.find((a) => a.id === question)?.answer
  if (!label || !answer) return 0
  const at = answer.indexOf(`${label}: `)
  return at < 0 ? 0 : Number.parseInt(answer.slice(at + label.length + 2), 10) || 0
}

// The questions a team of this profile is asked, in order: the common ones with the profile's own after the last
// common question of the same section.
// `missionType` is the type the mission was built to (missionBuiltTo): a question for other types is left out. Without
// it every question is listed, so answers to any of them are kept.
export function questionsFor(profileId?: ProfileId, missionType?: string | readonly string[]): DebriefQuestion[] {
  const types: readonly string[] = missionType === undefined ? [] : typeof missionType === 'string' ? [missionType] : missionType
  const all = [...(common.common as DebriefQuestion[])]
  const extra = profileId ? ((getGuidance(profileId) as { debrief?: DebriefQuestion[] }).debrief ?? []) : []
  for (const q of extra) {
    const last = all.map((x) => x.section).lastIndexOf(q.section)
    all.splice(last >= 0 ? last + 1 : all.length, 0, q)
  }
  // A question for some mission types only is asked only after a mission built to one of them.
  // A mission may be built to several (a follow-on given in the field: missionTypesBuiltTo).
  return all.filter((q) => !q.missionTypes || types.some((t) => q.missionTypes!.includes(t)))
}

// The road watch's own question (guidance/debrief.json): what passed on the route the team watched. A road watch is
// complete when the team reports traffic there (the user, 2026-12-08), since the game confirms no task for watching.
export const ROAD_WATCH_QUESTION = 'trafficWatched'
export const roadWatchSightings = (answers: DebriefAnswers): number => answers[ROAD_WATCH_QUESTION]?.rows?.length ?? 0

// --- Cleaning -----------------------------------------------------------------------------------------------------

const MAX_TEXT = 2000
const MAX_ROWS = 30
const MAX_FIELD = 300

// What the window sent, cleaned to the questions asked: anything else is dropped, text trimmed and capped, numbers
// whole and not negative, rows capped. Empty answers are left out.
export function cleanAnswers(raw: unknown, questions: DebriefQuestion[]): DebriefAnswers {
  const out: DebriefAnswers = {}
  if (typeof raw !== 'object' || raw === null) return out
  const input = raw as Record<string, unknown>
  for (const q of questions) {
    const a = input[q.id] as Record<string, unknown> | undefined
    if (typeof a !== 'object' || a === null) continue
    const answer: DebriefAnswer = {}
    if (typeof a.text === 'string' && a.text.trim() !== '') answer.text = a.text.trim().slice(0, MAX_TEXT)
    if (q.kind === 'choice' && typeof a.choice === 'string' && q.choices?.includes(a.choice)) answer.choice = a.choice
    if (q.kind === 'counts' && typeof a.counts === 'object' && a.counts !== null) {
      const counts: Record<string, number> = {}
      for (const c of q.counts ?? []) {
        const n = (a.counts as Record<string, unknown>)[c.id]
        if (typeof n === 'number' && Number.isFinite(n) && n > 0) counts[c.id] = Math.min(9999, Math.floor(n))
      }
      if (Object.keys(counts).length > 0) answer.counts = counts
    }
    if (isRowKind(q.kind) && Array.isArray(a.rows)) {
      const fields = ROW_FIELDS[q.kind]
      const rows = (a.rows as unknown[]).slice(0, MAX_ROWS).flatMap((r) => {
        if (typeof r !== 'object' || r === null) return []
        const row: DebriefRow = {}
        for (const f of fields) {
          const v = (r as Record<string, unknown>)[f.key]
          if (f.number) {
            if (typeof v === 'number' && Number.isFinite(v) && v > 0) row[f.key] = Math.min(99, Math.floor(v))
          } else if (typeof v === 'string' && v.trim() !== '') row[f.key] = v.trim().slice(0, MAX_FIELD)
        }
        if (row.grid !== undefined) row.grid = normalizeGrid(String(row.grid)) ?? String(row.grid)
        if (q.kind === 'destroyed') {
          if (!DESTROYED_THINGS.some((t) => t.id === row.what)) return []
          if (row.how !== undefined && !(HOWS as readonly string[]).includes(String(row.how))) delete row.how
          row.count = typeof row.count === 'number' ? row.count : 1
        }
        return Object.keys(row).some((k) => k !== 'count') ? [row] : []
      })
      if (rows.length > 0) answer.rows = rows
    }
    if (Object.keys(answer).length > 0) out[q.id] = answer
  }
  return out
}

// --- In plain words -----------------------------------------------------------------------------------------------

const gridText = (grid: unknown) => (typeof grid === 'string' && /^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : String(grid ?? ''))

function rowText(kind: QuestionKind, row: DebriefRow): string {
  if (kind === 'sightings') {
    const parts = [row.size, row.activity, row.unit && `unit or uniform: ${row.unit}`, row.equipment && `equipment: ${row.equipment}`].filter(Boolean)
    return `${parts.join(', ')}${row.grid ? ` at ${gridText(row.grid)}` : ''}${row.time ? ` (${row.time})` : ''}`
  }
  if (kind === 'destroyed') {
    const n = Number(row.count ?? 1)
    const label = row.what === UNKNOWN ? (n === 1 ? 'something' : `${n} other things`) : countOf(String(row.what), n)
    return `${label}${row.grid ? ` at ${gridText(row.grid)}` : ''}${row.how ? ` by ${HOW_WORDS[String(row.how)] ?? row.how}` : ''}${row.note ? `: ${row.note}` : ''}`
  }
  if (kind === 'points') return `${row.method || 'Point'}${row.grid ? ` at ${gridText(row.grid)}` : ''}${row.time ? ` (${row.time})` : ''}`
  return `${row.what ?? ''}${row.grid ? ` at ${gridText(row.grid)}` : ''}${row.note ? `: ${row.note}` : ''}`.trim()
}

// The answers as question and answer in plain words, in the order asked, for keeping and for the AI.
export function answeredQuestions(questions: DebriefQuestion[], answers: DebriefAnswers): AnsweredQuestion[] {
  return questions.flatMap((q) => {
    const a = answers[q.id]
    if (!a) return []
    const parts: string[] = []
    if (a.choice) parts.push(a.choice[0]!.toUpperCase() + a.choice.slice(1) + '.')
    if (a.counts) parts.push((q.counts ?? []).filter((c) => a.counts![c.id]).map((c) => `${c.label}: ${a.counts![c.id]}`).join('; ') + '.')
    if (a.rows) parts.push(...a.rows.map((r) => `${rowText(q.kind, r)}.`))
    if (a.text) parts.push(a.text)
    return parts.length > 0 ? [{ id: q.id, section: q.section, question: q.question, answer: parts.join(' '), ...(q.gameMasterOnly ? { gameMasterOnly: true } : {}) }] : []
  })
}

// --- The pre-fill -------------------------------------------------------------------------------------------------


// What the form starts from: the targets the team was sent to destroy and the game confirmed destroyed, what it
// turned in, the prisoners it brought into base and the enemy it killed. Only the team's own tasks and the after action report's counts: never anything
// else from the results.
export function debriefPrefill(questions: DebriefQuestion[], mission: Mission, doc: ExportDocument | undefined, report: AfterActionReport | undefined): DebriefAnswers {
  const out: DebriefAnswers = {}
  for (const q of questions) {
    if (q.prefill === 'enemyKilled' && report && report.enemyKilled > 0) out[q.id] = { counts: { [q.counts?.[0]?.id ?? 'confirmed']: report.enemyKilled } }
    if (q.prefill === 'broughtBack' && report && report.broughtBack.length > 0) out[q.id] = { text: report.broughtBack.join(' ') }
    if (q.prefill === 'prisoners' && prisonersTaken(report) > 0) out[q.id] = { counts: { [q.counts?.[0]?.id ?? 'brought']: prisonersTaken(report) } }
    if (q.prefill === 'destroyedTasks' && doc) {
      // A target the players' aircraft destroyed (RW_2's air result) is pre-filled as an air strike.
      const byAir = new Set(airKillsFrom(doc).destroyed.map((d) => d.from))
      const rows = mission.instructions.flatMap((ins): DebriefRow[] => {
        if (!isPlayerTask(ins) || doc.results.get(ins.id)?.get('status') !== 'destroyed') return []
        const grid = normalizeGrid(ins.grid)
        // Written as a person would type it.
        return grid ? [{ what: targetThing(ins), count: 1, grid: `${grid.slice(0, 4)} ${grid.slice(4)}`, how: byAir.has(ins.id) ? 'airStrike' : 'demolition', note: ins.label }] : []
      })
      if (rows.length > 0) out[q.id] = { rows }
    }
  }
  return out
}

// The thing the team was sent against: the objective's target.
function targetThing(ins: MissionInstruction): string {
  const target = ins.overrides.targetClass ?? systemFor('instruction', ins.type)?.settings.find((s) => s.key === 'targetClass')?.default
  return (typeof target === 'string' && thingOfClass(target)) || UNKNOWN
}

// --- Into the world -----------------------------------------------------------------------------------------------

export interface DebriefContext {
  state: WorldState
  // The game time of the mission's last day: wreckage ages from it.
  time: string
  cycle: number
}

// What the team reported seeing: one spot report (a BLUFOR belief with a grid) for each sighting, place and thing
// destroyed. The team's own account, so 'reported'; one a recon photo turned in bears out is 'confirmed'
// (reconPhotos.ts), keeping the team's own words and grid.
export function debriefBeliefs(questions: DebriefQuestion[], answers: DebriefAnswers, mission: Mission, { cycle, photos }: Pick<DebriefContext, 'cycle'> & { photos?: Pick<PhotoRoll, 'subjects' | 'spots'> }): Record<string, unknown>[] {
  return debriefClaims(questions, answers).map(({ text, claim }) => {
    const confirmed = claim.grid !== '' && photos !== undefined && photosConfirm(claim, photos)
    return {
      side: 'blufor',
      belief: text,
      status: confirmed ? 'confirmed' : 'reported',
      source: `Team debrief, cycle ${cycle}${confirmed ? `; ${CONFIRMED_BY_PHOTO}` : ''}`,
      ...(claim.grid ? { grid: claim.grid, map: mission.map } : {})
    }
  })
}

// Each sighting, place and thing destroyed in the debrief: its spot report's words and what it claims was where. A
// place (a trail, a landing zone, a bunker) is borne out by a photo taken of it (photosConfirm).
export function debriefClaims(questions: DebriefQuestion[], answers: DebriefAnswers): { text: string; claim: ReportClaim }[] {
  const out: { text: string; claim: ReportClaim }[] = []
  for (const q of questions) {
    if (q.kind !== 'sightings' && q.kind !== 'places' && q.kind !== 'destroyed') continue
    for (const row of answers[q.id]?.rows ?? []) {
      const grid = normalizeGrid(String(row.grid ?? '')) ?? ''
      const head = q.kind === 'destroyed' ? 'The team destroyed' : q.kind === 'sightings' ? (q.id === 'supportSeen' ? 'Seen by support' : q.id === ROAD_WATCH_QUESTION ? 'Road watch' : 'Enemy seen') : q.section === 'Insertion' ? 'Landing zone' : q.question.split(/[:.]/)[0]!
      const text = `${head}: ${rowText(q.kind, row)}`.slice(0, 4000)
      out.push({ text, claim: q.kind === 'destroyed' ? { grid, claim: 'destroyed', thing: String(row.what ?? '') } : q.kind === 'sightings' ? { grid, claim: 'seen' } : { grid, claim: 'place' } })
    }
  }
  return out
}

const pointOf = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}
const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

// Within this many metres a reported grid counts as the same place: a site's own grid, or a wreck already kept.
const SAME_PLACE = 100

export interface DebriefWrecks {
  create: Record<string, unknown>[]
  update: { id: number; values: Record<string, unknown> }[]
}

// What the team says it destroyed, as wreck sites. A thing at one of the mission's sites whose objective was not
// destroyed is part of that site: the composition's objects of that kind are marked destroyed (the site stands, the
// rest of it as it was). A thing where a wreck site is already kept from the results only says how it was destroyed,
// and adds any the results did not count. Anything else is a wreck site of its own at the grid given.
export function debriefWrecks(answers: DebriefAnswers, questions: DebriefQuestion[], mission: Mission, { state, time, cycle }: DebriefContext): DebriefWrecks {
  const out: DebriefWrecks = { create: [], update: [] }
  const theater = theaterOfMap(state, mission.map) ?? (state.theater.length === 1 ? state.theater[0] : undefined)
  if (!theater) return out
  const ids = new Set(mission.instructions.map((i) => i.id))
  // The wreck sites this mission has already: from its results, or made earlier in this debrief.
  const kept = state.entity.filter((e) => e.values.kind === 'wreck' && ids.has(String(e.values.instructionId)))
  const updated = new Map<number, Record<string, unknown>>()
  const update = (w: WorldRecord, values: Record<string, unknown>) => updated.set(w.id, { ...(updated.get(w.id) ?? {}), ...values })
  const rows = questions.filter((q) => q.kind === 'destroyed').flatMap((q) => answers[q.id]?.rows ?? [])

  for (const row of rows) {
    const at = pointOf(String(row.grid ?? ''))
    if (!at) continue
    const what = String(row.what)
    const how = (HOWS as readonly string[]).includes(String(row.how)) ? String(row.how) : 'unknown'
    let left = Math.max(1, Number(row.count ?? 1))
    const near = (grid: unknown) => {
      const p = pointOf(String(grid ?? ''))
      return p !== undefined && distance(p, at) <= SAME_PLACE
    }

    // A wreck site kept from the results here: the debrief says how, and adds what the results did not count.
    // (Not the wreck of part of a site that stands: more destroyed there marks more of the site.)
    const there = kept.find((w) => near(w.values.grid) && words(w.values.destroyedObjects).length === 0 && (w.values.composition || words(w.values.remains).includes(what) || words(w.values.remains).length === 0))
    if (there) {
      const values: Record<string, unknown> = how !== 'unknown' ? { how } : {}
      const remains = words(updated.get(there.id)?.remains ?? there.values.remains)
      if (!there.values.composition) {
        const have = remains.filter((r) => r === what).length
        if (left > have) values.remains = [...remains, ...Array.from({ length: left - have }, () => what)]
      }
      if (Object.keys(values).length > 0) update(there, values)
      continue
    }

    // Part of one of the mission's sites that still stands.
    const site = mission.instructions.find((i) => !i.scenery && i.composition && near(i.grid))
    const composition = site ? compositionById(site.composition) : undefined
    if (site && composition) {
      const taken = new Set(kept.concat().filter((w) => w.values.composition === composition.id && w.values.instructionId === site.id).flatMap((w) => words(w.values.destroyedObjects)))
      for (const c of out.create) if (c.instructionId === site.id) for (const n of words(c.destroyedObjects)) taken.add(n)
      const indexes = composition.objects.flatMap(([cls], i) => (thingOfClass(cls) === what && !taken.has(String(i)) ? [String(i)] : [])).slice(0, left)
      if (indexes.length > 0) {
        out.create.push({
          ...base(mission, theater.id, site, time, cycle, `${countOf(what, indexes.length)} destroyed at ${site.label || 'the site'}`),
          grid: normalizeGrid(site.grid),
          how,
          layout: 'site',
          composition: composition.id,
          destroyedObjects: indexes,
          remains: [],
          radius: composition.radius,
          from: site.entity !== null && state.entity.some((e) => e.id === site.entity) ? site.entity : null
        })
        left -= indexes.length
      }
    }
    if (left <= 0) continue

    // A wreck site of its own.
    out.create.push({
      ...base(mission, theater.id, undefined, time, cycle, `${countOf(what, left)} destroyed by the team`),
      grid: normalizeGrid(String(row.grid)),
      how,
      layout: 'site',
      composition: '',
      destroyedObjects: [],
      remains: Array.from({ length: left }, () => what),
      radius: Math.max(10, Math.min(30, (WRECKS.things[what]?.size ?? WRECKS.unknown.size) * (left + 1)))
    })
  }
  out.update = [...updated].map(([id, values]) => ({ id, values }))
  return out
}

function base(mission: Mission, theater: number, site: MissionInstruction | undefined, time: string, cycle: number, what: string) {
  return {
    name: `Wreckage: ${what}`.slice(0, 120),
    kind: 'wreck',
    side: 'opfor',
    theater,
    map: mission.map,
    status: 'destroyed',
    faction: site?.faction ?? '',
    instructionId: site?.id ?? '',
    destroyedAt: time,
    description: `Reported destroyed in the team's debrief (cycle ${cycle}): ${what}.`
  }
}
