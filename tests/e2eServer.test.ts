import { createSocket } from 'node:dgram'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseRpt, resultsFromRpt, rptSlice, simulateGame } from '../src/shared/e2e/harness'
import { filesOf, packPbo, readPbo } from '../src/main/e2e/pbo'
import { bePacket, LocalFiles, loadServerConfig, playOnServer, rconCommand, readBePacket, type ServerConfig } from '../src/main/e2e/server'

const importText =
  '[["header",[["type","import"],["campaignId","RW_T"],["map","rtbf_tien_giang"],["cycle",3],["formatVersion",1]]],["state",[]],["instructions",[[["type","destroy"],["id","destroy_1"],["grid","04520873"]]]],["settings",[]]]'

const config = (over: Partial<ServerConfig> = {}): ServerConfig => ({
  files: { protocol: 'sftp', host: 'h', port: 22, user: 'u', password: 'p', secure: false },
  missionsDir: '/mpmissions',
  rptDir: '/profiles',
  restart: 'rcon',
  rcon: { host: '127.0.0.1', port: 0, password: 'secret' },
  restartCommand: '#mission {mission}',
  loadMinutes: 1,
  ...over
})

describe('rptSlice', () => {
  it('takes the named run only, from its RUN ID line to the next', () => {
    const rpt = ['noise', ' 1:00:00 RWT RUN ID a1', ' 1:00:01 RWT AUTO start at 1 s', ' 1:00:02 RWT AUTO done at 2 s', ' 2:00:00 RWT RUN ID b2', ' 2:00:01 RWT AUTO start at 1 s'].join('\n')
    expect(rptSlice(rpt, 'a1')).toBe([' 1:00:00 RWT RUN ID a1', ' 1:00:01 RWT AUTO start at 1 s', ' 1:00:02 RWT AUTO done at 2 s'].join('\n'))
    expect(rptSlice(rpt, 'b2')?.split('\n')).toHaveLength(2)
    expect(rptSlice(rpt, 'c3')).toBeUndefined()
  })
  it('ends at RWT AUTO done, leaving out the next mission loading', () => {
    const rpt = [' 1:00:00 RWT RUN ID a1', ' 1:00:02 RWT AUTO done at 2 s', ' 1:00:05 Error in expression <cba settings>'].join('\n')
    expect(parseRpt(rptSlice(rpt, 'a1')!).scriptErrors).toBe(0)
  })
  it('leaves out script errors from before the run', () => {
    const sim = simulateGame(importText, [], 'x')
    const rpt = `Error in expression <old>\n 0:00:00 RWT RUN ID x\n${sim.rpt}`
    expect(parseRpt(rptSlice(rpt, 'x')!).scriptErrors).toBe(0)
  })
})

describe('server run lines', () => {
  it('reads the test player and keeps the waiting line out of the instructions', () => {
    const run = parseRpt([' 0:00:00 RWT RUN ID r', ' 0:00:01 RWT IMPORT WAITING for a BLUFOR player to connect (up to 600 s)', ' 0:00:09 RWT IMPORT TESTPLAYER Mantia (Alpha 1-1)', ' 0:00:10 RWT AUTO start at 10 s'].join('\n'))
    expect(run.testPlayer).toBe('Mantia (Alpha 1-1)')
    expect(run.instructions).toEqual([])
    expect(run.started).toBe(true)
  })
})

describe('known script errors', () => {
  it('sets the ACRE acre_player error apart and still counts others', () => {
    const rpt = [
      ' 5:00:19 Error in expression <qf"',
      'params [["_loadout", getUnitLoadout acre_player, [[], objNull, "", configNul>',
      ' 5:00:19   Error position: <acre_player, [[], objNull, "", configNul>',
      ' 5:00:19   Error Undefined variable in expression: acre_player',
      ' 5:00:19 File \\idi\\acre\\addons\\api\\fnc_filterUnitLoadout.sqf..., line 20',
      ' 5:00:20 Error in expression <foo>',
      ' 5:00:20   Error Undefined variable in expression: _bar',
      ' 5:00:20 File \\x\\rw\\addons\\core\\fn_x.sqf..., line 3'
    ].join('\n')
    const run = parseRpt(rpt)
    expect(run.knownErrors).toHaveLength(1)
    expect(run.scriptErrors).toBe(1)
    // Another error just before the ACRE one is still counted.
    const before = parseRpt([' 1 Error in expression <foo>', ' 1   Error Undefined variable in expression: _bar', rpt].join('\n'))
    expect(before.scriptErrors).toBe(2)
    expect(before.knownErrors).toHaveLength(1)
  })
})

