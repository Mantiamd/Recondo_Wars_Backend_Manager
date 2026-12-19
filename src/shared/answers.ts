import { choosePerson, prisonerClasses, type CastEntry, type CastPerson, type Character, type Chosen } from './cast'
import type { Composition } from './compositions'
import catalog from './missionCatalog.json'
import type { FieldRow, Point } from './mapSearch'
import type { ProfileId } from './profiles'
import { normalizeGrid } from './rw2/contract'
import { systemFor, type SettingValue } from './rw2/registry'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'
import { toPairs } from './sqf/pairs'

// What the mission planner answers for a system beyond its grid, and how the app turns each answer into the mod's
// own fields and settings. missionCatalog.json says which answers each system takes (`answers`). The model gives
// places and words; the app writes every field, checks it the way RW_2 will, and leaves out what would not work.

export const ANSWERS = ['targetGrid', 'sites', 'startGrid', 'endGrid', 'waypoints', 'haltAt', 'loop', 'stages', 'people', 'informant'] as const
export type AnswerKind = (typeof ANSWERS)[number]

const CATALOG = catalog.systems as { id: string; answers?: string[] }[]
export const answersOf = (system: string): AnswerKind[] => (CATALOG.find((s) => s.id === system)?.answers ?? []).filter((a): a is AnswerKind => (ANSWERS as readonly string[]).includes(a))

export const STAGE_TYPES = ['boat', 'truck', 'carry', 'stash', 'drop'] as const
const LEGS = ['boat', 'truck', 'carry']

export interface DraftedStage {
  type: string
  from: string | null
  to: string | null
  grid: string | null
  waypoints: string[] | null
  composition: string | null
  waitSeconds: number | null
}
export interface DraftedPrisoner {
  classname: string
  // Older answers only: a name for a prisoner with no face. The app no longer asks for one.
  name?: string | null
  // A face id from the people given (cast.ts), and what he is in this campaign.
  person?: string | null
  role?: string | null
}
// Who an HVT or a Bright Light's airman is.
export interface DraftedPerson {
  person: string
  role: string
}
export interface DraftedLine {
  id: string
  ask: string
  reply: string
  requires: string[]
  payment: string | null
  tipAbout: string | null
}
// Who the informant is comes in the instruction's own person answer (DraftedAnswers.person); person, role and name here
// are read only from older answers.
export interface DraftedInformant {
  name?: string | null
  person?: string | null
  role?: string | null
  lines: DraftedLine[]
}
export interface DraftedAnswers {
  startGrid?: string | null
  endGrid?: string | null
  waypoints?: string[] | null
  haltAt?: number[] | null
  loop?: boolean | null
  stages?: DraftedStage[] | null
  prisoners?: DraftedPrisoner[] | null
  informant?: DraftedInformant | null
  // The men with character faces: a POW camp's prisoners, one each; HVT, Bright Light and Kit Carson's own man, one
  // entry with no classname. Older answers gave prisoners, and person as an object or with role, instead.
  people?: DraftedPrisoner[] | null
  person?: string | DraftedPerson | null
  role?: string | null
}

// --- The data the author gives ------------------------------------------------------------------------------------

const KIT_CARSON = catalog.kitCarson as { informants: string[]; payments: [string, string][] }
export const prisonersFor = (profileId?: ProfileId): string[] => prisonerClasses(profileId).map((p) => p.classname)
export const PAYMENTS = KIT_CARSON.payments
export const INFORMANTS = KIT_CARSON.informants

