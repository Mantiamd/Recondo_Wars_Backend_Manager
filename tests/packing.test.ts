import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaunchResult, LaunchView, MissionResult, MissionView } from '../src/shared/api'
import { MissionService } from '../src/main/missionService'
import { newestLogs, registerMissionIpc } from '../src/main/missions'
import { PackService, registerPackingIpc } from '../src/main/packing'
import { readPbo } from '../src/main/pbo'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'

// What the app asks of Electron and Windows, in the test's hands: the dialog's answer, what is shown in a folder, and a
// file operation that fails with the code given.
const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  pick: vi.fn<(window: unknown, options: unknown) => Promise<{ canceled: boolean; filePaths: string[] }>>(),
  shown: vi.fn<(path: string) => void>()
}))
const broken = vi.hoisted(() => ({ rename: '', write: '' }))
vi.mock('electron', () => ({
  app: {},
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showOpenDialog: electron.pick },
  shell: { showItemInFolder: electron.shown },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => electron.handlers.set(name, fn) }
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const refuse = (code: string, path: string, dest?: string) => Object.assign(new Error(`${code}: refused`), { code, path, ...(dest ? { dest } : {}) })
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      if (broken.rename) throw refuse(broken.rename, from, to)
      fs.renameSync(from, to)
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      // A disk that fills up has part of the file on it by then.
      if (broken.write && String(args[0]).includes('.packing-')) {
        fs.writeFileSync(args[0], 'half')
        throw refuse(broken.write, String(args[0]))
      }
      fs.writeFileSync(...args)
    }
  }
})

const ID = 'RW_PACK_0001'
const NAME = 'RW_Night.rtbf_tien_giang'
const TEXT = '[["header",[["campaignId","RW_PACK_0001"],["cycle",3],["note","Nguyễn"]]]]'

type Issued = NonNullable<ReturnType<MissionService['issuedFile']>>

let dir: string
let desktop: string
let mission: string
let settings: string
let issued: Record<string, Issued>
let service: PackService

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rwbm-pack-'))
  desktop = join(dir, 'Desktop')
  mission = join(dir, 'missions', NAME)
  settings = join(dir, 'data', 'launch.json')
  mkdirSync(desktop)
  mkdirSync(join(mission, 'scripts'), { recursive: true })
  writeFileSync(join(mission, 'mission.sqm'), 'version=54;')
  writeFileSync(join(mission, 'scripts', 'a.sqf'), Buffer.from([0, 1, 2, 255]))
  writeFileSync(join(mission, 'rw_import.txt'), TEXT)
  issued = { [ID]: { cycle: 3, issuedAt: '2027-01-01T18:00:00.000Z', folder: mission, text: TEXT } }
  service = new PackService((id) => issued[id], settings, () => desktop)
  broken.rename = ''
  broken.write = ''
  electron.pick.mockReset()
  electron.shown.mockReset()
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await Promise.resolve()
  rmSync(dir, { recursive: true, force: true })
})

const pbo = () => join(desktop, `${NAME}.pbo`)
const inPbo = (path: string) => Object.fromEntries(readPbo(readFileSync(path)).files.map((f) => [f.name, f.data]))
const packed = (result: LaunchResult): LaunchView => {
  if (!result.ok) throw new Error(result.message)
  return result.launch
}
const refused = (result: LaunchResult): string => {
  if (result.ok) throw new Error('It was not refused.')
  return result.message
}

