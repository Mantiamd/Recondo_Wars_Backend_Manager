import type { RwbmApi } from './api'
import { isCampaignId } from './campaign'
import {
  cleanNewNote,
  cleanNoteChange,
  cleanReply,
  cleanString,
  cleanStrokes,
  LIMITS,
  STANDING_SHEET,
  tocNotes,
  tocSheets,
  type MapLink,
  type MapReply,
  type MapString,
  type StoredMapString,
  type StoredStroke,
  type PinnedNote,
  type PinnedNoteChange,
  type Stroke,
  type TocMapInfo,
  type TocMapResult,
  type TocMapView,
  type TocSources,
  type TocStringResult,
  type TocStrokeResult
} from './tocMap'

// The Tactical Operations Map's part of the API, written once over a storage interface so the Electron main
// process (SQLite) and the browser preview (memory) behave the same. Every input is checked here; storage only
// reads and writes.

export interface TocMapRepo {
  // Everything the notes are built from, or undefined when there is no such campaign. `pins` need not be filled:
  // the service reads them through pins().
  sources(campaignId: string): Omit<TocSources, 'pins'> | undefined
  // The campaign's maps with their sizes.
  maps(campaignId: string): TocMapInfo[]
  // Whether the campaign is open in Dev mode, where the game master pins notes and may change anyone's.
  isGm(campaignId: string): boolean
  pins(campaignId: string): PinnedNote[]
  addPin(campaignId: string, pin: Omit<PinnedNote, 'id'>): number | void
  updatePin(campaignId: string, id: number, change: PinnedNoteChange, updatedAt: string): void
  removePin(campaignId: string, id: number): void
  strokes(campaignId: string): Stroke[]
  addStrokes(campaignId: string, strokes: StoredStroke[], createdAt: string): number[] | void
  removeStrokes(campaignId: string, ids: number[]): void
  wipe(campaignId: string, map: string, sheet: string): void
  strings(campaignId: string): MapString[]
  addString(campaignId: string, string: StoredMapString, createdAt: string): number | void
  removeString(campaignId: string, id: number): void
  setDetail(campaignId: string, what: 'line' | 'string', id: number, detail: string): void
  replies(campaignId: string): MapReply[]
  addReply(campaignId: string, reply: Omit<MapReply, 'id' | 'live'>): number | void
  removeReply(campaignId: string, id: number): void
  links(campaignId: string): MapLink[]
  addLink(campaignId: string, link: Omit<MapLink, 'id' | 'live'>): number | void
  removeLink(campaignId: string, id: number): void
  archivedDays(campaignId: string): number[]
  setArchivedDays(campaignId: string, days: number[]): void
  // The campaign's first day, kept once worked out (`clock` is the campaign's clock).
  dayOne(campaignId: string, clock: string): string
}

export type TocMapApi = Pick<RwbmApi, 'tocMap' | 'pinMapNote' | 'changeMapNote' | 'removeMapNote' | 'drawOnMap' | 'eraseFromMap' | 'wipeMapSheet' | 'stringOnMap' | 'pullMapString' | 'replyOnMap' | 'archiveMapDays'>

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })
const NOT_FOUND = 'That campaign was not found.'