// The aircraft a Bright Light may have lost: RW_2's crash types (fn_blParseSettings), each its own wreck, pilot class
// and what falls. The planner gives one as the airman's classname, so the story's aircraft is the wreck on the ground.
export interface Aircraft {
  crashType: string
  name: string
  about: string
}
const BRIGHT_LIGHT = CATALOG.find((s) => s.id === 'brightlight') as { aircraft?: Aircraft[] } | undefined
export const AIRCRAFT: Aircraft[] = BRIGHT_LIGHT?.aircraft ?? []
// The crash type an answer names: its code, or its name as written (case and spacing aside); undefined for any other.
export function aircraftOf(text: string | null | undefined): Aircraft | undefined {
  const t = (text ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (t === '') return undefined
  return AIRCRAFT.find((a) => a.crashType === t) ?? AIRCRAFT.find((a) => a.name.toLowerCase() === t)
}

// --- The schema ----------------------------------------------------------------------------------------------------

// The API compiles the schema into a grammar and allows only 16 fields with a union (anyOf, or a type that may be
// null) and 24 optional fields in one request, across the answer schema and every strict tool. So no answer here is
// nullable or optional: each is always given, and empty ("", [], false, 0) when it does not apply.
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const text = (description: string) => ({ type: 'string', description })
const place = (what: string) => text(`${what}: an 8-digit grid from a map tool result, or "edge" for the map edge. Empty when it does not apply.`)
const grids = (description: string) => ({ type: 'array', items: { type: 'string' }, description: `${description} Empty when it does not apply.` })
// A choice from a list, or "" for none.
const choice = (list: string[], description: string) => (list.length > 0 ? { type: 'string', enum: ['', ...list], description: `${description} Empty for none.` } : text(`${description} Empty for none.`))

// The answers beyond grid, targetGrid and sites, as schema properties. Each is empty for a system that does not take it.
export function answerSchema(profileId?: ProfileId, stashCards: string[] = []): Record<string, unknown> {
  return {
    startGrid: place('Only for a system whose answers include startGrid: where it starts'),
    endGrid: place('Only for a system whose answers include endGrid: where it ends'),
    waypoints: grids('Only for a system whose answers include waypoints: 8-digit grids in travel order, from a route result.'),
    haltAt: { type: 'array', items: { type: 'integer' }, description: 'Only for a system whose answers include haltAt: the numbers of the waypoints (counting from 1) where it pauses. Empty when it does not apply.' },
    loop: { type: 'boolean', description: 'Only for a system whose answers include loop: true to come back to the start. false otherwise.' },
    stages: {
      type: 'array',
      description: 'Only for Logistics Route: its legs and stops in order. Empty for every other system.',
      items: obj({
        type: { type: 'string', enum: [...STAGE_TYPES] },
        from: place('A leg only: where it starts (empty where the stop before it says)'),
        to: place('A leg only: where it ends (empty where the stop after it says)'),
        grid: text('A stash or drop only: its 8-digit grid. Empty for a leg.'),
        waypoints: grids('A leg only: 8-digit grids along the way.'),
        composition: choice(stashCards, 'A stash only: a composition from compositionLibrary for the stash.'),
        waitSeconds: { type: 'integer', description: 'A drop only: seconds the truck waits. 0 otherwise.' }
      })
    },
    // One list for every man with a character face, so the planner's instruction holds no more fields than before the
    // faces: with prisoners, person and role apart the API refused the schema as too large a grammar (simulated SEAL run
    // of 2 December 2026). The class is plain text, checked by applyAnswers.
    people: {
      type: 'array',
      description: `Only for POW, HVT, Bright Light and Kit Carson; empty for every other system. POW: who is held, at least one, each with a classname. HVT, Bright Light, Kit Carson: one entry for the HVT, the downed airman or the informant; its classname is empty, except for the airman, where it is his aircraft.`,
      items: obj({
        // Bright Light's aircraft rides here rather than in a field of its own: the instruction object is at the edge of
        // the grammar size the API accepts (CLAUDE.md, aiJobs.ts SCHEMA_LIMITS).
        classname: text(
          `POW: what he is, one classname from this list exactly as written: ${prisonerClasses(profileId).map((p) => `${p.classname} ${p.who} (${p.people})`).join('; ')}. Bright Light: the aircraft that went down, one crash type from this list exactly as written: ${AIRCRAFT.map((a) => `${a.crashType} ${a.name} (${a.about})`).join('; ')}. Empty for the others.`
        ),
        person: text('Who he is: a person id from people (an American face for an American prisoner or a downed airman, a Vietnamese one for a Vietnamese prisoner, an HVT or an informant). Empty lets the app choose a new face.'),
        role: text('What he is in this campaign: e.g. "Captain, US Army, district advisor"; for an HVT his post and standing; for a downed airman his service, rank and seat in the aircraft; for an informant what he is (a former VC who came over, a hamlet chief). A short phrase of a few words, not his story: put what happened in the concept. Empty for a returning person keeps the role he had.')
      })
    },
    informant: {
      ...obj({
        lines: {
          type: 'array',
          description: 'What the players can ask him and what he answers, in the order they open up.',
          items: obj({
            id: text('A short id for the line, letters only.'),
            ask: text('What the player asks.'),
            reply: text('What he answers, in his own words.'),
            requires: { type: 'array', items: { type: 'string' }, description: 'Ids of earlier lines that must be asked first.' },
            payment: choice(PAYMENTS.map(([c]) => c), 'A payment he wants for this line, from the list.'),
            tipAbout: text("The name of one of this mission's instructions he points the players to; empty for none.")
          })
        }
      }),
      description: 'Only for Kit Carson: what the informant says. For every other system give no lines.'
    }
  }
}

// --- Turning answers into fields ----------------------------------------------------------------------------------

const placeOf = (v: string | null | undefined): string | undefined => (typeof v !== 'string' ? undefined : v.trim().toLowerCase() === 'edge' ? 'edge' : normalizeGrid(v))
const gridList = (list: string[] | null | undefined): string[] => (list ?? []).map((g) => normalizeGrid(String(g))).filter((g): g is string => g !== undefined)
const has = (system: string, key: string) => systemFor('instruction', system)?.settings.some((s) => s.key === key) ?? false
const takesField = (system: string, field: string) => systemFor('instruction', system)?.fields.includes(field) ?? false

export interface AnswerContext {
  profileId?: ProfileId
  grid: string
  overrides: Record<string, SettingValue>
  random: () => number
  composition: (id: string | null | undefined) => Composition | undefined
  fields?: (pos: Point, within: number) => FieldRow[]
  // The nearest waterway of the Map Index within so many metres (MapTools.nearWater), for Civilian Activity's fishermen.
  nearWater?: (pos: Point, within: number) => unknown
  // The campaign's cast (cast.ts), and the faces already in this mission, so each face stays one person.
  cast?: Map<string, CastEntry>
  taken?: Set<string>
  // The world character this instruction's own man is (an HVT or an informant the campaign has named): he keeps
  // that character's name and one face for the whole campaign (cast.ts).
  character?: Character
}

export interface Answered {
  overrides: Record<string, SettingValue>
  extra: Record<string, string>
  problems: string[]
  // Why the instruction cannot be sent at all, when it cannot.
  fatal?: string
  // Kit Carson's informant, kept until every instruction is in so his tips can find theirs.
  informant?: DraftedInformant
  // The people it holds who were given a character face.
  people?: CastPerson[]
}

// The instruction's own man (HVT, airman, informant), from the flat person and role, or an older answer's object.
const whoOf = (answers: DraftedAnswers): { person?: string | null; role?: string | null } =>
  answers.people?.[0] ?? (typeof answers.person === 'object' && answers.person !== null ? answers.person : { person: answers.person, role: answers.role })

// One instruction's answers, as settings and fields.
export function applyAnswers(system: string, answers: DraftedAnswers, ctx: AnswerContext): Answered {
  const takes = answersOf(system)
  const out: Answered = { overrides: {}, extra: {}, problems: [] }
  const ends: string[] = []
  for (const key of ['startGrid', 'endGrid'] as const) {
    if (!takes.includes(key) || !answers[key] || !has(system, key)) continue
    const at = placeOf(answers[key])
    if (at) {
      out.overrides[key] = at
      ends.push(key)
    } else out.problems.push(`its ${key === 'startGrid' ? 'start' : 'end'} '${answers[key]}' is neither a grid nor "edge", so the mod's default is used`)
  }
  if (system === 'civilianTraffic' && ends.length > 0) out.overrides.mode = 'route'
  if (takes.includes('loop') && answers.loop === true) {
    if (system === 'waterwayAmbience') out.overrides.routeMode = 'loop'
    if (system === 'civilianTraffic' && ends.length > 0) out.overrides.routeMode = 'return'
  }
  const way = takes.includes('waypoints') ? gridList(answers.waypoints) : []
  if (way.length > 0) out.extra[takesField(system, 'waypointGrids') ? 'waypointGrids' : 'poiGrid'] = writeSqf(way)
  if (system === 'waterwayAmbience' && way.length === 0) out.fatal = 'civilian boats need waypoints on the water to follow'
  if (takes.includes('haltAt') && way.length > 0) {
    const halts = [...new Set((answers.haltAt ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= way.length))]
    if (halts.length > 0) out.extra.haltWaypoints = writeSqf(halts)
  }
  if (takes.includes('stages')) {
    const built = buildStages(answers.stages ?? [], ctx)
    if (typeof built === 'string') out.fatal = built
    else {
      out.extra.stages = writeSqf(built.stages)
      out.problems.push(...built.problems)
    }
  }
  const cast = ctx.cast ?? new Map<string, CastEntry>()
  const taken = ctx.taken ?? new Set<string>()
  const people: CastPerson[] = []
  // Who fills a place, kept on the instruction, with why the planner's choice was not taken when it was not.
  const chooseFor = (slot: Parameters<typeof choosePerson>[0], asked: Parameters<typeof choosePerson>[1], who: string, character?: Character): Chosen => {
    const chosen = choosePerson(slot, asked, cast, taken, ctx.random, character)
    if (chosen.problem) out.problems.push(`${who}: ${chosen.problem}`)
    if (chosen.person) people.push(chosen.person)
    return chosen
  }
  if (takes.includes('people') && system === 'pow') {
    const classes = prisonerClasses(ctx.profileId)
    const given = answers.people ?? answers.prisoners ?? []
    const held = given.filter((p) => classes.some((c) => c.classname === p.classname?.trim()))
    const unknown = given.length - held.length
    if (unknown > 0) out.problems.push(`${unknown} prisoner(s) not in the list of who may be held were left out`)
    if (held.length === 0) out.fatal = 'a POW camp needs at least one prisoner from the list'
    else
      out.extra.prisoners = writeSqf(
        held.map((p, n) => {
          const chosen = chooseFor({ system, people: classes.find((c) => c.classname === p.classname)!.people }, p, `prisoner ${n + 1}`)
          const name = chosen.person?.name ?? (p.name?.trim().slice(0, 60) || '')
          const pairs: [string, SqfValue][] = [['class', p.classname]]
          if (name) pairs.push(['name', name])
          if (chosen.face) pairs.push(['face', chosen.face.face])
          if (chosen.speaker) pairs.push(['speaker', chosen.speaker])
          return pairs.length === 1 ? p.classname : pairs
        })
      )
  }
  if (takes.includes('informant')) {
    const informant = answers.informant
    if (!informant || informant.lines.length === 0) out.fatal = 'an informant needs a name and something to say'
    else {
      const informants = INFORMANTS.length > 0 ? INFORMANTS : []
      if (informants.length > 0) out.overrides.class = informants[Math.floor(ctx.random() * informants.length) % informants.length]!
      const chosen = chooseFor({ system }, informant.person ? informant : whoOf(answers), 'the informant', ctx.character)
      const name = chosen.person?.name ?? (informant.name?.trim().slice(0, 60) || '')
      if (!name) out.fatal = 'no face is left for the informant'
      else {
        out.overrides.name = name
        if (chosen.face && has(system, 'face')) out.overrides.face = chosen.face.face
        if (chosen.speaker && has(system, 'speaker')) out.overrides.speaker = chosen.speaker
        out.informant = informant
      }
    }
  }
  // An HVT, and a Bright Light's downed airman (pilotFace and pilotSpeaker since RW_2 0.9.21,
  // docs/RW2_PILOT_FACE_REQUEST.md). An American keeps his unit's own voice: faces.json gives his people none.
  const personKeys = system === 'hvt' ? ['hvtName', 'hvtFace', 'hvtSpeaker'] : system === 'brightlight' ? ['pilotName', 'pilotFace', 'pilotSpeaker'] : undefined
  if (personKeys) {
    const [nameKey, faceKey, speakerKey] = personKeys as [string, string, string]
    const chosen = chooseFor({ system }, whoOf(answers), system === 'hvt' ? 'the HVT' : 'the airman', system === 'hvt' ? ctx.character : undefined)
    if (chosen.person && has(system, nameKey)) out.overrides[nameKey] = chosen.person.name
    if (chosen.face && has(system, faceKey)) out.overrides[faceKey] = chosen.face.face
    if (chosen.speaker && has(system, speakerKey)) out.overrides[speakerKey] = chosen.speaker
  }
  // The aircraft the airman came down in decides the wreck, his class and what falls. One not on the list keeps the
  // mod's default and is reported; a composition that sets its own crash type wins over it (draftToMission).
  if (system === 'brightlight' && has(system, 'crashType')) {
    const said = (answers.people?.[0]?.classname ?? '').trim()
    const aircraft = aircraftOf(said)
    if (aircraft) {
      out.overrides.crashType = aircraft.crashType
      // RW_2 dresses the airman as its crash type's own pilot (jet pilot or helicopter crew) only when pilotClass is
      // empty; the setting's default is helicopter aircrew, which put A-1 and jet pilots in a Huey crewman's kit.
      if (has(system, 'pilotClass')) out.overrides.pilotClass = ''
    } else if (said) out.problems.push(`its aircraft '${said.slice(0, 60)}' is not one RW_2 has a wreck for, so the mod's default is used`)
  }
  if (people.length > 0) out.people = people
  if (system === 'civilianActivity' && ctx.fields) {
    // The Map Index's fields within 1 km, the reach RW_2 looks for farmland itself (RW_fnc_caCreate). A village with
    // none (Tien Giang's index has few) sends nobody to work the land: RW_2 would give those residents other jobs
    // anyway, but warn that the village "has no fields" (tests of 2 December 2026).
    const at = gridPoint(ctx.grid)
    const found = at ? ctx.fields(at, FARMLAND_REACH) : []
    if (found.length > 0) out.extra.fields = writeSqf(found.map((f) => [['pos', [Math.round(f.pos[0]), Math.round(f.pos[1])]], ['size', [Math.round(f.size[0]), Math.round(f.size[1])]], ['dir', Math.round(f.dir)]]))
    else if (at) {
      if (has(system, 'fieldWorkerShare')) out.overrides.fieldWorkerShare = 0
      if (has(system, 'spawnFieldObjects')) out.overrides.spawnFieldObjects = false
    }
  }
  if (system === 'civilianActivity' && ctx.nearWater) {
    // RW_2 finds its fishermen's spots on the shore within 500 m (RW_fnc_caShore), by the same test the Map Index's
    // water uses (wet and at least 0.3 m below sea level). A village with no waterway of the index that near sends
    // nobody fishing and puts out no boats: RW_2 would warn that it "has no fishing spots" (Oscar Eight, 17 December 2026).
    const at = gridPoint(ctx.grid)
    if (at && !ctx.nearWater(at, SHORE_REACH)) {
      if (has(system, 'fishermanShare')) out.overrides.fishermanShare = 0
      if (has(system, 'spawnFishingObjects')) out.overrides.spawnFishingObjects = false
    }
  }
  return out
}

// How far from a Civilian Activity village RW_2 looks for shore (RW_fnc_caCreate: `[_pos, 500, ...] call RW_fnc_caShore`).
const SHORE_REACH = 500

// How far from a Civilian Activity village RW_2 looks for farmland (RW_fnc_caCreate: `[_pos, 1000] call RW_fnc_caFields`).
const FARMLAND_REACH = 1000

const gridPoint = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

// --- Logistics Route stages ---------------------------------------------------------------------------------------

interface Stage {
  type: string
  from?: string
  to?: string
  grid?: string
}

// What is wrong with a stage list, by the rules RW_2 checks (RW_fnc_lrStages); undefined when it will run.
export function stagesProblem(stages: Stage[]): string | undefined {
  if (stages.length === 0) return 'it has no stages'
  const bad = stages.findIndex((s) => !(STAGE_TYPES as readonly string[]).includes(s.type))
  if (bad !== -1) return `stage ${bad + 1} is not a boat, truck, carry, stash or drop`
  const isLeg = (s: Stage | undefined) => s !== undefined && LEGS.includes(s.type)
  const first = stages[0]!
  const last = stages[stages.length - 1]!
  if (!(first.type === 'boat' || first.type === 'truck') || first.from !== 'edge') return 'it must start with a boat or truck leg from the map edge'
  if (!(last.type === 'boat' || last.type === 'truck') || last.to !== 'edge') return 'it must end with a boat or truck leg to the map edge'
  if (!stages.some((s) => s.type === 'drop')) return 'it needs at least one drop'
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i]!
    const before = stages[i - 1]
    const after = stages[i + 1]
    if (!isLeg(s)) {
      if (!s.grid) return `stage ${i + 1} (${s.type}) has no grid`
      if (after && !isLeg(after)) return `stages ${i + 1} and ${i + 2} are two stops in a row`
      continue
    }
    if (isLeg(before) && !before!.to && !s.from) return `legs ${i} and ${i + 1} do not say where they hand over`
    if (s.type === 'boat') {
      if (!(i === 0 ? s.from === 'edge' : before!.type === 'stash')) return `the boat leg at stage ${i + 1} must start at the map edge or a stash`
      if (!(after === undefined ? s.to === 'edge' : after.type === 'stash')) return `the boat leg at stage ${i + 1} must end at the map edge or a stash`
    }
  }
  return undefined
}