describe('packing the mission', () => {
  it('puts the whole folder in one PBO on the Desktop, and notes it', () => {
    expect(service.view(ID)).toEqual({ way: 'pack', folder: desktop, onDesktop: true, file: `${NAME}.pbo` })
    const result = service.pack(ID, false, new Date('2027-01-01T19:00:00.000Z'))
    expect(packed(result)).toEqual({ way: 'pack', folder: desktop, onDesktop: true, file: `${NAME}.pbo`, packed: { path: pbo(), at: '2027-01-01T19:00:00.000Z' } })
    expect(result.message).toBe(`Packed ${NAME}.pbo to the Desktop.`)
    expect(inPbo(pbo())).toEqual({ 'mission.sqm': Buffer.from('version=54;'), 'rw_import.txt': Buffer.from(TEXT), 'scripts\\a.sqf': Buffer.from([0, 1, 2, 255]) })
    expect(readdirSync(desktop)).toEqual([`${NAME}.pbo`])
  })

  it('refuses when there is nothing to pack, and says why', () => {
    expect(refused(service.pack('RW_OTHER_0001'))).toBe('That campaign was not found.')
    const { text: _text, ...draft } = issued[ID]!
    issued[ID] = draft
    expect(refused(service.pack(ID))).toBe('There is no mission in play to pack.')

    issued[ID] = { cycle: 3, text: TEXT }
    expect(service.view(ID)).not.toHaveProperty('file')
    expect(service.view(ID)?.problem).toBe('Choose the mission folder first.')
    expect(refused(service.pack(ID))).toBe('Choose the mission folder first.')

    issued[ID] = { cycle: 3, text: TEXT, folder: mission, problem: 'That folder has no mission.sqm, so it is not a mission folder.' }
    expect(service.view(ID)?.problem).toBe('That folder has no mission.sqm, so it is not a mission folder.')
    expect(refused(service.pack(ID))).toBe('That folder has no mission.sqm, so it is not a mission folder.')

    const plain = join(dir, 'missions', 'MyMission')
    mkdirSync(plain)
    issued[ID] = { cycle: 3, text: TEXT, folder: plain }
    expect(service.view(ID)?.problem).toContain('MyMission.rtbf_tien_giang')
    expect(refused(service.pack(ID))).toContain('MyMission.rtbf_tien_giang')
    expect(readdirSync(plain)).toEqual([])
    expect(readdirSync(desktop)).toEqual([])
  })

  it('puts the mission in play back in the folder first, when another or none is there', () => {
    writeFileSync(join(mission, 'rw_import.txt'), 'another team')
    const result = service.pack(ID)
    expect(packed(result).packed?.path).toBe(pbo())
    expect(result.message).toContain("This mission's rw_import.txt was put in the mission folder first.")
    expect(readFileSync(join(mission, 'rw_import.txt'), 'utf8')).toBe(TEXT)
    expect(inPbo(pbo())['rw_import.txt']!.toString('utf8')).toBe(TEXT)

    rmSync(join(mission, 'rw_import.txt'))
    packed(service.pack(ID))
    expect(readFileSync(join(mission, 'rw_import.txt'), 'utf8')).toBe(TEXT)
    expect(inPbo(pbo())['rw_import.txt']!.toString('utf8')).toBe(TEXT)
  })

  it("asks before it replaces someone else's file, and never again for its own", () => {
    writeFileSync(pbo(), 'mine')
    writeFileSync(join(mission, 'rw_import.txt'), 'another team')
    const asked = service.pack(ID)
    expect(asked).toMatchObject({ ok: false, replace: true })
    expect(refused(asked)).toContain('this app did not make')
    // Nothing at all was written.
    expect(readFileSync(pbo(), 'utf8')).toBe('mine')
    expect(readFileSync(join(mission, 'rw_import.txt'), 'utf8')).toBe('another team')
    expect(service.view(ID)).not.toHaveProperty('packed')

    packed(service.pack(ID, true))
    writeFileSync(join(mission, 'mission.sqm'), 'version=55;')
    packed(service.pack(ID))
    expect(inPbo(pbo())['mission.sqm']!.toString()).toBe('version=55;')

    // Someone else's put in its place since is asked about again.
    writeFileSync(pbo(), 'exported from Eden')
    expect(service.pack(ID)).toMatchObject({ ok: false, replace: true })
    expect(readFileSync(pbo(), 'utf8')).toBe('exported from Eden')
  })

  it('knows the PBO of each team in the field', () => {
    packed(service.pack(ID))
    const first = issued[ID]!
    const other = join(dir, 'missions', 'RW_Day.rtbf_mo_cay')
    mkdirSync(other)
    writeFileSync(join(other, 'mission.sqm'), 'version=54;')
    issued[ID] = { ...first, cycle: 4, folder: other }
    packed(service.pack(ID))
    expect(service.view(ID)?.packed?.path).toBe(join(desktop, 'RW_Day.rtbf_mo_cay.pbo'))
    issued[ID] = first
    expect(service.view(ID)?.packed?.path).toBe(pbo())
  })

  it('forgets what was packed once the mission is on another day, sent again, closed, or the file is gone', () => {
    packed(service.pack(ID))
    const today = issued[ID]!
    for (const other of [{ ...today, cycle: 4 }, { ...today, issuedAt: '2027-01-02T18:00:00.000Z' }, { ...today, text: undefined }] as Issued[]) {
      issued[ID] = other
      expect(service.view(ID)).not.toHaveProperty('packed')
    }
    issued[ID] = today
    expect(service.view(ID)?.packed?.path).toBe(pbo())
    rmSync(pbo())
    expect(service.view(ID)).not.toHaveProperty('packed')
  })

  it('forgets a PBO another campaign has packed over', () => {
    packed(service.pack(ID))
    issued.RW_PACK_0002 = { ...issued[ID]!, text: 'the other campaign' }
    packed(service.pack('RW_PACK_0002'))
    expect(service.view(ID)).not.toHaveProperty('packed')
    expect(service.view('RW_PACK_0002')?.packed?.path).toBe(pbo())
  })

  it('leaves the PBO there as it was, and nothing half-written, when a file is in use or the disk is full', () => {
    packed(service.pack(ID))
    const before = readFileSync(pbo())
    writeFileSync(join(mission, 'mission.sqm'), 'version=55;')
    broken.rename = 'EBUSY'
    expect(refused(service.pack(ID))).toBe(`${NAME}.pbo could not be made: ${NAME}.pbo is in use by another program, or Windows does not let this app use it. Close that program and try again.`)
    broken.rename = ''
    broken.write = 'ENOSPC'
    expect(refused(service.pack(ID))).toBe(`${NAME}.pbo could not be made: the disk is full.`)
    expect(readFileSync(pbo()).equals(before)).toBe(true)
    expect(readdirSync(desktop)).toEqual([`${NAME}.pbo`])
  })

  it('says so when the mission folder cannot be read', () => {
    // A folder by that name where the file should be.
    rmSync(join(mission, 'rw_import.txt'))
    mkdirSync(join(mission, 'rw_import.txt'))
    expect(refused(service.pack(ID))).toContain("This mission's rw_import.txt could not be put in the mission folder")
    expect(readdirSync(desktop)).toEqual([])
  })
})

