# Architecture — Recondo Wars Backend Manager

> Status: design phase, draft 2 (2026-11-16).
> Labels: **[Confirmed]** = from the brief or a decision you made · **[Recommendation]** = my proposal · **[Decision needed]** = waiting on you.

## 1. System shape

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Renderer (React + TypeScript)                                            │
│  Data screens (UI_DESIGN.md). Receives only the knowledge view allowed   │
│  by the current mode (Dev / Player) and lens.                            │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ typed IPC (commands in, views out) via preload
┌───────────────┴──────────────────────────────────────────────────────────┐
│ Electron main process (Node + TypeScript)                                │
│                                                                          │
│  Cycle controller ── campaign-loop state machine (§3.1)                  │
│  Orchestrator ────── builds each agent's context from ITS knowledge view, │
│                      calls the AI provider, validates the product,       │
│                      routes it by decision level (§3.6)                  │
│  Simulation engine ─ deterministic: clock, attrition, supply, knowledge  │
│                      decay, information propagation rules (§3.3–3.4)     │
│  Validators ──────── JSON Schema (Ajv) / Zod for products and registry   │
│  Exchange ────────── RW_2 codec (SQF simple arrays ⇄ typed objects) +    │
│                      adapters: mission-folder writer, paste-in reader    │
│                                                                          │
│  ┌──────────────────────── SQLite campaign database ───────────────────┐ │
│  │ Truth │ Knowledge: BLUFOR │ Knowledge: OPFOR │ Events │ Products     │ │
│  │ Approvals │ AI decision log │ Registry │ Exchange log │ Map data     │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────┘
        ▲ pasted #rwexport text                 │ rw_import.txt
┌───────┴────────────────────────────────────────▼─────────────────────────┐
│ Arma 3 · RW_2 · campaign mission (RW Core module, CampaignId)            │
└──────────────────────────────────────────────────────────────────────────┘
```

Three principles:

1. **The AI decides; code keeps the books.** Agents produce plans and judgements. Arithmetic (losses, supply, the clock, totals) is engine code.
2. **Every agent call is built from one knowledge view.** The orchestrator assembles the prompt; agents can't query anything. Fog of war is enforced by what goes in, not by telling the model to ignore things.
3. **Every write goes through a typed product.** An agent returns, e.g., a `MissionRequest`; the app validates it, logs it as a decision, gates it by level, then applies it.

## 2. Decisions

| ID | Decision | Status |
|---|---|---|
| D1 | Electron + TypeScript; React for the UI; SQLite in the main process | **Decided** 2026-11-16 |
| D2 | New project, separate from the Tactical Operations Command prototype; no pixel-art base | **Decided** |
| D3 | Two modes: Dev mode and Player mode | **Decided** |
| D4 | Target mod is RW_2. **The backend works alongside it and never changes it**; RW_2's format is a fixed contract | **Decided** |
| D5 | Name: Recondo Wars Backend Manager | **Decided** |
| D6 | Knowledge as a belief model (§3.2) | Proposed |
| D7 | Engine does bookkeeping, AI does decisions (§3.4) | Proposed |
| D8 | Decision level set by product type, not by the agent (§3.6) | Proposed |
| D9 | RW_2 format is the exchange contract; backend uses typed objects internally with one codec at the boundary (MISSION_EXCHANGE_SPECIFICATION.md §1) | Proposed |
| D10 | Duplicate and stale exports detected in the backend (content hash, cycle, result-ID match), not by mod header fields; backend-generated campaign IDs | **Decided** 2026-11-16 |
| D11 | Friendly casualties entered in the backend debrief; a people roster in the backend that can be edited any time, so a new name can be added mid-campaign in one step | **Decided** 2026-11-16 |
| D12 | Module Registry hand-written first, then extracted by reading (never writing) RW_2 source | Proposed |
| D13 | SQLite library: built-in `node:sqlite` (ships with Electron 45's Node 24, no native rebuild). One `.sqlite` file per campaign in the app's `campaigns` folder; schema versions via `PRAGMA user_version` | **Decided** 2026-11-16 |
| D14 | Campaign profiles (BLUFOR mode: MACV-SOG, SEAL Teams) are JSON data in `src/shared/profiles/`, chosen when a campaign is created. Terms first; maps and mission sets to follow | **Decided** 2026-11-16 |
| D16 | AI connection: each user's own Anthropic API key, encrypted with Electron `safeStorage` (Windows DPAPI) in the app's `ai` folder, main process only, never in campaigns; official `@anthropic-ai/sdk` behind an `AiProvider` interface; default model `claude-opus-5-5` at medium effort; AI off by default. Step A (connection only) built 2026-11-16 | **Decided** 2026-11-16 |
| D15 | New campaigns are made in a Campaign Creation Wizard: name, BLUFOR profile, Aggressor profile (NVA, Viet Cong, NVA / VC; JSON in `src/shared/aggressors/`) and AO maps (Arma world names; catalogue in `src/shared/maps.json`, others by world name). Stored in schema version 2 | **Decided** 2026-11-16 |
| D17 | Briefing officer per profile: the **NILO** (SEAL Teams) and the **Ops Officer** (MACV-SOG) are the in-app source of all intel reports and missions, shown by title only (no generated persona). Missions flow differently: SEAL is bottom-up (the NILO offers graded leads, the platoon picks one and plans it); SOG is top-down (the Ops Officer assigns a target area and mission type). Shown as a sub-section under the S-2 Shop (intel) and the S-3 Shop (taskings / leads), not as its own screen. The user will later supply detailed guidance and rules for how missions and intel are generated; keep those as editable data, not code | **Decided** 2026-11-17 |

## 3. Architectural considerations

Each: what, why, how it interacts, when.

### 3.1 The campaign cycle is an explicit state machine [Recommendation · Phase 1]

RW_2 already numbers cycles (`cycle` in both headers), so the backend's loop maps one-to-one onto it:

```
PLANNING ─▶ MISSION_BUILD ─▶ AWAITING_APPROVAL ─▶ EXPORTED ─▶ IN_PLAY
   ▲                                                              │
   │                                                       export pasted
   │                                                              ▼
