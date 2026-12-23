# End-to-end campaign tests with RW_2

`npm run e2e` plays a whole campaign through the app with nobody at the keyboard. It creates the campaign, has the
AI lay out the world and plan each mission, writes each day's `rw_import.txt`, plays it, reads the export back,
and runs the debrief, the overnight stop (RON) and the close. It checks the exchange at every step, then writes a
report.

It runs in Electron with no window (`src/main/e2e/index.ts`) and calls the app's own API: the same IPC handlers the
window calls, through `makeApi` in `src/shared/apiChannels.ts`, and the same chains the player's screens run
(`buildWorld`, `prepareMission`, `remainOvernight`, `closeCycle` in `runThrough.ts`). The parts with no Electron
dependency are in `src/shared/e2e/harness.ts`: reading the runner's RPT lines, rebuilding the export, the directives
and the simulated game. `tests/e2eHarness.test.ts` covers them.

## The game side: RW_2's runner

**Status (November 2026):** RW_2's import mode is in RW_2 (branch `feature/test-mission`, commit 2c485f6) and has
played a full two-mission campaign in Arma (run `20261123_181729`, by hand-off). It plays the import in a copy of
RW_2's `RW_Test.rtbf_tien_giang`, which has a Home Base placed in Eden, as a real mission does (HVT, POW and Bright
Light are skipped without one). **Directives are not built yet**: RW_2 logs each as `RWT DIRECTIVE FAIL ... not
implemented`, so the scripted outcomes and the carry-over checks after them fail until it does. RW_2 also does not
yet report visits to route points. Its test mission adds results the import never asked for (`HUB_HB_Base`,
`HUB_IT_Table`); the run lists them as warnings.

RW_2's unattended runner plays an import in Arma (`tools/test-run.ps1 -Mode import -ImportFile <file>
[-DirectivesFile <file>] -RunId <id> -NoBuild`). The contract is RW_2's `tools/TEST_HARNESS.md`. In short:

- The runner copies its own template mission to `%TEMP%\RW_test_run\<RunId>\` and puts the Campaign ID from the
  import header into that copy. Nothing is written inside RW_2, and this app never writes there either.
- Results are logged as `RWT ...` lines in the RPT: `RWT IMPORT LOADED / PASS / WARN / ERROR / SKIP`,
  `RWT DIRECTIVE OK / FAIL`, and the export as `RWT EXPORT begin / line / end`. The run folder also holds
  `results.json`, `rw_export.txt` and `arma.rpt`. The last stdout line is `RWT RUN FOLDER <path>`.
- An instruction RW_2 marks `WARN` fails the run, unless every one of its warnings is listed in `EXPECTED_WARNINGS`
  (`src/shared/e2e/harness.ts`, each with why), when it is a warning. So far only a Logistics Route stash with no
  composition ("has no composition, so nothing marks it") is listed: the planner may name a camp, not a stash card.
- Exit codes: 0 clean; 1 warnings or errors; 2 the mission did not start; 3 Arma exited early or the run timed
  out; 4 setup error.
- `python tools\static_check.py --import <file>` checks an import offline. The driver runs it before each Arma run
  when RW_2's copy supports it.

## On a dedicated server (`--game rw2-server`)

The same days can be played on the user's rented dedicated server (Host Havoc) instead of on this PC
(`src/main/e2e/server.ts`). For each day the driver:

1. has RW_2's runner prepare the mission copy without starting Arma (`test-run.ps1 -Mode import -PrepareOnly`);
2. packs it into a `.pbo` (`src/main/e2e/pbo.ts`: stored, not binarized, as Addon Builder does for missions; the
   Host Havoc panel lists only `.pbo` missions) and uploads it by SFTP to the server's `mpmissions` as
   `RWT_<tag>.<world>.pbo`, a fresh name each day, deleting the older `RWT_*` missions;
3. loads it over BattlEye RCon (`#mission RWT_<tag>.<world>`), or with `"restart": "manual"` waits for someone to load
   it;
4. reads the server's RPT by SFTP every 20 s, from `RWT RUN ID <runId>` onwards (`rptSlice` in `harness.ts`), until
   `RWT AUTO done` or the time runs out, and builds `results.json` from the lines (`resultsFromRpt`).