describe('resultsFromRpt', () => {
  it('gives exit 0 for a clean run, 1 for a failed directive, 2 when it never started', () => {
    expect(resultsFromRpt(parseRpt(simulateGame(importText, [], 'r').rpt), 'r', false).exitCode).toBe(0)
    expect(resultsFromRpt(parseRpt(simulateGame(importText, [['destroy', 'nope']], 'r').rpt), 'r', false).exitCode).toBe(1)
    expect(resultsFromRpt(parseRpt(''), 'r', true).exitCode).toBe(2)
    const cut = simulateGame(importText, [], 'r').rpt.split('\n').slice(0, 3).join('\n')
    expect(resultsFromRpt(parseRpt(cut), 'r', true).exitCode).toBe(3)
  })
})

describe('BattlEye RCon', () => {
  it('round-trips a packet and rejects a bad checksum', () => {
    const p = bePacket(0x01, Buffer.from([0x00, 0x41]))
    expect(readBePacket(p)).toEqual({ type: 0x01, payload: Buffer.from([0x00, 0x41]) })
    p[2] = p[2]! ^ 0xff
    expect(readBePacket(p)).toBeUndefined()
  })

  it('logs in, sends the command and joins a multi-part answer', async () => {
    const server = createSocket('udp4')
    const got: string[] = []
    server.on('message', (msg, from) => {
      const p = readBePacket(msg)!
      const reply = (b: Buffer) => server.send(b, from.port, from.address)
      if (p.type === 0x00) {
        reply(bePacket(0x00, Buffer.from([p.payload.toString() === 'secret' ? 0x01 : 0x00])))
        // A server message in between, which must be acknowledged.
        reply(bePacket(0x02, Buffer.concat([Buffer.from([7]), Buffer.from('hello')])))
      } else if (p.type === 0x02) got.push(`ack ${p.payload[0]}`)
      else if (p.type === 0x01) {
        got.push(p.payload.subarray(1).toString())
        reply(bePacket(0x01, Buffer.concat([Buffer.from([p.payload[0]!, 0x00, 2, 1]), Buffer.from('world')])))
        reply(bePacket(0x01, Buffer.concat([Buffer.from([p.payload[0]!, 0x00, 2, 0]), Buffer.from('hello ')])))
      }
    })
    await new Promise<void>((r) => server.bind(0, '127.0.0.1', () => r()))
    const port = server.address().port
    try {
      expect(await rconCommand({ host: '127.0.0.1', port, password: 'secret' }, 'players')).toBe('hello world')
      expect(got).toContain('players')
      expect(got).toContain('ack 7')
      await expect(rconCommand({ host: '127.0.0.1', port, password: 'wrong' }, 'players')).rejects.toThrow(/refused the password/)
    } finally {
      server.close()
    }
  })
})

describe('server details', () => {
  const sealer = { available: () => true, seal: (s: string) => `sealed:${s}`, open: (s: string) => s.replace(/^sealed:/, '') }

  it('writes a form when there is none, and refuses the form unfilled', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rwbm-srv-')), 'e2e-server.json')
    expect(loadServerConfig(file, sealer)).toHaveProperty('problem')
    expect(existsSync(file)).toBe(true)
    expect(loadServerConfig(file, sealer)).toHaveProperty('problem')
  })

  it('seals typed passwords in the file the first time and reads them back', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rwbm-srv-')), 'e2e-server.json')
    writeFileSync(file, JSON.stringify({ files: { host: 'ftp.example', user: 'me', password: 'f1' }, rcon: { port: 2310, password: 'r1' } }))
    const first = loadServerConfig(file, sealer)
    expect('config' in first && first.config.files).toEqual({ protocol: 'sftp', host: 'ftp.example', port: 22, user: 'me', password: 'f1', secure: false })
    expect('config' in first && first.config.rcon).toEqual({ host: 'ftp.example', port: 2310, password: 'r1' })
    const saved = readFileSync(file, 'utf8')
    expect(saved).not.toMatch(/"password"/)
    expect(saved).toMatch(/sealed:f1/)
    const again = loadServerConfig(file, sealer)
    expect('config' in again && again.config.rcon.password).toBe('r1')
  })
})

