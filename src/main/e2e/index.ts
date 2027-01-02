// End-to-end campaign test (docs/E2E_TESTS.md). Started by `npm run e2e`; runs in Electron with no window.
// It plays a whole campaign through the app's own API, the same calls the player's screens make: the campaign is
// created, the world laid out, missions planned and their orders written by the AI, each day's rw_import.txt written
// and played, by RW_2's unattended runner in Arma (--game rw2) or by a stand-in (--game simulated), the export read
// back, and the debrief, the overnight stop (RON) and the close of each mission run. It checks the exchange at
// every step and writes a report to e2e-runs/<runId>/.
//
// It never writes inside RW_2: rw_import.txt and the directives go to the run folder here, and RW_2's runner copies
// them into its own temporary mission copy.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, ipcMain, safeStorage } from 'electron'
import { registerAiIpc, registerAiJobsIpc } from '../ai/ipc'
import { KeyStore } from '../ai/keyStore'
import { AiSettingsStore } from '../ai/settingsStore'
import { registerIpc } from '../ipc'
import { CALL_OUT_TEST_KEY } from '../../shared/aiCallOut'
import { seedBundledMaps } from '../bundledMaps'
import { registerMapIpc } from '../mapLibrary'
import { setPortraitFolder } from '../portraits'
import { registerMissionIpc } from '../missions'
import { registerTocMapIpc } from '../tocMap'
import { PlayerAccessService, registerPlayerAccessIpc } from '../playerAccess'
import { OpenBoardsService } from '../openBoards'
import { CampaignStore } from '../storage/campaignStore'
import { MapStore } from '../storage/mapStore'
import { makeApi, type Invoke } from '../../shared/apiChannels'
import type { RwbmApi } from '../../shared/api'
import { startingCampaignAssets } from '../../shared/assets/campaign'
import type { AggressorId } from '../../shared/aggressors'
import { getGuidance } from '../../shared/guidance'
import { acceptedFor, gradeRank, intelBehind, isLiveItem, isStale, onMap } from '../../shared/briefing'
import { getProfile, type ProfileId } from '../../shared/profiles'
import { emplacedCount, firstCycleOf, ronSaveCount, startingGameTime, type Mission } from '../../shared/mission'
import { buildWorld, closeCycle, generateSingle, prepareMission, remainOvernight, type RunResult, type Words } from '../../shared/runThrough'
import { setUpSingle, singleKinds } from '../../shared/single'
import { OWN_TARGET, pointsOf } from '../../shared/leadTarget'
import { TARGET_KINDS } from '../../shared/recipes'
import { readImport, validateImport } from '../../shared/rw2/importDocument'
import { checkExport, readExport } from '../../shared/rw2/exportDocument'
import { FIXED_RESULT_IDS } from '../../shared/rw2/contract'
import { systemFor } from '../../shared/rw2/registry'
import { directivesFor, EXIT_CODES, EXPECTED_WARNINGS, sortWarnings, expectedAfter, NO_RESULT, parseRpt, resultsFromRpt, rolledAbsent, runFolderOf, simulateGame, writeDirectives, type Directive, type HarnessResults, type RptRun } from '../../shared/e2e/harness'
import { recordHookScript, rptChecks } from '../../shared/e2e/rptChecks'
import { analysePerf, judgeRow, parsePerf, perfMarkdown, perfRowName, type PerfAnalysis } from '../../shared/e2e/perf'
import { gridOf } from '../../shared/mapSearch'
import { enemyPositions } from '../../shared/landings'
import { closeAnswers, FALSE_WORDS, feintPlan, landingChecks, rowsOf, type FeintPlan } from '../../shared/e2e/feints'
import { perfCoverage, perfDraft, perfMapOf, type PerfCoverage } from '../../shared/e2e/perfMission'
import { compositionsIn } from '../../shared/compositions'
import { countSent, nextInRotation, rotationGuidance, rotationLibrary, type CompositionCounts } from '../../shared/e2e/compositionRotation'
import { draftToMission } from '../../shared/aiDraft'
import { writeSqf, type SqfValue } from '../../shared/sqf/codec'
import { mapSet } from '../../shared/mapSets'
import { mapToolsFor } from '../mapTools'
import { filesOf, packPbo } from '../pbo'
import { checkServer, CONFIG_FILE, connectFiles, loadServerConfig, playOnServer, type Sealer, type ServerConfig } from './server'

// ---- Options

interface Options {
  // rw2: RW_2's runner in Arma on this PC; rw2-server: the same mission played on a dedicated server (server.ts).
  game: 'simulated' | 'rw2' | 'rw2-server'
  rw2: string
  // The campaign's maps (--maps: a list, or a joined set's id such as mo_cay); `map` is the first, where the world is
  // laid out first and a performance run plays. With several, the world is laid out on each of `worldMaps` and each
  // mission is put on the next of `missionMaps` in turn (the S-3 Shop's area of operations).
  map: string
  maps: string[]
  worldMaps: string[]
  missionMaps: string[]
  profile: ProfileId
  aggressor: AggressorId
  missions: number
  ron: boolean
  cap: number
  cycleLimit: number
  name: string
  guidance: string
  preset?: string
  noBuild: boolean
  resume?: string
  // Stop once each day's rw_import.txt is written, for someone else to run the game (the first joint run with RW_2).
  handoff: boolean
  // A finished RW_2 run folder to take the game's results from, for the mission now in play.
  take?: string
  // Only check that the dedicated server can be reached (SFTP and RCon), then stop. Costs nothing.
  serverCheck: boolean
  // The performance test (docs/E2E_TESTS.md, "Performance"): no AI; a mission of RW_2 systems built by the app,
  // played, and the server's load read for each one.
  perf: boolean
  // perf: the systems to spawn (default every one the app can build), how many of each, one run per system, metres
  // between their sites, and the seconds the runner stays at each visit and contact when it can be told (-PerfFile).
  systems?: string[]
  copies: number
  isolated: boolean
  // Metres between the performance test's patches; undefined leaves it to perfDraft (1200, closer for every composition).
  spacing?: number
  dwell: number
  contactDwell: number
  // perf: answer convoys and Logistics Routes as a planner would, so the app's road checks are what is tested.
  asPlanner: boolean
  // Compositions in the performance test: 'some' gives each system that takes one a composition that fits (the default),
  // 'all' puts every composition the campaign may use on the map once, 'none' keeps the mod's own sites.
  compositions: 'some' | 'all' | 'none'
  // Campaign runs: ask the planner for the compositions sent least often so far (compositionRotation.ts). On unless
  // --no-rotation.
  rotate: boolean
  // perf --at a,b: put each system at these 8-digit grids instead of patches it suits, so the app's moves off roads
  // and water are tested at ground chosen for it (the mortar-on-water fix, 2026-12-01).
  at?: string[]
  // On the first day of the first mission with a RON, the test player emplaces a claymore and a mine (directive
  // `emplace`), so the next day tests Emplaced Munitions carried over the night.
  emplace: boolean
  // --sensor: on the first day of the first mission the test player plants two MINISIDs and a relay and recovers one
  // (directive `sensor`); the app must keep the two, file a reading when an enemy moves past one, and send them back
  // in the next import on the map (the next day, or the next mission).
  sensor: boolean
  // --remains: on the first day of the first mission the test player dies at two grids and his second body is put in
  // an ACE body bag (directives `die` and `bag`, RW_2's Remains module), so the export reports one body and one bag;
  // the next import on the map must send both back, and RW_2 put them in place. `die` needs a multiplayer run, so with
  // --game rw2 the runner plays on a local dedicated server (-Dedicated).
  remains: boolean
  // --feints: on the night out of the first mission the test team reports a real and a feint landing near enemy
  // positions and one of each far off, and one more feint far off at close (shared/e2e/feints.ts); the closed
  // mission's landings, the enemy's beliefs and the after action report are checked against the app's rules.
  feints: boolean
  // --detect: on every day with a Static Defense in spawn mode `detected`, the test player is revealed at its first
  // site after the tour (directive `contact`), and its result must show it detected and its guns spawned.
  detect: boolean
  // --set-ron: the test player sets a RON at the end of each day a night out follows (the runner's `ron` directive)
  // and answers "Move Team to RON?" on the next day (`ronmove`), so the RON saves are tested across the night.
  setRon: boolean
  // --record <Drewski toolkit folder>: install the Drewski Replay recorder into each mission copy through RW_2's
  // runner hook (test-run.ps1 -MissionHook), so the host's RPT holds a recording (docs/RW2_REPLAY_RECORDER_IDEA.md).
  // A recorded run's performance figures are not for ranking. The folder may also be given as DREWSKI_REPLAY_PATH.
  record?: string
  // --call-out [leave]: the game master is told to send a call-out after every finished mission (CALL_OUT_TEST_KEY);
  // the test team answers each, or with `leave` says Not Tonight and the driver checks the next world turn took it.
  // A SEAL campaign is given a home base at the map's centre if it has none, since a mortar hunt needs one.
  callOut?: 'answer' | 'leave'
  // perf: the time of day the game starts (HH:MM), and the seconds between Logistics Route loads.
  time?: string
  loadInterval?: number
  single?: string
  kind?: string
  followOn?: { missionType: string; targetKind: string }
  startDate?: string
  planRule?: string
  planStep?: { missionType: string; session: number; about: string }
  // --single: the team going out and its people (comma-separated); a test team when not given.
  team?: string
  members?: string[]
  // --play-single <ids or names, comma-separated>: issue and play single missions already made (by --single or the
  // Single Mission Generator), one day each, and bring the results back.
  playSingle?: string[]
}

function options(argv: string[]): Options {
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const flag = (name: string) => argv.includes(`--${name}`)
  const given = arg('game')
  const game = given === 'rw2' || given === 'rw2-server' ? given : 'simulated'
  // A list of maps, or a joined set's id standing for its tiles.
  const listOf = (text: string | undefined) =>
    (text ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .flatMap((x) => mapSet(x)?.tiles.map((t) => t.map) ?? [x])
  const maps = listOf(arg('maps'))
  const map = arg('map') ?? maps[0] ?? 'rtbf_tien_giang'
  const all = maps.length > 0 ? [map, ...maps.filter((m) => m !== map)] : [map]
  const pick = (name: string) => {
    const chosen = listOf(arg(name))
    return chosen.length > 0 ? chosen : all
  }
  return {
    game,
    rw2: resolve(arg('rw2') ?? process.env.RW2_PATH ?? join(process.cwd(), '..', 'RW_2')),
    map,
    maps: all,
    worldMaps: pick('world-maps'),
    missionMaps: pick('mission-maps'),
    profile: (arg('profile') ?? 'seal') as ProfileId,
    // A performance run fields both enemies unless one is named, so every faction's classnames are spawned.
    aggressor: (arg('aggressor') ?? (flag('perf') ? 'nva_vc' : 'vc')) as AggressorId,
    missions: Math.max(1, Number(arg('missions') ?? 2)),
    ron: !flag('no-ron'),
    cap: Number(arg('cap') ?? 20),
    cycleLimit: Number(arg('cycle-limit') ?? 8),
    name: arg('name') ?? '',
    guidance:
      arg('guidance') ??
      'Automated end-to-end test campaign. Lay out a modest, believable starting picture so missions can be planned at once.',
    preset: arg('preset'),
    // The runner rebuilds the mod unless told not to; the default is not to, so the build in Finished\RW_2 is used.
    noBuild: !flag('build'),
    resume: arg('resume'),
    handoff: flag('handoff'),
    take: arg('take'),
    serverCheck: flag('server-check'),
    perf: flag('perf'),
    systems: arg('systems')?.split(',').map((x) => x.trim()).filter(Boolean),
    copies: Math.max(1, Math.min(10, Number(arg('copies') ?? 1) || 1)),
    isolated: flag('isolated'),
    spacing: arg('spacing') ? Math.max(500, Number(arg('spacing')) || 1200) : undefined,
    dwell: Math.max(25, Number(arg('dwell') ?? 60) || 60),
    contactDwell: Math.max(25, Number(arg('contact-dwell') ?? 120) || 120),
    asPlanner: flag('as-planner'),
    rotate: !flag('no-rotation'),
    compositions: flag('no-compositions') ? 'none' : arg('compositions') === 'all' ? 'all' : 'some',
    at: arg('at')?.split(',').map((x) => x.trim()).filter(Boolean),
    emplace: flag('emplace'),
    sensor: flag('sensor'),
    remains: flag('remains'),
    feints: flag('feints'),
    detect: flag('detect'),
    setRon: flag('set-ron'),
    record: flag('record') ? resolve(arg('record') && !arg('record')!.startsWith('--') ? arg('record')! : (process.env.DREWSKI_REPLAY_PATH ?? '')) : undefined,
    callOut: flag('call-out') ? (arg('call-out') === 'leave' ? 'leave' : 'answer') : undefined,
    time: /^\d{2}:\d{2}$/.test(arg('time') ?? '') ? arg('time') : undefined,
    loadInterval: Number(arg('load-interval')) >= 60 ? Number(arg('load-interval')) : undefined,
    // --single <mission type>: plan that many single missions of the type (--missions, default 2) with no game, and
    // check each holds a system the type needs (its needsSystems in guidance/<profile>.json).
    single: arg('single'),
    // --kind <target kind | all>: with --single, the kind each mission is about (mission recipes); all plans --missions
    // of each kind the type may be about. Without it, the type's first kind.
    kind: arg('kind'),
    // --follow-on <type>/<kind> (or <type>:<kind>, which Electron refuses with exit 127 before the driver starts): during mission 1's first night out, the game master gives the team a follow-on of that
    // type and kind (as by hand, missions:followOn) when the staff gave none, 600 m east of its first task; the next day
    // is drafted again and the FRAGO written. Tests a follow-on whose target is no player task (an ambush party).
    followOn: /^[a-z0-9-]+[:/][A-Za-z0-9]+$/.test(arg('follow-on') ?? '') ? { missionType: arg('follow-on')!.split(/[:/]/)[0]!, targetKind: arg('follow-on')!.split(/[:/]/)[1]! } : undefined,
    // --start-date YYYY-MM-DD: the game's first day instead of the profile's (SR-71 recovery needs 1968 or later).
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(arg('start-date') ?? '') ? arg('start-date') : undefined,
    // --plan-rule "<text>": a campaign plan holding that one direction for the game master, set when the campaign is
    // made (plan:set), as the Game Master would on the Campaign Plan screen. Tests a path the AI seldom takes on its own
    // (an air strike between missions, which only an approved proposal files a Covey report for).
    planRule: arg('plan-rule')?.trim() || undefined,
    // --plan-step <type>@<session> [--plan-step-about "<words>"]: one step in that plan, a mission of that type due from
    // that session (the staff are asked for it when it comes due), so a type the staff seldom choose is offered.
    planStep: /^[a-z0-9-]+@\d+$/.test(arg('plan-step') ?? '') ? { missionType: arg('plan-step')!.split('@')[0]!, session: Number(arg('plan-step')!.split('@')[1]), about: arg('plan-step-about')?.trim() || `A ${arg('plan-step')!.split('@')[0]} mission (E2E test step).` } : undefined,
    team: arg('team'),
    members: arg('members')?.split(',').map((m) => m.trim()).filter(Boolean),
    // npm on Windows passes a name with spaces as ^E2E^ SINGLE^ ...: the carets are dropped.
    playSingle: arg('play-single')?.replace(/\^/g, '').split(',').map((m) => m.trim()).filter(Boolean)
  }
}

// ---- Report

type Level = 'pass' | 'fail' | 'warn' | 'info'
interface Check {
  level: Level
  what: string
  detail?: string
}

interface Session {
  n: number
  missionNo: number
  day: number
  cycle: number
  lastDay: boolean
  folder: string
  importFile?: string
  directivesFile?: string
  // The game's results have been taken in.
  played?: boolean
  // The lead or tasking accepted before playing (day 1).
  accepted?: string
  instructions: { id: string; type: string; label: string }[]
  directives: Directive[]
  gameExit?: number
  gameOutcome?: string
  rpt?: RptRun
  // The server's load during the run, from the RPT (perf.ts).
  perf?: PerfAnalysis
  // The runner's -PerfFile, and minutes added to the run's timeout for longer visits and contacts.
  perfFile?: string
  extraMinutes?: number
  checks: Check[]
}

interface Report {
  // --call-out leave: the call-outs left to another unit that a world turn was seen to take (kept across a resume).
  callOutsTaken?: number[]
  runId: string
  started: string
  finished?: string
  options: Options
  campaignId?: string
  campaignName?: string
  stages: { stage: string; ok: boolean; message: string; cost: number; seconds: number }[]
  setup: Check[]
  sessions: Session[]
  after: { missionNo: number; checks: Check[] }[]
  totalCost: number
  stopped?: string
  orders: { missionNo: number; title: string; text: string }[]
  tasking: string[]
  journal: string[]
  record: string[]
  teamId?: number
  party?: number[]
  // Wreck sites standing when each mission began, by mission number.
  wrecksBefore: Record<number, number>
  // The maps the world has been laid out on so far, in order.
  worldLaid?: string[]
  // A performance run: which RW_2 systems it covers and how, and what could not be placed.
  perf?: { coverage: PerfCoverage[]; skipped: string[]; helpers: string[]; notes: string[] }
}

const icon: Record<Level, string> = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', info: 'INFO' }

// One field of an SQF row of pairs ([[key, value], ...]), as RW_2 writes its export rows.
const rowField = (row: SqfValue, key: string): SqfValue | undefined => (Array.isArray(row) ? (row.find((p) => Array.isArray(p) && p[0] === key) as SqfValue[] | undefined)?.[1] : undefined)

function markdown(r: Report): string {
  const all = [...r.setup, ...r.sessions.flatMap((s) => s.checks), ...r.after.flatMap((a) => a.checks)]
  const count = (l: Level) => all.filter((c) => c.level === l).length
  const lines: string[] = []
  const checkLines = (checks: Check[]) => checks.forEach((c) => lines.push(`- **${icon[c.level]}** ${c.what}${c.detail ? `  \n  ${c.detail.replace(/\n/g, '\n  ')}` : ''}`))
  lines.push(r.perf ? `# Performance test ${r.runId}` : `# End-to-end campaign test ${r.runId}`, '')
  const gameName: Record<string, string> = { rw2: 'RW_2 in Arma (test-run.ps1 -Mode import)', 'rw2-server': 'RW_2 on the dedicated server (test-run.ps1 -PrepareOnly, SFTP and RCon)', simulated: 'simulated (no Arma)' }
  lines.push(`- Game: **${gameName[r.options.game] ?? r.options.game}**`)
  if (r.options.record) lines.push(`- **Recorded** with the Drewski Replay recorder (${r.options.record}): the recorder adds load, so this run's performance figures are not for ranking.`)
  lines.push(`- Campaign: ${r.campaignName ?? '-'} (${r.campaignId ?? '-'}), ${r.options.profile} vs ${r.options.aggressor} on ${(r.options.maps ?? [r.options.map]).join(', ')}${(r.options.maps ?? []).length > 1 ? ` (${r.options.maps.length} maps in one campaign)` : ''}`)
  lines.push(`- Started ${r.started}, finished ${r.finished ?? '-'}`)
  lines.push(`- AI cost: $${r.totalCost.toFixed(2)} (cap $${r.options.cap})`)
  lines.push(`- Checks: ${count('pass')} pass, ${count('fail')} fail, ${count('warn')} warn, ${count('info')} info`)
  if (r.stopped) lines.push('', `**The run stopped early:** ${r.stopped}`)
  lines.push('', '## AI stages', '', '| Stage | OK | Cost | Time | Message |', '|---|---|---|---|---|')
  r.stages.forEach((s) => lines.push(`| ${s.stage} | ${s.ok ? 'yes' : '**no**'} | $${s.cost.toFixed(2)} | ${Math.round(s.seconds)} s | ${s.message.replace(/\|/g, '/').replace(/\n/g, ' ')} |`))
  lines.push('', '## Setup', '')
  checkLines(r.setup)
  for (const s of r.sessions) {
    lines.push('', `## Session ${s.n}: mission ${s.missionNo}, day ${s.day}, cycle ${s.cycle}${s.lastDay ? ' (last day)' : ' (RON follows)'}`, '')
    lines.push(`Folder: \`${s.folder}\``, '')
    lines.push(`Instructions (${s.instructions.length}): ${s.instructions.map((i) => `\`${i.id}\``).join(', ')}`, '')
    if (s.accepted) lines.push(`Briefing: ${s.accepted}`, '')
    lines.push(`Directives: ${s.directives.length ? s.directives.map(([v, t]) => `${v} \`${t}\``).join(', ') : 'none'}`, '')
    if (s.gameExit !== undefined) lines.push(`Game: exit ${s.gameExit} (${EXIT_CODES[s.gameExit] ?? 'unknown'}), ${s.gameOutcome ?? ''}`, '')
    checkLines(s.checks)
    if (s.perf) lines.push('', ...perfMarkdown(s.perf, `Server performance, session ${s.n}`))
  }
  if (r.perf) {
    lines.push('', '## Systems covered', '')
    const how: Record<PerfCoverage['how'], string> = { spawned: 'spawned by the test', baseline: 'placed in RW_Test, running in every run (part of the baseline)', 'hand placed': 'placed by hand in Eden; not tested', excluded: 'never used by the app; not tested', unclassified: '**not classified: add it to perfMission.ts**' }
    for (const kind of Object.keys(how) as PerfCoverage['how'][]) {
      const these = r.perf.coverage.filter((c) => c.how === kind)
      if (these.length) lines.push(`- ${how[kind]}: ${these.map((c) => c.label).join(', ')}`)
    }
    if (r.perf.helpers.length) lines.push(`- Area patrols added only so a contact has an OPFOR group to find the player: ${r.perf.helpers.join(', ')}`)
    if (r.perf.skipped.length) lines.push('', '**Not placed:**', '', ...r.perf.skipped.map((x) => `- ${x}`))
    if (r.perf.notes.length) lines.push('', ...r.perf.notes.map((x) => `- ${x}`))
  }
  for (const a of r.after) {
    lines.push('', `## After mission ${a.missionNo}`, '')
    checkLines(a.checks)
  }
  lines.push('', '## How it reads', '', 'For judging whether the campaign comes off naturally.', '')
  if (r.tasking.length) lines.push('### Taskings and leads', '', ...r.tasking.map((t) => `- ${t}`), '')
  for (const o of r.orders) lines.push(`### Order, mission ${o.missionNo}: ${o.title.split('\n')[0]}`, '', o.text, '')
  if (r.journal.length) lines.push('### Unit Journal', '', ...r.journal, '')
  if (r.record.length) lines.push('### Campaign Record (game master)', '', ...r.record, '')
  return lines.join('\n')
}

