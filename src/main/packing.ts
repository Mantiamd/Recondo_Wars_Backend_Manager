import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { LaunchResult, LaunchView, LaunchWay } from '../shared/api'
import { isCampaignId } from '../shared/campaign'
import { isWorldName } from '../shared/maps'
import { insideRw2 } from './missions'
import type { MissionService } from './missionService'
import { filesOf, packPbo, readPbo, type PboFile } from './pbo'

// Pack the Mission (docs/EASE_OF_USE_PROPOSAL.md section 6): the mission folder of the mission in play, packed into one
// PBO in a folder the user chose once, for them to upload to their server by hand. Nothing is sent anywhere.

const IMPORT = 'rw_import.txt'

type Issued = NonNullable<ReturnType<MissionService['issuedFile']>>

// A day that was packed, and where its PBO was put.
interface Packed {
  path: string
  issuedAt?: string
  at: string
}

// A PBO as the app left it. One that is different now is someone else's.
interface Made {
  path: string
  size: number
  modified: number
}

// What is kept in launch.json, for the whole app.
interface LaunchSettings {
  way: LaunchWay
  // Absent: the Desktop, looked up each time.
  folder?: string
  // Every PBO the app has made, so it only asks before it replaces someone else's.
  made: Made[]
  // By campaign and cycle (dayKey), since several teams may be out at once.
  last: Record<string, Packed>
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

const isMade = (value: unknown): value is Made => {
  const made = (typeof value === 'object' && value !== null ? value : {}) as Partial<Made>
  return isText(made.path) && typeof made.size === 'number' && typeof made.modified === 'number'
}

const dayKey = (campaignId: string, cycle: number): string => `${campaignId}:${cycle}`

// The settings as read from the file, whatever is in it: anything missing or broken is as if never set.
function cleanSettings(value: unknown): LaunchSettings {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const last: Record<string, Packed> = {}
  for (const [id, entry] of Object.entries(typeof raw.last === 'object' && raw.last !== null ? raw.last : {})) {
    const p = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    if (isText(p.path) && isText(p.at)) last[id] = { path: p.path, ...(isText(p.issuedAt) ? { issuedAt: p.issuedAt } : {}), at: p.at }
  }
  return { way: raw.way === 'none' ? 'none' : 'pack', ...(isText(raw.folder) ? { folder: raw.folder } : {}), made: Array.isArray(raw.made) ? raw.made.filter(isMade) : [], last }
}

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })
const notFound = fail('That campaign was not found.')

// Two spellings of one path: Windows does not tell capitals from small letters, and neither does `relative` there.
const samePath = (a: string, b: string): boolean => relative(a, b) === ''

