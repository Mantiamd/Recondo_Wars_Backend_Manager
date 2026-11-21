# Backend Brain — Codebase Review and Architectural Proposal

> Status: proposal, draft 2 (2026-11-19). Phase 1 (map library) is built as of 2026-11-20: map import and storage, the two official maps (Oscar Eight, Tien Giang) with their map sheets, the map searches (flat sites near a point, nearest feature, routes on foot, by vehicle and by boat, square-by-square summary), named places, and the Map Library screen with the data drawn over the sheet. Phase 2 (registry and assets) is built as of 2026-11-20: the registry generated from the mod's source with the Module Registry screen, faction assets for Viet Cong (three force tiers) and NVA ('65 and '68) with the systems each never uses, and the Enemy assets step of the Campaign Creation Wizard with the Enemy Assets screen. Phase 3 (campaign data core) is built as of 2026-11-20: theaters, areas, world entities, teams, people and beliefs, all written through one change service that records every change as an event, with corrections, and screens to build the world by hand. It differs from section 4.1 in one way: the world's records share one table (`world_record`, each row kept whole as JSON and described in `src/shared/world.ts`) rather than a table per kind, so a new field needs no schema step. Phase 4 (manual loop) is built as of 2026-11-20: the Operations screen builds a mission from registry systems and the campaign's enemy assets, checks it, writes `rw_import.txt` to the chosen mission folder, takes the pasted export, and runs the debrief that closes the cycle and moves the game clock. One play session per cycle (Q6) and an unpacked mission folder on this PC (Q5) are settled. Phase 5 (AI core) has its first job as of 2026-11-20: `evaluateResults` reads the newest pasted export and proposes changes to the enemy picture and to each side's beliefs; every proposal is checked by the change rules and waits under Approvals; every call is kept in full in the AI Decision History with its estimated cost, under an optional limit per cycle. Not yet built from section 5: map and history tools the model can call, per-responsibility autonomy modes (everything waits for approval for now), and edit-then-approve. Phase 6 (mission generation) has its first job as of 2026-11-20: `draftMission` turns the user's guidance into a draft on the Operations screen, placing instructions with read-only map tools (`map_overview`, `look_at`, `flat_ground`, `route`); asking again with new guidance revises the draft. Not yet built from section 9: `write_opord`, and drafting systems that need more than a grid (static defense sites, logistics stages, boat waypoints, compositions). Phase 7 (living world) is built as of 2026-11-20 and not yet run against the real model: `opforTurn` (the enemy commander, given only the enemy's own forces and beliefs), `advanceWorld` (the game master, with the map tools) and `findOpportunities` (intel reports and leads or taskings for the briefing screens). All are started by the user and everything they propose waits for approval; the per-responsibility autonomy modes of section 10 are still to come, so nothing is applied on its own yet. Phase 8 (narrative) has its first job as of 2026-11-20, not yet run against the real model: `writeOpord` writes the five-paragraph mission brief from the players' side only, kept with the mission and shown in the S-3 Shop. Still to come in Phase 8: campaign backstory, characters and cycle digests. Also built 2026-11-20, not yet run against the real model: the author's rules of play (`src/shared/rules.json`: per role and per profile, given to the AI and, where possible, checked by the app); `setupCampaign`, which proposes a campaign's areas and starting enemy picture; and mission drafting from an open lead or tasking, with or without written guidance. Nothing else here is built yet.
> Answers Part VI of the "External Campaign Management & Game Master Backend" outline.
> The four existing documents in `docs/` are unchanged. Where they disagree with this one, section 12 lists what this proposal replaces.
> Labels: **[Verified]** = checked in the code or the mod on 2026-11-19 · **[Decided]** = your answer on 2026-11-19 · **[Proposed]** = my recommendation, open to change.

## 0. Decisions this proposal is built on [Decided]