describe('the folder packed missions go to', () => {
  it('is kept for the app, and the Desktop is looked up each time', () => {
    const uploads = join(dir, 'Uploads')
    mkdirSync(uploads)
    expect(packed(service.setFolder(ID, uploads))).toMatchObject({ folder: uploads, onDesktop: false })
    expect(packed(service.setWay(ID, 'none')).way).toBe('none')
    expect(refused(service.setWay(ID, 'upload'))).toBe('Choose whether the mission is packed.')
    const again = new PackService((id) => issued[id], settings, () => desktop)
    expect(again.view(ID)).toMatchObject({ way: 'none', folder: uploads, onDesktop: false })
    const result = again.pack(ID)
    expect(packed(result).packed?.path).toBe(join(uploads, `${NAME}.pbo`))
    expect(result.message).toBe(`Packed ${NAME}.pbo into ${uploads}.`)

    // Choosing the Desktop itself is the same as never having chosen.
    expect(packed(again.setFolder(ID, desktop))).toMatchObject({ folder: desktop, onDesktop: true })
    const moved = join(dir, 'OneDrive Desktop')
    mkdirSync(moved)
    expect(new PackService((id) => issued[id], settings, () => moved).view(ID)).toMatchObject({ folder: moved, onDesktop: true })
  })

  it('takes a broken settings file as none at all', () => {
    mkdirSync(join(dir, 'data'))
    for (const text of ['{ not json', '[]', 'null', '{"way":7,"folder":9,"made":"x","last":{"RW_PACK_0001":{"path":4}}}']) {
      writeFileSync(settings, text)
      expect(service.view(ID)).toEqual({ way: 'pack', folder: desktop, onDesktop: true, file: `${NAME}.pbo` })
    }
    packed(service.pack(ID))
  })

  it('is never inside RW_2, by name or through a link, nor inside the mission folder', () => {
    const mod = join(dir, 'RW_2')
    mkdirSync(join(mod, 'missions'), { recursive: true })
    symlinkSync(mod, join(dir, 'Link'), 'junction')
    symlinkSync(mission, join(dir, 'Through'), 'junction')
    for (const folder of [join(mod, 'missions'), join(dir, 'Link', 'missions')]) expect(refused(service.setFolder(ID, folder))).toContain('inside the RW_2 mod')
    for (const folder of [mission, join(mission, 'scripts'), join(dir, 'Through', 'scripts')]) expect(refused(service.setFolder(ID, folder))).toContain('inside the mission folder')
    expect(existsSync(settings)).toBe(false)

    // Nor when it came to be there after it was chosen.
    mkdirSync(join(dir, 'data'))
    for (const [folder, said] of [[join(dir, 'Link', 'missions'), 'inside the RW_2 mod'], [join(dir, 'Through', 'scripts'), 'inside the mission folder'], [join(dir, 'gone'), 'not there any more']] as const) {
      writeFileSync(settings, JSON.stringify({ folder }))
      expect(service.view(ID)?.problem).toContain(said)
      expect(refused(service.pack(ID, true))).toContain(said)
    }
    expect(readdirSync(join(mod, 'missions'))).toEqual([])
    expect(readdirSync(join(mission, 'scripts'))).toEqual(['a.sqf'])
  })
})

