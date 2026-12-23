import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedBundledMaps } from '../src/main/bundledMaps'
import { mapToolsFor } from '../src/main/mapTools'
import { MapStore } from '../src/main/storage/mapStore'
import { cleanMapNotes, MAX_MAP_NOTES } from '../src/shared/mapLibrary'
import { MAPS } from '../src/shared/maps'
import { readMapIndex } from '../src/shared/rw2/mapIndex'

// A small Map Index in the shape RW_fnc_miBundle writes: a header, then one export per section.
const roads = `[["header",[["type","roadNetwork"],["map","Test_Map"],["worldSize",2000],["types",["TRAIL","ROAD"]],["formatVersion",1]]],
  ["nodes",[[["id",0],["pos",[100,100]],["grid","00100010"],["kind","junction"],["lines",[0,1]]],
            [["id",1],["pos",[900,100]],["grid","00900010"],["kind","deadEnd"],["lines",[0]]]]],
  ["lines",[[["id",0],["type","TRAIL"],["pedestrian",true],["width",2],["length",800],["bridge",false],["startNode",0],["endNode",1],["points",[[100,100],[500,140],[900,100]]]],
            [["id",1],["type","ROAD"],["pedestrian",false],["width",6],["length",1500],["bridge",false],["startNode",0],["endNode",0],["points",[[100,100],[100,1600]]]]]]]`
const flat = `[["header",[["type","flatAreas"],["map","Test_Map"],["worldSize",2000],["radii",[15,25,40]],["formatVersion",2]]],
  ["sites",[[["pos",[250,250]],["grid","00250025"],["fits",[[15,0.1,1]]]],
            [["pos",[1250,1750]],["grid","01250175"],["fits",[[15,0.1,1],[25,0.2,2]]]]]]]`
const bundle = (sections: [string, string][], listed = sections.map(([name]) => name)) =>
  `[["header",[["type","mapIndex"],["map","Test_Map"],["worldSize",2000],["formatVersion",1],["sections",${JSON.stringify(listed)}]]],` +
  sections.map(([name, text]) => `["${name}",${text}]`).join(',') +
  ']'

const errorsOf = (text: string) => readMapIndex(text).issues.filter((i) => i.level === 'error').map((i) => i.message)