| # | Decision |
|---|---|
| B1 | The mod's format wins. Imports are SQF array text in `rw_import.txt`; results are text pasted from the `#rwexport` window. No JSON files. |
| B2 | Map data import is new work. It reads RW_2's existing map index export. The app keeps a library of maps, and you import each map's file one at a time. |
| B3 | Friendly casualties are entered by hand in a debrief when a result is uploaded. |
| B4 | OPFOR knowledge takes the middle path: the LLM judges what OPFOR plausibly learns from each event, the app records it, and OPFOR decisions are made only from that record. |
| B5 | Dev mode and Player mode stay. Single user, no accounts. |
| B6 | The outline wins on behavior; the mod wins on format. |
| B7 | OPFOR is a loose picture: force levels and descriptions per area, not a counted roster. |
| B8 | A theater is a named group of one or more maps. |
| B9 | Asset lists (classnames, vehicles, compositions) are supplied in the Campaign Setup Wizard. |
| B10 | The app never writes the `playerOptions` or `aiTweaks` settings. You set those in the mission yourself, along with the in-game difficulty. |
| B11 | Opportunities appear in the existing briefing screens (NILO leads, Ops Officer taskings). |
| B12 | The backend works without elevation data for now. It reads it later if the mod adds an export. |
| B13 | Assets are supplied as pasted classname lists for units and vehicles, and Composition Grabber output for compositions. |
| B14 | Writing the `weather` settings section is a per-campaign option, off or on. The app writes no other settings section. |
| B15 | Phase 1, the map library, is built first. |
| B16 | The AI decides what is in the world and where it goes. It never tunes how hard anything is to fight, and never reads or writes `playerOptions` or `aiTweaks`: difficulty is the user's alone. It still makes choices that describe the world, such as Viet Cong Local Force for a village and Main Force for a hard target. This settles Q4: the AI is told nothing about difficulty settings. |
| B17 | Each AI run shows its estimated cost, and a campaign can set a spending limit per cycle; once a cycle reaches it, the app refuses to call the model. This settles Q8. |
| B18 | Results evaluation is the first AI job, and everything it proposes waits for the user's approval. |
| B19 | The user plays in the missions, so the campaign runs straight through: the player works from Campaign Setup, the Team Room and After Action, none of which shows the enemy's side, and the game master's work (the starting picture, the enemy's turn, reports and taskings, the mission plan, the evaluation of results) runs behind those screens and is applied without waiting for approval. Every change is still kept as a proposal and in the Duty Log, made through the change service, and can be read and corrected in Dev mode. The enemy's turn is never a step the player takes. This replaces the approval gate of B18 for the player's flow; the Game Master screens can still run any step by hand and decide proposals one by one. Decided 2026-11-20. |
| B20 | A mission may run over several days, the team remaining overnight (RON) between sessions. Each day is its own cycle and file for the game; the next day is the same mission, every instruction sent again under its own ID with its state taken from the day's results, so what was done stays done. A RON has no debrief and no after action report, and the tasking stays open; the game master evaluates the day, the enemy commander takes its turn, and anything it sends after the team is added to the next day. People supporting the team from outside it (enablers: a Covey FAC, a relay site) can have reports written for them by a person at any time a mission is in play; they go to the S-2 Shop and to the evaluation. The order carries a five-day weather forecast and each day is played in its day's weather. The app tracks who was lost each day; putting players back where they stopped is done by hand with the mod's Player Persistence, which the app does not write. This replaces 'one mission is one session'. Decided 2026-11-21. |
| B21 | The players' side's beliefs are shown in the words of the period: the screen is the Enemy Situation, each belief an item the intelligence shop holds, added by submitting a spot report in SALUTE form, and graded Confirmed, Probable or Possible as US order-of-battle work graded them (stored values unchanged: confirmed, reported, estimated or assumed). The shop is the S-2 Shop for MACV-SOG and Intelligence (NILO) for SEAL Teams, from the profile's terms. Decided 2026-11-21. |
| B22 | Several teams can play the same campaign on different nights. Each team has its own mission in hand, its own days, its own mission folder (its own copy of the Arma mission) and its own clock: a mission counts its own time from when it goes out, and the campaign's clock is the furthest any team has reached. A team that comes home behind that catches up when its next mission goes out. The world stays one state, with events applied in the order they are played, so a team's later day may be dated before something another team already did; this is accepted. The user chooses which team they are working as, and every mission screen and AI job then works on that team's mission. A lead or tasking is addressed to one team and counted for that team alone. Teams are kept at least 3 km apart, 5 km where possible. The cycle number is a serial number for a session, given to each team's mission as it is created. A team's night in the field is the enemy's turn for that night around that team, whether or not the campaign's clock moved. The game is started at the mission's own date and time through the weather section. Sign-in and sharing a campaign file between PCs are not built. Decided 2026-11-21. |

## 1. Existing architecture assessment [Verified]

The app is about 7,500 lines across 14 commits. The groundwork is solid and all of it is reusable.

| Area | What exists | Where | Verdict |
|---|---|---|---|
| Desktop shell | Electron main process owns all data; React screens get views through typed IPC | `src/main/`, `src/preload/`, `src/renderer/` | Keep as is |
| Storage | One SQLite file per campaign, schema changes applied in numbered steps | `src/main/storage/campaignStore.ts` | Keep; add steps |
| Campaign setup | Wizard: name, BLUFOR profile, Aggressor profile, up to 8 maps | `CampaignWizard.tsx`, `src/shared/campaign.ts` | Keep; add stages |
| Profiles as data | MACV-SOG, SEAL Teams, NVA, VC, NVA/VC as JSON | `src/shared/profiles/`, `aggressors/` | Keep; extend |
| Briefing | Intel reports with A–F / 1–6 grading; leads and taskings with accept/decline. All entered by hand | `src/shared/briefing.ts`, `briefingStore.ts`, `Briefing.tsx` | Keep; the AI fills it |
| Guidance | Per-profile intel sources, mission types and rules as JSON. Marked "placeholder" | `src/shared/guidance/` | Keep; needs your rules |
| SQF codec | Parses and writes the mod's array text | `src/shared/sqf/` | Keep |
| Exchange documents | Reads and checks imports and exports, lists problems in plain words | `src/shared/rw2/` | Keep; extend |
| AI connection | Encrypted key, model and effort settings, connection test | `src/main/ai/` | Keep; add the call path |
| Tests | 148 tests in 6 files, including every file in the mod's examples folder | `tests/` | Keep the pattern |

**What is missing or thin**

- **No AI calls beyond the connection test.** The `AiProvider` interface has one method, `testConnection`.
- **No map data.** The app stores map names only. The outline lists map import as existing; it is not.
- **No mission export.** Nothing writes `rw_import.txt`, and there is no mission folder setting.
- **Pasted exports are checked but not saved.** The campaign's cycle number never advances.
- **The mod has outgrown the app's copy of its contract.** `src/shared/rw2/contract.ts` lists 22 instruction types and 5 settings sections. The mod now registers 38 types and reads 10 settings sections. The app's list was last updated on 2026-11-16, three days ago.
- **No audit trail, approvals, roster, world state or history tables.**
- **Most campaign screens are placeholders.**

**Two findings from the mod, read-only**

- The app's existing codec parses the 2.7 MB Tien Giang map index in 67 ms, with no changes. That file holds 2,526 road segments, 357 water bodies, 540 buildings in 81 villages, 53 fields and 9,178 flat sites.
- `RW_2/examples/rw_import_test_all.txt` line 139 has `;` where `,` belongs. It causes the only 3 failing tests. The fix is yours to make in the mod.

## 2. Requirements gap analysis

| Outline section | Have | Gap |
|---|---|---|
| 3. Campaign flow | Cycle number, export check | The whole loop: draft, export, results, debrief, evaluation, time advance |
| 4. Database | Campaign, maps, intel reports, mission items | Everything in section 4 below |
| 5. Three memory layers | None | All three |
| 6. BLUFOR TOC | Briefing screens, manual entry | Roster, teams, resources, AI-written reports and missions |
| 7. OPFOR commander | Aggressor profile label | Forces, knowledge record, decisions |
| 8. World simulation | None | Game clock, time advance, state changes |
| 9. Opportunities | Leads and taskings by hand, expiry by cycle | AI generation, links to what caused them |
| 10. Narrative | None | Backstory, characters, OPORDs, continuity |
| 11. Asset and systems knowledge | 22 type names | Module registry, asset library, map library |
| 12. Game mode rules | Placeholder JSON | Your rules, in the existing data files |
| 13. Difficulty | None | A place to tell the AI what your settings are |
| 14. Autonomy | None | Modes, approvals inbox, decision record |
| 15. Scale and theaters | Up to 8 maps per campaign | Theaters, areas, scoping |
| 16. Audit and corrections | None | Event record, corrections |
| 17. File exchange | Codec, checks | Writing the import, saving exports, duplicate handling |

## 3. Proposed system architecture [Proposed]

The current three-part split stays. All new logic lives in the main process or in `src/shared/` as pure, testable code.

```
┌──────────────────────────── Renderer (React) ─────────────────────────────┐
│ Briefing · Mission workbench · Debrief · Approvals · World · History      │
└───────────────▲───────────────────────────────────────────────────────────┘
                │ typed IPC (existing pattern)
┌───────────────┴──────────────── Main process ─────────────────────────────┐
│ Campaign flow ──── which step the campaign is in; what is allowed next    │
│ AI orchestrator ── builds context, calls the model, checks the reply      │
│ Change service ─── the ONLY code that writes campaign state; logs it      │
│ Autonomy gate ──── apply now, hold for approval, or ask the human         │
│ Exchange ───────── write rw_import.txt, accept pasted exports             │
│                                                                           │
│ Knowledge (read-only to the AI)        Campaign database (one per file)   │
│  · Map library      (per map file)      current state · history · audit   │
│  · Module registry  (read from RW_2)    proposals · AI run log            │
│  · Asset library    (per campaign)                                        │
└───────────────────────────────────────────────────────────────────────────┘
```

Four rules hold the design together:

1. **The LLM proposes; the app applies.** The model returns a typed proposal. It never writes to the database.
2. **One door for writes.** Every change to campaign state goes through the change service, which records what changed, why, and who or what caused it, in the same database transaction.
3. **Each AI job sees one view.** The orchestrator assembles the context. A job running as OPFOR is handed only OPFOR's forces and OPFOR's knowledge records. Fog of war comes from what is put in, not from asking the model to ignore things.
4. **Everything works with AI off.** Every proposal type can also be written by hand. This keeps the app testable without spending money and usable without a key.

### New components

| Component | Job | Depends on |
|---|---|---|
| Map library | Import, store and query RW_2 map index files; hold your notes per map | Codec (exists) |
| Module registry | Read RW_2's source to learn every instruction type and its settings | RW_2 folder, read-only |
| Asset library | Classnames and compositions you supply in the wizard | Wizard (exists) |
| Campaign data core | Theaters, areas, forces, sites, people, knowledge, events | Storage (exists) |
| Change service | Apply and log every state change; corrections | Data core |
| Campaign flow | The loop as explicit steps | Data core |
| Exchange writer | Write and archive `rw_import.txt`; save and compare exports | Registry, flow |
| AI orchestrator | Jobs, context building, reply checking, run log | AI connection (exists), all knowledge |
| Autonomy gate and inbox | Route proposals by your settings | Change service |

## 4. Database design [Proposed]

One SQLite file per campaign stays. New tables arrive as numbered steps after the current step 3. Map data lives outside campaigns because several campaigns can share a map.

### 4.1 Campaign file

| Table | Holds | Notes |
|---|---|---|
| `campaign` (exists) | Identity, profile, cycle | Add game date and time, flow step, strategic objectives |
| `theater` | Name, description, status | A small campaign gets one, made automatically |
| `campaign_map` (exists) | Maps | Add `theater_id` |
| `area` | A named operational area inside a map: grid box, description | The unit of "where" for the loose picture |
| `entity` | Every world thing: an OPFOR force in an area, a camp, a cache, a route, a BLUFOR base, a character | See below |
| `person`, `team` | BLUFOR roster: name, rank, team, status (active, wounded, KIA, MIA) | Counted exactly, edited any time |
| `resource` | BLUFOR equipment and support assets with status | |
| `knowledge` | What one side believes about something | See below |
| `intel_report` (exists) | Intel as shown to the player | Add a link to the knowledge it presents |
| `mission_item` (exists) | Leads and taskings | Becomes the opportunity table: add origin, cause and linked entities |
| `mission` | One per cycle: your guidance, AO, OPORD, backstory, status, debrief | |
| `mission_instruction` | Each instruction sent, and the entity it stands for | How a result ID finds its way back |
| `exchange_log` | Every import written and export pasted: text, hash, time | Duplicate and replacement checks |
| `event` | The historical record and audit trail | See 4.3 |
| `proposal` | Every AI or human proposal: payload, mode applied, status, who approved | |
| `ai_run` | Every model call: job, model, effort, prompt, reply, tokens, outcome | |
| `digest` | Short written summaries per cycle and per campaign | Feeds the AI context, section 7 |
| `asset` | The campaign's asset library | From the wizard |
| `setting` | Autonomy modes, difficulty notes, other per-campaign options | |

**`entity`: one flexible table for the world.** Columns: kind, side, name, theater, map, area, optional grid, status, a strength band (none, light, moderate, heavy) with an optional rough number, a description, a JSON field for kind-specific details, and the RW_2 instruction ID it uses if it has ever been spawned. A loose picture changes shape as you play, and one table with a kind column absorbs that without a schema change for each new idea. The things the app must count exactly, people and missions, get their own tables.

**`knowledge`: each side's picture, kept apart from the truth.** Columns: side (BLUFOR or OPFOR), subject (an entity or free text), the belief itself, status (confirmed, reported, estimated, assumed), source, reliability and credibility grades, game time learned, cycle, and what replaced it. `entity` is the truth. `knowledge` is what a side thinks. A belief can be stale or wrong, and nothing forces it to match the truth.

### 4.2 Map library

One SQLite file per map in an app-wide `maps` folder, named by Arma world name. Tables mirror the five sections of the mod's map index: roads (nodes and segments), water (bodies, nodes, segments), buildings and villages, fields, and flat sites. Two more tables hold what the mod doesn't supply: `place` for your own named locations and notes, and `square` for a per-kilometre summary built at import (road length by type, water, villages, building count, flat sites by size).

The original file is kept beside the database, so a re-import after the mod changes its export is one step.

### 4.3 Events

`event` is append-only. Columns: real time, game time, cycle, kind, actor (LLM, app or human), trigger, a plain-language summary, the before and after values, the proposal and approval it came from, and the event it corrects, if any. This one table answers "what happened" for the history screens and "why is it like this" for the audit.

## 5. LLM integration design [Proposed]

### 5.1 One model, three roles

The outline describes one backend that acts as BLUFOR TOC, OPFOR commander and game master. This proposal uses one model with a role per job, not three separate agents. A role decides the system prompt and the view of the data.

| Role | Sees | Used for |
|---|---|---|
| Game master | The truth, plus both sides' knowledge | Results evaluation, world simulation, mission building, narrative, deciding what each side learns |
| OPFOR commander | OPFOR's forces and OPFOR's knowledge only | OPFOR decisions |
| BLUFOR TOC | BLUFOR's roster and BLUFOR's knowledge only | Intel reports, opportunities, OPORDs |

### 5.2 Jobs

Each AI task is a named job with a fixed recipe: role, context sources, tools, and the shape of the reply. Recipes are data files beside the existing guidance, so you can tune them without code changes.

| Job | Role | Returns |
|---|---|---|
| `evaluate_results` | Game master | Objective outcomes, state changes, what each side learned |
| `opfor_turn` | OPFOR commander | Movements, reinforcement, posture and priority changes |
| `advance_world` | Game master | State changes for the elapsed time, each with its cause |
| `find_opportunities` | BLUFOR TOC | New leads or taskings, and intel reports |
| `draft_mission` | Game master | Mission concept, placements, instruction list |
| `write_opord` | BLUFOR TOC | OPORD and briefing from the BLUFOR view of the draft |
| `write_narrative` | Game master | Backstory, characters, cycle digest |

### 5.3 How a job runs

1. The orchestrator builds the context from the recipe (section 7).
2. It calls the model through the existing Anthropic SDK and the existing key store. `AiProvider` gains one method, `run(job)`.
3. The model may call **read-only tools** to look things up: search the map, list assets, read a registry entry, search history. Tools run in the main process against local data.
4. The model returns a **typed proposal** using structured outputs, so the reply always matches the expected shape.
5. The app **validates** it: every classname is in the asset library, every instruction type and setting is in the registry, every grid is on the map, every referenced entity exists, every ID is unique.
6. On failure, the errors go back to the model for up to two more attempts. After that the draft goes to you with the problems listed.
7. The valid proposal goes to the autonomy gate (section 10).

The app hosts this loop itself on the Messages API. Jobs are short, code-driven steps over local data with your own key, so a hosted agent service would add cost and send data elsewhere for no gain.

### 5.4 Model settings

- Model and effort come from the existing Settings screen. Recipes may name a different effort per job; mission drafting benefits from high effort and digests don't.
- Long replies are streamed so they don't time out.
- The stable part of each prompt (role rules, game mode rules, registry, asset list) is placed first and cached, which cuts the cost of repeated jobs in one sitting.
- The app checks why each reply stopped before reading it. A declined or cut-off reply is reported to you as such, never applied.
- Every call is logged in `ai_run` with its token counts, so real cost per cycle is measured, not guessed.

## 6. World simulation design [Proposed]

The LLM decides how the world moves. The app owns the clock, the bookkeeping and the rules.

**Time.** The campaign has a game date and time. After a debrief, the app proposes how much time passes before the next mission, one day by default, and you can change it.

**One time advance, in order:**

1. The app applies what needs no judgement: moves the clock, ages intel, expires old leads, takes a snapshot of the campaign file.
2. `opfor_turn` runs as OPFOR, from OPFOR's knowledge only.
3. `advance_world` runs as game master. It takes OPFOR's decisions and the elapsed time, and returns state changes, each naming its cause.
4. The app checks each change against the hard rules, then routes it through the autonomy gate.
5. `find_opportunities` runs on the new state.

**Hard rules the app enforces** (data, per game mode):

- A change must name an existing entity or create one in a real area.
- A change must name its cause: an earlier event, an OPFOR decision or a standing condition. No cause, no change.
- Strength moves one band per day at most unless a reinforcement event explains more.
- A destroyed site stays destroyed. It may be rebuilt as a new entity with a cause, never silently restored.
- Faction rules from the game mode: where VC and NVA may appear.

**OPFOR knowledge (B4).** `evaluate_results` runs with the truth and writes OPFOR knowledge records for what OPFOR would plausibly learn: a survivor reports, a patrol goes missing, a cache stops answering. Each record carries its status and the channel it came through. The mod's export helps here. Each result lists whether the enemy spotted the players and where contact happened. `opfor_turn` then reads only those records.

## 7. Campaign memory design [Proposed]

| Layer | What it is | Where it lives |
|---|---|---|
| Current state | The latest checked situation | `entity`, `person`, `resource`, current `knowledge`, open `mission_item`, `campaign` |
| Historical record | Everything that has happened | `event`, `mission`, `exchange_log`, `ai_run`, replaced `knowledge` |
| LLM context | What one job is given | Built fresh per job, never stored as state |

**How context is built.** A recipe lists its parts in a fixed order:

1. **Standing brief.** Role rules, game mode rules, campaign backstory, strategic objectives. Rarely changes.
2. **Knowledge packs.** The registry entries, asset lists and map squares the job needs.
3. **State slice.** Current state for the role's view, limited to the theater and areas in play.
4. **History.** The campaign digest, the last few cycle digests in full, and any events linked to the entities in the slice.
5. **The task.** Your guidance, the pasted results, or the elapsed time.

**Digests keep history small.** When a cycle closes, `write_narrative` writes a short digest of it. Older digests are folded into one campaign digest. The full record stays in `event`, and the model can reach it with a history search tool when it needs a detail.

**Nothing carries over between calls.** The model has no memory of its own. Whatever must persist is written to the database as a proposal that was applied. That is what makes the campaign reproducible and correctable.

## 8. Map and asset knowledge [Proposed]

**Map data never goes to the model raw.** A map file is megabytes. The model gets a summary and asks for detail.

| Tool | Answers |
|---|---|
| `map_overview` | The per-kilometre summary for a map or an area, with your named places |
| `map_area` | Everything in a grid box: villages, trails, water, fields, flat sites |
| `find_sites` | Flat sites near a point that fit a given size, with distance to the nearest trail and village |
| `find_route` | A path along roads, trails or water between two points, as a list of points |
| `nearest` | The closest feature of a kind to a grid |

Placement becomes a lookup, not a guess. In the outline's ambush example, the model asks `find_route` for a trail in the AO and receives real trail points to hand to the foot patrol instruction.

**One gap: elevation.** The map index has roads, water, buildings, fields and flat sites. It has no hills, ridges or general heights. Flat sites carry slope, which helps with placement, but the backend can't yet reason about high ground. This is accepted for now (B12).

**Module registry.** Each RW_2 system declares its settings in one place in its source. The app reads those files, never writes them, and builds a registry entry per instruction type: keys, defaults, allowed values. A hand-written note per type adds what the source can't say: what the system is for and when to use it. Settings shows the registry's state and what changed since the last read. The mod is 16 types ahead of a list updated three days ago, so a hand-kept list can't keep up.

**Asset library.** A new wizard stage takes your lists: units, vehicles, static weapons, intel items and compositions, each tagged with faction and role. They are stored in the campaign, and can be saved as a template for the next campaign. The model may only use classnames from this library, and the app rejects any other.

## 9. Opportunities and mission generation [Proposed]

**Opportunities** are rows in the existing `mission_item` table, shown in the existing briefing screens. `find_opportunities` adds them after results are evaluated and after each time advance. Each one records what caused it. They can expire, as leads already can. Most never become missions.

**Mission generation is always started by you.** The steps:

1. **Guidance.** You open the mission workbench, optionally pick an opportunity, and type what you want.
2. **Draft.** `draft_mission` returns the concept: AO, mission set, enemy picture, placements, instruction list. `write_opord` adds the OPORD and intel.
3. **Review.** You read the draft. You can give more guidance and redraft, or edit any part by hand.
4. **Approvals.** Anything your autonomy settings hold is approved here.
5. **Generate.** You press Generate. The app runs the full check and writes `rw_import.txt`.

Two guards are built into the campaign flow and covered by tests. Accepting a result never starts a draft. No autonomy setting can press Generate.

**Difficulty (B10).** The app writes no `playerOptions` or `aiTweaks`. A campaign setting holds a plain description of your difficulty settings, and the model reads it as context when sizing the enemy. The game mode rules carry the outline's section 13 as standing instructions: no scaling up because players won, no weakening to help them.

## 10. Human control design [Proposed]

**Responsibilities and modes.** Each proposal type belongs to a responsibility. Each responsibility has one of three modes, changeable at any time.

| Responsibility | Default mode |
|---|---|
| OPFOR routine movement and patrols | Autonomous |
| OPFOR major reinforcement or new installation | Approval required |
| World simulation changes | Autonomous |
| Results evaluation | Approval required |
| What OPFOR learns | Autonomous |
| Opportunities and intel reports | Autonomous |
| Routine narrative (digests, briefing text) | Autonomous |
| Major narrative (new characters, turning points) | Approval required |
| Strategic direction and objectives | Human directed |
| Mission generation | Human directed, locked |

- **Autonomous:** applied at once and logged.
- **Approval required:** waits in the approvals inbox. You approve, reject, or edit and approve.
- **Human directed:** the app asks you for the decision first. The model only works out the details within it.

"Routine" versus "major" is decided by app rules on the proposal's content, such as a strength change of more than one band, not by the model's own opinion.

**Dev and Player modes (B5).** Player mode shows the BLUFOR view only. OPFOR and game master approvals in Player mode follow a policy you set in Dev mode: approve automatically, or hold until Dev mode.

**Audit.** Because every write goes through the change service, the event record always shows what changed, when, the trigger, whether the LLM, the app or you made it, and the approval.

**Corrections.** A correction is a new event that points at the one it corrects and carries your reason. The original stays in the record. Current state is updated. Later events that were built on the corrected one are flagged for your review; the app doesn't rewrite them on its own. For a badly wrong cycle, the per-cycle snapshot allows a full roll back.

## 11. File exchange design [Proposed]

The format and transport are as `MISSION_EXCHANGE_SPECIFICATION.md` describes, with these additions.

**Out: `rw_import.txt`**

- A per-campaign setting for the mission folder. The app writes the file there and keeps a copy in `exchange_log`.
- Checks before writing use the registry, the asset library and the map's size.
- The `settings` part of the file holds at most a `weather` section, and only when the campaign's weather option is on (B14).
- Entities that persist keep the same instruction ID every cycle. A destroyed site is sent in its destroyed state, which is how the mod keeps it destroyed.

**In: pasted export**

- The existing check runs, then the text is saved with its hash.
- The same text pasted twice is ignored. Different text for the same cycle is offered as a replacement, with a summary of what changed.
- Result IDs are matched to that cycle's `mission_instruction` rows. A mismatch means the mission loaded a different import, and the app says so.
- The debrief follows at once (B3): who went out, who came back and in what state, what was lost. The export pre-fills what it can, such as player names from intel turn-ins.

**In: map index**

- A map import screen in Settings. It reads the mod's map index file, reports what it found, and stores it in the map library.

**Versions.** The app refuses to write an import when the mod's format version differs from the registry's. Map index sections carry their own version numbers; the flat sites section is already at version 2.

## 12. What this replaces in the existing documents

| Existing design | Replaced by |
|---|---|
| Three separate AI agents | One model with three roles (5.1) |
| Engine rules decide what each side learns | The LLM judges, the app records (B4) |
| Engine-run simulation with counted supply and attrition | Loose picture with bands and hard rules (B7, section 6) |
| Decision levels 1 to 3 | Three autonomy modes per responsibility (section 10) |
| The app writes settings sections | The app writes only `weather`, as a per-campaign option (B10, B14) |
| Hand-written registry first | Read from the mod from the start (section 8) |

Everything else in the existing documents stands, including Dev and Player modes, the debrief and roster, duplicate handling and per-cycle snapshots.

## 13. Scale and theaters

Every entity, knowledge record, opportunity and mission carries a theater. Context is built per theater, so a larger campaign doesn't mean a larger prompt.

| Scale | How it maps |
|---|---|
| Small | One theater, one map, one or two areas. Created automatically |
| Extended | One theater, several maps and areas |
| Multi-theater | Several theaters. Each has its own forces, objectives and digest |

A mission plays on one map, because the mod's import names one map. Theaters affect each other through campaign-level events and the campaign digest, which every theater's context includes.

## 14. Development roadmap [Proposed]

Each phase ends with something you can use and test on its own. Phases 1 to 4 need no AI and cost nothing to run.

| Phase | Builds | Needs | You can then |
|---|---|---|---|
| 1. Map library | Map index import, storage, query functions, map notes | — | Import each map and browse what the app knows about it |
| 2. Registry and assets | Registry read from RW_2; asset stage in the wizard | — | See every mod system and its settings; supply your classnames |
| 3. Campaign data core | Theaters, areas, entities, roster, knowledge, events, change service, corrections | — | Build and edit a campaign's world by hand, with full history |
| 4. Manual loop | Mission workbench by hand, write `rw_import.txt`, save exports, debrief, game clock | 1–3 | Run a complete cycle with Arma, no AI |
| 5. AI core | `run(job)`, context builder, tools, proposals, validation, run log, autonomy gate, inbox | 3 | Run `evaluate_results` on a real export and approve its changes |
| 6. Mission generation | `draft_mission`, `write_opord`, redraft with guidance | 1, 2, 4, 5 | Type guidance, get a mission, play it |
| 7. Living world | `opfor_turn`, `advance_world`, `find_opportunities` | 5 | Advance time and watch the world and the leads change |
| 8. Narrative | Backstory at campaign start, characters, digests | 5 | Read a continuous campaign story |
| 9. Scale and polish | Multi-theater screens, Player mode policy, cost display | all | Run a large campaign |

**Testing.** The existing pattern continues: pure logic in `src/shared/` with unit tests. Three kinds of test are added. The registry is tested against the mod's own source. Every AI job is tested with recorded replies, so tests don't call the model. View tests assert that an OPFOR context contains nothing from BLUFOR's side.

**Risks**

| Risk | Handling |
|---|---|
| The mod keeps changing | Registry read from source, with a visible diff. Unknown types warn; they don't break |
| The model picks bad locations | Placement only through map tools; every grid checked |
| The model invents classnames | Checked against the asset library; rejected and retried |
| Cost grows with campaign length | Digests, theater scoping, caching, measured cost per cycle |
| Supplying assets and rules is a lot of typing | Templates reuse them; the wizard accepts pasted lists |
| No elevation data | Accepted for now (B12) |
| Missions packed as PBO can't take a loose file | Q5 |

## 15. Outstanding questions

| # | Question | My default if you don't say |
|---|---|---|
| Q4 | How should the AI learn your difficulty settings: a free-text note per campaign, or a form? | Free-text note |
| Q5 | Do you run the campaign mission as an unpacked folder or as a packed PBO, and on a dedicated server or hosted locally? | Unpacked folder on the same PC |
| Q6 | One mission per cycle on one map, or can several teams run missions in the same cycle? | One mission per cycle |
| Q7 | For the loose OPFOR picture, are four strength bands plus an optional rough number enough? | Yes |
| Q8 | Is there a spending limit per cycle the app should enforce, or is showing the cost enough? | Show the cost only |
| Q9 | The game mode rules files are placeholders. Will you write the SOG and SEAL rules, or should I draft them for you to correct? | I draft, you correct |