function buildStages(drafted: DraftedStage[], ctx: AnswerContext): { stages: SqfValue[]; problems: string[] } | string {
  const problems: string[] = []
  const plain: Stage[] = []
  const stages: SqfValue[] = drafted.map((d, i) => {
    const type = String(d.type)
    const pairs: [string, SqfValue][] = [['type', type]]
    const stage: Stage = { type }
    if (LEGS.includes(type)) {
      const from = placeOf(d.from)
      const to = placeOf(d.to)
      // A leg that follows a stash or drop starts at that stop, and one followed by a stash or drop ends there; RW_2
      // ignores its `from` or `to` there and warns (fn_lrStages), so none is sent.
      const prev = drafted[i - 1]
      const startsAtStop = prev !== undefined && !LEGS.includes(String(prev.type))
      if (from && !startsAtStop) pairs.push(['from', (stage.from = from)])
      const next = drafted[i + 1]
      const endsAtStop = next !== undefined && !LEGS.includes(String(next.type))
      if (to && !endsAtStop) pairs.push(['to', (stage.to = to)])
      const way = gridList(d.waypoints)
      if (way.length > 0) pairs.push(['waypointGrids', way])
    } else {
      const grid = normalizeGrid(d.grid ?? '')
      if (grid) pairs.push(['grid', (stage.grid = grid)])
      if (type === 'stash' && d.composition) {
        const c = ctx.composition(d.composition)
        if (c && c.fits.includes('logisticsRoute')) pairs.push(['composition', c.objects as unknown as SqfValue])
        else problems.push(`stash ${i + 1}: the composition '${d.composition}' is not a stash in the library, so it has none`)
      }
      if (type === 'drop' && typeof d.waitSeconds === 'number' && d.waitSeconds > 0) pairs.push(['waitTime', Math.round(d.waitSeconds)])
    }
    plain.push(stage)
    return pairs
  })
  const problem = stagesProblem(plain)
  return problem ? `its supply line will not run: ${problem}` : { stages, problems }
}