describe('readMapIndex', () => {
  it('reads a bundle with its sections, lists and entries', () => {
    const { doc, issues } = readMapIndex(bundle([['roads', roads], ['flatAreas', flat]]))
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
    expect(doc).toMatchObject({ map: 'Test_Map', worldSize: 2000, complete: true })
    expect(doc!.sections.map((s) => [s.name, s.formatVersion])).toEqual([['roads', 1], ['flatAreas', 2]])
    const [nodes, lines] = doc!.sections[0]!.lists
    expect(nodes).toMatchObject({ name: 'nodes', features: [{ id: '0', kind: 'junction', grid: '00100010', box: [100, 100, 100, 100] }, { id: '1' }] })
    // A line's box covers all its points, and the whole entry is kept.
    expect(lines!.features[0]).toMatchObject({ id: '0', kind: 'TRAIL', box: [100, 100, 900, 140], data: { length: 800, pedestrian: true } })
    expect(doc!.sections[0]!.header.types).toEqual(['TRAIL', 'ROAD'])
  })

  it('warns about known sections the file does not have', () => {
    const { issues } = readMapIndex(bundle([['roads', roads]]))
    const warnings = issues.filter((i) => i.level === 'warning').map((i) => i.message)
    expect(warnings).toHaveLength(4)
    expect(warnings.join(' ')).toMatch(/no water section/)
  })

  it('reads one section exported on its own', () => {
    const { doc, issues } = readMapIndex(flat)
    expect(issues).toEqual([])
    expect(doc).toMatchObject({ map: 'Test_Map', complete: false })
    expect(doc!.sections.map((s) => s.name)).toEqual(['flatAreas'])
    expect(doc!.sections[0]!.lists[0]!.features).toHaveLength(2)
  })

  it('keeps a section it does not know and one newer than it knows, with a warning', () => {
    const newer = flat.replace('["formatVersion",2]', '["formatVersion",4]')
    const hills = '[["header",[["type","hills"],["map","Test_Map"],["formatVersion",1]]],["peaks",[[["pos",[5,5]],["height",120]]]]]'
    const { doc, issues } = readMapIndex(bundle([['flatAreas', newer], ['hills', hills]]))
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
    expect(doc!.sections.map((s) => s.name)).toEqual(['flatAreas', 'hills'])
    expect(issues.map((i) => i.message).join(' ')).toMatch(/format version 4.*new to this app/s)
  })

  it('skips unreadable entries and says how many', () => {
    const broken = flat.replace('[["pos",[250,250]],["grid","00250025"],["fits",[[15,0.1,1]]]]', '"oops"')
    const { doc, issues } = readMapIndex(broken)
    expect(doc!.sections[0]!.lists[0]!.features).toHaveLength(1)
    expect(issues).toEqual([{ level: 'warning', message: '1 of 2 entries in flatAreas.sites could not be read and were skipped.' }])
  })

  it('skips only the entry RW_2 wrote a <null> into, with a warning (2026-11-26: Co Chien and Thanh Thoi)', () => {
    const broken = roads.replace('["startNode",0],["endNode",1]', '["startNode",0],["endNode",<null>]')
    const { doc, issues } = readMapIndex(broken)
    expect(issues).toEqual([{ level: 'warning', message: '1 of 2 entries in roads.lines had an empty value (RW_2 wrote <null>) and were skipped.' }])
    expect(doc!.sections[0]!.lists[1]!.features.map((f) => f.id)).toEqual(['1'])
    expect(doc!.sections[0]!.lists[0]!.features).toHaveLength(2)
  })

  it('refuses text that is not a map export', () => {
    expect(errorsOf('[["header",')).toHaveLength(1)
    expect(errorsOf('[1,2,3]')).toEqual(['This is not an RW_2 map export: it has no header section.'])
    expect(errorsOf('[["header",[["type","import"],["map","Test_Map"],["worldSize",2000]]]]')[0]).toMatch(/not a map export/)
    expect(errorsOf('[["header",[["type","mapIndex"],["map","bad name!"],["worldSize",2000]]]]')).toEqual(['The header has no valid map name.'])
    expect(errorsOf('[["header",[["type","mapIndex"],["map","Test_Map"],["worldSize",0]]]]')).toEqual(['The header has no valid world size.'])
  })

  it('refuses a bundle with a missing or foreign section', () => {
    expect(errorsOf(bundle([['roads', roads]], ['roads', 'water']))).toEqual(['The header lists a water section, but the file does not contain it.'])
    expect(errorsOf(bundle([['roads', roads.replace('"Test_Map"', '"Other_Map"')]]))).toEqual([
      'The roads section is for the map Other_Map, but the file is for Test_Map.',
      'The file contains no readable sections.'
    ])
  })
})