**Status:** RW_2's side is in (RW_2 `feature/test-mission` c725ddf; contract in its `TEST_HARNESS.md` section 9;
the request was `docs/RW2_SERVER_RUNNER_REQUEST.md`). The first server run (`20261124_045142`) passed every check.

- **Run a server test only when the user asks for one.** Never start one on your own or as part of a normal joint test.
- **Someone must be connected in a BLUFOR slot.** RW_2 uses the first living BLUFOR player as the test player. It
  waits up to 600 s for one (counted into the timeout), moves them to each site and makes them invulnerable. With
  nobody connected, the run logs `no player connected` and visits nothing.
- The server plays with its own RW_2 build, which must match the code under test.
- Known and left by the user's choice: on a dedicated server, ACRE's `filterUnitLoadout` errors on `acre_player`
  at export, when KC persons spawn, and when HVT/POW captives spawn, though the loadout is right. The run reports it
  as INFO, not as a script error (`KNOWN_ERRORS` in `harness.ts`). Ambient systems (Land Animals, Ambient Sound)
  write no result by design (`NO_RESULT`).

The server's details are in `e2e-server.json` in the app's data folder (`%APPDATA%\recondo-wars-backend-manager`),
never in the repo. The first `--server-check` writes a blank form there. Passwords typed into it are encrypted with
the app's Windows encryption (safeStorage) the first time they are read, and are never logged. Fields: `files` (protocol `sftp` or `ftp`, host,
port, user, password), `missionsDir`, `rptDir` (the server's profiles folder with its `.rpt` files),
`restart` (`rcon` or `manual`), `rcon` (host, empty for the SFTP host; port; password from `beserver.cfg`),
`restartCommand` (default `#mission {mission}`), `loadMinutes`.

```
npm run e2e -- --server-check                       # SFTP and RCon reachable? Lists missions and RPTs. Costs nothing.
npm run e2e -- --upload-mission ../RW_2/missions/RW_Test.rtbf_tien_giang   # a plain mission for the server to start on
npm run e2e -- --game rw2-server --missions 1       # one mission on the server
```

## Performance (`--perf`)

The performance test finds the RW_2 systems that load the server most when they spawn and while they run. It
spends nothing on the AI and needs no AI key.

1. It creates a campaign named `E2E PERF <runId>`. By default the enemy is both NVA and VC, so every faction's
   classnames spawn.
2. It builds a mission with one of each system the app can place (`src/shared/e2e/perfMission.ts`):
   - each system goes on ground that suits it (trail, road, water, village, flat ground) in its own patch of the map,
     1200 m apart;
   - the app answers for the planner, and `draftToMission` builds the instructions exactly as it does a planner's,
     but with every system allowed (`everySystem`);
   - Reinforcements and Mounted QRF each get an area patrol 150 m away, and a `contact` at their grid after the tour,
     so they go off.
3. It plays the mission with `--game simulated`, `rw2` or `rw2-server`.
4. It reads the load from the RPT (`src/shared/e2e/perf.ts`) and writes a section into the report: each visit and
   contact, and the systems heaviest first by FPS drop, then by AI and vehicles added.

`perfCoverage()` lists every RW_2 instruction type as spawned, in the baseline (RW_Test's hub facilities, always
running), hand placed (`badCivi`) or excluded. A test fails when the registry gains a type that is none of these.

The load comes from two places in the RPT:

- **The Performance Monitor module in RW_Test** (`RW Perf:` lines, once a minute). This works today, but the figures
  are rough: a 25 s visit gets a sample only now and then, and the report says so.
- **`RWT PERF` lines from RW_2's runner:** samples before, during and after each visit and contact, with a longer
  stay told through `-PerfFile` (`perf.txt`). Asked of RW_2 in `docs/RW2_PERF_REQUEST.md`, and not built yet. The
  driver uses them as soon as the runner has `-PerfFile`.

Every campaign run's report also gets the performance section for each day. A visit or contact whose average FPS is
under 30 is a warning, under 20 a failure, and one whose lowest FPS is under 20 is a warning (`PERF_LIMITS`).

```
npm run e2e -- --perf --game simulated                                     # check the test itself, no Arma
npm run e2e -- --perf --game rw2-server                                    # every system once, on the server
npm run e2e -- --perf --game rw2-server --systems reinforcements,mountedQrf,convoy --copies 3
npm run e2e -- --perf --game rw2-server --isolated                         # one run per system: cleaner, much longer
npm run e2e -- --perf --game rw2 --handoff                                 # write it for someone else to play (one run)
npm run e2e -- --resume <runId> --take <run folder>                        # then read their run folder back
```

A handed-over performance run writes `HANDOFF.txt` with the import, the directives, `perf.txt` for `-PerfFile` when
the runner takes it, and the `-TimeoutMin` the run needs.

| Option | Meaning |
|---|---|
| `--systems a,b` | Only these systems (registry ids). |
| `--copies <n>` | How many of each (1 to 10), each in its own patch, so a light system's load still shows. |
| `--isolated` | One run per system, so systems don't add to each other's load. Each server run is a mission load, so a run of every system takes one to two hours. |
| `--spacing <m>` | Metres between patches (default 1200). |
| `--as-planner` | Convoys and Logistics Routes written roughly, as the AI planner would (straight-line convoy points, a drop on any road, no exit chosen), so the app's road checks fix them and are what the run tests. Without it the driver lays them out on good roads itself. |
| `--at g1,g2` | Each system once at each of these 8-digit grids, as a planner might put it, instead of on ground the driver picked; `--copies` is ignored. The app's moves off roads and water (`clearSpot`) are then what the run tests. |
| `--compositions all` | Every composition in the library that the campaign may use is put on the map once (each on its own patch, as the first system its card names, or a Generic Composition), besides the systems asked for. Without it each system that takes a composition is given one that fits, a different one per copy, and the report lists which. Not with `--at`. |
| `--no-compositions` | The mod's own sites throughout, with no composition from the library. |
| `--no-rotation` | Campaign runs: leave the planner to choose its own compositions. Without it, before each mission is planned, the mission's guidance asks the planner for the four compositions sent least often so far by any campaign run (each a different kind of site), and what the plan sends is counted in `e2e-runs/composition-coverage.json` (delete it to start over). The report says which were asked for, which were used and how much of the library campaign runs have covered. |
| `--dwell <s>`, `--contact-dwell <s>` | Seconds at each visit (default 60) and each contact (default 120), when the runner takes `-PerfFile`. |

Only `--game rw2-server` measures the server; single player measures this PC. The server-test rules above still
apply: run it only when the user asks, with someone in a BLUFOR slot. The test player stands still and can't be
hurt, and nobody fights, so a real session with several players in contact will load the server more. The figures
are for comparing systems and catching changes that make one heavier.

## RW_2's own lines in the RPT, and recording (`--record`)

Every Arma session's report (local or server) also reads RW_2 0.9.20's own lines from the host's RPT
(`src/shared/e2e/rptChecks.ts`):

- **The export copies** (`RW EXPORT`), picked as After Action's **Read the Server Log…** picks them. On a local run the
  newest copy is compared with the runner's `rw_export.txt`. A warning means results changed after the last copy, so
  a host reading the log would miss them.
- **Spawn and despawn lines** (`RW Spawn` / `RW Despawn`, read by `src/shared/rw2/spawnLines.ts`): men and vehicles
  per instruction, why they went, sent instructions with no line, and lines naming an instruction that was not sent.

`--record <Drewski toolkit folder>` (or `DREWSKI_REPLAY_PATH`) puts the Drewski Replay recorder into each mission
copy, through RW_2's runner hook (`test-run.ps1 -MissionHook`, the hook script is written to the run folder as
`record-hook.ps1`), so the host's RPT holds a recording (`BAR1|` lines). It works with `--game rw2` and
`rw2-server`. The report counts the recorder's lines and how many of the netIds it names match a spawn line.
Nothing of the toolkit is bundled. The `.aar.gz` and the replay PBO are made from the kept RPT with the toolkit's
`Convert-Replay.ps1`. The recorder adds load, so a recorded run's performance figures are not for ranking. The
recording is for watching in the Drewski viewer: the app writes no reader of it (the user's decision of 7 December
2026), so the ground checks (`src/shared/groundChecks.ts`) are not run.