// A stage list as the instruction carries it (SQF text), back into stages to check. Undefined when it cannot be read.
function stagesFromText(text: string): Stage[] | undefined {
  try {
    const list = parseSqf(text)
    if (!Array.isArray(list)) return undefined
    return list.map((entry) => {
      const pairs = toPairs(entry)
      const text = (k: string) => {
        const v = pairs?.get(k)
        return typeof v === 'string' && v.trim() !== '' ? (v.trim().toLowerCase() === 'edge' ? 'edge' : v.trim()) : undefined
      }
      return { type: text('type') ?? '', from: text('from'), to: text('to'), grid: text('grid') }
    })
  } catch {
    return undefined
  }
}

// What would make RW_2 skip an instruction, judged from its fields, for one built by hand as much as by the AI.
export function fieldProblems(i: { type: string; extra: Record<string, string> }): string[] {
  const filled = (k: string) => (i.extra[k] ?? '').trim() !== '' && (i.extra[k] ?? '').replace(/[\s[\]]/g, '') !== ''
  const problems: string[] = []
  if (i.type === 'logisticsRoute') {
    const stages = filled('stages') ? stagesFromText(i.extra.stages!) : []
    const problem = stages ? stagesProblem(stages) : 'its stages cannot be read'
    if (problem) problems.push(`the supply line will not run: ${problem}`)
  }
  if (i.type === 'pow' && !filled('prisoners')) problems.push('a POW camp needs at least one prisoner')
  if (i.type === 'waterwayAmbience' && !filled('waypointGrids')) problems.push('civilian boats need waypoints to follow')
  return problems
}

