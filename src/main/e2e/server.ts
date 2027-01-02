// The end-to-end test on a dedicated server (`--game rw2-server`, docs/E2E_TESTS.md). Each day's mission copy,
// prepared by RW_2's runner with -PrepareOnly, is uploaded unpacked to the server's mpmissions by SFTP, loaded with
// BattlEye RCon (#mission), and the server's RPT is read back by SFTP until the run's RWT lines end. The request to RW_2
// for its side is docs/RW2_SERVER_RUNNER_REQUEST.md.
//
// The server's details are kept outside the repo, in the app's data folder (e2e-server.json). Passwords typed into
// that file are encrypted with the app's safeStorage the first time it is read, and never logged.

import { createSocket } from 'node:dgram'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import { dirname, join, posix } from 'node:path'
import { crc32 } from 'node:zlib'
import { Client } from 'basic-ftp'
import SftpClient from 'ssh2-sftp-client'
import { rptSlice } from '../../shared/e2e/harness'
import { filesOf, packPbo } from '../pbo'

// ---- Configuration

export interface ServerConfig {
  // How the server's files are reached: SFTP (Host Havoc) or FTP. `secure` is FTP over TLS.
  files: { protocol: 'sftp' | 'ftp'; host: string; port: number; user: string; password: string; secure: boolean }
  // FTP folder of the server's missions (where RWT_<tag>.<world>.pbo missions are put).
  missionsDir: string
  // FTP folder the server writes its .rpt files to (its -profiles folder).
  rptDir: string
  // How a mission is loaded: 'rcon' sends restartCommand over BattlEye RCon; 'manual' waits for someone to load it.
  restart: 'rcon' | 'manual'
  rcon: { host: string; port: number; password: string }
  // {mission} is replaced by the uploaded mission's name without .pbo, e.g. RWT_3.rtbf_tien_giang.
  restartCommand: string
  // Minutes allowed for the server to load the mission before the run's own time starts counting.
  loadMinutes: number
}

export const CONFIG_FILE = 'e2e-server.json'

export const CONFIG_TEMPLATE = {
  files: { protocol: 'sftp', host: 'SFTP host', port: 22, user: 'SFTP user', password: 'SFTP password' },
  missionsDir: '/mpmissions',
  rptDir: '/',
  restart: 'rcon',
  rcon: { host: 'server IP (leave empty to use the SFTP host)', port: 2306, password: 'RCon password from beserver.cfg' },
  restartCommand: '#mission {mission}',
  loadMinutes: 5
}

export interface Sealer {
  available: () => boolean
  seal: (plain: string) => string
  open: (sealed: string) => string
}

