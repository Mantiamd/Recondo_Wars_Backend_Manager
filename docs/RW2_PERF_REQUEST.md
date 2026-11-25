# Request to RW_2: performance samples from the test runner

From the Recondo Wars Backend Manager (RWBM), November 2026. Nothing here changes RW_2's normal play. It extends the
import-mode test run (`tools/TEST_HARNESS.md`).

## Why

The user wants to find **which RW_2 systems load the server most when they spawn and while they run**. Reinforcements
is the first concern.

RWBM now has a performance test (`npm run e2e -- --perf`, see RWBM's `docs/E2E_TESTS.md`). It builds a mission with
one of each system the app can place (31 types, or N copies of chosen ones) and spreads them across Tien Giang. It adds
a `contact` at each Reinforcements and Mounted QRF zone, with an area patrol 150 m away so the contact finds an OPFOR
group. RW_2's runner then plays it. The app reads the server's load from the RPT and ranks the systems.

Today the only figures are the Performance Monitor module's `RW Perf:` lines in RW_Test, one a minute. A visit lasts
25 s, so most visits get no sample, and the app can only give rough numbers. On the 2026-11-24 server run, 3 of 8 visits
had a sample. Reinforcements never went off: the app did not send a `contact`. That is now fixed on the app side.

## What we ask

### 1. `-PerfFile <path>` for `test-run.ps1`

The option should work in a normal run and with `-PrepareOnly`. The runner copies the file into the mission copy as
`rwt\perf.txt`. Without the file, nothing changes. The file is `parseSimpleArray` text: `[key, value]` pairs, and any
key may be missing:

```
[["dwell",60],["sample",5],["baseline",60],["contactDwell",120],["settle",120]]
```

| Key | Meaning |
| --- | --- |
| `dwell` | Seconds the player stays at each visit, instead of 25. |
| `sample` | Seconds between `RWT PERF sample` lines while at a visit or a contact. |
| `baseline` | Seconds of samples before the first visit: the empty mission's load. |
| `contactDwell` | Seconds each `contact` waits, instead of 25, so the waves have time to arrive. |
| `settle` | Seconds of samples after the last contact, with everything spawned. |

RWBM looks for `PerfFile` in `test-run.ps1` and passes the option only when the runner has it. It adds the extra
time to `-TimeoutMin` itself.

### 2. `RWT PERF` lines, written into the contract

```
RWT PERF <phase> <id> <type> : key=value key=value ...
```

- **Phases:**
  - `baseline`: id and type `-`.
  - `before`: just before the player moves to a visit or a contact.
  - `sample`: every `sample` seconds while there.
  - `after`: at the end of the visit or the contact wait.
  - `settle`: id and type `-`.
  - `end`: optional.
- **id and type:**
  - for a visit: the instruction's id and type;
  - for a contact: the grid and the word `contact`.
- **Values** come from the server, using the server's own `diag_fps` on a dedicated server. RWBM ignores any key it
  does not know, so you can add more later.

| Key | Value |
| --- | --- |
| `t` | Mission time in seconds. |
| `fps` | Server FPS. |
| `fpsMin` | Lowest FPS since the previous sample. |
| `ai` | Every non-player unit. |
| `groups` | Every group. |
| `vehicles` | Every vehicle. |
| `dead` | Every dead unit. |
| `scripts` | Active scripts. |
| `objects` | Mission object count. It walks every object, so log it only on `before` and `after`. |
| `players` | Players connected. |
| `own=<units>/<groups>/<vehicles>` | What is tagged with this instruction id, found the same way the `kill` directive finds its units. For a contact, what the systems set off by it spawned, if you can tell. |

Example:

```
RWT PERF before reinforcements_1_1 reinforcements : t=412 fps=49 fpsMin=47 ai=20 groups=6 vehicles=1 dead=0 scripts=7 objects=5120 players=1
RWT PERF sample reinforcements_1_1 reinforcements : t=417 fps=46 fpsMin=38 ai=28 groups=8 vehicles=1 dead=0 scripts=9 players=1 own=8/2/0
```

RWBM already reads this format, and its tests run on a sample of it (`tests/perf.test.ts`). If you would rather
change something, tell us and we will follow your contract.

### 3. Say in the contract what stays spawned when the player moves on

If a system despawns or caches itself once the player leaves, the `settle` figures cover only what is still running
near the player. One line in `TEST_HARNESS.md` saying what happens is enough for the report to explain it.

### 4. Optional, for real sessions as well

- Add Reinforcements, Mounted QRF, Trackers, Camps, the two Ambushes, Static Defense, Boat Route and Logistics Route to
  the Performance Monitor's `systems` line. Today that line names six systems.
- Log every 15 s from RW_Test's Performance Monitor module, instead of 60 s. This only matters while there are no
  `RWT PERF` lines.

## Checking it

A single-player run (`test-run.ps1 -Mode import -PerfFile ...`) and `static_check.py --import` are enough. RWBM can
send an import and a `perf.txt` to try. **Run on the dedicated server only when the user asks for a server test.**
