import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import {
  cleanMapNotes,
  cleanPlace,
  isPosition,
  isRouteMode,
  type MapImportResult,
  type MapLayers,
  type MapProbe,
  type MapResult,
  type RouteResult
} from '../shared/mapLibrary'
import { isWorldName } from '../shared/maps'
import { error, hasErrors } from '../shared/rw2/issues'
import { readMapIndex } from '../shared/rw2/mapIndex'
import { MapTools } from './mapTools'
import type { MapStore } from './storage/mapStore'

// A Map Index for a large terrain runs to tens of MB; anything far beyond that is not one.
const MAX_BYTES = 256 * 1024 * 1024

// Reads an RW_2 map export and stores it. Only reads the file chosen.
export async function importMapFile(maps: MapStore, path: string): Promise<MapImportResult> {
  const fileName = basename(path)
  try {
    if ((await stat(path)).size > MAX_BYTES) return { status: 'error', fileName, issues: [error('This file is too large to be a map export.')] }
    const text = await readFile(path, 'utf8')
    const { doc, issues } = readMapIndex(text)
    if (!doc || hasErrors(issues)) return { status: 'error', fileName, issues }
    const map = maps.importIndex(doc, { fileName, text })
    return { status: 'ok', fileName, issues, map, imported: doc.sections.map((s) => s.name) }
  } catch (e) {
    return { status: 'error', fileName, issues: [error(`Could not import the file: ${(e as Error).message}`)] }
  }
}

// Loads the maps that ship with the app (resources/maps/<worldname>.txt) into the library. A map is loaded when the
// library has nothing for it, or when what it has came from this same file and the file has since changed. A map
// the user imported from another file is left alone. Returns the world names it loaded.
export async function seedBundledMaps(maps: MapStore, dir: string): Promise<string[]> {
  const loaded: string[] = []
  let files: string[]
  try {
    files = await readdir(dir)
  } catch {
    return loaded
  }
  for (const fileName of files) {
    const worldName = fileName.replace(/\.txt$/, '')
    if (!fileName.endsWith('.txt') || !isWorldName(worldName)) continue
    try {
      const text = await readFile(join(dir, fileName), 'utf8')
      if (maps.get(worldName)) {
        const stored = maps.indexSource(worldName)
        if (stored?.fileName !== fileName || stored.sha256 === createHash('sha256').update(text).digest('hex')) continue
      }
      const { doc, issues } = readMapIndex(text)
      if (!doc || !doc.complete || hasErrors(issues) || doc.map.toLowerCase() !== worldName.toLowerCase()) continue
      maps.importIndex(doc, { fileName, text })
      loaded.push(doc.map)
    } catch {
      // A bundled file that can't be read must not stop the app from starting.
    }
  }
  return loaded
}

export function registerMapIpc(maps: MapStore): void {
  const tools = new MapTools(maps)
  const sizeOf = (worldName: unknown): number | undefined => (isWorldName(worldName) ? maps.get(worldName)?.worldSize : undefined)

  ipcMain.handle('maps:list', () => maps.list())

  ipcMain.handle('maps:layers', (_event, worldName: unknown): MapLayers | undefined => (isWorldName(worldName) ? tools.layers(worldName) : undefined))

  ipcMain.handle('maps:probe', (_event, worldName: unknown, pos: unknown): MapProbe | undefined => {
    const size = sizeOf(worldName)
    return size !== undefined && isPosition(pos, size) ? tools.probe(worldName as string, pos) : undefined
  })

  ipcMain.handle('maps:route', (_event, worldName: unknown, from: unknown, to: unknown, mode: unknown): RouteResult => {
    const size = sizeOf(worldName)
    if (size === undefined || !isPosition(from, size) || !isPosition(to, size) || !isRouteMode(mode)) {
      return { ok: false, message: 'That is not a route this map can answer.' }
    }
    const route = tools.route(worldName as string, from, to, mode)
    return route ? { ok: true, route } : { ok: false, message: 'No route: one end is more than 1 km from that network, or the two ends are not connected.' }
  })

  ipcMain.handle('maps:addPlace', (_event, worldName: unknown, place: unknown): MapResult => {
    const size = sizeOf(worldName)
    const clean = size === undefined ? undefined : cleanPlace(place, size)
    if (!clean) return { ok: false, message: 'A place needs a name, a kind and a position on the map.' }
    const map = maps.addPlace(worldName as string, clean)
    return map ? { ok: true, map } : { ok: false, message: 'That map is not in the library.' }
  })

  ipcMain.handle('maps:removePlace', (_event, worldName: unknown, id: unknown): MapResult => {
    const map = isWorldName(worldName) && typeof id === 'number' ? maps.removePlace(worldName, id) : undefined
    return map ? { ok: true, map } : { ok: false, message: 'That map is not in the library.' }
  })

  ipcMain.handle('maps:import', async (event): Promise<MapImportResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const pick = await dialog.showOpenDialog(win!, {
      title: 'Import an RW_2 Map Index',
      filters: [{ name: 'RW_2 map export', extensions: ['txt'] }],
      properties: ['openFile']
    })
    if (pick.canceled || !pick.filePaths[0]) return { status: 'cancelled', issues: [] }
    return importMapFile(maps, pick.filePaths[0])
  })

  ipcMain.handle('maps:setNotes', (_event, worldName: unknown, notes: unknown): MapResult => {
    const clean = cleanMapNotes(notes)
    if (!isWorldName(worldName)) return { ok: false, message: 'That is not a map name.' }
    if (clean === undefined) return { ok: false, message: 'The notes are too long.' }
    try {
      const map = maps.setNotes(worldName, clean)
      return map ? { ok: true, map } : { ok: false, message: `No map data has been imported for ${worldName}.` }
    } catch (e) {
      return { ok: false, message: `Could not save the notes: ${(e as Error).message}` }
    }
  })
}