// Reads e2e-server.json. A plain password ("password") is replaced in the file by "passwordSealed" the first time.
export function loadServerConfig(file: string, sealer: Sealer): { config: ServerConfig } | { problem: string } {
  if (!existsSync(file)) {
    writeFileSync(file, JSON.stringify(CONFIG_TEMPLATE, null, 2) + '\n')
    return { problem: `No server details yet. A form was written to ${file}: fill it in from the Host Havoc panel and run again.` }
  }
  let raw: Record<string, any>
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    return { problem: `${file} is not valid JSON: ${(e as Error).message}` }
  }
  let changed = false
  const secret = (part: Record<string, any> | undefined, label: string): string | { problem: string } => {
    if (!part) return ''
    if (typeof part.password === 'string' && part.password !== '' && !/password from|^S?FTP password$/i.test(part.password)) {
      if (!sealer.available()) return { problem: 'Windows encryption is not available to keep the passwords; cannot store them.' }
      part.passwordSealed = sealer.seal(part.password)
      delete part.password
      changed = true
    }
    if (typeof part.passwordSealed === 'string') {
      try {
        return sealer.open(part.passwordSealed)
      } catch {
        return { problem: `The saved ${label} password cannot be read on this Windows account; type it into ${file} again.` }
      }
    }
    return ''
  }
  // "ftp" is the older name of "files".
  if (!raw.files && raw.ftp) {
    raw.files = { protocol: 'ftp', ...raw.ftp }
    delete raw.ftp
    changed = true
  }
  const ftpPassword = secret(raw.files, 'file transfer')
  if (typeof ftpPassword !== 'string') return ftpPassword
  const rconPassword = secret(raw.rcon, 'RCon')
  if (typeof rconPassword !== 'string') return rconPassword
  if (changed) writeFileSync(file, JSON.stringify(raw, null, 2) + '\n')

  const ftp = raw.files ?? {}
  // A host copied from FileZilla may carry its scheme and port (sftp://1.2.3.4:8822); the bare host is wanted.
  const bare = (h: unknown) => String(h ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[:/].*$/, '')
  if (typeof ftp.host === 'string') ftp.host = bare(ftp.host)
  const protocol = ftp.protocol === 'ftp' ? 'ftp' : 'sftp'
  if (!ftp.host || /^S?FTP host$|from the Host Havoc/.test(ftp.host) || !ftp.user || /^S?FTP user$/.test(ftp.user)) return { problem: `Fill in the host and user under "files" in ${file}.` }
  if (!ftpPassword) return { problem: `Fill in the password under "files" in ${file}.` }
  const restart = raw.restart === 'manual' ? 'manual' : 'rcon'
  const rcon = raw.rcon ?? {}
  const rconHost = !rcon.host || /server IP/.test(rcon.host) ? String(ftp.host) : bare(rcon.host)
  if (restart === 'rcon' && !rconPassword) return { problem: `Fill in the RCon password in ${file}, or set "restart": "manual".` }
  return {
    config: {
      files: { protocol, host: String(ftp.host), port: Number(ftp.port ?? (protocol === 'sftp' ? 22 : 21)), user: String(ftp.user), password: ftpPassword, secure: Boolean(ftp.secure) },
      missionsDir: String(raw.missionsDir ?? '/mpmissions'),
      rptDir: String(raw.rptDir ?? '/'),
      restart,
      rcon: { host: rconHost, port: Number(rcon.port ?? 2306), password: rconPassword },
      restartCommand: String(raw.restartCommand ?? '#mission {mission}'),
      loadMinutes: Number(raw.loadMinutes ?? 5)
    }
  }
}

// ---- The server's files: SFTP or FTP, or a local folder standing in for them in tests.

export interface RemoteEntry {
  name: string
  isDir: boolean
  size: number
  modified?: Date
}

export interface ServerFiles {
  list(dir: string): Promise<RemoteEntry[]>
  putFile(data: Buffer, remoteFile: string): Promise<void>
  removeFile(remoteFile: string): Promise<void>
  removeDir(remoteDir: string): Promise<void>
  // The file's text from byte `from` on.
  readFrom(file: string, from: number): Promise<string>
  close(): void
}

export class FtpFiles implements ServerFiles {
  private client = new Client(30_000)
  private constructor() {}

  static async connect(c: ServerConfig['files']): Promise<FtpFiles> {
    const f = new FtpFiles()
    await f.client.access({ host: c.host, port: c.port, user: c.user, password: c.password, secure: c.secure, secureOptions: { rejectUnauthorized: false } })
    return f
  }
  async list(dir: string): Promise<RemoteEntry[]> {
    return (await this.client.list(dir)).map((e) => ({ name: e.name, isDir: e.isDirectory, size: e.size, modified: e.modifiedAt }))
  }
  async putFile(data: Buffer, remoteFile: string): Promise<void> {
    await this.client.uploadFrom(Readable.from(data), remoteFile)
  }
  async removeFile(remoteFile: string): Promise<void> {
    await this.client.remove(remoteFile)
  }
  async removeDir(remoteDir: string): Promise<void> {
    await this.client.removeDir(remoteDir)
  }
  async readFrom(file: string, from: number): Promise<string> {
    const chunks: Buffer[] = []
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        chunks.push(chunk)
        done()
      }
    })
    await this.client.downloadTo(sink, file, from)
    return Buffer.concat(chunks).toString('utf8')
  }
  close(): void {
    this.client.close()
  }
}