STRATEGIC_TIME ◀── AGENTS_REASSESS ◀── ADJUDICATION ◀── RESULTS_RECEIVED
```

- One campaign has one current cycle; cycle N's import and export share number N.
- Each transition is an event and a snapshot point you can roll back to.
- BLUFOR may draft but not submit while a cycle is `IN_PLAY`. OPFOR moves resolve at `STRATEGIC_TIME`, never mid-mission.

### 3.2 Knowledge separation is a belief model, not a filter [Recommendation · Phase 1]

A side's picture contains things that are **stale or wrong** (a camp that moved, a "company" that is really a platoon). A filter over truth can't show that.

- **Truth** — the world as it is. Read only by the engine and the Game Master.
- **Observations** — events that create knowledge, each naming who learned it: "OPFOR camp CP_Ridge detected enemy at grid 0356 1310, 14:20 (source: RW_2 contact)".
- **Knowledge records** per side — current belief about an entity: last known position, estimated strength, confidence, source, time. Updated by observations, decayed by time.

Example: players destroy a camp without being detected. BLUFOR gets a "destroyed" record. OPFOR gets nothing until a rule fires (the camp misses its next report at `STRATEGIC_TIME`) — then it learns the camp is lost, but not who did it or from where.

### 3.3 What each side learns from an export [Recommendation · Phase 2–4]

RW_2 gives good raw material: per-system `detected`, `kia`, `enemyKilled`, and `contacts` with grid and time. Proposed default rules, which the Game Master may amend (logged, Level 1–2):

| RW_2 signal | BLUFOR learns | OPFOR learns |
|---|---|---|
| Objective status completed | Objective complete | Only if a defender survived (`kia` < garrison) or at next `STRATEGIC_TIME` |
| `contacts` kind `detected` | — | Enemy presence at that grid and time |
| `contacts` kind `loss` | Enemy casualty at grid (if players saw it — assume yes) | Loss at grid |
| `enemyKilled` > 0 | Own losses (from the debrief; this total is a cross-check) | Kills claimed at that location |
| `detected` false and site destroyed | — | Nothing yet |
| Intel turned in (`turnIns`) | Engine converts items to intel reports by value table in the profile | — |
| Photograph / soil sample turned in | Corresponding intel product | — |
| Convoy `reachedEnd` false, `vehiclesLost` | Convoy interdicted | Supply shortfall on that route |
| Waterway `civiliansKilled` by `west` | — | Civilian incident; may raise local hostility |

### 3.4 The AI does not run the simulation [Recommendation · Phase 1]

The brief lists bookkeeping and routine logistics as Level-1 AI work. Those are engine code: models make arithmetic errors, cost tokens on every tick and aren't reproducible.

- **Engine:** clock, scheduled events, supply, attrition, strength totals, knowledge decay, rule-based observations, validation.
- **Agents:** intent, priorities, plans, allocation choices, narrative events, adjudication of ambiguous results.

### 3.5 Spatial model: zones on top of RW_2 map data [Recommendation · Phase 1]

Strategic entities live in **zones** (grid squares or named areas) connected by **routes**. When the Game Master builds a cycle, a zone resolves to concrete 8-digit grids.

RW_2 already exports what this needs per map:
- **Road network** (with types like `trail`, `track`) → patrol and convoy routes, supply routes.
- **Water network** → riverine lanes, waterway ambience, SEAL profiles.
- **Flat areas** → valid camp and objective sites.

The backend imports these once per map. The Campaign Map draws roads and rivers from them, which replaces the need for exported map imagery in Phase 1.

### 3.6 Decision levels are assigned by the app [Recommendation · Phase 1]

- Each **product type** has a default level (`PatrolPlan` = 1, `MissionProposal` = 2, `StrategicObjectiveChange` = 3).
- Per-agent settings may raise or lower it within limits; content rules can escalate it ("reinforcement > 1 company → 3").
- Writing `rw_import.txt` follows the approval rules [Confirmed].
- In **Player mode**, OPFOR and Game Master Level-2/3 items follow a policy chosen in Dev mode (auto-approve, or hold until Dev mode). Level 3 for BLUFOR always needs a click.

All Level-2/3 items go to one **Approvals inbox**.

### 3.7 Formal product catalogue [Recommendation · Phase 2]

Versioned, each with a JSON Schema, producer, consumers, default level and apply effect:

| Product | Producer | Consumer | Default level |
|---|---|---|---|
| `SituationAssessment` | BLUFOR, OPFOR | user, self | 1 |
| `IntelRequirement` | BLUFOR | Game Master | 1 |
| `MissionRequest` | BLUFOR | Game Master | 2 |
| `AssetRequest` | BLUFOR | user | 2–3 |
| `DeploymentOrder` | OPFOR | engine | 1–2 |
| `PatrolPlan` | OPFOR | Game Master | 1 |
| `MissionProposal` (a draft `rw_import`) | Game Master | user → exchange | 2 |
| `WorldEvent` | Game Master | engine | 1–2 |
| `ObservationAmendment` | Game Master | engine | 1 |
| `Adjudication` | Game Master | engine | 2 |

Agents never message each other; a product reaches its consumer in that consumer's next context.

### 3.8 Exchange with RW_2 [Recommendation · Phase 1]

Fully specified in [MISSION_EXCHANGE_SPECIFICATION.md](MISSION_EXCHANGE_SPECIFICATION.md). Architectural consequences:

- **Codec.** One module parses and writes SQF simple-array text. Unit-tested against every file in `RW_2/examples/`.
- **Adapters** behind one interface, so a `callExtension` or network transport could replace them later [Confirmed requirement]:

  ```ts
  interface ExchangeAdapter {
    deliverImport(pkg: ImportPackage): Promise<DeliveryReceipt>   // Phase 1: write <missionFolder>/rw_import.txt
    receiveExport(raw: string): Promise<ExportPackage>            // Phase 1: pasted text or loaded .txt
  }
  ```

- **Mission folder.** Campaign setup records the path of the campaign mission folder and checks it contains a `mission.sqm` with an RW Core module whose `CampaignId` matches (or tells the user what to set).
- **Duplicate protection.** The export has no package ID or timestamp. The backend matches an export to its import by `(campaignId, map, cycle)` and by checking the result IDs against that cycle's instruction IDs, ignores identical pastes by content hash, and offers a different export of the same cycle as a replacement with a summary of what changed.

The earlier transport risk (Arma can't write arbitrary files) is **resolved by RW_2's design**: import via mission-relative `loadFile`, export via copy-paste. The remaining risk is packed (PBO) missions on dedicated servers (R1).

### 3.9 Binding campaign entities to RW_2 IDs [Recommendation · Phase 2]

RW_2 reports everything by instruction `id`. The backend keeps a **binding table** per cycle: instruction ID ↔ campaign entity (enemy unit, installation, objective, civilian lane). IDs are generated by the backend and stable for the entity's life (e.g. the same camp keeps `CP_607_A` across cycles), so results always map back.

RW_2 reports nothing about friendly forces by ID. The backend keeps a **people** table (campaign characters with names, rank, team, status), editable at any time; adding a new name mid-campaign is one step in the Order of Battle or during the debrief. Friendly casualties and asset losses for a cycle are recorded in the **debrief** step of the AAR, which lists the team that went out and asks who came back and in what state. The export provides cross-checks: total `enemyKilled` (how many player deaths the enemy caused) and the player names and callsigns in `intelTurnIn` results.

### 3.10 Imperfect missions [Recommendation · Phase 2]

Handle: mission abandoned; game crash before export (→ manual close-out or "void" cycle that leaves the world unchanged); export taken mid-mission then again at the end (→ later export replaces); export from a mission that loaded no import (`cycle` = -1 → reject); export from the wrong campaign or map (→ reject with the reason).

### 3.11 Snapshots, rollback, replay [Recommendation · Phase 1]

Per cycle: a database snapshot (SQLite backup API), every prompt and response, model ID and settings, agent configuration version, and the exact `rw_import.txt` and export text. Gives rollback, debugging and the audit trail.

### 3.12 AI cost, latency and keys [Recommendation · Phase 2]

- Budget tokens per cycle and show cost in Settings.
- Smaller model for routine Level-1 work; strongest model for mission building and adjudication.
- Cache static prompt parts (doctrine, profile, registry).
- API key in the OS keychain via Electron `safeStorage`, never in the campaign database.
- Fully usable with AI off: manual plans, manual building, manual adjudication.

### 3.13 Campaign profiles are data [Confirmed · Phase 1 for one profile]

JSON/YAML files: factions, force templates, **RW_2 classname lists per side**, composition library entries, mission types mapped to RW_2 instruction types, intel value tables, doctrine text per agent, terminology. RW_2 requires SOG Prairie Fire, CBA and ACE, so profiles can use SOG PF classnames directly. The engine never refers to "SOG".

### 3.14 Scope [Recommendation]

Build one thin vertical slice first: one profile, one map, Game Master + simple BLUFOR request → `rw_import.txt` → play → paste export → persistence. Then widen.

## 4. Roadmap adjustments

The brief's six phases stand, with these changes:

1. **Phase 0 (short):** codec + validation against all `RW_2/examples` files; write a hand-built import into a test mission and paste back its export. Confirms the loop end to end with no AI.
2. **Phase 1** also includes the hand-written Module Registry for format 1 and the people roster with debrief entry.
3. **Phase 2** adds a minimal BLUFOR request form so the Game Master has input; the full BLUFOR TOC stays in Phase 3.

A full ROADMAP.md follows once D10 and D11 are settled.

## 5. Research items

| # | Question | Why |
|---|---|---|
| R1 | Running a campaign mission on a dedicated server: unpacked folder in `MPMissions`, or does the backend need to pack a PBO? | Where `rw_import.txt` goes |
| R2 | How the user finds the mission folder path reliably (Eden profile `missions` / `mpmissions` folders) | Setup wizard stage 2 |
| R3 | Size limits for pasting a large export through the dialog and clipboard | Big cycles with many systems |
| R4 | Which RW_2 map data exports exist per terrain and how often they change | Campaign Map and placement |
| R5 | How long debrief entry takes for a full team, and what the export can pre-fill | Friendly casualty persistence |
