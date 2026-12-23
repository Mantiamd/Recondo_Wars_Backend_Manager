import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isWorldName } from '../shared/maps'
import { hasErrors } from '../shared/rw2/issues'
import { readMapIndex } from '../shared/rw2/mapIndex'
import type { MapStore } from './storage/mapStore'

// Loads the maps that ship with the app (resources/maps/<worldname>.txt) into the library. A map is loaded when the
// library has nothing for it, or when what it has came from this same file and the file has since changed. A map
// the user imported from another file is left alone. A file of the size and time it had last time is taken as unchanged,
// so an ordinary start reads none of them. Returns the world names it loaded.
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
      const { size, mtimeMs } = await stat(join(dir, fileName))
      const stamp = `${size}@${mtimeMs}`
      const stored = maps.indexSource(worldName)
      if (stored ? stored.fileName !== fileName || stored.stamp === stamp : maps.has(worldName)) continue
      const text = await readFile(join(dir, fileName), 'utf8')
      if (stored?.sha256 === createHash('sha256').update(text).digest('hex')) {
        maps.stampIndex(worldName, stamp)
        continue
      }
      const { doc, issues } = readMapIndex(text)
      if (!doc || !doc.complete || hasErrors(issues) || doc.map.toLowerCase() !== worldName.toLowerCase()) continue
      maps.importIndex(doc, { fileName, text })
      maps.stampIndex(doc.map, stamp)
      loaded.push(doc.map)
    } catch {
      // A bundled file that can't be read must not stop the app from starting.
    }
  }
  return loaded
}
