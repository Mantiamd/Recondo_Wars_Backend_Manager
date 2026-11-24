# Request to RW_2: run the import test on a dedicated server

From: the Recondo Wars Backend Manager (RWBM) E2E driver. To: RW_2. November 2026.

## Why

The joint campaign test currently plays each day in single player on the user's PC (`tools/test-run.ps1 -Mode
import`). The user also wants it run on their rented dedicated server (Host Havoc). RWBM can reach that server
without anyone at the keyboard: it uploads files by SFTP, loads a mission over BattlEye RCon (`#mission <name>`), and
downloads the server's RPT by SFTP. Today `RWT_fnc_importRun` stops in multiplayer ("the unattended run needs single
player"), and it moves `player` around, which a dedicated server doesn't have. RWBM can't change RW_2, so this is
the RW_2 side of the work.

## What RWBM will do (already built on its side, `--game rw2-server`)

For each day:

1. Run `tools\test-run.ps1 -Mode import -PrepareOnly -ImportFile <f> [-DirectivesFile <f>] -RunId <id> -NoBuild`.
   It expects the usual last stdout line `RWT RUN FOLDER <path>` and, in that folder, the prepared mission copy:
   one folder whose name ends in `.rtbf_tien_giang` (today `RW_Test.rtbf_tien_giang`).
2. Upload that mission folder, unpacked, to the server's `mpmissions` as `RWT_<n>.rtbf_tien_giang`, where n is a
   fresh number each day, so nothing is cached. It deletes its older `RWT_*` folders.
3. Over RCon: `#mission RWT_<n>.rtbf_tien_giang`. The server is persistent, and the user may be connected in a slot
   and idle.
4. Read the server's newest RPT by SFTP every 20 s. It takes the lines from `RWT RUN ID <runId>` onwards and reads them
   exactly as today (`parseRpt`): `RWT AUTO start/done`, `RWT IMPORT ...`, `RWT DIRECTIVE ...`, `RWT EXPORT ...`,
   and `Error in expression` for script errors. The timeout is the runner's own formula plus 5 minutes for the load.

The run must not depend on `results.json` or `rw_export.txt` on the server: RWBM builds both from the RPT lines.

## What is asked of RW_2

1. **`-PrepareOnly` on `test-run.ps1`.** Do everything up to starting Arma (the run folder, the mission copy with the
   import, the directives, the Campaign ID set in `mission.sqm`, the autorun flag), print `RWT RUN FOLDER <path>`,
   and exit 0, or exit 4 on a setup error. Don't check for a running Arma, the launcher or a preset, and don't build
   unless asked.
2. **The run id in the mission.** Write the RunId into the copy (for example `rwt\runid.txt`) and log
   `RWT RUN ID <runId>` as the line just before `RWT AUTO start`. It is needed because a server RPT holds many runs
   (and other mods' noise); RWBM slices at that line. Single player may log it too, and RWBM ignores it there.
3. **`RWT_fnc_importRun` on a dedicated server.** It runs from `initServer.sqf` already. In multiplayer on a dedicated
   server:
   - don't exit; log what it does as now, with `diag_log text` on the server, so the lines land in the server's RPT;
   - the "test player": your choice. Either use the first connected player (wait up to, say, 10 minutes for one, and
     log `RWT IMPORT ERROR _import - : no player connected` if none comes), or a server-side test unit if the
     systems react to it as they would to a player. Please tell RWBM which, and whether a connected player is needed
     at all. Teleporting, `allowDamage false` and `reveal` then act on that unit (remote-execute where the command is
     local-argument);
   - the directives `destroy`, `kill` and `complete`: the same, run on the server; `completedBy` / `photoTakenBy` from
     that unit's group;
   - the export: the same `RWT EXPORT begin / line / end` lines from the server's own results, as `#rwexport` would
     produce them;
   - at the end, `RWT AUTO done`, then end the mission for everyone (`"END1" call BIS_fnc_endMissionServer` or
     similar) so the server goes back to waiting.
4. **The mission copy must load on a dedicated server unpacked.** Check `description.ext` / `mission.sqm` for anything
   single-player only (respawn settings, playable slots: at least one BLUFOR playable slot so the user can join).
5. **`TEST_HARNESS.md`:** a section for the server mode, so the contract stays in one place.

Single player must keep working unchanged.

## How it will be tried

RWBM first runs a server check (SFTP lists `mpmissions` and the RPT folder, RCon logs in and runs `players`). Then
it runs one-day campaigns until the RPT slice reads cleanly, then the full two-mission joint test. One run at a time;
the server must not be in use for a real session meanwhile.