describe('playOnServer', () => {
  it('uploads the mission, loads it, and reads the run out of the server RPT', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rwbm-srv-'))
    const serverRoot = join(root, 'server')
    mkdirSync(join(serverRoot, 'mpmissions', 'RWT_old.rtbf_tien_giang'), { recursive: true })
    writeFileSync(join(serverRoot, 'mpmissions', 'RWT_older.rtbf_tien_giang.pbo'), 'x')
    writeFileSync(join(serverRoot, 'mpmissions', 'RW_Test.rtbf_tien_giang.pbo'), 'kept')
    mkdirSync(join(serverRoot, 'profiles'), { recursive: true })
    const rptFile = join(serverRoot, 'profiles', 'server_1.rpt')
    writeFileSync(rptFile, 'old lines\nError in expression <x>\n')
    const missionDir = join(root, 'RW_Test.rtbf_tien_giang')
    mkdirSync(join(missionDir, 'rwt'), { recursive: true })
    writeFileSync(join(missionDir, 'rw_import.txt'), importText)
    writeFileSync(join(missionDir, 'rwt', 'autorun.txt'), 'import')

    const files = new LocalFiles(serverRoot)
    let loaded = ''
    let polls = 0
    const sim = simulateGame(importText, [['destroy', 'destroy_1']], 'rid')
    const run = await playOnServer({
      files,
      config: config(),
      missionDir,
      worldName: 'rtbf_tien_giang',
      runId: 'rid',
      tag: 'abc',
      runMinutes: 1,
      log: () => {},
      load: async (m) => {
        loaded = m
      },
      pollMs: 0,
      sleep: async () => {
        // The game writes its run in two pieces, as a real server would over a few polls.
        polls++
        const lines = [' 0:00:00 RWT RUN ID rid', ...sim.rpt.split('\n')]
        const half = Math.floor(lines.length / 2)
        if (polls === 1) appendFileSync(rptFile, lines.slice(0, half).join('\n') + '\n')
        if (polls === 2) appendFileSync(rptFile, lines.slice(half).join('\n') + '\n')
      }
    })
    expect(loaded).toBe('RWT_abc.rtbf_tien_giang')
    expect(existsSync(join(serverRoot, 'mpmissions', 'RWT_old.rtbf_tien_giang'))).toBe(false)
    expect(existsSync(join(serverRoot, 'mpmissions', 'RWT_older.rtbf_tien_giang.pbo'))).toBe(false)
    expect(readFileSync(join(serverRoot, 'mpmissions', 'RW_Test.rtbf_tien_giang.pbo'), 'utf8')).toBe('kept')
    const packed = readPbo(readFileSync(join(serverRoot, 'mpmissions', 'RWT_abc.rtbf_tien_giang.pbo')))
    expect(packed.files.map((f) => f.name)).toEqual(['rw_import.txt', 'rwt\\autorun.txt'])
    expect(packed.files[0]!.data.toString()).toBe(importText)
    expect(run.timedOut).toBe(false)
    expect(run.rptFile).toBe('server_1.rpt')
    const parsed = parseRpt(run.rpt)
    expect(parsed.scriptErrors).toBe(0)
    expect(parsed.export).toBe(sim.export)
    expect(parsed.directives).toEqual([{ verb: 'destroy', target: 'destroy_1', ok: true, detail: 'simulated' }])
  })

  it('times out with nothing when the run never starts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rwbm-srv-'))
    const missionDir = join(root, 'RW_Test.rtbf_tien_giang')
    mkdirSync(missionDir, { recursive: true })
    let t = 0
    const run = await playOnServer({
      files: new LocalFiles(join(root, 'server')),
      config: config(),
      missionDir,
      worldName: 'rtbf_tien_giang',
      runId: 'rid',
      tag: 'x',
      runMinutes: 1,
      log: () => {},
      load: async () => {},
      pollMs: 0,
      now: () => t,
      sleep: async () => {
        t += 30_000
      }
    })
    expect(run).toEqual({ rpt: '', timedOut: true })
  })
})

describe('packPbo', () => {
  it('packs a folder that reads back whole, with backslash paths and a checksum', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rwbm-pbo-'))
    mkdirSync(join(dir, 'rwt', 'functions'), { recursive: true })
    writeFileSync(join(dir, 'mission.sqm'), 'version=54;')
    writeFileSync(join(dir, 'rwt', 'functions', 'fn_a.sqf'), Buffer.from([0, 1, 2, 255]))
    const pbo = packPbo(filesOf(dir), { prefix: 'm' })
    const back = readPbo(pbo)
    expect(back.properties).toEqual({ prefix: 'm' })
    expect(back.files.map((f) => f.name)).toEqual(['mission.sqm', 'rwt\\functions\\fn_a.sqf'])
    expect(back.files[1]!.data).toEqual(Buffer.from([0, 1, 2, 255]))
    pbo[30] = pbo[30]! ^ 1
    expect(() => readPbo(pbo)).toThrow()
  })
})