describe('MapStore', () => {
  let dir: string
  let store: MapStore
  const read = (text: string) => readMapIndex(text).doc!
  const source = (text: string) => ({ fileName: 'test_map_index.txt', text })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-maps-'))
    store = new MapStore(dir)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('starts empty', () => {
    expect(store.list()).toEqual([])
    expect(store.get('Test_Map')).toBeUndefined()
    expect(store.featuresIn('Test_Map', 'roads', 'lines', [0, 0, 2000, 2000])).toEqual([])
  })

  it('stores a bundle and counts each list by kind', () => {
    const text = bundle([['roads', roads], ['flatAreas', flat]])
    const map = store.importIndex(read(text), source(text), new Date('2026-11-19T10:00:00Z'))
    expect(map).toMatchObject({ worldName: 'Test_Map', worldSize: 2000, notes: '', updatedAt: '2026-11-19T10:00:00.000Z' })
    expect(map.sections).toEqual([
      {
        name: 'roads',
        formatVersion: 1,
        importedAt: '2026-11-19T10:00:00.000Z',
        sourceFile: 'test_map_index.txt',
        lists: [
          { name: 'nodes', count: 2, kinds: { junction: 1, deadEnd: 1 } },
          { name: 'lines', count: 2, kinds: { TRAIL: 1, ROAD: 1 } }
        ]
      },
      { name: 'flatAreas', formatVersion: 2, importedAt: '2026-11-19T10:00:00.000Z', sourceFile: 'test_map_index.txt', lists: [{ name: 'sites', count: 2, kinds: {} }] }
    ])
    expect(store.list()).toEqual([map])
    // World names ignore case, as Arma's do.
    expect(store.get('test_map')).toEqual(map)
  })

  it('finds the entries that touch a box', () => {
    const text = bundle([['roads', roads], ['flatAreas', flat]])
    store.importIndex(read(text), source(text))
    expect(store.featuresIn('Test_Map', 'flatAreas', 'sites', [0, 0, 1000, 1000]).map((f) => f.grid)).toEqual(['00250025'])
    // The road runs north out of the box; the trail only crosses its southern edge.
    expect(store.featuresIn('Test_Map', 'roads', 'lines', [0, 1000, 500, 2000]).map((f) => f.kind)).toEqual(['ROAD'])
    const trail = store.featuresIn('Test_Map', 'roads', 'lines', [400, 0, 600, 200])[0]!
    expect(trail).toMatchObject({ id: '0', kind: 'TRAIL', box: [100, 100, 900, 140] })
    expect(trail.data.points).toEqual([[100, 100], [500, 140], [900, 100]])
  })

  it('replaces everything on a new bundle but keeps the notes', () => {
    const first = bundle([['roads', roads], ['flatAreas', flat]])
    store.importIndex(read(first), source(first))
    store.setNotes('Test_Map', 'Delta terrain, few roads.')
    const second = bundle([['flatAreas', flat]])
    const map = store.importIndex(read(second), source(second))
    expect(map.sections.map((s) => s.name)).toEqual(['flatAreas'])
    expect(map.notes).toBe('Delta terrain, few roads.')
    expect(store.featuresIn('Test_Map', 'roads', 'lines', [0, 0, 2000, 2000])).toEqual([])
  })

  it('replaces only its own section when one section is imported', () => {
    const first = bundle([['roads', roads], ['flatAreas', flat]])
    store.importIndex(read(first), source(first))
    const oneSite = flat.replace(',\n            [["pos",[1250,1750]],["grid","01250175"],["fits",[[15,0.1,1],[25,0.2,2]]]]', '')
    const map = store.importIndex(read(oneSite), source(oneSite))
    expect(map.sections.map((s) => [s.name, s.lists.map((l) => l.count)])).toEqual([
      ['roads', [2, 2]],
      ['flatAreas', [1]]
    ])
  })

  it('refuses a single section for a different-sized map', () => {
    const first = bundle([['roads', roads]])
    store.importIndex(read(first), source(first))
    const other = flat.replace('["worldSize",2000]', '["worldSize",4096]')
    expect(() => store.importIndex(read(other), source(other))).toThrow(/4096 m across/)
  })

  it('saves notes only for a map that exists', () => {
    expect(store.setNotes('Test_Map', 'x')).toBeUndefined()
    expect(cleanMapNotes('  hello  ')).toBe('hello')
    expect(cleanMapNotes('x'.repeat(MAX_MAP_NOTES + 1))).toBeUndefined()
    expect(cleanMapNotes(42)).toBeUndefined()
  })

  it('skips files that are not map databases', () => {
    writeFileSync(join(dir, 'notes.txt'), 'x')
    writeFileSync(join(dir, 'broken.sqlite'), 'not a database')
    expect(store.list()).toEqual([])
  })
})

// The mod's own example, read-only. Point RW2_PATH elsewhere if the mod isn't next to this project.
const rw2 = process.env.RW2_PATH ?? fileURLToPath(new URL('../../RW_2/', import.meta.url))
const example = join(rw2, 'examples', 'tiengiang_map_index', 'TienGiang_map_index.txt')