// ---- The run

async function main(): Promise<number> {
  const opt = options(process.argv)
  const root = process.cwd()
  const serverFile = join(app.getPath('userData'), CONFIG_FILE)
  const sealer: Sealer = {
    available: () => safeStorage.isEncryptionAvailable(),
    seal: (plain) => safeStorage.encryptString(plain).toString('base64'),
    open: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64'))
  }
  if (opt.serverCheck || process.argv.includes("--upload-mission")) {
    const loaded = loadServerConfig(serverFile, sealer)
    if ('problem' in loaded) {
      console.log(loaded.problem)
      return 1
    }
    console.log(`Server details: ${serverFile}`)
    const f = loaded.config.files
    let files: Awaited<ReturnType<typeof connectFiles>>
    try {
      files = await connectFiles(f)
      console.log(`OK  ${f.protocol.toUpperCase()}: logged in to ${f.host}:${f.port}.`)
    } catch (e) {
      console.log(`BAD ${f.protocol.toUpperCase()}: cannot log in to ${f.host}:${f.port}: ${(e as Error).message}`)
      return 1
    }
    try {
      // --upload-mission <folder>: pack a mission folder and put it into the server's mpmissions as <name>.pbo.
      const upload = process.argv[process.argv.indexOf('--upload-mission') + 1]
      if (process.argv.includes('--upload-mission')) {
        const local = resolve(upload ?? '')
        const name = local.split(/[\\/]/).pop() ?? ''
        if (!upload || !existsSync(local) || !statSync(local).isDirectory()) return (console.log(`No mission folder at ${local}.`), 1)
        if (!/^[^.]+\.[A-Za-z0-9_]+$/.test(name)) return (console.log(`${name} is not a mission folder name (<name>.<world>).`), 1)
        // A copy with the test's flag would start a test run as soon as the server loaded it.
        if (existsSync(join(local, 'rwt', 'autorun.txt'))) return (console.log(`${local} holds rwt\\autorun.txt, which would start a test run on load; not uploaded.`), 1)
        // Packed: the Host Havoc panel lists only .pbo missions. An unpacked folder of the same name is removed, so the
        // server never sees the mission twice.
        const dir = loaded.config.missionsDir
        await files.removeDir(`${dir}/${name}`).catch(() => undefined)
        const pbo = packPbo(filesOf(local))
        await files.putFile(pbo, `${dir}/${name}.pbo`)
        const there = (await files.list(dir)).find((e) => e.name === `${name}.pbo`)
        console.log(`Uploaded ${name}.pbo (${pbo.length} bytes) to ${dir}; the server lists it at ${there?.size ?? '?'} bytes.`)
        return 0
      }
      return (await checkServer(loaded.config, files, (l) => console.log(l))) ? 0 : 1
    } finally {
      files.close()
    }
  }
  // --resume <runId> carries on a run that stopped (or handed a game over) where it left off: its campaign, its
  // report and its options stand, so nothing already paid for is paid for again.
  // Two runs started in the same second must not share a folder (one would write over the other's report): the
  // folder is made at once, and a second run that finds it taken waits for the next second.
  const runId = opt.resume ?? newRunId(join(root, 'e2e-runs'))
  const runDir = join(root, 'e2e-runs', runId)
  if (opt.resume && !existsSync(join(runDir, 'report.json'))) {
    console.error(`No run ${opt.resume} to resume in ${join(root, 'e2e-runs')}.`)
    return 1
  }
  mkdirSync(runDir, { recursive: true })
  const logFile = join(runDir, 'log.txt')
  const log = (line: string) => {
    const stamped = `[${new Date().toLocaleTimeString()}] ${line}`
    console.log(stamped)
    writeFileSync(logFile, stamped + '\n', { flag: 'a' })
  }
  const report: Report = opt.resume
    ? (JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')) as Report)
    : { runId, started: new Date().toISOString(), options: opt, stages: [], setup: [], sessions: [], after: [], totalCost: 0, orders: [], tasking: [], journal: [], record: [], wrecksBefore: {} }
  if (opt.resume) {
    // The campaign's shape comes from the run being resumed; how this sitting runs (game, handoff, take) from now.
    // Only what is given on this command line changes; the rest (the game above all) stays as the run was started.
    const given = (name: string) => process.argv.includes(`--${name}`)
    report.options = {
      ...report.options,
      take: opt.take,
      ...(given('game') ? { game: opt.game } : {}),
      ...(given('handoff') ? { handoff: true } : {}),
      ...(given('cap') ? { cap: opt.cap } : {}),
      ...(given('missions') ? { missions: opt.missions } : {}),
      ...(given('rw2') ? { rw2: opt.rw2 } : {}),
      ...(given('build') ? { noBuild: false } : {}),
      ...(given('preset') ? { preset: opt.preset } : {})
    }
    Object.assign(opt, report.options)
    // A run started before --maps was one map.
    if (!report.options.maps) Object.assign(opt, { maps: [opt.map], worldMaps: [opt.map], missionMaps: [opt.map] })
    delete report.stopped
    delete report.finished
  }
  const save = () => {
    writeFileSync(join(runDir, 'report.json'), JSON.stringify(report, null, 2))
    writeFileSync(join(runDir, 'report.md'), markdown(report))
  }
  log(opt.perf ? `Performance run ${runId}: game ${opt.game}. Report: ${runDir}` : `End-to-end run ${runId}${opt.resume ? ' (resumed)' : ''}: game ${opt.game}${opt.handoff ? ' (hand-off)' : ''}, ${opt.missions} mission(s)${opt.ron ? ', first with a RON' : ''}, cap $${opt.cap}. Report: ${runDir}`)

  // The app's main process, as index.ts sets it up, with every IPC handler kept so the driver can call it.
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
    handlers.set(channel, fn)
    handle(channel, fn as Parameters<typeof handle>[1])
  }) as typeof ipcMain.handle
  const dataDir = app.getPath('userData')
  const campaigns = new CampaignStore(join(dataDir, 'campaigns'), join(dataDir, 'snapshots'))
  const maps = new MapStore(join(dataDir, 'maps'))
  registerMapIpc(maps)
  const missions = registerMissionIpc(campaigns, maps, join(dataDir, 'snapshots'))
  const access = registerIpc(campaigns, (id) => missions.workingTeamOf(id), (id) => missions.leadCycle(id))
  registerTocMapIpc(campaigns, maps, missions, access)
  // No Player Access store and never a real GitHub token: a test run must not be able to publish anything.
  registerPlayerAccessIpc(
    new PlayerAccessService(campaigns, maps, missions, new OpenBoardsService(campaigns, undefined, () => true), undefined, {
      webDir: join(root, 'out', 'web'),
      tokenStore: new KeyStore(join(runDir, 'no-github-token.bin'), { isAvailable: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => '' })
    })
  )
  await seedBundledMaps(maps, join(root, 'resources', 'maps'))
  setPortraitFolder(join(root, 'resources', 'portraits'))
  const keys = new KeyStore(join(dataDir, 'ai', 'api-key.bin'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (encrypted) => safeStorage.decryptString(encrypted)
  })
  const aiSettings = new AiSettingsStore(join(dataDir, 'ai', 'settings.json'))
  registerAiIpc(keys, aiSettings)
  registerAiJobsIpc(campaigns, missions, keys, aiSettings, maps)
  const invoke: Invoke = async (channel, ...args) => {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`No handler for ${channel}`)
    return fn({ sender: undefined }, ...args)
  }
  const api: RwbmApi = makeApi(invoke)

  // ---- Before anything is paid for: can the game side run at all?
  const runner = join(opt.rw2, 'tools', 'test-run.ps1')
  const staticCheck = join(opt.rw2, 'tools', 'static_check.py')
  if (opt.game === 'rw2' && !opt.handoff && !opt.take) {
    if (!existsSync(runner)) return stop(`RW_2's runner was not found at ${runner}.`)
    if (!/ImportFile/.test(readFileSync(runner, 'utf8'))) return stop("RW_2's runner has no import mode yet (test-run.ps1 takes no -ImportFile). Run with --game simulated, or --handoff, until it does.")
    if (armaRunning()) return stop('Arma 3 is already running. Close it first.')
  }
  let server: ServerConfig | undefined
  if (opt.game === 'rw2-server' && !opt.handoff && !opt.take) {
    if (!existsSync(runner)) return stop(`RW_2's runner was not found at ${runner}.`)
    if (!/PrepareOnly/.test(readFileSync(runner, 'utf8'))) return stop("RW_2's runner cannot prepare a mission for a server yet (test-run.ps1 takes no -PrepareOnly; see docs/RW2_SERVER_RUNNER_REQUEST.md).")
    const loaded = loadServerConfig(serverFile, sealer)
    if ('problem' in loaded) return stop(loaded.problem)
    server = loaded.config
    try {
      const files = await connectFiles(server.files)
      const reachable = await checkServer(server, files, (l) => log(`  ${l}`))
      files.close()
      if (!reachable) return stop('The server check failed (see the log); nothing was paid for.')
    } catch (e) {
      return stop(`Cannot log in to the server's files (${server.files.protocol}): ${(e as Error).message}`)
    }
  }
  // --record: the hook that installs the recorder into each mission copy.
  let missionHook: string | undefined
  if (opt.record !== undefined && (opt.game === 'rw2' || opt.game === 'rw2-server') && !opt.handoff && !opt.take) {
    const installer = join(opt.record, 'recorder', 'Install-Recorder.ps1')
    if (!opt.record || !existsSync(installer)) return stop(`--record needs the Drewski Replay toolkit folder (with recorder\Install-Recorder.ps1): --record <folder>, or DREWSKI_REPLAY_PATH. Not found: ${installer}`)
    if (!/MissionHook/.test(readFileSync(runner, 'utf8'))) return stop("RW_2's runner takes no -MissionHook yet, so the recorder cannot be put into the mission copy.")
    missionHook = join(runDir, 'record-hook.ps1')
    writeFileSync(missionHook, recordHookScript(installer))
    if (!opt.resume) report.setup.push({ level: 'info', what: `Recording with the Drewski Replay recorder from ${opt.record} (RW_2's runner hook installs it into each mission copy).` })
  } else if (opt.record !== undefined && !opt.resume) report.setup.push({ level: 'warn', what: '--record works only with --game rw2 or rw2-server; nothing is recorded.' })
  const python = findPython()
  const canStaticCheck = existsSync(staticCheck) && /--import/.test(readFileSync(staticCheck, 'utf8')) && python !== undefined
  if (!opt.resume) report.setup.push({ level: 'info', what: canStaticCheck ? `RW_2's static check will check each import (${python}).` : "RW_2's static check cannot check a single import yet (no --import option, or no Python); skipped." })

  // The campaign in play: set below for a campaign run, by perfRun for a performance run. issueSession and playIssued
  // read it.
  let id = ''
  // The performance test spends nothing on the AI and needs no key.
  if (opt.perf) return await perfRun()

  const ai = await api.aiStatus()
  if (!ai.hasKey || !ai.settings.enabled) return stop('The AI is not set up: save a key and switch AI on in Settings first.')
  // The key is saved encrypted for the app; this proves it can be read and used from here before anything is made.
  const connection = await api.testAiConnection()
  if (!connection.ok) return stop(`The AI connection test failed: ${connection.message}`)
  if (!opt.resume) report.setup.push({ level: 'pass', what: `AI connected: ${ai.settings.model}, effort ${ai.settings.effort}.` })
  if (opt.single) return await singleRun(opt.single)
  if (opt.playSingle) return await playSingleRun(opt.playSingle)

  function stop(message: string): number {
    report.stopped = message
    log(`STOPPED: ${message}`)
    report.finished = new Date().toISOString()
    save()
    return 1
  }

  // ---- Single missions of one type, planned with no game (--single): does the planner field what the type needs?
  async function singleRun(type: string): Promise<number> {
    const guidance = getGuidance(opt.profile)
    const choice = guidance.missionTypes.find((t) => t.id === type)
    if (!choice) return stop(`No mission type "${type}" for ${opt.profile}: ${guidance.missionTypes.map((t) => t.id).join(', ')}.`)
    const needs = choice.needsSystems ?? []
    const profile = getProfile(opt.profile)
    const words: Words = { briefer: profile.briefer.title, order: guidance.order.document }
    let failed = 0
    let planned = 0
    // Mission recipes: the kinds to plan. --kind all takes each kind the type may be about; one named is checked.
    const offered = singleKinds(opt.profile, type)
    if (opt.kind && opt.kind !== 'all' && !offered.some((k) => k.kind === opt.kind)) return stop(`"${opt.kind}" is not a kind a single ${type} may be about: ${offered.map((k) => k.kind).join(', ') || 'none'}.`)
    const kinds: (string | undefined)[] = opt.kind === 'all' && offered.length > 0 ? offered.map((k) => k.kind) : [opt.kind && opt.kind !== 'all' ? opt.kind : offered[0]?.kind]
    const plan = kinds.flatMap((kind) => Array.from({ length: opt.missions }, () => kind))
    for (let n = 1; n <= plan.length; n++) {
      const wantKind = plan[n - 1]
      if (report.totalCost >= opt.cap) {
        log(`The cap ($${opt.cap}) is reached; stopping after ${n - 1} mission(s).`)
        break
      }
      const map = opt.missionMaps[(n - 1) % opt.missionMaps.length]!
      const created = await api.createCampaign({ name: `E2E SINGLE ${runId} ${n}`, profileId: opt.profile, aggressorId: opt.aggressor, maps: [map], assets: startingCampaignAssets(opt.aggressor), gameTime: startingGameTime(opt.startDate ?? profile.period.start), kind: 'single' })
      if (!created.ok) return stop(`Single mission ${n} could not be created: ${created.message}`)
      id = created.campaign.id
      const set = await setUpSingle(api, created.campaign, { missionType: type, notes: '', team: opt.team || 'RT Test', members: opt.members ?? ['Test One', 'Test Two'], ...(wantKind ? { targetKind: wantKind } : {}) })
      if (!set.ok) return stop(`Single mission ${n} could not be set up: ${set.message}`)
      await api.enterCampaign(id, 'dev')
      log(`AI: single mission ${n} of ${plan.length}, ${choice.label}${wantKind ? ` about ${wantKind}` : ''}, on ${map}`)
      const r = await generateSingle(api, id, words, (line) => log(`  ${line}`))
      report.totalCost = Math.round((report.totalCost + r.cost) * 100) / 100
      log(`  -> ${r.ok ? 'ok' : 'FAILED'}: ${r.message} ($${r.cost.toFixed(2)}, total $${report.totalCost.toFixed(2)})`)
      const mission = (await api.mission(id))!.mission
      const types = mission.instructions.map((i) => i.type)
      const counts = [...new Set(types)].map((t) => { const k = types.filter((x) => x === t).length; return k > 1 ? `${t} x${k}` : t }).join(', ')
      const has = needs.length === 0 || needs.some((t) => types.includes(t))
      // The first system a type needs is the one it is mainly built on (a foot patrol for a prisoner snatch): one with only the others is a warning.
      const level: Level = !r.ok || !has ? 'fail' : needs.length > 0 && !types.includes(needs[0]!) ? 'warn' : 'pass'
      if (level !== 'pass') failed++
      planned++
      const what = `Single mission ${n} on ${map} ("${mission.title}"): ${r.ok ? '' : `planning failed (${r.message}); `}${has ? 'has' : 'LACKS'} ${needs.join(' or ') || 'nothing needed'}. Systems: ${counts || 'none'}.`
      report.setup.push({ level, what })
      log(`  ${icon[level]} ${what}`)
      // Mission recipes: the plan holds the target (marked leadTarget OWN_TARGET, of one of the kind's systems), the
      // mission check finds nothing missing, and the order names no exact grid of it (a single mission's target has
      // no lead square, so it is named by the kind's words). Judging needs a game and a close: the campaign runs do it.
      if (wantKind) {
        const recipe = offered.find((k) => k.kind === wantKind)
        const view = (await api.mission(id))!
        const marked = mission.instructions.filter((i) => i.leadTarget === OWN_TARGET)
        const fits = marked.filter((i) => !recipe || recipe.systems.length === 0 || recipe.systems.includes(i.type))
        const kindKept = mission.targetKind === wantKind
        const missing = view.targetsMissing ?? 0
        const needsMark = (recipe?.systems.length ?? 0) > 0
        const held = kindKept && missing === 0 && (!needsMark || fits.length === 1)
        const order = mission.brief ? [mission.brief.title, ...mission.brief.sections.map((x) => `${x.heading}\n${x.body}`)].join('\n') : ''
        const exact = marked.flatMap((i) => pointsOf(i)).filter((g) => g.length === 8 && (order.includes(g) || order.includes(`${g.slice(0, 4)} ${g.slice(4)}`)))
        const words = TARGET_KINDS[wantKind]?.forPlayers ?? wantKind
        const recipeLevel: Level = !r.ok || !held || exact.length > 0 ? 'fail' : !order ? 'warn' : 'pass'
        if (recipeLevel !== 'pass' && level === 'pass') failed++
        const rw = `Recipe ${type}/${wantKind}: kind ${kindKept ? 'kept' : `NOT kept (${mission.targetKind ?? 'none'})`}; ${needsMark ? `${fits.length} target(s) marked of ${recipe!.systems.join(' or ')}${fits.map((i) => ` (${i.id} ${i.type} at ${i.grid})`).join('')}` : 'no target to place'}; ${missing} missing; order ${order ? `written (${order.length} chars, ${exact.length ? `EXACT GRID ${exact.join(', ')}` : 'no exact grid of the target'}; about "${words}")` : 'not written'}.`
        report.setup.push({ level: recipeLevel, what: rw })
        log(`  ${icon[recipeLevel]} ${rw}`)
      }
      save()
    }
    report.finished = new Date().toISOString()
    save()
    log(`Single ${type}: ${planned - failed} of ${planned} passed, $${report.totalCost.toFixed(2)}.`)
    return failed ? 1 : 0
  }

  // ---- Single missions already made, played (--play-single): each issued, played for one day by the game chosen
  // (--game), its export brought back, and its Bright Light airman and after action report checked.
  async function playSingleRun(wanted: string[]): Promise<number> {
    const all = (await api.listCampaigns()) as { id: string; name: string; kind?: string }[]
    for (const [n, w] of wanted.entries()) {
      const found = all.filter((c) => c.id === w || c.name === w)
      if (found.length !== 1) {
        report.setup.push({ level: 'fail', what: `Single mission "${w}": ${found.length === 0 ? 'not found' : 'more than one has that name'}.` })
        continue
      }
      const c = found[0]!
      if (c.kind !== 'single') report.setup.push({ level: 'warn', what: `"${c.name}" is not a single mission; played as one day anyway.` })
      id = c.id
      report.campaignId = c.id
      report.campaignName = c.name
      await api.enterCampaign(id, 'dev')
      const before = (await api.mission(id))!.mission
      log(`Single mission ${n + 1} of ${wanted.length}: ${c.name} ("${before.title}") on ${before.map}`)
      const s = await issueSession(report.sessions.length + 1, n + 1, 1, true, undefined)
      if (!s.importFile) continue
      await playIssued(s)
      if (!s.played) continue
      const check = (level: Level, what: string) => {
        s.checks.push({ level, what })
        log(`  ${icon[level]} ${what}`)
      }
      // The Bright Light's airman: the face the app sent, and what the game reports of him.
      const view = (await api.mission(id))!
      for (const bl of before.instructions.filter((i) => i.type === 'brightlight')) {
        const sent = readFileSync(s.importFile, 'utf8')
        const face = String(bl.overrides.pilotFace ?? '')
        check(face && sent.includes(face) ? 'pass' : 'fail', `${bl.id}: the import sends the airman ${String(bl.overrides.pilotName ?? '-')} with face ${face || 'none'}.`)
        const result = readExport(readFileSync(join(s.folder, 'rw_export.txt'), 'utf8')).doc?.results.get(bl.id)
        const row = { status: result?.get('status'), pilotState: result?.get('pilotState'), pilotName: result?.get('pilotName') }
        // The stand-in game writes no pilot fields, so only RW_2 itself can judge them.
        const ok = row.status === 'rescued' && row.pilotState === 'extracted' && String(row.pilotName ?? '') === String(bl.overrides.pilotName ?? '')
        check(opt.game === 'simulated' ? 'info' : ok ? 'pass' : 'fail', `${bl.id}: the game reports status ${String(row.status ?? '-')}, pilot ${String(row.pilotState ?? '-')}, named ${String(row.pilotName ?? '-')} (want rescued, extracted, ${String(bl.overrides.pilotName ?? '-')}).`)
      }
      // A single mission stops at its results (its window has no After Action): what came back is listed.
      check('info', `The single mission holds ${view.results.length} result row(s), status ${view.mission.status}: ${view.results.filter((r) => r.known).map((r) => `${r.id} ${r.status ?? '-'}`).join(', ')}.`)
      save()
    }
    report.finished = new Date().toISOString()
    save()
    const failed = [...report.setup, ...report.sessions.flatMap((x) => x.checks)].filter((x) => x.level === 'fail').length
    log(`Single missions played: ${report.sessions.filter((x) => x.played).length} of ${wanted.length}, ${failed} failed check(s).`)
    return failed ? 1 : 0
  }

  // ---- The campaign, made once
  const profile = getProfile(opt.profile)
  const words: Words = { briefer: profile.briefer.title, order: getGuidance(opt.profile).order.document }
  if (!report.campaignId) {
    const name = opt.name || `E2E ${runId}`
    const created = await api.createCampaign({
      name,
      profileId: opt.profile,
      aggressorId: opt.aggressor,
      maps: opt.maps,
      assets: startingCampaignAssets(opt.aggressor),
      gameTime: startingGameTime(profile.period.start)
    })
    if (!created.ok) return stop(`The campaign could not be created: ${created.message}`)
    report.campaignId = created.campaign.id
    report.campaignName = name
    report.setup.push({ level: 'pass', what: `Campaign created: ${name} (${created.campaign.id}).` })
    if (opt.planRule || opt.planStep) {
      const steps = opt.planStep ? [{ id: 1, missionType: opt.planStep.missionType, about: opt.planStep.about, session: opt.planStep.session }] : []
      const rules = opt.planRule ? [{ id: 1, text: opt.planRule }] : []
      const planned = await api.setCampaignPlan(created.campaign.id, { steps, rules, settings: {}, world: '' })
      const parts = [...(opt.planRule ? [`direction "${opt.planRule}"`] : []), ...(opt.planStep ? [`step ${opt.planStep.missionType} from session ${opt.planStep.session}`] : [])].join(', ')
      report.setup.push({ level: planned.ok ? 'pass' : 'fail', what: `Campaign plan: ${planned.ok ? parts : planned.message}.` })
    }
    save()
  }
  id = report.campaignId
  await api.enterCampaign(id, 'dev')
  if (!(await api.world(id))) return stop(`Campaign ${id} was not found.`)
  if (opt.callOut) {
    campaigns.withDb(id, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(CALL_OUT_TEST_KEY, 'always'))
    const st = (await api.world(id))!.state
    if (getGuidance(opt.profile).callOut?.nearBase && !st.entity.some((e) => e.values.kind === 'base' && e.values.side === 'blufor')) {
      const size = maps.get(opt.maps[0]!)?.worldSize ?? 10240
      const half = String(Math.floor(size / 20)).padStart(4, '0')
      const base = await api.changeWorld(id, { op: 'create', table: 'entity', values: { name: 'Test Base', kind: 'base', side: 'blufor', status: 'active', theater: st.theater[0]?.id ?? 1, map: opt.maps[0]!, grid: `${half}${half}` } }, 'E2E: a home base for the mortar hunt')
      report.setup.push({ level: base.ok ? 'info' : 'fail', what: base.ok ? `A test home base at ${half} ${half}, for the mortar hunt.` : `The test home base could not be made: ${base.message}` })
    }
    report.setup.push({ level: 'info', what: `Call-outs: one after every mission; the team ${opt.callOut === 'leave' ? 'says Not Tonight' : 'answers each'}.` })
    save()
  }
  if (report.teamId === undefined) {
    const team = await api.changeWorld(id, { op: 'create', table: 'team', values: { name: 'RT Test', status: 'active' } }, 'E2E test team')
    if (!team.ok) return stop(`The team could not be created: ${team.message}`)
    const newTeam = Math.max(...team.state.team.map((t) => t.id))
    const people: number[] = []
    for (const person of ['One-Zero Test', 'One-One Test', 'One-Two Test', 'Point Test']) {
      const made = await api.changeWorld(id, { op: 'create', table: 'person', values: { name: person, team: newTeam, status: 'active' } }, 'E2E test team')
      if (!made.ok) return stop(`A team member could not be created: ${made.message}`)
      people.push(Math.max(...made.state.person.map((p) => p.id)))
    }
    report.teamId = newTeam
    report.party = people
    report.setup.push({ level: 'pass', what: `Team "RT Test" and ${people.length} people created.` })
    save()
  }
  const teamId = report.teamId
  const party = report.party ?? []
  // The per-cycle limit is a safety net under the run's own cap: setup and the first mission share cycle 1.
  await api.aiSetCycleLimit(id, opt.cycleLimit > 0 ? opt.cycleLimit : null)

  const spent = async () => Math.round(((await api.aiView(id))?.runs ?? []).reduce((s, r) => s + r.cost, 0) * 100) / 100
  const capReached = async () => {
    report.totalCost = await spent()
    return report.totalCost >= opt.cap
  }
  const stage = async (label: string, fn: (say: (l: string) => void) => Promise<RunResult>): Promise<RunResult> => {
    log(`AI: ${label}`)
    const t = Date.now()
    let result: RunResult
    try {
      result = await fn((l) => {
        log(`  ${l}`)
        // The app plans once more on its own when a plan comes back empty; the test still notes that it happened.
        if (/plan came back empty/.test(l)) report.setup.push({ level: 'warn', what: `${label}: the planner returned an empty plan; the app planned again.` })
      })
    } catch (e) {
      result = { ok: false, message: `Threw: ${(e as Error).stack ?? e}`, cost: 0 }
    }
    report.stages.push({ stage: label, ok: result.ok, message: result.message, cost: result.cost, seconds: (Date.now() - t) / 1000 })
    report.totalCost = await spent()
    log(`  -> ${result.ok ? 'ok' : 'FAILED'}: ${result.message} ($${result.cost.toFixed(2)}, total $${report.totalCost.toFixed(2)})`)
    save()
    return result
  }
  const cap = () => stop(`The spending cap of $${opt.cap} was reached ($${report.totalCost.toFixed(2)}).`)

  // ---- The world, laid out once on each map (Campaign Setup's "Add more to it" with the next map chosen)
  const enemiesNow = async () => (await api.world(id))!.state.entity.filter((e) => e.values.side === 'opfor').length
  // A run from before worldLaid was kept had its one map laid out already if it had enemies.
  if (!report.worldLaid) report.worldLaid = (await enemiesNow()) > 0 ? [opt.map] : []
  // Which map a record lies on: its own map field, or its area's.
  const mapOfRecord = (state: Awaited<ReturnType<typeof api.world>> & object, values: Record<string, unknown>) => {
    if (typeof values.map === 'string' && values.map) return values.map
    const area = state.state.area.find((a) => a.id === values.area)
    return typeof area?.values.map === 'string' ? area.values.map : ''
  }
  for (const worldMap of opt.worldMaps) {
    if (report.worldLaid.includes(worldMap)) continue
    if (await capReached()) return cap()
    const first = report.worldLaid.length === 0
    const label = first ? `Lay out the world and write the background (${worldMap})` : `Lay out the world on ${worldMap}`
    const world = await stage(label, (say) => buildWorld(api, id, worldMap, opt.guidance, say))
    if (!world.ok) return stop(`The world could not be laid out on ${worldMap}: ${world.message}`)
    const view = (await api.world(id))!
    const state = view.state
    const areasHere = state.area.filter((a) => a.values.map === worldMap).length
    const enemiesHere = state.entity.filter((e) => e.values.side === 'opfor' && mapOfRecord(view, e.values) === worldMap).length
    report.setup.push({
      level: areasHere > 0 && enemiesHere > 0 ? 'pass' : 'fail',
      what: `World laid out on ${worldMap}: ${areasHere} areas and ${enemiesHere} enemy entities there (${state.area.length} areas, ${state.entity.filter((e) => e.values.side === 'opfor').length} enemy entities in all).`
    })
    // The campaign's maps are one world: one theater for a joined set.
    if (opt.maps.length > 1 && !first) report.setup.push({ level: 'info', what: `Theaters after ${worldMap}: ${state.theater.length}.` })
    report.worldLaid.push(worldMap)
    save()
  }

  // ---- The missions, as a loop over the mission's own state, so a run picks up wherever it stopped.
  let take = opt.take
  let feints: FeintPlan | undefined
  let feintPrefill: { insertion: number; feint: number } | undefined
  let feintNight: { beliefs: number[]; at: string } | undefined
  for (let guard = 0; guard < 50; guard++) {
    const view = (await api.mission(id))!
    const m = view.mission
    const missionNo = report.after.length + 1
    const day = m.day ?? 1
    const lastDay = !(opt.ron && missionNo === 1 && day === 1)
    const current = report.sessions.at(-1)

    if (m.status === 'draft') {
      if (missionNo > opt.missions) break
      if (await capReached()) return cap()
      if (day === 1 && (m.instructions.length === 0 || !m.brief)) {
        // The S-3 Shop has the team and its people chosen before the mission is asked for, so the order is
        // written for the team that goes.
        if (m.team !== teamId || (m.party ?? []).length === 0) {
          const partySet = await api.setMissionParty(id, teamId, party)
          if (!partySet.ok) return stop(`The party could not be set: ${partySet.message}`)
        }
        // With several maps the S-3 Shop asks for the area of operations before the mission is planned: each mission
        // goes on the next of the mission maps in turn.
        if (opt.maps.length > 1 && m.instructions.length === 0) {
          const aoMap = opt.missionMaps[(missionNo - 1) % opt.missionMaps.length]!
          const now = (await api.mission(id))!.mission
          if (now.map !== aoMap) {
            const moved = await api.saveMission(id, { ...now, map: aoMap })
            if (!moved.ok) return stop(`Mission ${missionNo} could not be put on ${aoMap}: ${moved.message}`)
          }
          report.setup.push({ level: 'info', what: `Mission ${missionNo} is on ${aoMap}.` })
          save()
        }
        report.wrecksBefore[missionNo] = (await api.world(id))!.state.entity.filter((e) => e.values.kind === 'wreck').length
        // The composition rotation: the planner is asked, in the mission's guidance, for the compositions sent least
        // often across every run, so campaign runs work through the whole library over time.
        const coverageFile = join(root, 'e2e-runs', 'composition-coverage.json')
        const library = rotationLibrary(compositionsIn(startingCampaignAssets(opt.aggressor).map((f) => f.faction), opt.profile))
        const readCounts = (): CompositionCounts => {
          try {
            return existsSync(coverageFile) ? ((JSON.parse(readFileSync(coverageFile, 'utf8')) as { counts?: CompositionCounts }).counts ?? {}) : {}
          } catch {
            return {}
          }
        }
        let askedFor: string[] = []
        const unplanned = (await api.mission(id))!.mission
        if (opt.rotate && unplanned.instructions.length === 0 && unplanned.guidance.trim() === '') {
          const chosen = nextInRotation(library, readCounts())
          askedFor = chosen.map((c) => c.id)
          const asked = await api.saveMission(id, { ...unplanned, guidance: rotationGuidance(chosen) })
          if (!asked.ok) return stop(`Mission ${missionNo}: the composition rotation could not be put in its guidance: ${asked.message}`)
          report.setup.push({ level: 'info', what: `Mission ${missionNo}: the planner is asked for the compositions sent least often so far: ${askedFor.join(', ')}.` })
          save()
        }
        let prepared = await stage(`Mission ${missionNo}: reports, tasking, plan and order`, (say) => prepareMission(api, id, words, say))
        // A call-out left to another unit before this mission: the world turn just run should have taken it.
        // Read from the campaign itself, so a resumed run checks it too.
        if (opt.callOut === 'leave') {
          const b = await api.getBriefing(id)
          for (const left of b.ok ? b.briefing.missions.filter((m) => m.callOut?.handledElsewhere) : []) {
            const taken = left.callOut!.handledElsewhere === 'done'
            if (taken && (report.callOutsTaken ?? []).includes(left.id)) continue
            report.setup.push({ level: taken ? 'pass' : 'info', what: `Mission ${missionNo}: call-out #${left.id} left to another unit is ${taken ? 'taken by the world turn' : 'still pending (taken at the next full world turn)'}.` })
            if (taken) report.callOutsTaken = [...(report.callOutsTaken ?? []), left.id]
          }
          save()
        }
        // --call-out leave: the test team says Not Tonight, and gets its ordinary mission instead.
        if (prepared.ok && prepared.callOut && opt.callOut === 'leave') {
          const view = await api.mission(id)
          const left = await api.notTonight(id)
          if (!left.ok) return stop(`Mission ${missionNo}: Not Tonight was refused: ${left.message}`)
          report.setup.push({ level: 'pass', what: `Mission ${missionNo}: a call-out came in (${view?.callOut?.missionType}, "${view?.callOut?.target}" at ${view?.callOut?.grid}); the team said Not Tonight.` })
          save()
          prepared = await stage(`Mission ${missionNo}: reports, tasking, plan and order after Not Tonight`, (say) => prepareMission(api, id, words, say))
        }
        // A call-out came in after the last mission: the test team answers it, as a player would on most nights.
        if (prepared.ok && prepared.callOut) {
          const taken = await api.takeCallOut(id)
          if (!taken.ok) return stop(`Mission ${missionNo}: a call-out came in but could not be answered: ${taken.message}`)
          report.setup.push({ level: 'info', what: `Mission ${missionNo}: a call-out came in (${taken.callOut?.missionType ?? '?'}, ${taken.mission.map}); the team answered it.` })
          save()
          prepared = await stage(`Mission ${missionNo}: plan the call-out and write the order`, (say) => prepareMission(api, id, words, say))
          if (prepared.ok && prepared.callOut) return stop(`Mission ${missionNo}: the call-out was answered but the app still asked about it.`)
        }
        // SEAL Teams: the leads are in and the team selects one before the mission is planned, as the player does.
        if (prepared.ok && prepared.choose) {
          const picked = await selectLead(missionNo)
          if (!picked) return stop(`Mission ${missionNo}: the leads came in but none could be selected.`)
          prepared = await stage(`Mission ${missionNo}: plan the selected lead and write the order`, (say) => prepareMission(api, id, words, say))
          if (prepared.ok && prepared.choose) return stop(`Mission ${missionNo}: a lead was selected but the app still asked for one.`)
        }
        // The planner now and then answers with an empty plan; the player's way out is "Try again", so once here too.
        if (!prepared.ok && /No mission could be planned/.test(prepared.message)) {
          report.setup.push({ level: 'warn', what: `Mission ${missionNo}: the planner returned an empty plan; tried again.` })
          prepared = await stage(`Mission ${missionNo}: plan again after an empty plan`, (say) => prepareMission(api, id, words, say))
        }
        if (!prepared.ok) return stop(`Mission ${missionNo} could not be prepared: ${prepared.message}`)
        if (opt.rotate) {
          // What the plan sends, counted for the next runs (a later day sends the same sites, so day 1 only).
          const sent = (await api.mission(id))!.mission.instructions.map((i) => i.composition)
          const counts = countSent(readCounts(), sent)
          writeFileSync(coverageFile, JSON.stringify({ note: 'How often each composition has gone to the game in an e2e campaign run (npm run e2e). The planner is asked for the least sent first. Delete to start the rotation over.', counts }, null, 2) + '\n')
          const used = [...new Set(sent.filter((x): x is string => !!x))]
          const taken = askedFor.filter((x) => used.includes(x))
          const covered = library.filter((c) => (counts[c.id] ?? 0) > 0).length
          report.setup.push({
            level: 'info',
            what: `Mission ${missionNo} compositions: ${used.length ? used.join(', ') : 'none'}${askedFor.length ? ` (${taken.length} of the ${askedFor.length} asked for)` : ''}. Library covered by campaign runs so far: ${covered} of ${library.length}.`
          })
          save()
        }
        continue
      }
      const session = await issueSession(report.sessions.length + 1, missionNo, day, lastDay, current)
      save()
      const blocked = session.checks.find((c) => c.what.startsWith('STOP'))
      if (blocked) return stop(`Session ${session.n}: ${blocked.what.replace(/^STOP: /, '')}`)
      continue
    }

    if (m.status === 'issued') {
      if (!current || current.cycle !== m.cycle || !current.importFile) return stop(`Cycle ${m.cycle} is in play but this run has no record of issuing it.`)
      // The guide's next step: read the lead or tasking and accept it (select it, for leads) before playing.
      if (day === 1 && current.accepted === undefined) {
        current.accepted = await acceptItems(current, m, profile.briefer.flow)
        save()
      }
      if (opt.handoff && !take) {
        const lines = [
          `Session ${current.n} (mission ${missionNo}, day ${day}, cycle ${m.cycle}) is ready for the game.`,
          `  Import:     ${current.importFile}`,
          `  Directives: ${current.directivesFile ?? '(none)'}`,
          `  Run RW_2's runner on it, then continue with:`,
          `  npm run e2e -- --resume ${runId} --take <the runner's run folder>`
        ]
        lines.forEach(log)
        writeFileSync(join(runDir, 'HANDOFF.txt'), lines.join('\n') + '\n')
        report.stopped = `Handed over for the game: session ${current.n}, cycle ${m.cycle}. See HANDOFF.txt.`
        save()
        return 0
      }
      // Only what this play found may stop the run: a STOP from before (a static check failed, fixed on RW_2's side,
      // and the same import resumed) is history.
      const checksBefore = current.checks.length
      await playIssued(current, take)
      take = undefined
      save()
      const blocked = current.checks.slice(checksBefore).find((c) => c.what.startsWith('STOP'))
      if (blocked) return stop(`Session ${current.n}: ${blocked.what.replace(/^STOP: /, '')}`)
      continue
    }

    if (m.status === 'results') {
      if (await capReached()) return cap()
      if (!lastDay) {
        const landings = opt.feints && missionNo === 1 && day === 1 ? await planFeints() : undefined
        const night = await stage(`Mission ${missionNo}: remain overnight after day ${day}`, (say) => remainOvernight(api, id, { people: party.map((p) => ({ id: p, status: 'active' })), hours: 24, ...(landings ? { landings } : {}) }, say))
        if (!night.ok) return stop(`The RON failed: ${night.message}`)
        if (opt.followOn && missionNo === 1 && day === 1) await forcedFollowOn(opt.followOn)
      } else {
        const prefill = view.debrief?.prefill
        const answers = opt.feints && missionNo === 1 && feints ? feintCloseAnswers(prefill) : prefill
        const closed = await stage(`Mission ${missionNo}: debrief and close`, (say) =>
          closeCycle(api, id, { notes: 'E2E test debrief.', people: party.map((p) => ({ id: p, status: 'active' })), entities: [], hours: 24, ...(answers ? { answers } : {}) }, say)
        )
        if (!closed.ok) return stop(`The mission could not be closed: ${closed.message}`)
        report.after.push({ missionNo, checks: [...(await afterChecks(missionNo, current!, report.wrecksBefore[missionNo] ?? 0)), ...(opt.feints && missionNo === 1 && feints ? await feintChecks() : [])] })
        save()
      }
      continue
    }
    return stop(`The mission is ${m.status}; the run cannot go on from there.`)
  }

  await readsLike()
  report.totalCost = await spent()
  report.finished = new Date().toISOString()
  save()
  const failed = [...report.setup, ...report.sessions.flatMap((s) => s.checks), ...report.after.flatMap((a) => a.checks)].filter((c) => c.level === 'fail').length
  log(`Done: ${failed} failed check(s), $${report.totalCost.toFixed(2)}. Report: ${join(runDir, 'report.md')}`)
  return failed > 0 ? 1 : 0

  // ---- The performance test: a mission of RW_2 systems built by the app (no AI), played, and the server's load read
  // for each one (docs/E2E_TESTS.md, "Performance"). One run with every system, or one run per system (--isolated).
  async function perfRun(): Promise<number> {
    // Handed over (--handoff): the run is written and someone else plays it; --resume <runId> --take <folder> reads
    // the game's run folder back. One run only, so not with --isolated.
    if (opt.resume) {
      const s = report.sessions.at(-1)
      if (!opt.take || !s?.importFile || s.rpt) return stop('A performance run is resumed only to take a handed-over game in: --resume <runId> --take <run folder>.')
      id = report.campaignId ?? ''
      await playIssued(s, opt.take)
      report.finished = new Date().toISOString()
      save()
      const fails = [...report.setup, ...report.sessions.flatMap((x) => x.checks)].filter((c) => c.level === 'fail').length
      log(`Performance test done: ${fails} failed check(s). Report: ${join(runDir, 'report.md')}`)
      return fails > 0 ? 1 : 0
    }
    if (opt.take) return stop('--take goes with --resume <runId>.')
    if (opt.handoff && opt.isolated) return stop('A handed-over performance run is one run: leave out --isolated.')
    const coverage = perfCoverage()
    const notes: string[] = []
    report.perf = { coverage, skipped: [], helpers: [], notes }
    const mapTools = mapToolsFor(maps)
    const terrain = mapTools.terrain(opt.map)
    if (!terrain) return stop(`The map ${opt.map} is not in the map library.`)
    const perfMap = perfMapOf(terrain)
    const canPerfFile = opt.game !== 'simulated' && existsSync(runner) && /PerfFile/.test(readFileSync(runner, 'utf8'))
    let perfFile: string | undefined
    if (canPerfFile) {
      perfFile = join(runDir, 'perf.txt')
      writeFileSync(perfFile, writeSqf([['dwell', opt.dwell], ['sample', 5], ['baseline', 60], ['contactDwell', opt.contactDwell], ['settle', 120]]), 'utf8')
      notes.push(`The runner was told to stay ${opt.dwell} s at each visit and ${opt.contactDwell} s at each contact, and to sample every 5 s (perf.txt).`)
    } else if (opt.game !== 'simulated') {
      notes.push("RW_2's runner takes no -PerfFile yet, so each visit and contact lasts its usual 25 s and the figures come from the Performance Monitor's minute samples only (docs/RW2_PERF_REQUEST.md).")
    }
    if (opt.game === 'rw2') notes.push("Played in single player on this PC: the FPS is this PC's, not the server's.")

    // The campaign, with no AI: only what an instruction needs (the enemy's assets, a team going out).
    const profile = getProfile(opt.profile)
    const name = opt.name || `E2E PERF ${runId}`
    const assets = startingCampaignAssets(opt.aggressor)
    const created = await api.createCampaign({ name, profileId: opt.profile, aggressorId: opt.aggressor, maps: [opt.map], assets, gameTime: startingGameTime(profile.period.start) })
    if (!created.ok) return stop(`The campaign could not be created: ${created.message}`)
    id = created.campaign.id
    report.campaignId = id
    report.campaignName = name
    report.setup.push({ level: 'pass', what: `Campaign created for the test: ${name} (${id}), ${opt.profile} vs ${opt.aggressor}.` })
    await api.enterCampaign(id, 'dev')
    const team = await api.changeWorld(id, { op: 'create', table: 'team', values: { name: 'RT Perf', status: 'active' } }, 'E2E performance test')
    if (!team.ok) return stop(`The team could not be created: ${team.message}`)
    const teamId = Math.max(...team.state.team.map((t) => t.id))
    const person = await api.changeWorld(id, { op: 'create', table: 'person', values: { name: 'Perf Test', team: teamId, status: 'active' } }, 'E2E performance test')
    if (!person.ok) return stop(`A team member could not be created: ${person.message}`)
    const party = [Math.max(...person.state.person.map((p) => p.id))]
    save()

    const wanted = opt.systems ?? coverage.filter((c) => c.how === 'spawned').map((c) => c.id)
    const runs = opt.isolated ? wanted.map((x) => [x]) : [wanted]
    log(`Performance test: ${wanted.length} system(s), ${opt.copies} of each, ${runs.length} run(s) on ${opt.game}.`)
    for (const [k, systems] of runs.entries()) {
      const plan = perfDraft(perfMap, {
        systems,
        copies: opt.copies,
        spacing: opt.spacing,
        profileId: opt.profile,
        asPlanner: opt.asPlanner,
        grids: opt.at,
        library: opt.compositions === 'none' ? [] : compositionsIn(assets.map((f) => f.faction), opt.profile),
        everyComposition: opt.compositions === 'all' && k === 0
      })
      report.perf.skipped.push(...plan.skipped)
      if (plan.compositions.length > 0) notes.push(`Run ${k + 1}, compositions from the library: ${plan.compositions.join('; ')}.`)
      report.perf.helpers.push(...plan.helpers)
      let view = (await api.mission(id))!
      if (view.mission.status !== 'draft') {
        const voided = await api.voidMission(id, 'Performance test: the next run.')
        if (!voided.ok) return stop(`The last run's mission could not be set aside: ${voided.message}`)
        view = (await api.mission(id))!
      }
      const state = (await api.world(id))!.state
      const { mission, dropped } = draftToMission(plan.reply, view.mission, assets, state, opt.profile, undefined, {
        everySystem: true,
        fields: (p, w) => mapTools.fields(opt.map, p, w),
        offRoad: (p, m, r, g) => mapTools.offRoad(opt.map, p, m, r, g),
        clearSpot: (p, r, g, avoid, awayBy, flatOnly, ring) => mapTools.clearSpot(opt.map, p, r, g, avoid, awayBy, flatOnly, ring),
        waterPath: (from, to) => mapTools.route(opt.map, from, to, 'boat')?.points,
        footPath: (from, to) => { const r = mapTools.route(opt.map, from, to, 'foot'); return r ? r.distance + r.start.offset + r.end.offset : undefined },
        roadChain: (from, anchor, stops, to, options) => mapTools.roadChain(opt.map, from, anchor, stops, to, options),
        nearRoad: (pos, kinds, within) => mapTools.nearRoad(opt.map, pos, kinds, within),
        nearChannel: (pos, least, most, within) => mapTools.nearChannel(opt.map, pos, least, most, within),
        nearWater: (pos, within) => mapTools.nearWater(opt.map, pos, within),
        nearHomes: (pos, radius, within) => mapTools.nearHomes(opt.map, pos, radius, within)
      })
      if (mission.instructions.length === 0) {
        report.perf.skipped.push(`${systems.join(', ')}: nothing could be built.`)
        continue
      }
      // --time: the game starts at that time of day (the weather section's defaultTime, written at issue from the
      // mission's clock), e.g. 22:00 for systems RW_2 runs only at night. --load-interval: seconds between supply loads.
      if (opt.time) {
        const day = (view.campaign?.gameTime ?? startingGameTime(profile.period.start)).slice(0, 10)
        mission.time = `${day}T${opt.time}`
        mission.sections = { ...mission.sections, weather: { defaultWeather: 'clear', ...(mission.sections.weather ?? {}) } }
      }
      if (opt.loadInterval) mission.instructions = mission.instructions.map((i) => (i.type === 'logisticsRoute' ? { ...i, overrides: { ...i.overrides, loadInterval: opt.loadInterval! } } : i))
      const saved = await api.saveMission(id, mission)
      if (!saved.ok) return stop(`The test mission could not be saved: ${saved.message}`)
      const partySet = await api.setMissionParty(id, teamId, party)
      if (!partySet.ok) return stop(`The party could not be set: ${partySet.message}`)
      const contacts: Directive[] = plan.contacts.map((grid): Directive => ['contact', grid])
      // --sensor: planted in the first run; the next run on the map (--isolated) must send them back.
      const plantAt = opt.sensor && k === 0 ? mission.instructions.find((i) => /^\d{8}$/.test(i.grid))?.grid : undefined
      const s = await issueSession(report.sessions.length + 1, k + 1, 1, true, undefined, [...contacts, ...(opt.remains && k === 0 ? remainsDirectives(mission) : []), ...(plantAt ? [['sensor', plantAt] as Directive] : [])])
      dropped.forEach((d) => s.checks.push({ level: 'info', what: `While building: ${d}` }))
      // Longer visits and contacts need longer than the runner's usual timeout.
      const count = mission.instructions.length
      s.extraMinutes = canPerfFile ? Math.ceil((count * (opt.dwell - 25) + contacts.length * opt.contactDwell + 60 + 120) / 60) + 2 : Math.ceil((contacts.length * 25) / 60) + 1
      if (perfFile) s.perfFile = perfFile
      save()
      const blocked = s.checks.find((c) => c.what.startsWith('STOP'))
      if (blocked) return stop(`Run ${k + 1}: ${blocked.what.replace(/^STOP: /, '')}`)
      if (opt.handoff) {
        const timeout = 10 + Math.ceil(0.5 * count) + (s.extraMinutes ?? 0)
        const lines = [
          `Performance run (session ${s.n}, ${count} instructions, ${contacts.length} contact(s)) is ready for the game.`,
          `  Import:     ${s.importFile}`,
          `  Directives: ${s.directivesFile ?? '(none)'}`,
          ...(perfFile ? [`  Perf file:  ${perfFile}   (pass as -PerfFile)`] : []),
          `  Timeout:    -TimeoutMin ${timeout}`,
          `  Run RW_2's runner on it, then continue with:`,
          `  npm run e2e -- --resume ${runId} --take <the runner's run folder>`
        ]
        lines.forEach(log)
        writeFileSync(join(runDir, 'HANDOFF.txt'), lines.join('\n') + '\n')
        report.stopped = `Handed over for the game: performance session ${s.n}. See HANDOFF.txt.`
        save()
        return 0
      }
      await playIssued(s)
      save()
      const failed = s.checks.find((c) => c.what.startsWith('STOP'))
      if (failed) return stop(`Run ${k + 1}: ${failed.what.replace(/^STOP: /, '')}`)
    }
    report.finished = new Date().toISOString()
    save()
    const fails = [...report.setup, ...report.sessions.flatMap((x) => x.checks)].filter((c) => c.level === 'fail').length
    log(`Performance test done: ${fails} failed check(s). Report: ${join(runDir, 'report.md')}`)
    return fails > 0 ? 1 : 0
  }

  // ---- One play session, first half: one day of a mission checked and written to rw_import.txt, with its directives.
  async function issueSession(n: number, missionNo: number, day: number, lastDay: boolean, before: Session | undefined, directives?: Directive[]): Promise<Session> {
    const view = (await api.mission(id))!
    const mission: Mission = view.mission
    const folder = join(runDir, `session-${n}-cycle-${mission.cycle}`)
    mkdirSync(folder, { recursive: true })
    const s: Session = {
      n,
      missionNo,
      day,
      cycle: mission.cycle,
      lastDay,
      folder,
      instructions: mission.instructions.map((i) => ({ id: i.id, type: i.type, label: i.label })),
      directives: [],
      checks: []
    }
    report.sessions.push(s)
    const check = (level: Level, what: string, detail?: string) => {
      s.checks.push({ level, what, ...(detail ? { detail } : {}) })
      log(`  ${icon[level]} ${what}${detail && level !== 'pass' ? ` -- ${detail.split('\n')[0]}` : ''}`)
    }
    log(`Session ${n}: mission ${missionNo}, day ${day}, cycle ${mission.cycle}, ${mission.instructions.length} instructions`)

    // What the night carried over from the day before.
    if (before && day > 1) {
      for (const [verb, target] of before.directives) {
        const ok = before.rpt?.directives.find((d) => d.target === target && d.verb === verb)?.ok
        if (!ok) continue
        const now = mission.instructions.find((i) => i.id === target)
        if (verb === 'kill') check(now ? 'fail' : 'pass', `Group ${target}, wiped out on day ${day - 1}, is ${now ? 'still sent' : 'left off'} on day ${day}.`)
        if (verb === 'destroy') {
          const takesStatus = systemFor('instruction', before.instructions.find((i) => i.id === target)?.type ?? '')?.settings.some((x) => x.key === 'status')
          if (!now) check('fail', `Objective ${target}, destroyed on day ${day - 1}, is missing on day ${day}.`)
          else if (!takesStatus) check('info', `Objective ${target} was destroyed on day ${day - 1}; its system has no status setting, so nothing can be carried.`)
          else check(now.overrides.status === 'destroyed' ? 'pass' : 'fail', `Objective ${target}, destroyed on day ${day - 1}, is sent as ${String(now.overrides.status ?? 'its default status')} on day ${day}.`)
        }
      }
      // Checked whenever munitions were emplaced, even when the directive failed on another count (a claymore's owner).
      if (before.directives.some(([v]) => v === 'emplace')) {
        const carried = emplacedCount(mission)
        check(carried > 0 ? 'pass' : 'fail', `Emplaced Munitions: ${carried} munition(s) left on day ${day - 1} are carried to day ${day}.`)
      }
      // Checked whenever a RON was set, even when the directive failed, since the export may still carry the save.
      if (before.directives.some(([v]) => v === 'ron')) {
        const saves = ronSaveCount(mission)
        check(saves > 0 ? 'pass' : 'fail', `RON System: ${saves} RON save(s) from day ${day - 1} are carried to day ${day}.`)
      }
      const kept = before.instructions.filter((i) => !before.directives.some(([v, t]) => v === 'kill' && t === i.id)).map((i) => i.id)
      const lost = kept.filter((k) => !mission.instructions.some((i) => i.id === k))
      check(lost.length === 0 ? 'pass' : 'warn', lost.length === 0 ? `Day ${day} keeps every instruction of day ${day - 1} under the same ID.` : `Day ${day} dropped instructions: ${lost.join(', ')}.`)
      const added = mission.instructions.filter((i) => !before.instructions.some((b) => b.id === i.id))
      check('info', added.length ? `The enemy's reaction added ${added.length} instruction(s) overnight: ${added.map((i) => `${i.id} (${i.type})`).join(', ')}.` : 'Nothing was added overnight.')
    }

    const errors = view.issues.filter((i) => i.level === 'error')
    if (errors.length) {
      check('fail', `STOP: the mission check has ${errors.length} error(s).`, errors.map((e) => e.message).join('\n'))
      return s
    }
    const warnings = view.issues.filter((i) => i.level === 'warning')
    // A performance mission puts every system in one mission on purpose, so the author's rules are broken there by design.
    if (warnings.length) check(opt.perf ? 'info' : 'warn', `The mission check has ${warnings.length} warning(s)${opt.perf ? " (expected: a performance mission holds every system, whatever the author's rules say)" : ''}.`, warnings.map((e) => e.message).join('\n'))
    const spaced = mission.instructions.filter((i) => /\s/.test(i.id))
    if (spaced.length) {
      check('fail', `STOP: instruction IDs with spaces: ${spaced.map((i) => `"${i.id}"`).join(', ')}.`)
      return s
    }

    // Issue: write rw_import.txt to this session's folder.
    const target = join(folder, 'rw_import.txt')
    const issued = missions.issue(id, new Date(), target)
    if (!issued.ok) {
      check('fail', `STOP: the mission could not be issued: ${issued.message}`)
      return s
    }
    const importText = readFileSync(target, 'utf8')
    const read = readImport(importText)
    const importIssues = [...read.issues, ...(read.doc ? validateImport(read.doc, { campaignId: id, map: mission.map, cycle: mission.cycle }) : [])]
    const importErrors = importIssues.filter((i) => i.level === 'error')
    check(importErrors.length ? 'fail' : 'pass', `rw_import.txt written (${importText.length} chars) and reads back${importErrors.length ? ' with errors' : ' cleanly'}.`, importIssues.map((i) => `${i.level}: ${i.message}`).join('\n') || undefined)
    // Sensors planted in an earlier session go back into this import (the same map: the test's maps are one campaign).
    if (report.sessions.some((x) => x.played && x.directives.some(([v]) => v === 'sensor'))) {
      const rows = read.doc?.settings.get('sensorSystem')?.get('sensors')
      const sent = Array.isArray(rows) ? rows.length : 0
      check(sent >= 2 ? 'pass' : 'fail', `Sensor System: ${sent} sensor(s) planted earlier are sent back in this import (want 2: the recovered one stays out).`)
    }

    // Remains left in an earlier session go back into this import (per map, like the sensors).
    const died = report.sessions.filter((x) => x.played).flatMap((x) => x.directives.filter(([v]) => v === 'die')).length
    if (died > 0) {
      const rows = read.doc?.settings.get('remains')?.get('remains')
      const sent = Array.isArray(rows) ? rows.length : 0
      check(sent >= died ? 'pass' : 'fail', `Remains: ${sent} body/bag row(s) left earlier are sent back in this import (want ${died}: each death's body, bagged or not).`, Array.isArray(rows) ? rows.map((r) => `${String(rowField(r, 'id'))} ${String(rowField(r, 'kind'))} at ${JSON.stringify(rowField(r, 'pos'))}`).join('\n') : undefined)
    }

    // Scripted outcomes for the day.
    s.directives = directives ?? directivesFor(
      mission.instructions.map((i) => ({ id: i.id, type: i.type, scenery: i.scenery, status: typeof i.overrides.status === 'string' ? i.overrides.status : undefined, leadTarget: i.leadTarget !== undefined })),
      lastDay
    )
    // Mission recipes: which instruction holds the lead's target, and what is scripted on it.
    {
      const marked = mission.instructions.filter((i) => i.leadTarget !== undefined)
      const on = (i: { id: string }) => s.directives.filter(([, t]) => t === i.id).map(([v]) => v).join('+') || 'nothing scripted'
      const kind = mission.targetKind ?? ''
      check('info', marked.length ? `Lead target(s): ${marked.map((i) => `${i.id} ${i.type} for item #${i.leadTarget}${i.followOn ? ' (follow-on)' : ''} at ${i.grid}: ${on(i)}`).join('; ')}.` : `No instruction holds a lead's target${kind ? ` (mission about ${kind})` : ''}.`)
    }
    // Remains: on day 1 of mission 1, before an emplace or a RON (the respawned player has the respawn loadout).
    if (opt.remains && !directives && missionNo === 1 && day === 1) s.directives.push(...remainsDirectives(mission))
    // Emplaced Munitions: placed on day 1 of mission 1 when it has a RON, at its first instruction's grid.
    if (opt.emplace && !directives && missionNo === 1 && day === 1 && !lastDay) {
      const at = mission.instructions.find((i) => /^\d{8}$/.test(i.grid))?.grid
      if (at) s.directives.push(['emplace', at])
    }
    // Sensor System: planted on day 1 of mission 1, at its first instruction's grid.
    if (opt.sensor && !directives && missionNo === 1 && day === 1) {
      const at = mission.instructions.find((i) => /^\d{8}$/.test(i.grid))?.grid
      if (at) s.directives.push(['sensor', at])
    }
    // Static Defense, detected mode: the guns spawn only once a crew-side group knows of a player, which a quiet visit
    // never gives them. A contact at the first site reveals the test player to every OPFOR group within 800 m.
    if (opt.detect && !directives) {
      const killed = s.directives.filter(([v]) => v === 'kill').map(([, t]) => t)
      for (const i of detectedDefenses(mission)) {
        const at = detectSite(i, mission, killed)
        if (at && !s.directives.some(([v, t]) => v === 'contact' && t === at)) s.directives.push(['contact', at])
      }
    }
    // RON System: on a day that ends in a night out, the player sets a RON last (it leaves them there); on the day
    // after, they answer "Move Team to RON?" when the import carried a save.
    if (opt.setRon && !directives) {
      if (day > 1 && ronSaveCount(mission) > 0) s.directives.push(['ronmove', '-'])
      if (!lastDay) {
        const at = mission.instructions.find((i) => /^\d{8}$/.test(i.grid))?.grid
        if (at) s.directives.push(['ron', at])
      }
    }
    const directivesFile = join(folder, 'directives.txt')
    if (s.directives.length) {
      writeFileSync(directivesFile, writeDirectives(s.directives), 'utf8')
      s.directivesFile = directivesFile
    }
    s.importFile = target

    // RW_2's offline check of the file.
    if (canStaticCheck) {
      const r = spawnSync(python!, [staticCheck, '--import', target], { encoding: 'utf8', cwd: opt.rw2 })
      writeFileSync(join(folder, 'static_check.txt'), `${r.stdout ?? ''}\n${r.stderr ?? ''}`)
      const fails = (r.stdout ?? '').split(/\r?\n/).filter((l) => /^\s*FAIL/.test(l))
      check(r.status === 0 ? 'pass' : 'fail', `RW_2 static check of the import: exit ${r.status}.`, fails.join('\n') || undefined)
      if (r.status !== 0) {
        check('fail', 'STOP: the import failed RW_2\'s static check, so it was not sent to Arma.')
        return s
      }
    }

    return s
  }

  // ---- Second half: the day played (simulated, by RW_2's runner, or taken from a run folder someone else ran) and its
  // export checked and brought back into the campaign.
  async function playIssued(s: Session, take?: string): Promise<void> {
    const mission = (await api.mission(id))!.mission
    const { folder, n } = s
    const target = s.importFile!
    const directivesFile = s.directivesFile
    const importText = readFileSync(target, 'utf8')
    const sentIds = readImport(importText).doc?.instructions.map((i) => i.id) ?? []
    const check = (level: Level, what: string, detail?: string) => {
      s.checks.push({ level, what, ...(detail ? { detail } : {}) })
      log(`  ${icon[level]} ${what}${detail && level !== 'pass' ? ` -- ${detail.split('\n')[0]}` : ''}`)
    }
    log(`Session ${n}: playing cycle ${mission.cycle}${take ? ` from ${take}` : ` (${opt.game})`}`)

    // Play it.
    let results: HarnessResults | undefined
    let rptText = ''
    let fileExport: string | undefined
    if (take) {
      const taken = takeRunFolder(take)
      if ('problem' in taken) {
        check('fail', `STOP: ${taken.problem}`)
        return
      }
      results = taken.results
      rptText = taken.rpt
      fileExport = taken.export
    } else if (opt.game === 'simulated') {
      const sim = simulateGame(importText, s.directives, `${runId}_s${n}`)
      const game = join(folder, 'game')
      mkdirSync(game, { recursive: true })
      writeFileSync(join(game, 'arma.rpt'), sim.rpt)
      writeFileSync(join(game, 'results.json'), JSON.stringify(sim.results, null, 2))
      if (sim.export) writeFileSync(join(game, 'rw_export.txt'), sim.export)
      results = sim.results
      rptText = sim.rpt
      fileExport = sim.export || undefined
    } else if (opt.game === 'rw2-server') {
      const played = await runOnServer(target, directivesFile, `${runId}_s${n}`, folder, sentIds.length, mission.map, s.extraMinutes ?? 0, s.perfFile)
      if ('problem' in played) {
        check('fail', `STOP: ${played.problem}`)
        return
      }
      results = played.results
      rptText = played.rpt
    } else {
      const played = await runRw2(target, directivesFile, `${runId}_s${n}`, folder, sentIds.length, s.extraMinutes ?? 0, s.perfFile)
      if ('problem' in played) {
        check('fail', `STOP: ${played.problem}`)
        return
      }
      results = played.results
      rptText = played.rpt
      fileExport = played.export
    }
    s.gameExit = results?.exitCode
    s.gameOutcome = results?.outcome
    const rpt = parseRpt(rptText)
    s.rpt = rpt
    // RW_2's own lines in the host's RPT: the export copies After Action reads, the spawn lines, and the recording.
    if (opt.game !== 'simulated') {
      for (const c of rptChecks({ rpt: rptText, campaignId: id, cycle: mission.cycle, sent: sentIds, runnerExport: fileExport, recorded: missionHook !== undefined }).checks) check(c.level, c.what, c.detail)
    }
    // Each contact is there to set off the instruction at its grid (perfMission.ts puts it there).
    const contactFor = Object.fromEntries(s.directives.filter(([v]) => v === 'contact').flatMap(([, grid]) => mission.instructions.filter((i) => i.grid === grid).slice(0, 1).map((i) => [grid, { id: i.id, type: i.type }])))
    s.perf = analysePerf(parsePerf(rptText), contactFor)
    if (s.perf.source !== 'none') {
      const r = s.perf.run
      check('info', `Server performance (${s.perf.source === 'runner' ? "runner's samples" : 'Performance Monitor, rough'}): FPS average ${r.fpsAvg ?? '-'}, lowest ${r.fpsMin ?? '-'}, at most ${r.peakAi ?? '-'} AI and ${r.peakVehicles ?? '-'} vehicles.`)
      for (const row of s.perf.rows) {
        const level = judgeRow(row)
        if (level === 'warn' || level === 'fail') check(level, `Server FPS during ${perfRowName(row)}: average ${row.fpsAvg ?? '-'}, lowest ${row.fpsMin ?? '-'}.`)
      }
    } else if (opt.perf) check('warn', 'No performance lines in the RPT: is the Performance Monitor module still in RW_Test?')

    // What the game did with it.
    check(rpt.started && rpt.done ? 'pass' : 'fail', `The game run ${rpt.done ? 'finished' : 'did not finish'} (exit ${results?.exitCode ?? '?'}: ${EXIT_CODES[results?.exitCode ?? -1] ?? results?.outcome ?? 'unknown'}).`)
    if (rpt.testPlayer) check('info', `The server run used ${rpt.testPlayer} as the test player.`)
    if (rpt.importErrors.some((e) => /no player connected/.test(e))) check('fail', 'Nobody joined a BLUFOR slot on the server within 600 s, so nothing was visited. Someone must be connected for a server run.')
    else if (rpt.importErrors.length) check('fail', 'The game rejected the import.', rpt.importErrors.join('\n'))
    if (!rpt.loaded) check('fail', 'The game never logged that it loaded the import.')
    else {
      check(rpt.loaded.campaignId === id && rpt.loaded.cycle === mission.cycle ? 'pass' : 'fail', `The game loaded campaign ${rpt.loaded.campaignId}, cycle ${rpt.loaded.cycle}, ${rpt.loaded.count} instructions.`)
      if (rpt.loaded.count !== sentIds.length) check('fail', `The game loaded ${rpt.loaded.count} instructions; ${sentIds.length} were sent.`)
    }
    const reported = new Set(rpt.instructions.map((i) => i.id))
    const unreported = sentIds.filter((i) => !reported.has(i))
    if (unreported.length) check('fail', `No PASS/WARN/ERROR/SKIP line for: ${unreported.join(', ')}.`)
    for (const i of rpt.instructions) {
      if (i.status === 'WARN') {
        const { expected, other } = sortWarnings(i.warnings)
        if (other.length || !expected.length) check('fail', `RW_2 warned about ${i.id} (${i.type}).`, i.warnings.join('\n'))
        else check('warn', `RW_2 warned about ${i.id} (${i.type}), as expected.`, expected.map((w) => `${w} (${EXPECTED_WARNINGS.find((e) => e.pattern.test(w))!.why})`).join('\n'))
      }
      else if (i.status === 'ERROR') check('fail', `RW_2 reported an error for ${i.id} (${i.type}).`, i.detail)
      else if (i.status === 'SKIP') check('info', `RW_2 skipped ${i.id} (${i.type}): ${i.detail}`)
    }
    const passed = rpt.instructions.filter((i) => i.status === 'PASS').length
    if (passed) check('pass', `${passed} of ${sentIds.length} instructions spawned with no warning.`)
    const globalWarnings = rpt.globalWarnings.length ? rpt.globalWarnings : (results?.globalWarnings ?? [])
    if (globalWarnings.length) check('warn', `RW_2 raised ${globalWarnings.length} warning(s) that name no instruction.`, globalWarnings.join('\n'))
    for (const label of new Set(rpt.knownErrors)) check('info', `Known script error, ${rpt.knownErrors.filter((k) => k === label).length} time(s): ${label}.`)
    if (rpt.scriptErrors) check('fail', `${rpt.scriptErrors} script error(s) in the RPT.`, rpt.scriptErrorLines.join('\n'))
    const typeOf = (t: string) => s.instructions.find((i) => i.id === t)?.type ?? ''
    // A "kill" on a near ambush that failed is judged once the export is read: RW_2 may have rolled it absent.
    const killNotDone = new Map<string, string>()
    for (const [verb, t] of s.directives) {
      const d = rpt.directives.find((x) => x.verb === verb && x.target === t)
      const line = `Directive ${verb} ${t}: ${d ? (d.ok ? 'applied' : `failed: ${d.detail}`) : 'never logged'}.`
      if (!d?.ok && verb === 'kill' && typeOf(t) === 'nearAmbush') {
        killNotDone.set(t, line)
        continue
      }
      check(d?.ok ? 'pass' : 'fail', line)
      // RW_2's runner looks again just before the export at what an emplace placed (its `emplacecheck` line).
      const again = verb === 'emplace' ? rpt.directives.find((x) => x.verb === 'emplacecheck' && x.target === t) : undefined
      if (again) check(again.ok ? 'pass' : again.warn ? 'warn' : 'fail', `Before the export, RW_2 looked again at what "emplace ${t}" placed: ${again.detail}.`)
    }
    if (results && results.instructions.length !== rpt.instructions.length) check('warn', `results.json lists ${results.instructions.length} instructions, the RPT ${rpt.instructions.length}.`)

    // The export, rebuilt from the RPT, against the runner's rw_export.txt.
    if (rpt.exportProblems.length) check('fail', 'The export in the RPT could not be rebuilt exactly.', rpt.exportProblems.join('\n'))
    const exportText = rpt.export ?? fileExport
    if (!exportText) {
      check('fail', 'STOP: the run produced no export.')
      return
    }
    if (rpt.export !== undefined && fileExport !== undefined) check(rpt.export === fileExport ? 'pass' : 'fail', `The export rebuilt from the RPT ${rpt.export === fileExport ? 'matches' : 'differs from'} the runner's rw_export.txt.`)
    writeFileSync(join(folder, 'rw_export.txt'), exportText)
    const exp = readExport(exportText)
    if (!exp.doc) {
      check('fail', 'STOP: the export does not read.', exp.issues.map((i) => i.message).join('\n'))
      return
    }
    const exportCheck = checkExport(exp.doc, { campaignId: id, map: mission.map, cycle: mission.cycle, instructionIds: sentIds })
    const expErrors = [...exp.issues, ...exportCheck.issues]
    check(expErrors.some((i) => i.level === 'error') ? 'fail' : 'pass', `The export reads and matches the cycle: ${exp.doc.results.size} results.`, expErrors.map((i) => `${i.level}: ${i.message}`).join('\n') || undefined)
    const fixed = new Set<string>(FIXED_RESULT_IDS)
    const silent = new Set(s.instructions.filter((i) => (NO_RESULT as readonly string[]).includes(i.type)).map((i) => i.id))
    const missing = sentIds.filter((i) => !exp.doc!.results.has(i) && !silent.has(i))
    check(missing.length ? 'warn' : 'pass', missing.length ? `${missing.length} instruction(s) have no result in the export: ${missing.join(', ')}.` : 'Every instruction sent has a result in the export.')
    if (exportCheck.unexpected.filter((u) => !fixed.has(u)).length) check('warn', `Results the import never asked for: ${exportCheck.unexpected.join(', ')}.`)
    for (const [verb, t] of s.directives) {
      const type = typeOf(t)
      const fields = exp.doc.results.get(t)
      const notDone = verb === 'kill' ? killNotDone.get(t) : undefined
      if (notDone !== undefined && rolledAbsent(type, fields)) {
        check('info', `Directive kill ${t}: nothing to kill, as RW_2 rolled the near ambush absent today (status inactive, nobody spawned; its chance setting).`)
        continue
      }
      if (notDone !== undefined) check('fail', notDone)
      const e = expectedAfter(verb, type, fields)
      if (e) check(e.ok ? 'pass' : 'fail', `After "${verb}", the export reports ${t}: ${e.saw} (expected ${e.want}).`)
    }
    if (s.directives.some(([v]) => v === 'ron')) {
      const rows = exp.doc.results.get('ron')?.get('players')
      const saves = Array.isArray(rows) ? rows.length : 0
      check(saves > 0 ? 'pass' : 'fail', `After "ron", the export's ron result holds ${saves} RON save(s).`)
    }

    // Back into the campaign.
    const pasted = await api.pasteExport(id, exportText)
    if (!pasted.ok) {
      check('fail', `STOP: the app refused the export: ${pasted.message}`)
      return
    }
    check(pasted.results.length > 0 ? 'pass' : 'fail', `The app took the export: ${pasted.results.length} result rows, mission status ${pasted.mission.status}.`)
    // An import that sent sensors back: RW_2 says what it put in place at load.
    const sentSensors = readImport(importText).doc?.settings.get('sensorSystem')?.get('sensors')
    if (Array.isArray(sentSensors) && sentSensors.length > 0) {
      const line = rptText.split(/\r?\n/).map((l) => l.replace(/^.*?(RWT IMPORT SENSORS)/, '$1')).find((l) => l.startsWith('RWT IMPORT SENSORS '))
      const placed = Number(line?.match(/^RWT IMPORT SENSORS (\d+)/)?.[1] ?? -1)
      check(placed === sentSensors.length ? 'pass' : 'fail', line ? `RW_2 put ${placed} of the ${sentSensors.length} sensor(s) sent back in place at load${/Glass loop off true/.test(line) ? ', with Glass\'s own loop off' : ''}.` : 'RW_2 logged no RWT IMPORT SENSORS line for the sensors sent back.', line)
      // The export reports them again under the same IDs: the app must merge, not add a second record of each.
      if (!s.directives.some(([v]) => v === 'sensor')) {
        const records = ((await api.world(id))?.state.entity ?? []).filter((e) => e.values.kind === 'sensor')
        const active = records.filter((e) => e.values.status === 'active')
        check(active.length === sentSensors.length && records.length === active.length ? 'pass' : 'fail', `After the export, the app keeps ${active.length} sensor(s) in the ground and ${records.length} sensor record(s) in all (want ${sentSensors.length} and ${sentSensors.length}: the same sensors, merged by ID).`, records.map((e) => `${String(e.values.name)}: ${String(e.values.status)}`).join('\n') || undefined)
        const b = await api.getBriefing(id)
        const readings = b.ok ? b.briefing.reports.filter((r) => r.source === 'sensor') : []
        check('info', `The S-2 Shop holds ${readings.length} sensor reading(s) so far (the test patrol's and any from the enemy's own moves between missions).`, readings.map((r) => r.subject).join('\n') || undefined)
      }
    }
    if (s.directives.some(([v]) => v === 'sensor')) await checkSensors(check, exp.doc.results.get('sensors'))
    // An import that sent remains back: RW_2 says what its Remains module put back at load.
    const sentRemains = readImport(importText).doc?.settings.get('remains')?.get('remains')
    if (Array.isArray(sentRemains) && sentRemains.length > 0) {
      const line = rptText.split(/\r?\n/).map((l) => l.replace(/^.*?(RWT IMPORT REMAINS)/, '$1')).find((l) => l.startsWith('RWT IMPORT REMAINS '))
      const placed = Number(line?.match(/^RWT IMPORT REMAINS (\d+)/)?.[1] ?? -1)
      check(placed === sentRemains.length ? 'pass' : 'fail', line ? `RW_2 put ${placed} of the ${sentRemains.length} body/bag(s) sent back in place at load.` : 'RW_2 logged no RWT IMPORT REMAINS line for the remains sent back.', line)
    }
    if (s.directives.some(([v]) => v === 'die')) checkRemains(check, exp.doc.results.get('remains'), s.directives, Array.isArray(sentRemains) ? sentRemains.length : 0)
    // --detect: each detected Static Defense with a contact at its site must have been detected and spawned.
    const killedToday = s.directives.filter(([v]) => v === 'kill').map(([, t]) => t)
    for (const i of detectedDefenses(mission)) {
      const at = detectSite(i, mission, killedToday)
      if (!at || !s.directives.some(([v, t]) => v === 'contact' && t === at)) continue
      const r = exp.doc.results.get(i.id)
      const contact = rpt.directives.find((d) => d.verb === 'contact' && d.target === at)
      // `spawned` is what the detected mode sets off. `detected` is whether the crews later saw a player themselves
      // (RW_fnc_trackContacts), which a contact made before they existed need not give, so it is only reported.
      const spawned = r?.get('spawned') === true
      const guns = r?.get('guns')
      const pending = Array.isArray(guns) ? guns.filter((g) => Array.isArray(g) && g.some((f) => Array.isArray(f) && f[0] === 'state' && f[1] === 'pending')).length : 0
      check(spawned && pending === 0 ? 'pass' : 'fail', `Static Defense ${i.id} (detected mode): after a contact at ${at}, its result shows spawned ${String(r?.get('spawned') ?? 'none')} with ${pending} gun(s) still pending (want spawned true, none pending); its crews detected a player themselves: ${String(r?.get('detected') ?? 'none')}.`, contact ? `contact: ${contact.ok ? 'OK' : 'FAIL'} ${contact.detail}` : 'no contact line from the runner')
    }
    const notMatched = pasted.results.filter((r) => !r.known && !fixed.has(r.id))
    if (notMatched.length) check('warn', `${notMatched.length} result row(s) matched no instruction: ${notMatched.map((r) => r.id).join(", ")}.`)
    s.played = true
  }

  // ---- Remains: the grids the test player dies at (the first two instruction grids) and the bag of the last body.
  function remainsDirectives(mission: Mission): Directive[] {
    const grids = [...new Set(mission.instructions.map((i) => i.grid).filter((g) => /^\d{8}$/.test(g)))].slice(0, 2)
    if (!grids.length) return []
    // One grid only (a performance mission of one system): the second death 300 m east or west of it.
    if (grids.length === 1) {
      const e = Number(grids[0]!.slice(0, 4))
      grids.push(`${String(e >= 30 ? e - 30 : e + 30).padStart(4, '0')}${grids[0]!.slice(4)}`)
    }
    return [...grids.map((g) => ['die', g] as Directive), ['bag', grids[grids.length - 1]!] as Directive]
  }

  // What the day's deaths left in the export: a body per unbagged death and a bag per bagged one, besides any sent back
  // that morning, and nothing removed (no one carried them home).
  function checkRemains(check: (level: Level, what: string, detail?: string) => void, result: Map<string, SqfValue> | undefined, directives: Directive[], sentBack: number): void {
    const list = (key: string) => {
      const v = result?.get(key)
      return Array.isArray(v) ? v : []
    }
    const rows = list('remains')
    const dies = directives.filter(([v]) => v === 'die').length
    const bags = directives.filter(([v]) => v === 'bag').length
    const bodies = rows.filter((r) => rowField(r, 'kind') === 'body').length
    const bagged = rows.filter((r) => rowField(r, 'kind') === 'bag').length
    const ok = result !== undefined && rows.length === dies + sentBack && bagged >= bags && list('removed').length === 0
    check(ok ? 'pass' : 'fail', `After "die" x${dies} and "bag" x${bags}, the export's remains result lists ${bodies} body(ies) and ${bagged} bag(s), ${list('removed').length} removed (want ${dies + sentBack} in all, at least ${bags} bag(s), none removed).`, rows.map((r) => `${String(rowField(r, 'id'))} ${String(rowField(r, 'kind'))} ${String(rowField(r, 'class'))} at ${JSON.stringify(rowField(r, 'pos'))}`).join('\n') || (result ? undefined : 'no remains result'))
  }

  // ---- Sensor System: what the day's planting left in the export, in the campaign, and what a sensor picks up.
  async function checkSensors(check: (level: Level, what: string, detail?: string) => void, result: Map<string, SqfValue> | undefined): Promise<void> {
    const list = (key: string) => {
      const v = result?.get(key)
      return Array.isArray(v) ? v : []
    }
    const field = (row: SqfValue, key: string) => (Array.isArray(row) ? (row.find((p) => Array.isArray(p) && p[0] === key) as SqfValue[] | undefined)?.[1] : undefined)
    const inPlace = list('sensors')
    const recovered = list('removed').filter((r) => field(r, 'how') === 'recovered')
    check(inPlace.length === 2 && recovered.length === 1 ? 'pass' : 'fail', `After "sensor", the export lists ${inPlace.length} sensor(s) in place and ${recovered.length} recovered (want 2 and 1).`, inPlace.map((r) => `${String(field(r, 'id'))} ${String(field(r, 'type'))} by ${String(field(r, 'plantedBy'))}`).join('\n') || undefined)
    const state = (await api.world(id))?.state
    const sensors = state?.entity.filter((e) => e.values.kind === 'sensor' && e.values.side === 'blufor' && e.values.status === 'active') ?? []
    check(sensors.length === 2 ? 'pass' : 'fail', `The app keeps ${sensors.length} sensor(s) in the ground as friendly records (want 2).`, sensors.map((e) => `${String(e.values.name)} at ${String(e.values.grid)}: ${String(e.values.description)}`).join('\n') || undefined)
    const leaked = JSON.stringify(state ?? {}).match(/7656119\d{10}/)
    check(leaked ? 'fail' : 'pass', leaked ? 'A Steam UID reached the world records.' : 'No Steam UID reached the world records.')
    // A reading: an enemy patrol put 300 m south of the first sensor and moved 300 m north, straight past it.
    const first = sensors[0]
    const grid = typeof first?.values.grid === 'string' ? first.values.grid : ''
    if (!first || !/^\d{8}$/.test(grid)) return
    const x = Number(grid.slice(0, 4))
    const y = Number(grid.slice(4))
    const at = (dy: number) => `${String(x).padStart(4, '0')}${String(Math.max(0, y + dy)).padStart(4, '0')}`
    const sensorReports = async () => {
      const b = await api.getBriefing(id)
      return b.ok ? b.briefing.reports.filter((r) => r.source === 'sensor') : []
    }
    const before = (await sensorReports()).length
    const made = await api.changeWorld(id, { op: 'create', table: 'entity', values: { name: 'E2E sensor test patrol', kind: 'force', side: 'opfor', theater: first.values.theater, map: first.values.map, grid: at(-30), status: 'active', strength: 'light' } }, 'E2E: an enemy patrol to walk past the sensor.')
    if (!made.ok) return check('fail', `The test patrol could not be put on the map: ${made.message}`)
    const patrol = made.state.entity.at(-1)!.id
    await api.changeWorld(id, { op: 'update', table: 'entity', id: patrol, values: { grid: at(30) } }, 'E2E: the patrol walks north past the sensor.')
    const reports = await sensorReports()
    check(reports.length > before ? 'pass' : 'fail', reports.length > before ? `A patrol walked past ${String(first.values.name)}: the S-2 Shop has the reading "${reports[0]!.subject}".` : `A patrol walked past ${String(first.values.name)}, but no sensor report was filed.`, reports[0]?.body)
    // Off the map again, so the test patrol plays no part in the campaign.
    await api.changeWorld(id, { op: 'update', table: 'entity', id: patrol, values: { status: 'withdrawn' } }, 'E2E: the test patrol is done.')
    // The baseline for later sessions: any reading beyond these comes from the enemy's own moves.
    check('info', `The test patrol's walk filed ${reports.length - before} reading(s); the S-2 Shop holds ${(await sensorReports()).length} sensor reading(s) in all now.`)
  }

  // ---- Accepting the tasking (every open one for the team) or selecting the lead the mission was planned to (the open
  // lead nearest the mission's grids), as the player does on the briefing screen before playing.
  // The lead a player weighing the intel would take: the one whose best report is best graded, then newest; a lead
  // with no report behind it last. Recorded with the intel behind it.
  async function selectLead(missionNo: number): Promise<string | undefined> {
    const [briefing, view] = await Promise.all([api.getBriefing(id), api.mission(id)])
    if (!briefing.ok || !view) return undefined
    const { reports, missions, leadCycle } = briefing.briefing
    const leads = missions.filter((i) => i.kind === 'leads' && i.status === 'open' && isLiveItem(i, leadCycle) && (i.team === undefined || i.team === teamId) && onMap(i, view.mission.map))
    const best = (i: (typeof leads)[number]) => intelBehind(i, reports)[0]
    // On equal intel the lead the NILO says he favours goes first (there is no field for it, only his words), then the oldest.
    const favoured = (i: (typeof leads)[number]) => (/\bI favou?r\b|\bfavou?red lead\b/i.test(i.summary) ? 0 : 1)
    const ranked = leads.slice().sort((a, b) => {
      const x = best(a)
      const y = best(b)
      if (!x || !y) return x ? -1 : y ? 1 : 0
      return gradeRank(x) - gradeRank(y) || favoured(a) - favoured(b) || a.id - b.id
    })
    const chosen = ranked[0]
    if (!chosen) return undefined
    const r = await api.respondToMission(id, chosen.id, 'accepted', 'E2E test: selected on the intel before planning.')
    if (!r.ok) return undefined
    const intel = intelBehind(chosen, reports).map((x) => `${x.reliability}-${x.credibility}`).join(', ') || 'no report named'
    const what = `Mission ${missionNo}: selected lead #${chosen.id} ${chosen.missionType} "${chosen.target}" of ${leads.length} on offer (intel: ${intel}).`
    report.setup.push({ level: leads.length < 2 ? 'warn' : 'info', what: leads.length < 2 ? `${what} Fewer than two leads were on offer.` : what })
    log(`  ${what}`)
    save()
    return what
  }

  async function acceptItems(s: Session, mission: Mission, flow: 'leads' | 'tasking'): Promise<string> {
    const check = (level: Level, what: string) => {
      s.checks.push({ level, what })
      log(`  ${icon[level]} ${what}`)
    }
    const briefing = await api.getBriefing(id)
    if (!briefing.ok) return `briefing not read: ${briefing.message}`
    // A call-out mission was answered in the S-3 Shop and works to the call-out alone: there is nothing to accept.
    if (mission.callOut !== undefined) {
      const callOut = briefing.briefing.missions.find((i) => i.id === mission.callOut)
      check(callOut?.status === 'accepted' ? 'pass' : 'fail', `The mission answers call-out #${mission.callOut} (${callOut?.missionType ?? 'not found'}, ${callOut?.status ?? '?'}).`)
      return `Answering call-out #${mission.callOut}; nothing to accept.`
    }
    // Leads are selected before the mission is planned (selectLead): the plan should lie at the lead selected.
    const selected = briefing.briefing.missions.find((i) => !i.callOut && i.kind === 'leads' && i.status === 'accepted' && (i.team === undefined || i.team === teamId))
    if (flow === 'leads' && selected) {
      const g = (grid: string | undefined) => (/^\d{8}$/.test((grid ?? '').replace(/\s/g, '')) ? (grid ?? '').replace(/\s/g, '') : undefined)
      const at = g(selected.grid)
      const metres = at
        ? Math.min(...mission.instructions.map((i) => g(i.grid)).filter((x): x is string => x !== undefined).map((x) => Math.hypot(Number(x.slice(0, 4)) - Number(at.slice(0, 4)), Number(x.slice(4)) - Number(at.slice(4))) * 10))
        : Infinity
      if (Number.isFinite(metres)) check(metres <= 3000 ? 'pass' : 'warn', `The plan's nearest placement is ${Math.round(metres)} m from the lead selected (#${selected.id}, ${selected.grid}).`)
      return `Selected lead #${selected.id} ${selected.missionType} before planning.`
    }
    // Taskings are accepted as the order is issued (MissionService.acceptOnIssue), so there is nothing left to press.
    const taken = flow === 'tasking' ? acceptedFor(briefing.briefing.missions, mission) : []
    if (taken.length > 0) {
      const names = taken.map((i) => `#${i.id} ${i.missionType}`).join(', ')
      check('pass', `The tasking was accepted when the order was issued: ${names}.`)
      return `Accepted tasking ${names} when the order was issued.`
    }
    // Judged at the lead cycle the app gives the screens, as the player sees them.
    const cycle = briefing.briefing.leadCycle
    const open = briefing.briefing.missions.filter((i) => !i.callOut && i.status === 'open' && (i.team === undefined || i.team === teamId))
    const live = open.filter((i) => !isStale(i, cycle))
    if (live.length === 0) {
      check(open.length === 0 ? 'warn' : 'fail', open.length === 0 ? 'There was no open lead or tasking to accept before playing.' : `All ${open.length} open item(s) were stale at cycle ${cycle}, so the team had nothing to accept.`)
      return open.length === 0 ? 'none open' : `none live (${open.length} stale)`
    }
    const pos = (grid: string | undefined) => {
      const g = (grid ?? '').replace(/\s/g, '')
      return /^\d{8}$/.test(g) ? [Number(g.slice(0, 4)), Number(g.slice(4))] : undefined
    }
    const spots = mission.instructions.map((i) => pos(i.grid)).filter((p): p is number[] => p !== undefined)
    // On joined maps every map has its own grid, so a lead on another map is never the nearest.
    const distance = (grid: string | undefined, map?: string) => {
      const p = pos(grid)
      if (!p || spots.length === 0 || (map !== undefined && map !== mission.map)) return Infinity
      return Math.min(...spots.map((sp) => Math.hypot(sp[0]! - p[0]!, sp[1]! - p[1]!)))
    }
    // The lead the mission was planned to is taken to be the live one nearest its grids (the planner is shown only
    // live ones). A stale lead nearer still is reported, since the plan may have been drawn to it.
    const byDistance = (items: typeof open) =>
      items.slice().sort((x, y) => {
        const a = distance(x.grid, x.map)
        const b = distance(y.grid, y.map)
        return a === b ? 0 : a < b ? -1 : 1
      })
    // On joined maps: which maps the live leads are on, and a fail when none is on the mission's own map.
    if (opt.maps.length > 1) {
      const perMap = [...new Set(live.map((i) => i.map ?? '(none)'))].map((m) => `${m} ${live.filter((i) => (i.map ?? '(none)') === m).length}`).join(', ')
      const here = live.filter((i) => i.map === undefined || i.map === mission.map).length
      check(here > 0 ? 'pass' : 'fail', `Live leads by map: ${perMap}; ${here} on ${mission.map}, the mission's map.`)
      // A lead on another map is no lead for this mission: the team goes out with none rather than accept it.
      if (here === 0 && flow === 'leads') {
        log("  Selected no lead: none is on the mission's map.")
        return 'none on the map'
      }
    }
    const nearest = byDistance(live)[0]!
    const nearestOpen = byDistance(open)[0]!
    if (flow === 'leads' && nearestOpen !== nearest && distance(nearestOpen.grid, nearestOpen.map) < distance(nearest.grid, nearest.map)) {
      check('warn', `A stale lead (#${nearestOpen.id} ${nearestOpen.missionType}, "${nearestOpen.target}", open to cycle ${nearestOpen.expiresCycle}) lies nearer the mission than the lead selected, #${nearest.id}.`)
    }
    const chosen = flow === 'tasking' ? live : [nearest]
    const done: string[] = []
    for (const item of chosen) {
      const r = await api.respondToMission(id, item.id, 'accepted', 'E2E test: accepted before playing.')
      if (!r.ok) check('fail', `Accepting #${item.id} was refused: ${r.message}`)
      done.push(`#${item.id} ${item.missionType}${r.ok ? '' : ' (refused)'}`)
    }
    if (flow === 'tasking' && live.length < open.length) check('warn', `${open.length - live.length} tasking(s) had gone stale before they could be accepted.`)
    const text = `${flow === 'leads' ? 'Selected lead' : 'Accepted tasking'} ${done.join(', ') || 'none'} of ${open.length} open.`
    log(`  ${text}`)
    return text
  }

  // ---- --follow-on: the game master gives one by hand during the first night out, when the staff gave none.
  async function forcedFollowOn(want: { missionType: string; targetKind: string }): Promise<void> {
    const briefing = await api.getBriefing(id)
    const next = (await api.mission(id))!.mission
    const first = firstCycleOf(next)
    const given = briefing.ok ? briefing.briefing.missions.filter((i) => i.followOn && i.followOn.mission === first) : []
    if (given.length > 0) {
      report.setup.push({ level: 'info', what: `Follow-on: the staff gave one in the night (${given.map((i) => `#${i.id} ${i.missionType}/${i.targetKind ?? '-'}`).join(', ')}); none given by hand.` })
      return
    }
    const task = next.instructions.find((i) => /^\d{8}$/.test(i.grid) && !i.background && !i.scenery)
    if (!task) {
      report.setup.push({ level: 'warn', what: 'Follow-on: no instruction with a grid to give it near; none given.' })
      return
    }
    const east = Math.min(9999, Number(task.grid.slice(0, 4)) + 60)
    const grid = `${String(east).padStart(4, '0')}${task.grid.slice(4)}`
    const r = await api.giveFollowOn(id, { missionType: want.missionType, targetKind: want.targetKind, target: 'E2E follow-on target', grid, summary: `E2E test: a follow-on of ${want.missionType}/${want.targetKind} given by hand near ${task.id}.` })
    report.setup.push({ level: r.ok ? 'pass' : 'fail', what: `Follow-on ${want.missionType}/${want.targetKind} at ${grid}, given by hand: ${r.ok ? 'given' : r.message}.` })
    if (!r.ok) return
    const before = report.totalCost
    const draft = await api.aiDraftMission(id)
    const frago = await api.aiWriteFrago(id)
    report.totalCost = await spent()
    const after = (await api.mission(id))!.mission
    // A follow-on's target is marked with the follow-on's item id (never with the instruction's own followOn flag).
    const nowGiven = await api.getBriefing(id)
    const ids = new Set(nowGiven.ok ? nowGiven.briefing.missions.filter((i) => i.followOn && i.followOn.mission === first).map((i) => i.id) : [])
    const marked = after.instructions.filter((i) => i.leadTarget !== undefined && i.leadTarget !== OWN_TARGET && ids.has(i.leadTarget))
    report.setup.push({ level: draft.ok && frago.ok ? 'pass' : 'fail', what: `Follow-on: next day drafted again (${draft.ok ? 'ok' : draft.message}) and FRAGO written (${frago.ok ? 'ok' : frago.message}); ${after.instructions.filter((i) => i.leadTarget !== undefined).map((i) => `${i.id} ${i.type} target of #${i.leadTarget}`).join(', ') || 'no target marked'}; $${(report.totalCost - before).toFixed(2)}.` })
    log(`Follow-on given by hand: ${marked.length} marked.`)
    save()
  }

  // ---- After a mission closes: what the campaign made of it.
  async function afterChecks(missionNo: number, last: Session, wrecksBefore: number): Promise<Check[]> {
    const checks: Check[] = []
    const view = (await api.mission(id))!
    const st = (await api.world(id))!.state
    const wrecks = st.entity.filter((e) => e.values.kind === 'wreck').length
    const destroyed = report.sessions.filter((s) => s.missionNo === missionNo).flatMap((s) => (s.rpt?.directives ?? []).filter((d) => d.verb === 'destroy' && d.ok).map((d) => d.target))
    checks.push({ level: destroyed.length === 0 || wrecks > wrecksBefore ? 'pass' : 'fail', what: `Wreck sites: ${wrecks - wrecksBefore} new, for ${destroyed.length} objective(s) destroyed.` })
    const aar = view.afterAction
    checks.push({ level: aar ? 'pass' : 'fail', what: aar ? `After action report for cycle ${aar.cycle}: ${aar.report.tasks.length} task(s), ${aar.days} day(s), ${aar.party.length} on the party.` : 'No after action report.' })
    if (aar) aar.report.tasks.forEach((t) => checks.push({ level: 'info', what: `Task: ${JSON.stringify(t)}` }))
    const briefing = await api.getBriefing(id)
    if (briefing.ok) {
      const items = briefing.briefing.missions
      const closedItems = items.filter((i) => i.status === 'complete' || i.status === 'cancelled')
      checks.push({ level: closedItems.length ? 'pass' : 'warn', what: `Taskings/leads: ${items.map((i) => `#${i.id} ${i.missionType}${i.targetKind ? `/${i.targetKind}` : ''}${i.callOut ? ' (call-out)' : ''}${i.followOn ? ' (follow-on)' : ''} ${i.status}`).join(', ') || 'none'}.` })
      // Mission recipes: an item with a kind should be judged by its recipe once its mission closes.
      const kinds = items.filter((i) => i.targetKind && (i.status === 'complete' || i.status === 'cancelled'))
      const noKind = items.filter((i) => !i.targetKind && i.status !== 'cancelled' && !i.missionType.startsWith('patrol'))
      if (noKind.length) checks.push({ level: 'warn', what: `Lead(s) or tasking(s) with no target kind: ${noKind.map((i) => `#${i.id} ${i.missionType}`).join(', ')}.` })
      for (const i of kinds) checks.push({ level: 'info', what: `Judged #${i.id} ${i.missionType}/${i.targetKind}: ${i.status}${i.response ? ` (${i.response.slice(0, 200)})` : ''}.` })
      // Strikes (SOG): each struck site's Covey report filed once, and a BDA lead only near one.
      const strikes = briefing.briefing.reports.filter((r) => r.subject === 'Air strike')
      const grids = strikes.map((r) => `${r.map}:${r.grid}`)
      const twice = grids.filter((g, n) => grids.indexOf(g) !== n)
      if (strikes.length || opt.profile === 'sog') checks.push({ level: twice.length ? 'fail' : 'info', what: `Air strike reports: ${strikes.length}${strikes.length ? ` at ${grids.join(', ')}` : ''}${twice.length ? `; FILED TWICE: ${twice.join(', ')}` : ''}.` })
      const near = (a: string, b: string) => Math.hypot(Number(a.slice(0, 4)) - Number(b.slice(0, 4)), Number(a.slice(4)) - Number(b.slice(4))) * 10 <= 300
      for (const b of items.filter((i) => i.missionType === 'bda')) {
        const by = strikes.some((r) => r.map === b.map && r.grid && b.grid && near(r.grid, b.grid))
        checks.push({ level: by ? 'pass' : 'warn', what: `BDA lead #${b.id} (${b.targetKind ?? '-'}, ${b.status}) at ${b.grid ?? '-'}: ${by ? 'within 300 m of an air strike report' : 'no air strike report within 300 m (a wreck from a mission may be the reason)'}.` })
      }
    }
    const journal = await api.journal(id)
    checks.push({ level: (journal?.entries.length ?? 0) >= missionNo ? 'pass' : 'warn', what: `Unit Journal: ${journal?.entries.length ?? 0} entr(ies), background ${journal?.background ? 'written' : 'missing'}.` })
    const aiv = await api.aiView(id)
    const byStatus = (aiv?.proposals ?? []).reduce<Record<string, number>>((m, p) => ((m[p.status] = (m[p.status] ?? 0) + 1), m), {})
    checks.push({ level: 'info', what: `AI proposals so far: ${JSON.stringify(byStatus)}.` })
    const failedRuns = (aiv?.runs ?? []).filter((r) => r.status !== 'ok')
    if (failedRuns.length) checks.push({ level: 'warn', what: `${failedRuns.length} AI run(s) did not finish ok: ${failedRuns.map((r) => `${r.job} (${r.status})`).join(', ')}.` })
    checks.push({ level: 'info', what: `Campaign clock: ${view.campaign.gameTime}, next cycle ${view.mission.cycle}. Last session cycle ${last.cycle}.` })
    return checks
  }

  // ---- The feint landing test (--feints).
  async function planFeints() {
    const view = (await api.mission(id))!
    const st = (await api.world(id))!.state
    const map = view.mission.map
    // The app's own list of who could have seen a landing, from the day's export: a group wiped out that day, or never
    // brought up, is no position, so the near landings go beside someone left alive to tell of them.
    const doc = campaigns.withDb(id, (db) => {
      const row = db.prepare("SELECT text FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id DESC LIMIT 1").get(view.mission.cycle) as { text: string } | undefined
      return row ? readExport(row.text).doc : undefined
    })
    const positions = enemyPositions(st, view.mission, doc, 1).filter((p) => /^[0-9]{8}$/.test(p.grid))
    const size = maps.get(map)?.worldSize ?? 10240
    feints = feintPlan(positions, size)
    feintNight = { beliefs: st.knowledge.map((k) => k.id), at: new Date().toISOString() }
    if (feints.problem) {
      log(`  Feints: ${feints.problem}; no landings given.`)
      return undefined
    }
    log(`  Feints: giving ${feints.expected.filter((e) => e.day === 1).map((e) => `${e.use} ${e.grid} (${e.near ? 'near' : 'far'})`).join(', ')}.`)
    return feints.night
  }
  function feintCloseAnswers(prefill: Parameters<typeof closeAnswers>[0]) {
    feintPrefill = { insertion: rowsOf(prefill, 'insertionPoints').length, feint: rowsOf(prefill, 'feintPoints').length }
    return closeAnswers(prefill, feints!)
  }
  async function feintChecks() {
    const out: { level: Level; what: string }[] = []
    const plan = feints as FeintPlan
    if (plan.problem) return [{ level: 'warn' as Level, what: `Feints: not tested (${plan.problem}).` }]
    const pf = feintPrefill
    out.push({ level: pf && pf.insertion === 2 && pf.feint === 2 ? 'pass' : 'fail', what: `Feints: day 2's debrief was pre-filled with ${pf?.insertion ?? 0} insertion(s) and ${pf?.feint ?? 0} feint(s) from the night, want 2 and 2.` })
    const mine = missions.operations(id).map((o) => o.mission).filter((m) => m.status === 'closed' && !m.ron && m.landings).sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))[0]
    out.push(...landingChecks(mine?.landings, plan))
    const st = (await api.world(id))!.state
    const before = new Set(feintNight?.beliefs ?? [])
    const fresh = st.knowledge.filter((k) => !before.has(k.id) && k.values.side === 'opfor')
    fresh.forEach((k) => out.push({ level: 'info', what: `Feints: new enemy belief ${k.id} (${k.values.status}, ${k.values.grid || 'no grid'}): ${k.values.belief} [${k.values.source}]` }))
    const nearGrids = plan.expected.filter((e) => e.near).map((e) => e.grid.slice(0, 4) + e.grid.slice(4, 8))
    const aboutLanding = fresh.filter((k) => /land|insert|helicopter|aircraft|touch|hover/i.test(String(k.values.belief)))
    out.push({ level: aboutLanding.length > 0 ? 'pass' : 'warn', what: `Feints: ${aboutLanding.length} new enemy belief(s) speak of a landing or aircraft (near landings at ${nearGrids.join(', ')}).` })
    const leaks = [
      ...st.knowledge.filter((k) => k.values.side === 'opfor' && FALSE_WORDS.test(`${k.values.belief} ${k.values.source}`)).map((k) => `belief ${k.id}`),
      ...st.entity.filter((e) => e.values.side === 'opfor' && FALSE_WORDS.test(`${e.values.name} ${e.values.description ?? ''}`)).map((e) => `entity ${e.id}`)
    ]
    const ai = await api.aiView(id)
    const opforRuns = (ai?.runs ?? []).filter((r) => r.job === 'opforTurn' && r.at >= (feintNight?.at ?? ''))
    for (const r of opforRuns) if (FALSE_WORDS.test((await api.aiRun(id, r.id))?.prompt ?? '')) leaks.push(`opforTurn run ${r.id}`)
    out.push({ level: leaks.length === 0 ? 'pass' : 'fail', what: `Feints: nothing of the enemy's side says a landing was false (${opforRuns.length} enemy turn(s) read)${leaks.length ? `: ${leaks.join(', ')}` : ''}.` })
    const aar = (await api.mission(id))!.afterAction
    const flown = aar?.report.feints ?? []
    const text = JSON.stringify(aar?.report ?? {})
    out.push({ level: flown.length > 0 && !/seenBy|nearestEnemyPositions/.test(text) ? 'pass' : 'fail', what: `Feints: the after action report says ${flown.length ? flown.join(' / ') : 'nothing of feints'}, and names nobody who saw them.` })
    return out
  }

  // ---- The words the players and the game master were given, for reading.
  async function readsLike(): Promise<void> {
    report.orders = []
    report.journal = []
    report.record = []
    const briefing = await api.getBriefing(id)
    if (briefing.ok) report.tasking = briefing.briefing.missions.map((m) => `#${m.id} (cycle ${m.cycle}, ${m.kind}, ${m.status}) ${m.missionType}: ${m.target} - ${m.summary}${m.response ? ` [${m.response}]` : ''}`)
    const days = missions.operations(id)
    // A mission of several days keeps its order on each day's record; take it once per mission.
    const seen = new Set<number>()
    let n = 0
    for (const op of [...days].sort((a, b) => firstCycleOf(a.mission) - firstCycleOf(b.mission))) {
      if (op.mission.brief && !seen.has(firstCycleOf(op.mission))) {
        seen.add(firstCycleOf(op.mission))
        n++
        report.orders.push({ missionNo: n, title: op.mission.brief.title, text: op.mission.brief.sections.map((x) => `**${x.heading}**\n\n${x.body}`).join('\n\n') })
      }
    }
    const journal = await api.journal(id)
    if (journal?.background) report.journal.push(`**${journal.background.title}**`, '', journal.background.text, '')
    journal?.entries.forEach((e) => report.journal.push(`**${e.title}** (cycle ${e.cycle})`, '', e.text, ''))
    const record = await api.campaignRecord(id)
    if (record?.campaignSoFar) report.record.push(`**${record.campaignSoFar.title}**`, '', record.campaignSoFar.text, '')
    record?.missions.forEach((e) => report.record.push(`**${e.title}** (cycle ${e.cycle})`, '', e.text, ''))
    if (record?.enemyPlan) report.record.push(`**Enemy commander's plan: ${record.enemyPlan.title}**`, '', record.enemyPlan.text, '')
  }

  // ---- RW_2's runner
  async function runRw2(importFile: string, directivesFile: string | undefined, rid: string, folder: string, count: number, extraMinutes = 0, perfFile?: string): Promise<{ results?: HarnessResults; rpt: string; export?: string } | { problem: string }> {
    if (armaRunning()) return { problem: 'Arma 3 is already running; the runner would refuse.' }
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-Mode', 'import', '-ImportFile', importFile, '-RunId', rid]
    if (directivesFile) args.push('-DirectivesFile', directivesFile)
    if (perfFile) args.push('-PerfFile', perfFile)
    if (missionHook) args.push('-MissionHook', missionHook)
    if (extraMinutes > 0) args.push('-TimeoutMin', String(10 + Math.ceil(0.5 * count) + extraMinutes))
    if (opt.noBuild) args.push('-NoBuild')
    // The test player's death ends a single-player mission, so a run that kills him plays on a local dedicated server.
    if (opt.remains) args.push('-Dedicated')
    if (opt.preset) args.push('-Preset', opt.preset)
    log(`  Starting RW_2's runner (about ${Math.round(3 + 0.5 * count)} min or more): ${rid}`)
    const out = await new Promise<{ code: number; stdout: string }>((done) => {
      const child = spawn('powershell.exe', args, { cwd: opt.rw2, windowsHide: true })
      let stdout = ''
      child.stdout.on('data', (b: Buffer) => {
        const text = b.toString()
        stdout += text
        text.split(/\r?\n/).filter((l) => l.trim()).forEach((l) => log(`    rw2> ${l}`))
      })
      child.stderr.on('data', (b: Buffer) => b.toString().split(/\r?\n/).filter((l) => l.trim()).forEach((l) => log(`    rw2! ${l}`)))
      child.on('close', (code) => done({ code: code ?? -1, stdout }))
    })
    writeFileSync(join(folder, 'runner_stdout.txt'), out.stdout)
    const runFolder = runFolderOf(out.stdout)
    if (!runFolder || !existsSync(runFolder)) return { problem: `The runner exited ${out.code} (${EXIT_CODES[out.code] ?? 'unknown'}) and named no run folder.` }
    const taken = takeRunFolder(runFolder, folder)
    if ('problem' in taken) return taken
    if (taken.results.exitCode !== out.code) log(`  results.json says exit ${taken.results.exitCode}, the process exited ${out.code}.`)
    return taken
  }

  // ---- The dedicated server: RW_2's runner prepares the mission copy, server.ts plays it there and reads the RPT.
  async function runOnServer(importFile: string, directivesFile: string | undefined, rid: string, folder: string, count: number, world: string, extraMinutes = 0, perfFile?: string): Promise<{ results: HarnessResults; rpt: string } | { problem: string }> {
    if (!server) return { problem: 'No server details were loaded.' }
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-Mode', 'import', '-PrepareOnly', '-ImportFile', importFile, '-RunId', rid]
    if (directivesFile) args.push('-DirectivesFile', directivesFile)
    if (perfFile) args.push('-PerfFile', perfFile)
    if (missionHook) args.push('-MissionHook', missionHook)
    if (opt.noBuild) args.push('-NoBuild')
    const prepared = spawnSync('powershell.exe', args, { cwd: opt.rw2, encoding: 'utf8', windowsHide: true })
    writeFileSync(join(folder, 'runner_stdout.txt'), `${prepared.stdout ?? ''}\n${prepared.stderr ?? ''}`)
    const runFolder = runFolderOf(prepared.stdout ?? '')
    if (prepared.status !== 0 || !runFolder || !existsSync(runFolder)) return { problem: `RW_2's runner could not prepare the mission (exit ${prepared.status}). See runner_stdout.txt.` }
    const missionName = readdirSync(runFolder).find((n) => n.toLowerCase().endsWith(`.${world.toLowerCase()}`) && statSync(join(runFolder, n)).isDirectory())
    if (!missionName) return { problem: `The prepared run folder ${runFolder} holds no mission folder for ${world}.` }
    writeFileSync(join(folder, 'run_folder.txt'), runFolder)
    // The runner's own time, plus RW_2's wait of up to 600 s for a BLUFOR player to connect (TEST_HARNESS.md section 9).
    const runMinutes = 10 + Math.ceil(0.5 * count) + 10 + extraMinutes
    log(`  Playing on the server (up to ${server.loadMinutes + runMinutes} min): ${rid}`)
    let files: Awaited<ReturnType<typeof connectFiles>>
    try {
      files = await connectFiles(server.files)
    } catch (e) {
      return { problem: `Cannot log in to the server's files (${server.files.protocol}): ${(e as Error).message}` }
    }
    try {
      const played = await playOnServer({ files, config: server, missionDir: join(runFolder, missionName), worldName: world, runId: rid, tag: Date.now().toString(36), runMinutes, log })
      const game = join(folder, 'game')
      mkdirSync(game, { recursive: true })
      writeFileSync(join(game, 'arma.rpt'), played.rpt)
      const results = resultsFromRpt(parseRpt(played.rpt), rid, played.timedOut)
      writeFileSync(join(game, 'results.json'), JSON.stringify(results, null, 2))
      if (!played.rpt) return { problem: `The run never started on the server within ${server.loadMinutes + runMinutes} min (no "RWT RUN ID ${rid}" line in any RPT in ${server.rptDir}).` }
      if (played.rptFile) log(`  Read from the server's ${played.rptFile}${played.timedOut ? ' (timed out before RWT AUTO done)' : ''}.`)
      return { results, rpt: played.rpt }
    } catch (e) {
      return { problem: `The server run failed: ${(e as Error).message}` }
    } finally {
      files.close()
    }
  }

  // A finished run folder of RW_2's runner: results.json, the RPT copy and rw_export.txt.
  function takeRunFolder(runFolder: string, copyTo?: string): { results: HarnessResults; rpt: string; export?: string } | { problem: string } {
    if (!existsSync(runFolder)) return { problem: `The run folder ${runFolder} does not exist.` }
    const file = (n: string) => (existsSync(join(runFolder, n)) ? readFileSync(join(runFolder, n), 'utf8') : undefined)
    let results: HarnessResults | undefined
    try {
      results = JSON.parse(file('results.json') ?? 'null') ?? undefined
    } catch {
      results = undefined
    }
    const rpt = file('arma.rpt') ?? ''
    if (!results && !rpt) return { problem: `The run folder ${runFolder} has neither results.json nor arma.rpt.` }
    results ??= { runId: '', exitCode: -1, outcome: 'no results.json', loaded: false, instructions: [], directives: [], scriptErrors: 0 }
    const keep = copyTo ?? report.sessions.at(-1)?.folder
    if (keep && rpt) writeFileSync(join(keep, 'arma_rwt.txt'), rpt.split(/\r?\n/).filter((l) => l.includes('RWT ') || l.includes('RW Perf') || l.includes('Error')).join('\n'))
    if (keep) writeFileSync(join(keep, 'run_folder.txt'), runFolder)
    return { results, rpt, export: file('rw_export.txt') }
  }
}

// Static Defenses sent in spawn mode `detected`, and the grid a contact is put on for one: its first gun site.
function detectedDefenses(mission: Mission): Mission['instructions'] {
  return mission.instructions.filter((i) => i.type === 'staticDefense' && i.overrides.spawnMode === 'detected')
}
// The contact for one stands the player clear of every gun's safety radius (a gun with a trigger-side unit that
// close is skipped for the rest of the mission) and about that far again beyond it, on the side of the mission's
// nearest other enemy instruction (none killed that day), so the contact has an enemy group within 800 m to find
// the player and the guns spawn.
function detectSite(i: Mission['instructions'][number], mission?: Mission, killed: string[] = []): string | undefined {
  const pos = (g: string): [number, number] => [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4, 8)) * 10 + 5]
  const grids = (i.extra?.sites ?? '').match(/\d{8}/g) ?? (/^\d{8}$/.test(i.grid) ? [i.grid] : [])
  const sites = grids.map(pos)
  if (!sites.length) return undefined
  const safety = typeof i.overrides.safetyRadius === 'number' ? i.overrides.safetyRadius : 200
  const away = safety + 200
  const centre: [number, number] = [sites.reduce((a, p) => a + p[0], 0) / sites.length, sites.reduce((a, p) => a + p[1], 0) / sites.length]
  const others = (mission?.instructions ?? []).filter((o) => o.id !== i.id && !o.scenery && !killed.includes(o.id) && /^\d{8}$/.test(o.grid)).map((o) => pos(o.grid))
  const near = others.sort((a, b) => Math.hypot(a[0] - centre[0], a[1] - centre[1]) - Math.hypot(b[0] - centre[0], b[1] - centre[1]))[0]
  const candidates = Array.from({ length: 16 }, (_, k): [number, number] => [centre[0] + Math.sin((k * Math.PI) / 8) * away, centre[1] + Math.cos((k * Math.PI) / 8) * away])
    .filter((p) => p[0] > 0 && p[1] > 0 && sites.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= away - 10))
  if (near) candidates.sort((a, b) => Math.hypot(a[0] - near[0], a[1] - near[1]) - Math.hypot(b[0] - near[0], b[1] - near[1]))
  return candidates[0] ? gridOf(candidates[0]) : undefined
}

function armaRunning(): boolean {
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq arma3_x64.exe', '/NH'], { encoding: 'utf8' })
  return (r.stdout ?? '').toLowerCase().includes('arma3_x64.exe')
}

function findPython(): string | undefined {
  for (const cmd of ['python', 'py']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' })
    if (r.status === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return cmd
  }
  return undefined
}

// The same data folder as the app, so the saved AI key (encrypted for this Windows user and app) can be read.
app.setPath('userData', join(app.getPath('appData'), 'recondo-wars-backend-manager'))
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  let code = 1
  try {
    code = await main()
  } catch (e) {
    console.error(e)
  }
  app.exit(code)
})

// A run id from the clock whose folder this call creates, so it is no other run's.
function newRunId(parent: string): string {
  mkdirSync(parent, { recursive: true })
  for (;;) {
    const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15)
    try {
      mkdirSync(join(parent, id))
      return id
    } catch {
      const until = Date.now() + 250
      while (Date.now() < until) {
        // wait for the clock to move on
      }
    }
  }
}
