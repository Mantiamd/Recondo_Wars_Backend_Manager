# Recondo Wars Backend Manager

Desktop app (Electron + TypeScript + React) that runs a persistent campaign alongside the RW_2 Arma 3 mod. Design docs are in `docs/`; read `docs/ARCHITECTURE.md` and `docs/MISSION_EXCHANGE_SPECIFICATION.md` before changing exchange or campaign code.

## Hard rule: never change RW_2

The mod lives in `..\RW_2`. This project **reads** it (source files, examples) to learn the exchange contract, and must never write, commit, or otherwise change anything there. Gaps in what RW_2 reports are solved in this app.

## Layout

- `src/main/` — Electron main process. Owns all campaign data and file access. The renderer only gets views through IPC.
- `src/preload/` — the typed `window.rwbm` bridge.
- `src/renderer/` — React UI (low-fidelity until visual design is set).
- `src/main/storage/` — campaign storage: one SQLite file per campaign (`node:sqlite`) in `%APPDATA%\recondo-wars-backend-manager\campaigns`.
- `src/shared/` — pure code used by both sides and by tests: the SQF codec (`sqf/`), RW_2 exchange documents (`rw2/`), campaign profiles as JSON (`profiles/`: MACV-SOG, SEAL Teams).
- `art/logos/` — original logo artwork. `src/renderer/assets/logos/` holds the cut-out versions the app uses (full logo and text-free emblem per profile); `src/renderer/logos.ts` maps a profile's `emblem` to them. Logos are shown as images, never as backgrounds behind content.
- `tests/` — Vitest. `rw2Examples.test.ts` parses every file in `..\RW_2\examples` read-only; set `RW2_PATH` to point elsewhere.

## Commands

- `npm run dev` — start the app with hot reload (`Start RWBM.bat` does the same and installs dependencies first).
- `npm test`, `npm run typecheck`.