describe.skipIf(!existsSync(example))('RW_2 example map index', () => {
  it('reads every section of the Tien Giang index without problems and stores it', async () => {
    const text = readFileSync(example, 'utf8')
    const { doc, issues } = readMapIndex(text)
    expect(issues).toEqual([])
    expect(doc).toMatchObject({ map: 'rtbf_tien_giang', worldSize: 10240, complete: true })
    expect(doc!.sections.map((s) => s.name)).toEqual(['roads', 'water', 'buildings', 'fields', 'flatAreas'])

    const dir = mkdtempSync(join(tmpdir(), 'rwbm-maps-'))
    try {
      const store = new MapStore(dir)
      const map = store.importIndex(doc!, { fileName: 'TienGiang_map_index.txt', text })
      const stored = Object.fromEntries(map.sections.flatMap((s) => s.lists.map((l) => [`${s.name}.${l.name}`, l.count])))
      const read = Object.fromEntries(doc!.sections.flatMap((s) => s.lists.map((l) => [`${s.name}.${l.name}`, l.features.length])))
      expect(stored).toEqual(read)
      expect(stored['buildings.villages']).toBeGreaterThan(0)
      // Everything with a position can be found again by searching the whole terrain.
      const all = store.featuresIn('rtbf_tien_giang', 'flatAreas', 'sites', [0, 0, 10240, 10240])
      expect(all).toHaveLength(read['flatAreas.sites']!)
    } finally {
      // The store lets go of its file once the work it was opened for has ended.
      await Promise.resolve()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('bundled maps', () => {
  let dir: string
  let bundled: string
  let store: MapStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-maps-'))
    bundled = mkdtempSync(join(tmpdir(), 'rwbm-bundled-'))
    store = new MapStore(dir)
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(bundled, { recursive: true, force: true })
  })

  it('loads a bundled map once, and again only when its file changes', async () => {
    writeFileSync(join(bundled, 'Test_Map.txt'), bundle([['roads', roads]]))
    writeFileSync(join(bundled, 'Other_Map.txt'), bundle([['roads', roads]]))
    writeFileSync(join(bundled, 'readme.md'), 'x')
    expect(await seedBundledMaps(store, bundled)).toEqual(['Test_Map'])
    store.setNotes('Test_Map', 'mine')
    expect(await seedBundledMaps(store, bundled)).toEqual([])

    writeFileSync(join(bundled, 'Test_Map.txt'), bundle([['roads', roads], ['flatAreas', flat]]))
    expect(await seedBundledMaps(store, bundled)).toEqual(['Test_Map'])
    expect(store.get('Test_Map')).toMatchObject({ notes: 'mine', sections: [{ name: 'roads' }, { name: 'flatAreas' }] })
  })

  it('does not read an unchanged file again at the next start', async () => {
    const file = join(bundled, 'Test_Map.txt')
    const text = bundle([['roads', roads]])
    const first = new Date('2026-11-24T12:00:00Z')
    writeFileSync(file, text)
    utimesSync(file, first, first)
    await seedBundledMaps(store, bundled)
    // Other words of the same size and time: only reading the file would tell.
    writeFileSync(file, text.replace('TRAIL', 'TRACK'))
    utimesSync(file, first, first)
    expect(await seedBundledMaps(store, bundled)).toEqual([])
    // The same words with a new time: read once, found the same, and known from then on.
    writeFileSync(file, text)
    utimesSync(file, first, new Date(first.getTime() + 5000))
    expect(await seedBundledMaps(store, bundled)).toEqual([])
    expect(store.indexSource('Test_Map')!.stamp).toBe(`${statSync(file).size}@${statSync(file).mtimeMs}`)
  })

  it('keeps one set of terrains for the whole app', () => {
    expect(mapToolsFor(store)).toBe(mapToolsFor(store))
    expect(mapToolsFor(new MapStore(dir))).not.toBe(mapToolsFor(store))
  })

  it("leaves alone a map the user imported from their own file", async () => {
    const mine = bundle([['roads', roads], ['flatAreas', flat]])
    store.importIndex(readMapIndex(mine).doc!, { fileName: 'my_export.txt', text: mine })
    writeFileSync(join(bundled, 'Test_Map.txt'), bundle([['roads', roads]]))
    expect(await seedBundledMaps(store, bundled)).toEqual([])
    expect(store.get('Test_Map')!.sections).toHaveLength(2)
  })

  it('does nothing when there is no bundled folder', async () => {
    expect(await seedBundledMaps(store, join(bundled, 'missing'))).toEqual([])
  })

  it('every file shipped in resources/maps loads and is a map in the catalogue', async () => {
    const shipped = fileURLToPath(new URL('../resources/maps/', import.meta.url))
    const loaded = await seedBundledMaps(store, shipped)
    // A map listed before RW_2 has scanned it ships without its index until the scan comes in (maps.json awaitingIndex).
    expect([...loaded].sort()).toEqual(MAPS.filter((m) => !m.awaitingIndex).map((m) => m.worldName).sort())
    for (const worldName of loaded) expect(MAPS.map((m) => m.worldName)).toContain(worldName)
  })
})