describe('from the window', () => {
  const call = async (name: string, ...args: unknown[]) => (await electron.handlers.get(name)!({ sender: {} }, ...args)) as LaunchResult
  beforeEach(() => registerPackingIpc(service))

  it('chooses the folder in a dialog that starts where PBOs go now', async () => {
    const uploads = join(dir, 'Uploads')
    mkdirSync(uploads)
    electron.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await call('launch:folder', ID)).toEqual({ ok: false, canceled: true, message: 'Nothing was changed.' })
    electron.pick.mockResolvedValueOnce({ canceled: false, filePaths: [uploads] })
    expect(packed(await call('launch:folder', ID)).folder).toBe(uploads)
    expect(electron.pick.mock.calls.map(([, options]) => (options as { defaultPath?: string }).defaultPath)).toEqual([desktop, desktop])
    electron.pick.mockResolvedValueOnce({ canceled: false, filePaths: [mission] })
    expect(refused(await call('launch:folder', ID))).toContain('inside the mission folder')
    expect(service.view(ID)?.folder).toBe(uploads)
  })

  it('shows only the PBO it noted for this mission, whatever path the window sends', async () => {
    expect(refused(await call('launch:show', ID, settings))).toContain('Pack the mission first.')
    expect(electron.shown).not.toHaveBeenCalled()
    packed(await call('launch:pack', ID))
    packed(await call('launch:show', ID, settings))
    expect(electron.shown.mock.calls).toEqual([[pbo()]])
  })

  it('answers plainly for a campaign that is not there', async () => {
    expect(await call('launch:view', 'RW_OTHER_0001')).toBeUndefined()
    for (const name of ['launch:way', 'launch:pack', 'launch:folder', 'launch:show']) {
      expect(refused(await call(name, 'RW_OTHER_0001', 'none'))).toBe('That campaign was not found.')
      expect(refused(await call(name, '../x'))).toBe('That campaign was not found.')
    }
    expect(electron.pick).not.toHaveBeenCalled()
  })
})