// Where a folder really is, links followed.
function realFolder(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

function isWithin(path: string, folder: string): boolean {
  const way = relative(realFolder(folder), realFolder(path))
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function asLeft(path: string): Made {
  const { size, mtimeMs } = statSync(path)
  return { path, size, modified: mtimeMs }
}

// The PBO is written beside its place under a name of its own first, and only then takes the place.
const temporary = (target: string): string => `${target}.packing-${randomUUID().slice(0, 8)}`

// Why a file could not be read or written, in plain words.
function why(error: unknown): string {
  const e = error as NodeJS.ErrnoException & { dest?: string }
  if (e.code === 'ENOSPC') return 'the disk is full.'
  if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') {
    const name = basename(e.dest ?? e.path ?? 'the file').replace(/\.packing-\w+$/, '')
    return `${name} is in use by another program, or Windows does not let this app use it. Close that program and try again.`
  }
  return e.message
}

// What is wrong with the folder PBOs go to, in plain words, or undefined when nothing is.
function destinationProblem(folder: string, missionFolder: string | undefined): string | undefined {
  if (!isFolder(folder)) return `The folder for packed missions is not there any more: ${folder}. Choose another.`
  if (insideRw2(folder)) return 'The folder for packed missions is inside the RW_2 mod, which this app never writes to. Choose another.'
  if (missionFolder !== undefined && isWithin(folder, missionFolder)) return 'The folder for packed missions is inside the mission folder, so each PBO would be packed into the next one. Choose another.'
  return undefined
}

function missionProblem(issued: Issued): string | undefined {
  if (issued.folder === undefined) return 'Choose the mission folder first.'
  if (issued.problem) return issued.problem
  if (!isWorldName(extname(issued.folder).slice(1))) return "The mission folder's name must end in a dot and its map, such as MyMission.rtbf_tien_giang. Arma needs that to load it."
  return undefined
}

// Stops a PBO that did not come out whole from being put in place.
function checkPacked(packed: PboFile[], files: PboFile[], text: string): void {
  const sent = packed.find((f) => f.name.toLowerCase() === IMPORT)
  if (packed.length !== files.length || !sent?.data.equals(Buffer.from(text, 'utf8'))) throw new Error('it did not read back as it was packed. Try again.')
}

export class PackService {
  constructor(
    private readonly issuedFile: (campaignId: string) => Issued | undefined,
    private readonly file: string,
    private readonly desktop: () => string
  ) {}

  view(campaignId: string): LaunchView | undefined {
    const issued = this.issuedFile(campaignId)
    return issued && this.viewOf(campaignId, issued)
  }

  setWay(campaignId: string, way: unknown): LaunchResult {
    if (way !== 'pack' && way !== 'none') return fail('Choose whether the mission is packed.')
    return this.change(campaignId, { way })
  }

  // The folder PBOs go to from now on. The Desktop is kept as no folder at all, so it is found again if it moves.
  setFolder(campaignId: string, folder: string): LaunchResult {
    const problem = destinationProblem(folder, this.issuedFile(campaignId)?.folder)
    return problem ? fail(problem) : this.change(campaignId, { folder: samePath(folder, this.desktop()) ? undefined : folder })
  }

  // Packs the mission in play. `replace` is the user's yes to replacing a file the app did not make.
  pack(campaignId: string, replace = false, now = new Date()): LaunchResult {
    const issued = this.issuedFile(campaignId)
    if (!issued) return notFound
    const { folder, text } = issued
    if (text === undefined) return fail('There is no mission in play to pack.')
    const { file, problem, folder: destination, onDesktop } = this.viewOf(campaignId, issued)
    if (problem || folder === undefined || file === undefined) return fail(problem ?? 'Choose the mission folder first.')

    const target = join(destination, file)
    const settings = this.load()
    const ours = () => {
      const now = asLeft(target)
      return settings.made.some((m) => samePath(m.path, target) && m.size === now.size && m.modified === now.modified)
    }
    if (!replace && existsSync(target) && !ours()) return { ok: false, replace: true, message: `There is already a ${file} ${onDesktop ? 'on the Desktop' : `in ${destination}`} that this app did not make. Replace it?` }

    const part = temporary(target)
    let wrong = `This mission's ${IMPORT} could not be put in the mission folder`
    let putRight = false
    let made: Made
    try {
      // Another team's mission may have been written over it since, or the user saved the file somewhere else.
      const importFile = join(folder, IMPORT)
      if (!existsSync(importFile) || readFileSync(importFile, 'utf8') !== text) {
        writeFileSync(importFile, text, 'utf8')
        putRight = true
      }
      wrong = 'The mission folder could not be read'
      const files = filesOf(folder)
      wrong = `${file} could not be made`
      writeFileSync(part, packPbo(files), { flag: 'wx' })
      checkPacked(readPbo(readFileSync(part)).files, files, text)
      renameSync(part, target)
      made = asLeft(target)
    } catch (e) {
      try {
        rmSync(part, { force: true })
      } catch {
        // Held open by another program: it stays, under a name that is clearly not a mission's.
      }
      return fail(`${wrong}: ${why(e)}`)
    }

    // A PBO of the same name packed for another day has just been replaced, so it is no longer there for that one.
    const others = Object.entries(settings.last).filter(([, p]) => !samePath(p.path, target))
    const packed: Packed = { path: target, ...(issued.issuedAt ? { issuedAt: issued.issuedAt } : {}), at: now.toISOString() }
    return this.change(
      campaignId,
      { made: [...settings.made.filter((m) => !samePath(m.path, target)), made], last: { ...Object.fromEntries(others), [dayKey(campaignId, issued.cycle)]: packed } },
      `Packed ${file} ${onDesktop ? 'to the Desktop' : `into ${destination}`}.${putRight ? ` This mission's ${IMPORT} was put in the mission folder first.` : ''}`,
      `${file} was packed, but the app could not keep a note of it`
    )
  }

  private viewOf(campaignId: string, issued: Issued): LaunchView {
    const settings = this.load()
    const folder = settings.folder ?? this.desktop()
    const problem = missionProblem(issued) ?? destinationProblem(folder, issued.folder)
    const last = settings.last[dayKey(campaignId, issued.cycle)]
    const packed = last && issued.text !== undefined && last.issuedAt === issued.issuedAt && existsSync(last.path)
    return {
      way: settings.way,
      folder,
      onDesktop: settings.folder === undefined,
      ...(issued.folder !== undefined ? { file: `${basename(issued.folder)}.pbo` } : {}),
      ...(problem ? { problem } : {}),
      ...(packed ? { packed: { path: last.path, at: last.at } } : {})
    }
  }

  private load(): LaunchSettings {
    try {
      return cleanSettings(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return cleanSettings(undefined)
    }
  }

  private change(campaignId: string, change: Partial<LaunchSettings>, message?: string, wrong = 'That could not be saved'): LaunchResult {
    if (!this.issuedFile(campaignId)) return notFound
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ ...this.load(), ...change }, null, 2))
    } catch (e) {
      return fail(`${wrong}: ${why(e)}`)
    }
    return { ok: true, ...(message ? { message } : {}), launch: this.view(campaignId)! }
  }
}

// From the app's window only (index.ts): neither the agent entry nor the e2e runner registers it.
export function registerPackingIpc(service: PackService): void {
  ipcMain.handle('launch:view', (_event, id: unknown) => (isCampaignId(id) ? service.view(id) : undefined))
  ipcMain.handle('launch:way', (_event, id: unknown, way: unknown) => (isCampaignId(id) ? service.setWay(id, way) : notFound))
  ipcMain.handle('launch:pack', (_event, id: unknown, replace: unknown) => (isCampaignId(id) ? service.pack(id, replace === true) : notFound))
  ipcMain.handle('launch:folder', async (event, id: unknown): Promise<LaunchResult> => {
    const launch = isCampaignId(id) ? service.view(id) : undefined
    if (!isCampaignId(id) || !launch) return notFound
    const pick = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: 'Choose where packed missions go',
      ...(isFolder(launch.folder) ? { defaultPath: launch.folder } : {}),
      properties: ['openDirectory']
    })
    const folder = pick.filePaths[0]
    return pick.canceled || !folder ? { ok: false, canceled: true, message: 'Nothing was changed.' } : service.setFolder(id, folder)
  })
  // Only ever the PBO the app noted for the mission in play: the window never names a file.
  ipcMain.handle('launch:show', (_event, id: unknown): LaunchResult => {
    const launch = isCampaignId(id) ? service.view(id) : undefined
    if (!launch) return notFound
    if (!launch.packed) return fail('There is no PBO of this mission to show. Pack the mission first.')
    shell.showItemInFolder(launch.packed.path)
    return { ok: true, launch }
  })
}