## Directives: scripted outcomes

Nobody fights in an unattended run, so the driver tells the game what to "make happen"
(`directivesFor` in `harness.ts`):

- On a day followed by a RON: one objective is destroyed and one group killed. The next day is then checked: the
  objective must be sent as destroyed and the group left off.
- On the last day: every objective that can be destroyed is destroyed, and every task that can be completed is
  completed. The close is then checked for wreck sites, the after action report, and the tasking judged.

Only systems whose export can show the outcome are scripted (RW_2's own export fields, `COMPLETE_STATUS`):

- destroy: Destroy, Destroy Comms, POO Site;
- kill: groups that report `groupSize`;
- complete: Photograph, Soil Sample, Wiretap, POW, Bright Light, SR-71.

A camp reports no status, so its destruction reaches the campaign only through the debrief. Scripted outcomes test
the export and what carries over. They do not test whether players could reach those outcomes in game.

## Running it

The easy way, with Claude Code open in both projects: type `/joint-test` here (skill in
`.claude/skills/joint-test/`). This session drives the campaign and hands each day to the RW_2 session, whose
`/joint-test-runner` skill plays it in Arma and sends the results back. Add words for variations, for example
`/joint-test 3 missions sog` or `/joint-test simulated`. By hand:

```
npm run e2e -- --game simulated --missions 1        # stand-in game, no Arma
npm run e2e -- --game rw2 --missions 2              # RW_2's runner in Arma (needs its import mode)
npm run e2e -- --game rw2 --handoff                 # stop at each import for someone else to run the game
npm run e2e -- --resume <runId> --take <run folder> # take that game's results in and carry on
```

Options:

| Option | Meaning |
|---|---|
| `--missions <n>` | Number of missions (default 2). The first runs over two days, with a RON between them, unless `--no-ron` is given. |
| `--cap <dollars>` | AI spending cap for the run (default 20). The run stops when it is reached. |
| `--cycle-limit <dollars>` | The campaign's own per-cycle limit, a safety net under the cap (default 8; 0 for none). |
| `--profile`, `--aggressor`, `--map` | Default `seal`, `vc`, `rtbf_tien_giang`. |
| `--maps` | A campaign of several maps: a comma list, or a joined set's id (`mo_cay` for all six). `--map` is the first, where the world is laid out first. |
| `--world-maps` | The maps the world is laid out on, one setup job each (about $0.45 each). Default: every map of the campaign. |
| `--time`, `--load-interval` | Performance runs: the time of day the game starts (`HH:MM`, written as the weather section's `defaultTime`; `21:00` for systems RW_2 runs only at night) and the seconds between Logistics Route loads (60 or more). |
| `--mission-maps` | The maps the missions go on, in turn (mission 1 on the first, and so on, round again). Default: the campaign's maps in order. |
| `--set-ron` | On each day a night out follows, the test player sets a RON last (the runner's `ron` directive, at the first instruction's grid), and on the next day answers "Move Team to RON?" (`ronmove`) when the import carried a save. The day after checks the saves were carried. Needs RW_2's runner with those directives. |
| `--single <type>` | No game: plan `--missions` single missions (default 2) of that mission type from the profile's `missionTypes`, through the Single Mission Generator's own steps, on `--mission-maps` in turn, and check each holds a system the type needs (`needsSystems`); one without the first of them (the HVT of a prisoner snatch) is a warning. Each is left in the list as `E2E SINGLE <runId> <n>`. |
| `--resume <runId>` | Carry on a run that stopped. Nothing already done, or paid for, is done again. |
| `--rw2 <path>` | Where RW_2 is (default `..\RW_2`, or `RW2_PATH`). |
| `--build` | Let RW_2's runner rebuild the mod. By default the run uses the build already in `Finished\RW_2`. |

The run uses the app's own data folder, so it uses the saved AI key and leaves its campaign (named `E2E <runId>`) in
the campaign list, where it can be opened and inspected like any other campaign. Delete it there when done.

Each run writes `e2e-runs/<runId>/` (git-ignored):

- `report.md` and `report.json`: every check with PASS / FAIL / WARN / INFO, the cost of each AI stage, and, for
  judging whether the campaign reads naturally, the taskings, the orders, the Unit Journal and the Campaign Record;
- `log.txt`;
- one `session-<n>-cycle-<c>/` folder per day played, holding:
  - `rw_import.txt` and `directives.txt`;
  - the game's RPT lines and `rw_export.txt`;
  - the static check's output.

Only one Arma run can go at a time. During it, leave the machine alone: keep Steam running, the launcher closed and
the Arma window untouched.