export class SftpFiles implements ServerFiles {
  private client = new SftpClient()
  private constructor() {}

  static async connect(c: ServerConfig['files']): Promise<SftpFiles> {
    const f = new SftpFiles()
    await f.client.connect({ host: c.host, port: c.port, username: c.user, password: c.password, readyTimeout: 30_000 })
    return f
  }
  async list(dir: string): Promise<RemoteEntry[]> {
    return (await this.client.list(dir)).map((e) => ({ name: e.name, isDir: e.type === 'd', size: e.size, modified: new Date(e.modifyTime) }))
  }
  async putFile(data: Buffer, remoteFile: string): Promise<void> {
    await this.client.put(data, remoteFile)
  }
  async removeFile(remoteFile: string): Promise<void> {
    if (await this.client.exists(remoteFile)) await this.client.delete(remoteFile)
  }
  async removeDir(remoteDir: string): Promise<void> {
    if (await this.client.exists(remoteDir)) await this.client.rmdir(remoteDir, true)
  }
  async readFrom(file: string, from: number): Promise<string> {
    // ssh2's read stream takes `start`; the published types leave it out.
    const data = await this.client.get(file, undefined, { readStreamOptions: { start: from } as SftpClient.ReadStreamOptions })
    return Buffer.isBuffer(data) ? data.toString('utf8') : String(data)
  }
  close(): void {
    void this.client.end().catch(() => undefined)
  }
}

// Logs in to the server's files the way the details say.
export async function connectFiles(c: ServerConfig['files']): Promise<ServerFiles> {
  return c.protocol === 'ftp' ? FtpFiles.connect(c) : SftpFiles.connect(c)
}

// A local folder used as the server's file system (tests and dry runs). Remote paths are taken under `root`.
export class LocalFiles implements ServerFiles {
  constructor(private root: string) {}
  private at(p: string): string {
    return join(this.root, ...p.split('/').filter(Boolean))
  }
  async list(dir: string): Promise<RemoteEntry[]> {
    const d = this.at(dir)
    if (!existsSync(d)) return []
    return readdirSync(d).map((name) => {
      const s = statSync(join(d, name))
      return { name, isDir: s.isDirectory(), size: s.size, modified: s.mtime }
    })
  }
  async putFile(data: Buffer, remoteFile: string): Promise<void> {
    mkdirSync(dirname(this.at(remoteFile)), { recursive: true })
    writeFileSync(this.at(remoteFile), data)
  }
  async removeFile(remoteFile: string): Promise<void> {
    rmSync(this.at(remoteFile), { force: true })
  }
  async removeDir(remoteDir: string): Promise<void> {
    rmSync(this.at(remoteDir), { recursive: true, force: true })
  }
  async readFrom(file: string, from: number): Promise<string> {
    return readFileSync(this.at(file)).subarray(from).toString('utf8')
  }
  close(): void {}
}

// ---- BattlEye RCon (UDP): log in, send one command, read its answer.
// Packet: "BE", CRC32 (little-endian) of the rest, then 0xFF, a type byte and the payload.

export function bePacket(type: number, payload: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from([0xff, type]), payload])
  const head = Buffer.alloc(6)
  head.write('BE', 0, 'ascii')
  head.writeUInt32LE(crc32(body) >>> 0, 2)
  return Buffer.concat([head, body])
}

export function readBePacket(msg: Buffer): { type: number; payload: Buffer } | undefined {
  if (msg.length < 8 || msg.toString('ascii', 0, 2) !== 'BE' || msg[6] !== 0xff) return undefined
  const body = msg.subarray(6)
  if ((crc32(body) >>> 0) !== msg.readUInt32LE(2)) return undefined
  return { type: msg[7]!, payload: msg.subarray(8) }
}

