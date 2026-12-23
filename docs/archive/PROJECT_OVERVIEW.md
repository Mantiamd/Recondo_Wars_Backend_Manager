# Project Overview — Recondo Wars Backend Manager

> Status: design phase, draft 2 (2026-11-16). Nothing here is implemented yet.
> Companion documents: [ARCHITECTURE.md](../ARCHITECTURE.md), [UI_DESIGN.md](../UI_DESIGN.md), [MISSION_EXCHANGE_SPECIFICATION.md](../MISSION_EXCHANGE_SPECIFICATION.md).
> Labels: **[Confirmed]** = from the project brief or a decision you made · **[Recommendation]** = my proposal.

## 1. What the product is

Recondo Wars Backend Manager (RWBM) is a desktop application that runs a **persistent military campaign outside Arma 3**. The campaign — forces, casualties, logistics, installations, intelligence, plans, history — lives in the application's database. Arma 3, running the **RW_2 mod**, is where each cycle's mission is *played*; it is never where the campaign is *stored*.

Three AI command elements run the campaign between missions:

| Element | Plays the role of | Sees | Produces |
|---|---|---|---|
| **BLUFOR TOC** | Friendly headquarters | Only what friendly intelligence has learned | Assessments, plans, mission requests, asset requests |
| **OPFOR Commander** | Enemy headquarters | Only what enemy intelligence has learned | Deployment orders, patrol plans, logistics changes, reactions |
| **Game Master** | The world and the referee | The true world state | RW_2 import instructions, world events, adjudication of results |

The human user sets the campaign's boundaries, approves the decisions that matter, and can step into any of the three roles.

### The campaign loop

```
 ┌──────────────────────── Recondo Wars Backend Manager ────────────────────┐
 │                                                                          │
 │  BLUFOR TOC ──mission request──▶ Game Master ◀──deployment orders── OPFOR │
 │                                      │                                   │
 │                    builds RW_2 instructions (camp, destroy, pow, …)      │
 │                                      │                                   │
 │                              user approval (if required)                 │
 └─────────────────── write rw_import.txt ──┬── paste #rwexport text ────────┘
                                            ▼      ▲
                              ┌──────────────────────────────┐
                              │ Arma 3 · RW_2 · campaign      │  players play cycle N
                              │ mission with RW Core module   │
                              └──────────────────────────────┘
         results validated → Game Master adjudicates → world state updated →
         each side learns only what it plausibly learned → strategic time
         advances → agents re-plan → cycle N+1
```

### What it is not

- Not a one-shot mission generator: every cycle's consequences persist.
- Not an omniscient AI: each side reasons from its own, incomplete picture.
- Not a replacement for RW_2: the mod spawns and tracks; the backend decides what exists.

## 2. Decisions made (2026-11-16)

| # | Decision |
|---|---|
| D1 | **Electron + TypeScript** (not Tauri + Python). |
| D2 | This is a **new project**, separate from the Tactical Operations Command pixel-art prototype. No walkable base. |
| D3 | Two modes: **Dev mode** (sees and controls everything) and **Player mode** (BLUFOR picture only). |
| D4 | Target mod: **RW_2** (`My Arma Mods\RW_2`). The app works **alongside** the mod and never changes it. |
| D5 | Name: **Recondo Wars Backend Manager**. |

## 3. Modes [Confirmed: D3]

- **Dev mode** — full access: OPFOR and Game Master screens, the true world state, every approval, manual edits, raw imports.
- **Player mode** — BLUFOR picture only. OPFOR and Game Master screens are locked. Their Level-2/3 decisions are handled by policy (auto-approve or hold for Dev mode); their content is never shown.

The mode is chosen when a campaign is opened. Switching from Player to Dev mode should take a deliberate step (a confirmation, optionally a PIN) because it reveals hidden information.

## 4. Confirmed requirements (from the brief)

1. The campaign exists independently of Arma 3; the campaign database is the source of truth.
2. Three independent command authorities with separate responsibilities, knowledge, priorities and permissions.
3. Separate knowledge for BLUFOR, OPFOR and Game Master; neither side automatically learns what the other knows or what really happened.
4. Hybrid autonomy: three decision levels, configurable per agent.
5. The user can review, approve, reject, modify and override AI output; edit campaign data; pause agents; inspect decision history.
6. AI decisions are explainable and recorded.
7. Agents exchange formal, structured products, not free chat.
8. The AI proposes; the application validates and applies.
9. Missions use only registered modules and valid parameters.
10. File-based exchange with versioning, campaign/mission identification, validation, compatibility checks and duplicate protection; replaceable by a direct connection later.
11. Strategic and tactical time; campaign clock; no continuously running AI.
12. Campaign profiles as data; no SOG assumptions in the engine.
13. Eight-stage setup wizard; reusable templates.
14. Desktop-first UI; low-fidelity wireframes first.
15. AI provider abstracted; Claude first.

**Where the RW_2 mod changes the brief:** the mod already defines the exchange format and the module set. Where they differ from the brief's examples, the mod wins, because it exists and works. Details in MISSION_EXCHANGE_SPECIFICATION.md. In short:

| Brief assumed | RW_2 actually has |
|---|---|
| JSON in `.txt` files | SQF array literals in `.txt`, read with `parseSimpleArray` (JSON-like arrays, no objects) |
| App exports to a file Arma picks up from anywhere | `rw_import.txt` must be in the **mission folder** |
| Arma exports a results file | No file: the admin types `#rwexport` and copies the text from a dialog; the backend accepts pasted text |
| Modules like AO Selector, Insertion System, Extraction System, Enemy Force Generator | 20 instruction types (camp, destroy, pow, hvt, footPatrol, convoy, tracker, …) and 4 settings sections. Insertion and extraction are left to the players |
| Header with mission ID, timestamp, package ID | Header with `campaignId`, `map`, `cycle`, `formatVersion`, `type`; the app keeps the rest in its own records |
| Mission results include friendly casualties | No friendly results; the app records them in the debrief and keeps its own people roster |

## 5. Related projects

| Project | Relationship |
|---|---|
| **RW_2** (`My Arma Mods\RW_2`) | The execution side. Defines import/export, instruction types, result fields, and map indexing tools (road network, water network, flat areas) that the backend can use for placement and routing. |
| **Tactical Operations Command** (`My Arma Mods\Tactical_Operations_Command`) | Separate project for the original Recondo Wars `.vars` saves. Not a dependency. A few ideas carry over (truth layer kept away from the UI, duplicate-import checks, grid conversion, manual debriefs), but code is not shared. |

## 6. Scope at a glance [Recommendation]

| First release | Later |
|---|---|
| Campaign creation (wizard, one profile, one map), loading, snapshots | Multiple maps per campaign |
| Campaign database with truth / BLUFOR / OPFOR knowledge separation | Counterintelligence, deception |
| Module Registry for RW_2 format version 1 | Registry generated from the mod |
| Game Master: builds an `rw_import.txt` from a BLUFOR request; validation; writes it to the mission folder | Game Master–initiated developing situations |
| Paste-in results import, adjudication, persistent destroyed sites and losses | Full logistics network simulation |
| Approvals inbox and AI decision history | Analytics and reporting |
| BLUFOR TOC with operational planning | Advanced doctrine tuning |
| OPFOR Commander with simple reaction rules | Adaptive campaign-level OPFOR |
| Manual strategic-time advance | Scheduled multi-day simulation |