export function tocMapApi(repo: TocMapRepo): TocMapApi {
  const viewOf = (id: string): TocMapView | undefined => {
    const sources = repo.sources(id)
    if (!sources) return undefined
    const { notes, unplaced } = tocNotes({ ...sources, pins: repo.pins(id) })
    return {
      maps: repo.maps(id),
      notes,
      strokes: repo.strokes(id),
      strings: repo.strings(id),
      ...tocSheets(sources),
      unplaced,
      replies: repo.replies(id),
      links: repo.links(id),
      dayOne: repo.dayOne(id, sources.campaign.gameTime),
      archivedDays: repo.archivedDays(id)
    }
  }
  // Runs a step on an existing campaign and answers with the map as it then stands; storage errors become a message.
  const withView = async (id: unknown, step: (id: string) => string | void): Promise<TocMapResult> => {
    if (!isCampaignId(id)) return fail(NOT_FOUND)
    try {
      if (!repo.sources(id)) return fail(NOT_FOUND)
      const problem = step(id)
      return problem ? fail(problem) : { ok: true, ...viewOf(id)! }
    } catch (e) {
      return fail(`Could not read or save the map: ${(e as Error).message}`)
    }
  }
  const withStrokes = async (id: unknown, step: (id: string) => string | void): Promise<TocStrokeResult> => {
    if (!isCampaignId(id)) return fail(NOT_FOUND)
    try {
      const sources = repo.sources(id)
      if (!sources) return fail(NOT_FOUND)
      const problem = step(id)
      return problem ? fail(problem) : { ok: true, strokes: repo.strokes(id) }
    } catch (e) {
      return fail(`Could not read or save the map: ${(e as Error).message}`)
    }
  }
  const withStrings = async (id: unknown, step: (id: string) => string | void): Promise<TocStringResult> => {
    if (!isCampaignId(id)) return fail(NOT_FOUND)
    try {
      if (!repo.sources(id)) return fail(NOT_FOUND)
      const problem = step(id)
      return problem ? fail(problem) : { ok: true, strings: repo.strings(id) }
    } catch (e) {
      return fail(`Could not read or save the map: ${(e as Error).message}`)
    }
  }
  // A player may change or take down a player's note; the game master's notes are the game master's.
  // A line or string drawn in the app: the game master's (Dev mode) is the TOC's, and signed so when no name is.
  const signed = <T extends { author: string }>(id: string, mark: T): T & { by: 'player' | 'gm' } => {
    const gm = repo.isGm(id)
    return { ...mark, author: mark.author === '' && gm ? 'The TOC' : mark.author, by: gm ? 'gm' : 'player' }
  }
  const mine = (id: string, noteId: unknown): PinnedNote | string => {
    const note = repo.pins(id).find((p) => p.id === noteId)
    if (!note) return 'That note is no longer on the map.'
    if (note.by === 'gm' && !repo.isGm(id)) return 'That note is from the TOC. Only the game master can change it.'
    return note
  }

  return {
    tocMap: async (id) => {
      if (!isCampaignId(id)) return undefined
      try {
        return viewOf(id)
      } catch {
        return undefined
      }
    },

    pinMapNote: (id, note) =>
      withView(id, (campaignId) => {
        const checked = cleanNewNote(note, repo.maps(campaignId))
        if ('problem' in checked) return checked.problem
        if (repo.pins(campaignId).length >= LIMITS.notes) return 'The map is full of notes. Take some down first.'
        const { asGm, ...pin } = checked.value
        const stamp = new Date().toISOString()
        repo.addPin(campaignId, { ...pin, by: asGm && repo.isGm(campaignId) ? 'gm' : 'player', gameTime: repo.sources(campaignId)!.campaign.gameTime, createdAt: stamp, updatedAt: stamp })
      }),

    changeMapNote: (id, noteId, change) =>
      withView(id, (campaignId) => {
        const note = mine(campaignId, noteId)
        if (typeof note === 'string') return note
        const checked = cleanNoteChange(change, note, repo.maps(campaignId))
        if ('problem' in checked) return checked.problem
        repo.updatePin(campaignId, note.id, checked.value, new Date().toISOString())
      }),

    removeMapNote: (id, noteId) =>
      withView(id, (campaignId) => {
        const note = mine(campaignId, noteId)
        if (typeof note === 'string') return note
        repo.removePin(campaignId, note.id)
      }),

    drawOnMap: (id, strokes) =>
      withStrokes(id, (campaignId) => {
        const checked = cleanStrokes(strokes, repo.maps(campaignId), tocSheets(repo.sources(campaignId)!).sheets)
        if ('problem' in checked) return checked.problem
        if (repo.strokes(campaignId).length + checked.value.length > LIMITS.strokes) return 'The acetate is full. Wipe an overlay or rub some lines out first.'
        const gameTime = repo.sources(campaignId)!.campaign.gameTime
        repo.addStrokes(campaignId, checked.value.map((s) => ({ ...signed(campaignId, s), gameTime })), new Date().toISOString())
      }),

    eraseFromMap: (id, strokeIds) =>
      withStrokes(id, (campaignId) => {
        if (!Array.isArray(strokeIds) || !strokeIds.every((n) => Number.isInteger(n))) return 'Nothing to rub out.'
        repo.removeStrokes(campaignId, strokeIds)
      }),

    wipeMapSheet: (id, map, sheet) =>
      withStrokes(id, (campaignId) => {
        if (typeof map !== 'string' || typeof sheet !== 'string') return 'Nothing to wipe.'
        // A wipe takes any sheet by name, so the lines of a mission whose sheet is gone can still be cleared.
        repo.wipe(campaignId, map, sheet === '' ? STANDING_SHEET : sheet)
      }),

    stringOnMap: (id, string) =>
      withStrings(id, (campaignId) => {
        const checked = cleanString(string, repo.maps(campaignId))
        if ('problem' in checked) return checked.problem
        if (repo.strings(campaignId).length >= LIMITS.strings) return 'The map is full of string. Pull some out first.'
        repo.addString(campaignId, { ...signed(campaignId, checked.value), gameTime: repo.sources(campaignId)!.campaign.gameTime }, new Date().toISOString())
      }),

    pullMapString: (id, stringId) =>
      withStrings(id, (campaignId) => {
        if (!Number.isInteger(stringId)) return 'Nothing to pull out.'
        repo.removeString(campaignId, stringId as number)
      }),

    // A reply under a mark, written in the app: the TOC's in Dev mode, signed with the name the user gives.
    replyOnMap: (id, reply) =>
      withView(id, (campaignId) => {
        const checked = cleanReply(reply)
        if ('problem' in checked) return checked.problem
        if (repo.replies(campaignId).length >= LIMITS.replies) return 'The map holds as many replies as it can. Take some marks down first.'
        const gm = repo.isGm(campaignId)
        repo.addReply(campaignId, { ...checked.value, author: checked.value.author || (gm ? 'The TOC' : ''), by: gm ? 'gm' : 'player', gameTime: repo.sources(campaignId)!.campaign.gameTime, createdAt: new Date().toISOString() })
      }),

    // The campaign days the game master archived (Dev mode only): their marks are shown only when asked for.
    archiveMapDays: (id, days) =>
      withView(id, (campaignId) => {
        if (!repo.isGm(campaignId)) return 'Only the game master archives a day.'
        if (!Array.isArray(days) || !days.every((d) => Number.isInteger(d) && d > 0 && d < 100_000)) return 'Those are not campaign days.'
        repo.setArchivedDays(campaignId, [...new Set(days as number[])].sort((a, b) => a - b))
      })
  }
}