// --- Kit Carson -------------------------------------------------------------------------------------------------

const slug = (s: string) => s.replace(/[^A-Za-z0-9]/g, '').slice(0, 24)

// The informant's conversation and the payments it names, once every instruction of the mission is known, so a
// tip can name the instruction it is about by its id and grid.
export function conversationOf(informant: DraftedInformant, instructions: { id: string; label: string; grid: string }[]): { conversation: string; items: string; problems: string[] } {
  const problems: string[] = []
  const seen = new Set<string>()
  const used = new Map<string, string>()
  const lines = informant.lines.flatMap((line, n) => {
    if (!line.ask?.trim() || !line.reply?.trim()) return []
    let id = slug(line.id) || `line${n + 1}`
    while (seen.has(id)) id = `${id}${n + 1}`
    const requires = (line.requires ?? []).map(slug).filter((r) => seen.has(r))
    seen.add(id)
    const pairs: [string, SqfValue][] = [['id', id], ['text', line.ask.trim()], ['reply', line.reply.trim()]]
    if (requires.length > 0) pairs.push(['requires', requires])
    const payment = PAYMENTS.find(([c]) => c === line.payment)
    if (payment) {
      pairs.push(['item', payment[0]])
      used.set(payment[0], payment[1])
    } else if (line.payment) problems.push(`the payment '${line.payment}' is not one he takes, so that line is free`)
    if (line.tipAbout?.trim()) {
      const about = instructions.find((i) => i.label.trim().toLowerCase() === line.tipAbout!.trim().toLowerCase())
      const grid = about ? normalizeGrid(about.grid) : undefined
      if (about && grid) pairs.push(['tip', [['about', about.id], ['grid', grid]]])
      else problems.push(`his tip about '${line.tipAbout}' names nothing in the mission, so it points nowhere`)
    }
    return [pairs]
  })
  return { conversation: writeSqf(lines), items: writeSqf([...used].map(([c, noun]) => [c, noun])), problems }
}

// What an instruction already holds beyond its grid, for the planner revising a draft or adding a day, so it can
// keep a route, a supply line, prisoners or an informant it is not asked to change. Compositions and fields the app
// fills itself are left out.
const SHOWN_FIELDS = ['sites', 'waypointGrids', 'poiGrid', 'haltWaypoints', 'stages', 'prisoners', 'conversation']
const SHOWN_SETTINGS = ['startGrid', 'endGrid', 'routeMode', 'mode']
export function answersView(i: { type: string; overrides: Record<string, SettingValue>; extra: Record<string, string> }): Record<string, unknown> {
  const view: Record<string, unknown> = {}
  for (const key of SHOWN_SETTINGS) if (i.overrides[key] !== undefined) view[key] = i.overrides[key]
  for (const key of SHOWN_FIELDS) {
    const text = i.extra[key]?.trim()
    if (!text) continue
    try {
      view[key] = parseSqf(text)
    } catch {
      view[key] = text
    }
  }
  return Object.keys(view).length > 0 ? { holds: view } : {}
}