export async function rconCommand(c: ServerConfig['rcon'], command: string, timeoutMs = 8000): Promise<string> {
  const socket = createSocket('udp4')
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RCon: no answer from ${c.host}:${c.port} within ${timeoutMs / 1000} s (is RCon on, and the port right?)`)), timeoutMs)
      const parts = new Map<number, string>()
      let total = -1
      const send = (b: Buffer) => socket.send(b, c.port, c.host)
      const done = (text: string) => {
        clearTimeout(timer)
        resolve(text)
      }
      socket.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      socket.on('message', (msg) => {
        const p = readBePacket(msg)
        if (!p) return
        if (p.type === 0x00) {
          if (p.payload[0] !== 0x01) {
            clearTimeout(timer)
            reject(new Error('RCon: the server refused the password.'))
            return
          }
          send(bePacket(0x01, Buffer.concat([Buffer.from([0x00]), Buffer.from(command, 'ascii')])))
        } else if (p.type === 0x01 && p.payload[0] === 0x00) {
          const data = p.payload.subarray(1)
          // Multi-part answer: 0x00, count, index, then the text.
          if (data.length >= 3 && data[0] === 0x00) {
            total = data[1]!
            parts.set(data[2]!, data.subarray(3).toString('utf8'))
            if (parts.size === total) done([...Array(total).keys()].map((i) => parts.get(i) ?? '').join(''))
          } else done(data.toString('utf8'))
        } else if (p.type === 0x02) {
          // A server message must be acknowledged with its sequence number.
          send(bePacket(0x02, Buffer.from([p.payload[0] ?? 0])))
        }
      })
      send(bePacket(0x00, Buffer.from(c.password, 'ascii')))
    })
  } finally {
    socket.close()
  }
}

// ---- One day played on the server.

export interface ServerRun {
  rpt: string
  // The RPT file the run was read from.
  rptFile?: string
  timedOut: boolean
}

export interface PlayOptions {
  files: ServerFiles
  config: ServerConfig
  // The prepared mission copy (a folder named <name>.<world>).
  missionDir: string
  worldName: string
  runId: string
  // Letters and digits that make the mission name fresh (RWT_<tag>.<world>.pbo), so the server caches nothing.
  tag: string
  runMinutes: number
  log: (line: string) => void
  // Loads the mission; by default over RCon, or by waiting for someone (manual).
  load?: (mission: string) => Promise<void>
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const isRpt = (e: RemoteEntry) => !e.isDir && /\.rpt$/i.test(e.name)

export async function playOnServer(o: PlayOptions): Promise<ServerRun> {
  const { files, config, log } = o
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const mission = `RWT_${o.tag}.${o.worldName}`

  // Older test missions (folders or .pbo files) out of the way; the new one up, packed.
  for (const e of await files.list(config.missionsDir)) {
    if (/^RWT_[A-Za-z0-9]+\.[A-Za-z0-9_]+(\.pbo)?$/i.test(e.name) && e.name !== `${mission}.pbo`) {
      log(`  Removing the old test mission ${e.name} from the server.`)
      const path = posix.join(config.missionsDir, e.name)
      await (e.isDir ? files.removeDir(path) : files.removeFile(path)).catch((err) => log(`  Could not remove ${e.name}: ${(err as Error).message}`))
    }
  }
  const pbo = packPbo(filesOf(o.missionDir))
  log(`  Uploading ${mission}.pbo (${Math.round(pbo.length / 1024)} KB) to ${config.missionsDir}.`)
  await files.putFile(pbo, posix.join(config.missionsDir, `${mission}.pbo`))

  // Where each RPT stands now, so only what is written after the load is read.
  const offsets = new Map<string, number>()
  for (const e of (await files.list(config.rptDir)).filter(isRpt)) offsets.set(e.name, e.size)

  if (o.load) await o.load(mission)
  else if (config.restart === 'rcon') {
    const command = config.restartCommand.replace('{mission}', mission)
    log(`  RCon: ${command}`)
    const answer = await rconCommand(config.rcon, command)
    if (answer.trim()) log(`  RCon answered: ${answer.trim()}`)
  } else log(`  Load the mission ${mission} on the server now (admin: #mission ${mission}). Waiting for it.`)

  const deadline = now() + (config.loadMinutes + o.runMinutes) * 60_000
  const texts = new Map<string, string>()
  const pollMs = o.pollMs ?? 20_000
  let announced = false
  while (now() < deadline) {
    await sleep(pollMs)
    let entries: RemoteEntry[]
    try {
      entries = (await files.list(config.rptDir)).filter(isRpt)
    } catch (e) {
      log(`  Could not list the RPT folder: ${(e as Error).message}; trying again.`)
      continue
    }
    for (const e of entries) {
      const from = offsets.get(e.name) ?? 0
      if (e.size <= from) continue
      try {
        const text = await files.readFrom(posix.join(config.rptDir, e.name), from)
        texts.set(e.name, (texts.get(e.name) ?? '') + text)
        offsets.set(e.name, from + Buffer.byteLength(text, 'utf8'))
      } catch (err) {
        log(`  Could not read ${e.name}: ${(err as Error).message}; trying again.`)
      }
    }
    for (const [name, text] of texts) {
      const slice = rptSlice(text, o.runId)
      if (slice === undefined) continue
      if (!announced) {
        log(`  The run started on the server (${name}).`)
        announced = true
      }
      if (/RWT AUTO done\b/.test(slice)) return { rpt: slice, rptFile: name, timedOut: false }
    }
  }
  for (const [name, text] of texts) {
    const slice = rptSlice(text, o.runId)
    if (slice !== undefined) return { rpt: slice, rptFile: name, timedOut: true }
  }
  return { rpt: '', timedOut: true }
}

// ---- The server check: can the driver reach everything, before anything is paid for.

export async function checkServer(config: ServerConfig, files: ServerFiles, log: (line: string) => void): Promise<boolean> {
  let ok = true
  try {
    const missions = await files.list(config.missionsDir)
    log(`OK  files: ${config.missionsDir} lists ${missions.length} entr(ies)${missions.length ? `: ${missions.slice(0, 12).map((e) => e.name).join(', ')}${missions.length > 12 ? ', ...' : ''}` : ''}.`)
  } catch (e) {
    ok = false
    log(`BAD files: cannot list missionsDir ${config.missionsDir}: ${(e as Error).message}`)
  }
  try {
    const rpts = (await files.list(config.rptDir)).filter(isRpt).sort((a, b) => (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0))
    if (rpts.length) log(`OK  files: ${rpts.length} .rpt file(s) in ${config.rptDir}; newest ${rpts[0]!.name} (${rpts[0]!.size} bytes).`)
    else {
      ok = false
      log(`BAD files: no .rpt files in rptDir ${config.rptDir}. Looking for them:`)
      for (const found of await findRpts(files, '/', 3)) log(`      ${found}`)
    }
  } catch (e) {
    ok = false
    log(`BAD files: cannot list rptDir ${config.rptDir}: ${(e as Error).message}`)
  }
  if (!ok) {
    log('    The server\'s folders, from the login folder:')
    for (const line of await tree(files, '.', 4)) log(`      ${line}`)
  }
  if (config.restart === 'rcon') {
    try {
      const players = await rconCommand(config.rcon, 'players')
      log(`OK  RCon ${config.rcon.host}:${config.rcon.port}: logged in. players:\n${players.trim().split(/\r?\n/).map((l) => `      ${l}`).join('\n')}`)
    } catch (e) {
      ok = false
      log(`BAD RCon: ${(e as Error).message}`)
      // What the server's BattlEye settings say, without the password. The 64-bit server reads beserver_x64.cfg.
      for (const name of ['beserver_x64.cfg', 'beserver.cfg']) {
        const path = posix.join(config.rptDir, 'BattlEye', name)
        try {
          const text = await files.readFrom(path, 0)
          const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          const said = lines.filter((l) => /^RCon(Port|IP)\b/i.test(l))
          const hasPassword = lines.some((l) => /^RConPassword\s+\S/i.test(l))
          log(`      ${path}: ${said.join(', ') || 'no RConPort line'}; RConPassword ${hasPassword ? 'set' : 'not set'}.`)
        } catch {
          log(`      ${path}: not found.`)
        }
      }
      // BattlEye copies its settings to beserver*_active_*.cfg while it runs; none means it is not running now.
      const active = (await files.list(posix.join(config.rptDir, 'BattlEye')).catch(() => [])).filter((e) => /_active_/i.test(e.name))
      log(`      BattlEye ${active.length ? 'is running (an _active_ settings file is there)' : 'is not running now (no _active_ settings file): the server is stopped, or BattlEye is off'}.`)
      for (const a of active) {
        const text = await files.readFrom(posix.join(config.rptDir, 'BattlEye', a.name), 0).catch(() => '')
        const said = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^RCon(Port|IP)\b/i.test(l))
        log(`      ${a.name} (what BattlEye runs with): ${said.join(', ') || 'no RConPort line'}.`)
      }
      // What the newest RPT says about BattlEye and RCon.
      const newest = (await files.list(config.rptDir).catch(() => [])).filter(isRpt).sort((x, y) => (y.modified?.getTime() ?? 0) - (x.modified?.getTime() ?? 0))[0]
      if (newest) {
        const text = await files.readFrom(posix.join(config.rptDir, newest.name), 0).catch(() => '')
        const lines = text.split(/\r?\n/).filter((l) => /battleye|rcon/i.test(l) && !/password/i.test(l)).slice(0, 12)
        log(`      ${newest.name} on BattlEye / RCon:${lines.length ? '\n' + lines.map((l) => `        ${l.trim()}`).join('\n') : ' nothing.'}`)
      }
      // server.cfg's BattlEye and persistent lines only: the file also holds the server's passwords.
      try {
        const cfg = await files.readFrom(posix.join(config.rptDir, 'server.cfg'), 0)
        const said = cfg.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^(BattlEye|persistent)\s*=/i.test(l))
        log(`      server.cfg: ${said.join(' ') || 'no BattlEye or persistent line'}.`)
      } catch {
        log('      server.cfg: not found next to the RPT files.')
      }
    }
  } else log('--  RCon not used (restart: manual).')
  return ok
}

