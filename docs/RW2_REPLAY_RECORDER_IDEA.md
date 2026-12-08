# Idea: ground checks from Drewski Replay Mod recordings

For the RW_2 agent. This is an idea for discussion, not a request yet. The user wants the RW_2 side worked out
with you first; the app side follows after that. Nothing here asks RW_2 to depend on the replay mod.

## The replay mod in short

Drewski Replay Mod (`C:\Users\manti\Desktop\Drewski-Replay-Mod-main`, Steam Workshop 3850818884). Three parts:

- **Recorder**: script files (`bellum\`) the toolkit installs into a mission folder (`Install-Recorder.ps1
  -MissionPath <folder>`, changes `init.sqf` and `description.ext`, backs them up). Server side only; players need
  nothing. It logs `BAR1|...` lines into the **host's RPT**: `session` (world, mission, UTC), `entity` once per man
  or vehicle (recorder id, kind, side, name, classname, isPlayer; a second identity row also carries the **netId**),
  movement up to 10 Hz (position, velocity, facing, eye direction), `killed` (victim, killer), shots, grenade paths,
  blasts, `gone`.
- **Converter** (`Convert-Replay.ps1 -InputPath <rpt> -OutputDirectory <dir>`): RPT → one gzipped JSON-lines file
  per round (`.aar.gz`) → a playable replay mission PBO.
- **Viewer**: Workshop addon; the PBO plays as a scenario with timeline, free camera, follow player.

No licence file in its repo, so neither project should bundle its code; the app would call the user's installed
toolkit.

## The idea

RW_2 reports that a system **spawned**. A recording shows what it then **did**. The app knows exactly what it
asked for (the import), so it can compare plan and reality and flag, per instruction, with game time and grid:

| Check | What it looks for | Example it would have caught |
|---|---|---|
| Wet | A man standing in water, or a land vehicle in it | Mobile Mortar on Tien Giang water (1 Dec) |
| Stuck | A group or vehicle barely moving for N minutes when its system should move | Area Patrols; convoys on trail pieces that join nothing |
| Off route | A convoy's real path drifting from the road chain the app planned | convoy spawn issues |
| Across land | A boat's track crossing land squares in the Map Index | steered boat legs |
| Never arrived | A Logistics Route stage that never reached its handoff or drop | handoff issue |
| Walked into trouble | A mortar crew moving to a firing spot it cannot reach dry | firing-ring choice |

Each finding carries a jump time for the 3D replay, so the user can watch the failure.

**First in the e2e tests** (overnight and daytime), **later in normal play** as Game Master warnings, a true contact
timeline for the AI's evaluation, and a debrief pre-filled from the team's own tracks.

## Where RW_2 may come in (questions for you and the user)

1. **Installing the recorder into the test copy.**
   - Dedicated server (`-PrepareOnly`): the app already takes the copy and packs the PBO itself, so it can install
     the recorder there. No RW_2 change needed.
   - Local runs: `test-run.ps1 -Mode import` copies and launches in one step, so there is no moment to install. One
     option is a generic hook, e.g. `-MissionHook <script>` run on the copy before launch. That keeps the replay mod
     out of RW_2.
2. **Tying recorded units to instructions.** The recorder's ids are its own. In tests the app can match by the
   runner's one-site-at-a-time visits and position, but in normal play it can only guess. If RW_2 logged, for each
   instruction, the **netIds** of the units and vehicles it spawned (an RPT line such as
   `RW Spawn <instructionId> <netId>,<netId>,...`), the recorder's netId would tie every unit to its instruction
   exactly, in tests and in play. This is the most valuable piece on the RW_2 side.
3. **The export in the RPT in normal play.** Only the test runner logs the export (`RWT EXPORT` lines). If RW_2 also
   wrote it to the RPT at mission end, picking the RPT alone would give the app both the results and the recording;
   pasting `#rwexport` would stay as the fallback.
4. **Load.** The recorder adds per-unit logging on top of RW_2. For tests it can be turned down through its own
   settings (`BAR_replayInterval` up to 1 s, shot tracing off). Is that a concern alongside the Performance Monitor
   runs?
5. **Dwell time.** The runner waits about 60 s per site; convoys and Logistics Routes need longer to show "never
   arrived". Do the `-PerfFile` dwell settings cover that, or is a separate long run better?

## First answers between the two sides (6 December 2026, not yet decided by the user)

- **Hook**: RW_2 would add a generic `-MissionHook <script.ps1>` to `test-run.ps1`, given the copied mission folder
  only, after the directives and perf copy and before launch. A hook that fails stops the run with exit 4 and a line
  saying so. `-PrepareOnly` is unchanged.
- **Spawn lines**: RW_2 would put the instruction ID into each instruction's settings at dispatch (`fn_importLoad`)
  and log from `fn_spawnScheduler` first, then the systems outside it one at a time. Format:
  `RW Spawn <campaignId> <cycle> <instructionId> <netId>,...` and
  `RW Despawn <campaignId> <cycle> <instructionId> <reason> <netId>,...`. Long lists go over repeated lines with the
  same head, and a respawn is another Spawn line. netIds only for recorder entities: men, land vehicles (static guns
  included), air, boats. Optional later: `RW Site <campaignId> <cycle> <instructionId> <x> <y>` when RW_2 moves a site.
  An instruction with no Spawn lines is matched by position and time.
- **Export in the RPT in normal play** (RW_2's "new RWexport method"): rewritten a short, debounced time after a
  result changes, not at mission end. Prefix `RW EXPORT` (the test runner keeps `RWT`), with
  `begin <campaignId> <cycle> <n> <lines> <chars>` and the same `<n>` on `line` and `end`. The app takes the last
  complete block for the mission and skips a half-written one. `#rwexport` stays as the fallback.
  **As built in RW_2 0.9.20** (not yet run in Arma), which replaces the format above:
  `RW EXPORT begin <n> <source> <cycle> <lines> <chars> <campaignId>` (campaignId is the rest of the line, may hold
  spaces or be empty), `RW EXPORT line <n> <i> <up to 900 chars>`, `RW EXPORT end <n> <chars>`. `<n>` counts copies
  within one mission from 1, and `<chars>` counts characters as RWT does. `<source>` is `admin` (#rwexport), `auto` or
  `end` (MPEnded), and is information only. Pick the newest complete block (has its end line, joined length equals
  `<chars>`) for the campaign and cycle, whatever its source. Auto copies are written 60 s after results go quiet (at
  most 5 min after the first unwritten change), and every 10 min once results exist. **Since changed (the user chose it after the spawnlines_ded1 run showed the
  last minute missing)**: the auto copy goes 15 s after the last change, and a copy with source `leave` is written
  when a player leaves and results exist (at most one per 5 s); the app reads any source. Test RPTs hold these blocks too,
  and the e2e parsing ignores them (it anchors on `RWT `).
- **Hook and spawn lines as built in RW_2 0.9.20** (uncommitted; hook tested, spawn lines not yet run in Arma):
  - Hook: `test-run.ps1 -MissionHook <path>`, given only the copied mission folder, after the copy and before the
    launch or the MPMissions copy; also with `-PrepareOnly`. A `.ps1` runs in Windows PowerShell, anything else
    directly. Output: `RWT HOOK start <path>`, `RWT HOOK out <line>`..., `RWT HOOK done`. A non-zero exit gives
    `RWT HOOK FAILED exit <code>` and exit 4. `results.json` gets `missionHook {path, exitCode}`.
  - `RW Spawn "<campaignId>" <cycle> "<instructionId>" <netId>,...` (at most 40 netIds a line, same head) and
    `RW Despawn "<campaignId>" <cycle> "<instructionId>" <reason> <netId>` (one per line). IDs are SQF strings,
    with any `"` inside doubled. Reasons: `cache`, `leave`, `arrived`, `handoff`, `caDespawn`, `lrDespawn`, Civilian
    Traffic's `despawn` / `done` / `stuckFar`, otherwise `deleted` (a living unit, e.g. by Zeus) or `corpse`. Nothing
    is logged after mission end.
  - Logged from `RW_fnc_tagFrom`, the first time a man or vehicle is tagged. An uncache or respawn makes new units,
    so it gives new Spawn lines. A man handed between Logistics Route stages keeps the first stage's ID. Only men and
    non-Man vehicles are listed: no animals or compositions.
  - Later the same day (format unchanged, not yet run in Arma): the Bright Light pilot, HVT/POW captives, Kit
    Carson, AI Crew gunners (ID of the `aiCrew` instruction) and each Mobile Mortar tube (a new tube, and a new
    Spawn line, at every firing position) are logged too, with no `RW_from` tag, so air and prisoner results do not
    change. New despawn reasons: `acRelease` (AI Crew gunners removed) and `pack` (a mortar tube taken down).
  - Still no Spawn line (unmatched): an uncrewed vehicle no tagged man sits in or is assigned to.
  - Untagged helpers that Wet and Stuck must ignore: `C_Soldier_VR_F` targets created at [0,0,0] (Near Ambush
    suppression, Tracker), the Mobile Mortar probe gunner and its brief probe tube, and animals from Land Animals and
    Waterway Ambience.
  - `RW Site` is not built.
  - Later still (not yet run in Arma): despawn reasons `unsprung` (Near Ambush group deleted before springing),
    `leftover` (Logistics Route leftovers) and `guard` (Logistics Route guard removed or too far); then `stash` (a
    Logistics Route boat deleted once its crew is out at the stash, logged as `deleted` before). RW_2's
    `docs/USER_GUIDE.md` ("Spawn and despawn lines") holds the full list.
  - Parsing: Spawn and Despawn lines are written with `diag_log text`, bare after the RPT time prefix
    (` 1:23:45 RW Spawn ...`). Each ID is SQF `str`: strip the outer quotes and turn `""` into `"`. The `RWT HOOK`
    lines are on `test-run.ps1`'s stdout only, not in the RPT. A hook failure also sets `setupError` and outcome
    `setup error` in `results.json`.
- **Load**: recorded runs and perf runs stay separate. A recorded run is marked as such and never ranked for perf.
- **Dwell**: "never arrived" needs a separate long run (20-40 min at a few sites), for the E2E session and the user to
  allot.
- **RW_2's order**: RPT export, then the hook, then spawn lines.

## Decision (7 December 2026): watch, do not read

The user runs the Drewski recorder and viewer on their own, alongside missions, and the app writes **no reader** of
the recording. RW_2's export copies and spawn lines in the RPT already give the backend everything it needs (results,
and what each instruction put on the ground: Mission Builder's On the ground, and the evaluation); a recording adds
nothing the backend needs. Problems on the ground (wet, stuck, off route) are found by watching the replay, with On
the ground saying which systems to look for. `--record` stays, so a test run can be watched. The Wet and Stuck code
(`src/shared/groundChecks.ts`) is kept, unused, should automatic checks be wanted later. The table and order below
are the original idea, kept for the record.

## Proposed order (superseded)

1. One trial: a short `--perf` run on the server with the recorder installed on the copy; the app writes a reader
   against the real `.aar.gz`.
2. The app's `--record` flag for server runs; whatever local hook RW_2 agrees to.
3. Ground checks in the run report, starting with Wet and Stuck.
4. Later, the same checks on real sessions' recordings, Game Master only.

Built on the app side (6 December 2026): the spawn-line reader (`src/shared/rw2/spawnLines.ts`), the RPT checks in
every e2e session's report (`src/shared/e2e/rptChecks.ts`), and `--record <Drewski toolkit folder>` for local and server
runs through `-MissionHook` (`docs/E2E_TESTS.md`). Step 1's trial is the next Arma run asked of the E2E session. Also built: the spawn lines read in normal play into
`Mission.spawns` (Mission Builder's On the ground, and the evaluation), and the Wet and Stuck checks over plain tracks
(`src/shared/groundChecks.ts`, thresholds in `groundChecks.json`, first guesses). The reader that would turn the recording
into tracks is not to be written (decision above).

Every Arma run still waits for the user's go.
