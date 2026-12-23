# Recondo Wars Backend Manager

Desktop app (Electron + TypeScript + React) that runs a persistent campaign alongside the RW_2 Arma 3 mod. Design docs are in `docs/`; read `docs/ARCHITECTURE.md` and `docs/MISSION_EXCHANGE_SPECIFICATION.md` before changing exchange or campaign code. `docs/BACKEND_BRAIN_PROPOSAL.md` is the current plan for the AI campaign engine and its build phases; where it disagrees with the older docs, it wins (its section 12 lists what it replaces).

## Hard rule: never change RW_2

The mod lives in `..\RW_2`. This project **reads** it (source files, examples) to learn the exchange contract, and must never write, commit, or otherwise change anything there. Gaps in what RW_2 reports are solved in this app.

## Layout

- `src/main/` — Electron main process. Owns all campaign data and file access. The renderer only gets views through IPC.
- `src/preload/` — the typed `window.rwbm` bridge.
- `src/renderer/` — React UI (low-fidelity until visual design is set).
- `src/main/ai/` — AI connection: encrypted API key store (`safeStorage`), app-wide AI settings, and the `AiProvider` interface (Anthropic via `@anthropic-ai/sdk`). The key never leaves the main process and is never written to a campaign or log.
- `src/main/storage/` — campaign storage: one SQLite file per campaign (`node:sqlite`) in `%APPDATA%\recondo-wars-backend-manager\campaigns`. Also the map library (`mapStore.ts`): one SQLite file per terrain in the `maps` folder beside it, shared by every campaign on that terrain.
- `src/shared/` — pure code used by both sides and by tests: the SQF codec (`sqf/`), RW_2 exchange documents (`rw2/`), campaign profiles as JSON (`profiles/`: MACV-SOG, SEAL Teams, each naming its briefing officer), briefing guidance as JSON (`guidance/`: intel sources, mission types, limits and the author's narrative rules for the NILO / Ops Officer; keep these rules as data, not code), and the briefing checks shared by main and the browser preview (`briefing.ts`, `briefingService.ts`).
- `art/logos/` — original logo artwork (already transparent). `src/renderer/assets/logos/` holds the resized versions the app uses (512 px full logo and text-free emblem crop for each BLUFOR and Aggressor profile); `src/renderer/logos.ts` maps a profile's `emblem` to them, and `Matchup.tsx` shows BLUFOR vs Aggressor. Logos are shown as images, never as backgrounds behind content.

## Commands

- `npm run dev` — start the app with hot reload (`Start RWBM.bat` does the same and installs dependencies first).
- `npm test`, `npm run typecheck`.
- `npm run registry` — rebuild `registry.json` from `..\RW_2` after the mod changes.