describe("the results from this PC's own Arma logs", () => {
  const log = (folder: string, name: string, minutesAgo: number, text = '') => {
    const path = join(folder, name)
    writeFileSync(path, text)
    const at = new Date(Date.now() - minutesAgo * 60_000)
    utimesSync(path, at, at)
    return path
  }
  const block = (cycle: number, text: string) => [` 1:00:00 RW EXPORT begin 1 end ${cycle} 1 ${text.length} ${ID}`, ` 1:00:00 RW EXPORT line 1 1 ${text}`, ` 1:00:00 RW EXPORT end 1 ${text.length}`].join('\r\n')

  it('finds the newest few logs by time, and nothing else', () => {
    const folder = join(dir, 'Arma 3')
    expect(newestLogs(folder)).toEqual([])
    mkdirSync(join(folder, 'folder.rpt'), { recursive: true })
    log(folder, 'd.rpt', 40)
    log(folder, 'a.rpt', 30)
    log(folder, 'c.RPT', 10)
    log(folder, 'b.rpt', 20)
    log(folder, 'notes.txt', 1)
    expect(newestLogs(folder).map((path) => basename(path))).toEqual(['c.RPT', 'b.rpt', 'a.rpt'])
    expect(newestLogs(folder, 1)).toEqual([join(folder, 'c.RPT')])
  })

  it('takes them from the newest log that holds this mission, with no dialog, and only when asked', async () => {
    vi.stubEnv('LOCALAPPDATA', dir)
    registerMissionIpc(new CampaignStore(join(dir, 'campaigns')), new MapStore(join(dir, 'maps')), join(dir, 'snapshots'))
    const view = { mission: { status: 'issued', cycle: 3 } } as unknown as MissionView
    vi.spyOn(MissionService.prototype, 'view').mockReturnValue(view)
    const accept = vi.spyOn(MissionService.prototype, 'acceptExport').mockReturnValue({ ok: true, message: 'Taken.', ...view })
    const take = async (newest?: boolean) => (await electron.handlers.get('missions:exportFromRpt')!({ sender: {} }, ID, newest)) as MissionResult

    expect(await take(true)).toMatchObject({ ok: false, message: expect.stringContaining('There is no Arma log on this PC.') })
    const folder = join(dir, 'Arma 3')
    mkdirSync(folder)
    log(folder, 'menu.rpt', 1, 'nothing here')
    const yesterday = log(folder, 'yesterday.rpt', 90, block(2, '[2]'))
    expect(await take(true)).toMatchObject({ ok: false, message: expect.stringContaining('have no results for this mission') })
    expect(accept).not.toHaveBeenCalled()

    log(folder, 'tonight.rpt', 5, block(3, '[3]'))
    log(folder, 'earlier.rpt', 30, block(3, '[old]'))
    expect(await take(true)).toMatchObject({ ok: true, message: 'Read the newest export in tonight.rpt (copy 1, written at mission end). Taken.' })
    expect(accept.mock.calls.map((c) => c[1])).toEqual(['[3]'])
    expect(electron.pick).not.toHaveBeenCalled()

    // Without `newest` a log is picked, as before, and that one's own message given.
    electron.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await take()).toEqual({ ok: false, message: 'No log was chosen.', canceled: true })
    electron.pick.mockResolvedValueOnce({ canceled: false, filePaths: [yesterday] })
    expect(await take(false)).toMatchObject({ ok: false, message: expect.stringContaining('it holds cycle 2') })
  })
})
