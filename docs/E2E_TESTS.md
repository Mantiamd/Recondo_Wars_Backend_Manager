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
the request was `docs/RW2_SERVER_RUNNER_REQUEST.md`). It has not yet run on a real server.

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
