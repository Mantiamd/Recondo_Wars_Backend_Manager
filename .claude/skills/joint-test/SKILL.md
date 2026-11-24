---
name: joint-test
description: Run the joint end-to-end campaign test with RW_2 — this app plans and writes each day, the RW_2 session plays it in Arma, results come back in. Use when the user types /joint-test or asks to run the joint test, the e2e test with RW_2, or a full campaign test in Arma. Arguments (optional, any order) — a mission count like "3 missions", a profile "seal" or "sog", "no-ron", "simulated" (no Arma, no RW_2 session), or "resume <runId>".
---

# Joint campaign test with RW_2

Plays a whole campaign through this app and RW_2 together: create the campaign, plan each mission, write each day's
`rw_import.txt`, have it played in Arma by RW_2's unattended runner, read the export back, and run the debrief, the
overnight stop (RON) and the close, checking the exchange at every step. How the driver works is in
`docs/E2E_TESTS.md`; read it first if anything below is unclear. RW_2's side of the contract is RW_2's own
`tools/TEST_HARNESS.md` (read-only to you; section 6 is the directives).

## Rules

- **Never write, commit or change anything in `..\RW_2`.** Read its files only.
- **Do not launch Arma from this session.** Hand each day to the RW_2 session, which runs it under the user's
  approval there. One Arma run at a time.
- AI spending cap: the driver's `--cap` (default $20). A two-mission run costs about $3. Ask before going over $20.
- Do not commit anything unless the user asks.
- Run commands from the project root, with the drive letter in upper case (`C:/...`); vitest fails from a lower-case
  `c:\` working directory.

## Arguments

Turn the user's words into driver options:

| Words | Option |
|---|---|
| "3 missions" | `--missions 3` (default 2) |
| "sog" / "seal" | `--profile sog` (default `seal`; `--aggressor` `vc` or `nva`) |
| "no-ron" | `--no-ron` (by default mission 1 runs two days with a RON between) |
| "oscar eight" | `--map rtbf_oscar_eight` (default `rtbf_tien_giang`) |
| "simulated" | `--game simulated`, no RW_2 session needed: run straight through and report |
| "resume <runId>" | carry on that run: skip to step 3 |
| "server" | `--game rw2-server`: played on the user's dedicated server (docs/E2E_TESTS.md). No RW_2 session and no hand-off: run `npm run e2e -- --server-check` first, then the run straight through, then report (step 6). Only when the user asks for a server test. Before starting, confirm with the user that they (or someone) are connected in a BLUFOR slot, that the server's RW_2 build matches, and that nobody is using the server for a real session. |

## Steps

1. **Find the RW_2 session.** Use `ListAgents` and pick the session working in RW_2 (the user has called it
   "Restore overnight test session"; its name may differ). If none is listed, tell the user to open a Claude session in
   RW_2 and run its `/joint-test-runner` skill, then stop. Send it one line: a joint test is starting, day 1 follows.
   It answers "ready", or says it is waiting for the user: a message from this session is never the user's approval
   there, so the user must approve the joint test in that session once (that covers every day of it). If it is
   waiting, tell the user to approve it there, and carry on with step 2 meanwhile.

2. **Start the run:**
   `npm run e2e -- --game rw2 --handoff <options>`
   It builds, creates campaign `E2E <runId>`, lays out the world, plans mission 1, writes day 1, runs RW_2's offline
   check and stops at the hand-off, printing the import and directives paths. If it stops for any other reason, read
   `e2e-runs/<runId>/log.txt`, fix or report, and stop.

3. **Hand the day over.** SendMessage to the RW_2 session:
   - the campaign ID, mission, day and cycle;
   - the full paths of `rw_import.txt` and `directives.txt` from `e2e-runs/<runId>/session-<n>-cycle-<c>/`;
   - the RunId to use: `rwbm_<runId>_c<cycle>`.
   Then wait for its reply (it arrives on its own; do not poll). Each Arma day takes about 5 minutes; the first run
   takes longer if RW_2 has to build the mod first.
   RW_2 runs its offline check on the import before each run. If that fails, it sends the FAIL lines back instead of
   a run folder: that is a fault in the import this app wrote. Report it to the user and stop; do not hand the day over
   again unchanged.
   Its exit code: 1 is normal when a directive or an instruction failed; 2 (the mission did not start) or 3 (Arma
   exited early or timed out) come with what it read in `arma.rpt`; 4 is a setup error on its side. On 2, 3 or 4 there
   are no results to take in: tell the user and stop.

4. **Take the results in.** When it sends a run folder:
   `npm run e2e -- --resume <runId> --take "<run folder>"`
   This reads the RPT lines, rebuilds and checks the export, pastes it, then runs the RON or the close and the next
   mission's planning, and stops at the next hand-off. Go back to step 3 with the new paths, until the log says
   `Done:`.

5. **Tell the RW_2 session it is over**, with the pass/fail count and anything it should look at on its side.

6. **Report to the user** from `e2e-runs/<runId>/report.md`. Say what it means for the game:
   - each FAIL, sorted into: a limit of the test harness, a fault on RW_2's side (what RW_2 said about it), or a
     fault in this app (with the file where it lives);
   - whether what carried over between days and missions was right (destroyed sites sent as destroyed, wiped-out groups
     left off, wreck sites, the lead or tasking judged);
   - whether the campaign reads naturally: skim the leads, the orders, the Unit Journal and the Campaign Record under
     "How it reads", and name anything odd;
   - the AI cost, and that the campaign `E2E <runId>` is left in the campaign list to inspect or delete.
   Do not fix app faults found by the run unless the user asks; list them.

## Known limits (do not report these as new faults)

- RW_2's test mission adds results the import never asked for (`HUB_HB_Base`, `HUB_IT_Table`), and so does every
  mission: the fixed result ids `players`, `weather`, `radio`, `emplaced`, `eldestSon`, `psychWarfare`, `smarterAA`.
  Ambient systems (Land Animals) report no result. All warnings, expected.
- Directives can only act on what spawned during the visit. Static Defense in `detected` mode reports
  `spawned=false` on a quiet visit, and a `destroy` or `kill` on it fails. A `contact` directive runs after the tour,
  so it cannot make a target exist for a `destroy` or `kill` in the same run. `kill` on an HVT or POW kills the captive
  and fails the objective. A camp reports no status, so its destruction reaches the campaign only through the debrief.
- HVT, POW and Brightlight need a Home Base placed in Eden; RW_2's test mission has one.
- Scripted outcomes test the export and carry-over, not whether players could reach those outcomes in game.