// The folders (and .rpt / .cfg files) under `dir`, for finding the paths to put in e2e-server.json.
async function tree(files: ServerFiles, dir: string, depth: number, indent = ''): Promise<string[]> {
  const out: string[] = []
  let entries: RemoteEntry[] = []
  try {
    entries = await files.list(dir)
  } catch (e) {
    return [`${indent}(cannot list ${dir}: ${(e as Error).message})`]
  }
  // Mod folders (@...) and the game's own data folders are counted, not listed.
  const skip = (name: string) => /^@/.test(name) || /^(addons|keys|dta|steamapps|appcache|dll|aow|argo|csla|curator|ef|enoch|expansion|gm|heli|jets|kart|mark|orange|rf|spe|tacops|tank|vn|ws|enoch|lfs)$/i.test(name)
  const skipped = entries.filter((e) => e.isDir && skip(e.name)).length
  if (skipped) out.push(`${indent}(${skipped} mod and game data folders not shown)`)
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const p = dir === '.' ? e.name : posix.join(dir, e.name)
    if (e.isDir) {
      if (skip(e.name)) continue
      out.push(`${indent}${p}/`)
      if (depth > 1) out.push(...(await tree(files, p, depth - 1, indent + '  ')))
    } else if (/\.(rpt|cfg|log)$/i.test(e.name)) out.push(`${indent}${p}`)
    if (out.length > 200) break
  }
  return out
}

async function findRpts(files: ServerFiles, dir: string, depth: number): Promise<string[]> {
  const out: string[] = []
  let entries: RemoteEntry[] = []
  try {
    entries = await files.list(dir)
  } catch {
    return out
  }
  for (const e of entries) {
    const p = posix.join(dir, e.name)
    if (isRpt(e)) out.push(p)
    else if (e.isDir && depth > 0 && !/^(addons|keys|mpmissions|@|dta|steamapps)/i.test(e.name)) out.push(...(await findRpts(files, p, depth - 1)))
    if (out.length > 20) break
  }
  return out
}
