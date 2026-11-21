# UI Design — Recondo Wars Backend Manager

> Status: design phase, draft 2 (2026-11-16). Low-fidelity only: layout, hierarchy, controls, data and flow. No visual styling.
> Labels: **[Confirmed]** from the brief · **[Recommendation]** my proposal.

## 1. Application shell [Recommendation]

Every screen except Campaign Selection and the Setup Wizard sits in one shell:

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [≡] CAMPAIGN NAME ▾ │ D+14 · 1968-03-02 0600 │ Cycle: PLANNING │ Lens: [DEV ▾] │ ⚑ Approvals (3) │ ⚙ │
├────────────┬─────────────────────────────────────────────────────────────────┤
│ HQ         │                                                                 │
│  Dashboard │                                                                 │
│ COMMAND    │                         WORKSPACE                               │
│  WhiteCell🔒│                                                                │
│  S-3 Shop  │                                                                 │
│   › NILO Leads / Ops Officer Taskings                                         │
│  Aggressor🔒│                                                                │
│ OPERATIONS │                                                                 │
│  Operations│                                                                 │
│  Approvals │                                                                 │
│  Exchange  │                                                                 │
│ WORLD      │                                                                 │
│  S-2 Shop  │                                                                 │
│   › NILO / Ops Officer Reports                                                │
│  Task Org. │                                                                 │
│  Sit Map   │                                                                 │
│  Duty Log  │                                                                 │
│ RECORDS    │                                                                 │
│  AAR       │                                                                 │
│  AI Log    │                                                                 │
│ SYSTEM     │                                                                 │
│  Registry  │                                                                 │
│  Settings  │                                                                 │
├────────────┴─────────────────────────────────────────────────────────────────┤
│ Agents: BLUFOR ● idle   OPFOR ● paused   GM ● working…   │ Last import: OP_004 ✓ │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Display names.** The app shows era terms for the command elements and the World screens. The rest of the docs and the code use the role names.

| Shown in the app | Role name in docs and code | Why |
|---|---|---|
| White Cell | Game Master | War-game control/umpire team that runs the scenario and adjudicates |
| S-3 Shop | BLUFOR TOC | The operations staff section that planned missions |
| Aggressor | OPFOR Commander | US Army name for the training opposing force, 1950s–70s ("OPFOR" came later) |
| S-2 Shop (Intelligence) | Intelligence Center | The intelligence staff section |
| Task Organization | Assets & Forces / Order of Battle | Task organization: the units and the people in them |
| Sit Map | Campaign Map | The situation map on the TOC wall, with overlays |
| Duty Log | Campaign Timeline | The duty officer's running log of events |
| NILO / Ops Officer | Briefing officer | Who brings the team intel and missions, by profile (decision D17): the Naval Intelligence Liaison Officer for SEAL Teams, the FOB Operations Officer for MACV-SOG |

**Briefing officer sub-sections** (decision D17). Indented under their shop, named from the campaign profile:
- *S-2 Shop › NILO Reports / Ops Officer Reports*: intel reports with a source (from the profile's guidance), a reliability-credibility grade such as B-3, map, grid and text.
- *S-3 Shop › NILO Leads* (SEAL, bottom-up): up to 5 open leads; the team selects one or passes with a reason; an untaken lead goes stale after its cycle.
- *S-3 Shop › Ops Officer Taskings* (SOG, top-down): one tasking at a time; the team accepts or pushes back with a reason; the Ops Officer reissues or cancels.

In Dev mode reports, leads and taskings are written by hand (later by the AI). In Player mode the team reads them and can only select, pass, accept or push back. Limits, sources and mission types come from the profile's briefing guidance file (`src/shared/guidance/`).

Shell elements:

| Element | Purpose |
|---|---|
| Campaign switcher | Back to Campaign Selection without closing the app |
| Campaign clock | Strategic date/time; click → Timeline |
| Cycle state | Where the campaign loop is (ARCHITECTURE.md §3.1); click → Operations |
| **Lens selector** | Whose knowledge the screens show: BLUFOR, OPFOR, Game Master (truth). Dev mode only; in Player mode it is fixed to BLUFOR |
| Approvals badge | Count of Level-2/3 items waiting; click → Approvals |
| Agent status bar | Each agent: idle / working / paused / error. Click → that agent's screen |

The lens is the single most important UI idea in this design: **Intelligence, Forces, Map and Timeline are one screen each, rendered through the current lens**, rather than separate BLUFOR and OPFOR copies. The data source changes; the layout does not.

## 2. Screen hierarchy

Brief's 16 navigation items and 20 priority screens, organized into one tree. Additions are marked ✚.

```
Recondo Wars Backend Manager
├── Campaign Selection                          (outside the shell)
│   └── Campaign Setup Wizard (8 stages)        (outside the shell)
│       └── Template library ✚
└── Shell
    ├── HQ
    │   └── Headquarters Dashboard
    ├── COMMAND
    │   ├── Game Master                          [Dev mode]
    │   │   ├── Dashboard (requests in, world events, pending builds)
    │   │   ├── Mission Builder
    │   │   ├── World events / random events
    │   │   └── Agent console ✚
    │   ├── BLUFOR TOC
    │   │   ├── Overview (situation, priorities, readiness)
    │   │   ├── Operational Planning
    │   │   │   └── Mission Request editor
    │   │   └── Agent console (config, doctrine, autonomy, pause) ✚ shared component
    │   └── OPFOR Commander                      [Dev mode]
    │       ├── Overview
    │       ├── Force Management (deployments, patrols, reinforcement)
    │       ├── Logistics network
    │       └── Agent console ✚
    ├── OPERATIONS
    │   ├── Operations (all missions: drafted → requested → built → approved → exported → in play → closed)
    │   ├── Approvals inbox ✚ (contains Mission Approval)
    │   └── Mission Exchange (export, import, validation, package log)
    ├── WORLD  (all lens-aware)
    │   ├── Intelligence Center
    │   ├── Assets & Forces
    │   │   ├── Order of Battle Manager
    │   │   └── Asset Management
    │   ├── Campaign Map
    │   └── Campaign Timeline
    ├── RECORDS
    │   ├── After Action Review (per mission)
    │   └── AI Decision History
    └── SYSTEM
        ├── Module Registry
        └── Campaign Settings (autonomy matrix, time rules, AI provider, Player-mode policy)
```

Additions explained:

| Addition | What | Why | Phase |
|---|---|---|---|
| **Approvals inbox** | One queue of all Level-2/3 items from every agent, with approve / modify / reject | The brief requires approvals for three agents; one inbox stops them being scattered across screens. "Mission Approval" becomes the detail view of one item type | 1 |
| **Agent console** | Reusable panel: agent config, doctrine, autonomy overrides, pause/resume, "run now", last outputs | Same controls are needed for all three agents | 2 |
| **Template library** | Save/load wizard configurations | Confirmed requirement ("save and reuse templates"); needs a home | 1 |
| **Lens selector** | Shell control, not a screen | Replaces duplicate BLUFOR/OPFOR versions of Intel, Forces, Map, Timeline | 1 |

## 3. Navigation diagram

```mermaid
flowchart LR
    SEL[Campaign Selection] -->|New| WIZ[Setup Wizard]
    WIZ -->|Launch| DASH
    SEL -->|Open| DASH[HQ Dashboard]

    DASH --> BTOC[BLUFOR TOC]
    DASH --> APPR[Approvals]
    DASH --> OPS[Operations]
    DASH --> INTEL[Intelligence Center]
    DASH --> MAP[Campaign Map]

    BTOC --> PLAN[Operational Planning]
    PLAN -->|Submit request| GMD[GM Dashboard]
    GMD --> BUILD[Mission Builder]
    BUILD -->|Propose| APPR
    APPR -->|Approve mission| EXCH[Mission Exchange]
    EXCH -->|Export → play in Arma → import| AAR[After Action Review]
    AAR -->|Adjudicate & advance time| DASH

    OPFOR[OPFOR Commander] --> FORCE[Force Management]
    FORCE -->|Deployment orders| APPR
    GMD -.reads.-> REG[Module Registry]
    BUILD -.validates against.-> REG

    APPR -.every decision.-> LOG[AI Decision History]
    OPS --> AAR
    MAP --- INTEL
    DASH --> TL[Timeline]
```

## 4. First seven wireframes

### Which seven, and why [Recommendation]

The brief lists Campaign Selection, Dashboard, Wizard, BLUFOR TOC, BLUFOR Planning, OPFOR HQ and OPFOR Force Management as the first seven. That set never reaches the Game Master or Arma, so it can't be walked as a complete workflow, and it doesn't match the brief's own roadmap (Game Master is Phase 2; OPFOR is Phase 4).

I recommend the seven screens that close **one full campaign loop**:

1. Campaign Selection
2. Campaign Setup Wizard
3. Headquarters Dashboard
4. BLUFOR TOC — Operational Planning (with Mission Request)
5. Game Master — Mission Builder
6. Approvals / Mission Approval
7. Mission Exchange (export and import)

OPFOR HQ and Force Management move to the second batch. If you'd rather keep the brief's seven, I'll redo the set — this is a choice, not an assumption.

Each wireframe lists: layout, navigation, information, controls, interactions, data sources, related workflows, permissions.

---

### W1. Campaign Selection

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ RW BACKEND MANAGER                                         [Settings] [About]   │
├──────────────────────────────────────────────────────────────────────────────┤
│ [+ New campaign]  [+ From template]  [Import campaign file…]   Search [_____] │
├──────────────────────────────────────────────────────────────────────────────┤
│ CAMPAIGNS                                                                     │
│ ┌─────────────────┬──────────┬────────┬───────────┬──────────┬─────────────┐ │
│ │ Name            │ Profile  │ Map    │ Camp. date│ Cycle    │ Last played │ │
│ ├─────────────────┼──────────┼────────┼───────────┼──────────┼─────────────┤ │
│ │▶RECONDO_001     │ MACV-SOG │ CamLao │ 1968-03-02│ IN_PLAY  │ 2 days ago  │ │
│ │ Dagger Lift     │ SEALs    │ CamLao │ 1969-07-11│ PLANNING │ 3 weeks ago │ │
│ └─────────────────┴──────────┴────────┴───────────┴──────────┴─────────────┘ │
├───────────────────────────────────────────┬──────────────────────────────────┤
│ SELECTED: RECONDO_001                      │ Open as:  (•) Dev mode ( ) Player │
│ Profile MACV-SOG · CCN · Oscar Eight       │                                  │
│ 4 missions · 12 KIA BLUFOR · 3 objectives  │ [ OPEN CAMPAIGN ]                │
│ ⚠ Mission OP_005 exported, awaiting results│ [Duplicate] [Export] [Archive]   │
│ Snapshots: 9 (latest: after OP_004 AAR)    │ [Restore snapshot ▾]  [Delete]   │
└───────────────────────────────────────────┴──────────────────────────────────┘
```

| | |
|---|---|
| **Layout** | Full window, no shell. Toolbar · campaign table · details and actions for the selected campaign |
| **Navigation** | In: app start, campaign switcher. Out: Setup Wizard (new / from template), Dashboard (open) |
| **Information** | Name, profile, map, campaign date, cycle state, last played; summary stats; pending-exchange warning; snapshot count |
| **Controls** | New, From template, Import campaign file, Search; Open (with mode choice); Duplicate; Export; Archive; Restore snapshot; Delete |
| **Interactions** | Select row → details. Double-click → open in last-used mode. Delete requires typing the campaign name. Restore snapshot opens a list with the cycle each snapshot was taken at |
| **Data** | Campaign index (one row per campaign database); snapshot list; exchange log (for the pending warning) |
| **Workflows** | Start campaign; resume campaign; recover from bad cycle (restore); share a campaign (export file) |
| **Permissions** | Mode choice is made here. Switching a campaign from Player to Dev mode asks for confirmation (optional PIN) because it reveals hidden information |

---

### W2. Campaign Setup Wizard

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ NEW CAMPAIGN                                     [Save as template] [Cancel] │
├──────────────────┬───────────────────────────────────────────────────────────┤
│ ✓ 1 Profile      │ STAGE 2 — THEATER & AO                                    │
│ ▶ 2 Theater & AO │                                                           │
│   3 Objectives   │ Map  [Oscar Eight ▾]   Start date [1968-03-01] [0600]     │
│   4 Friendly     │ ┌──────────────────────────────────┐  ZONES               │
│   5 Enemy        │ │                                  │  ┌──────────────────┐│
│   6 AI Command   │ │   schematic grid of the map      │  │ AO boundary   ✓  ││
│   7 Sim rules    │ │   draw: [AO] [Friendly base]     │  │ FOB Kilo  (base) ││
│   8 Review       │ │         [Enemy area] [No-go]     │  │ Base Area 607 (E)││
│                  │ │                                  │  │ Border — no-go   ││
│ Validation       │ └──────────────────────────────────┘  │ [+ Add] [Edit]   ││
│ ⚠ No enemy area  │ Restrictions: [✓] Cross-border ops allowed               │
│   defined yet    │                [ ] Civilian areas present                │
├──────────────────┴───────────────────────────────────────────────────────────┤
│ [◀ Back]                                         Step 2 of 8      [Next ▶]   │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Built so far (2026-11-16):** the start screen's *New campaign* button opens a five-step version of this wizard: 1 Name, 2 BLUFOR profile (MACV-SOG / SEAL Teams), 3 Aggressor profile (NVA / Viet Cong / NVA-VC), 4 Area of operations (maps, pre-selected from the BLUFOR profile, plus any world name), 5 Review with *Open as*. The other stages below are added as they are built.

Stages [Confirmed] with their key fields:

| Stage | Key content | Defaults from profile? |
|---|---|---|
| 1 Profile | Profile, period, campaign name | — |
| 2 Theater & AO | Map, campaign mission folder (checked for an RW Core module), RW_2 map data (road / water / flat-area exports), AO boundary, zones (friendly bases, enemy areas, no-go), start date | Suggested zones |
| 3 Objectives | Primary/secondary objectives, victory and termination conditions | Objective templates |
| 4 Friendly forces | Formations, personnel, aircraft, vehicles, boats, support, starting resources | Force templates |
| 5 Enemy forces | Factions, order of battle, deployments, logistics nodes, reinforcement rate, starting intel for each side | Force templates |
| 6 AI command | Doctrine per agent, autonomy matrix (product type × agent × level), Player-mode policy | Profile doctrine |
| 7 Simulation rules | Time per cycle, casualty persistence, resupply rate, intel decay, enemy adaptation, reinforcements | Profile rules |
| 8 Review & launch | Summary of all stages, validation results, "Generate initial state" (engine), "Initial intel" (Game Master, optional) | — |

| | |
|---|---|
| **Layout** | Stage list left (with validation summary), stage form right, footer navigation |
| **Navigation** | In: Campaign Selection. Out: Dashboard (launch), Campaign Selection (cancel) |
| **Controls** | Back / Next; jump to any completed stage; Save as template; Cancel (confirm if dirty); on stage 8: Launch |
| **Interactions** | Stage marked ✓ only when valid. Picking a profile pre-fills stages 4–7, every field editable. Launch runs engine setup first, then (if AI enabled) asks the Game Master for initial intel, shown for approval before the campaign opens |
| **Data** | Profile files; map catalogue; Module Registry (stage 6 only lists missions the registry can support); template library |
| **Workflows** | Create campaign; create template; create from template |
| **Permissions** | Dev mode only. Stage 5 content is OPFOR-secret: in the finished campaign, Player mode never sees it |

---

### W3. Headquarters Dashboard

```
┌ shell ───────────────────────────────────────────────────────────────────────┐
│ HEADQUARTERS                                 Lens: DEV MODE     [Advance time ▶]│
├─────────────────────────────┬──────────────────────────┬─────────────────────┤
│ CAMPAIGN CYCLE              │ ACTION REQUIRED (3)      │ OBJECTIVES          │
│ PLANNING ▸ build ▸ approve  │ ⚑ L2 GM: Mission proposal│ ▓▓▓░░ Interdict 607 │
│ ▸ export ▸ play ▸ AAR ▸ time│    OP_006 "Silver Fox"   │ ▓░░░░ Locate HQ     │
│ Next step: BLUFOR to submit │ ⚑ L3 BLUFOR: Request 2nd │ ▓▓▓▓░ Rescue POWs   │
│ a mission request           │    Huey section          │ Victory: 2 of 3     │
│ [Go to Planning]            │ ⚑ L2 OPFOR: Reinforce    │                     │
│                             │    Base Area 607 (+1 coy)│                     │
│                             │ [Open Approvals]         │                     │
├─────────────────────────────┼──────────────────────────┼─────────────────────┤
│ FRIENDLY STATUS             │ SITUATION MAP (lens)     │ RECENT EVENTS       │
│ RTs ready 3/5 · Hueys 4/6   │ ┌──────────────────────┐ │ D+14 OP_004 closed: │
│ KIA 12 · WIA 7 · MIA 1      │ │ schematic zones,     │ │   depot destroyed   │
│ Supply: adequate            │ │ known enemy, ops     │ │ D+13 Convoy sighted │
├─────────────────────────────┤ └──────────────────────┘ │ D+12 RT Ohio WIA x2 │
│ ENEMY ASSESSMENT (lens)     │ [Open map]               │ [Open timeline]     │
│ Est. 2 bn in AO · logistics │                          │                     │
│ degraded · activity rising  │                          │                     │
└─────────────────────────────┴──────────────────────────┴─────────────────────┘
```

| | |
|---|---|
| **Layout** | Three columns of cards. Top row = what to do now; bottom row = situation |
| **Navigation** | Hub. Every card title links to its screen (Operations, Approvals, Intel, Forces, Map, Timeline, Planning) |
| **Information** | Cycle state and next step; action items by level; objective progress; friendly readiness and losses; enemy assessment (lens-dependent); mini-map; recent events |
| **Controls** | Go-to-next-step button (changes with cycle state); Open Approvals; Advance time (only enabled in `STRATEGIC_TIME`, shows what will be simulated before running) |
| **Interactions** | Clicking an approval opens it directly. Lens change re-renders enemy assessment, map and events. "Advance time" opens a confirmation listing scheduled events and which agents will run |
| **Data** | Cycle controller; approvals queue; objectives; BLUFOR/OPFOR knowledge (per lens); event log; force tables |
| **Workflows** | Entry point for every loop step |
| **Permissions** | Player mode: lens fixed to BLUFOR; OPFOR action items show "1 enemy decision pending (hidden)" |

---

### W4. BLUFOR TOC — Operational Planning

```
┌ shell ───────────────────────────────────────────────────────────────────────┐
│ BLUFOR TOC  [Overview] [Operational Planning] [Agent]      Agent: ● idle [Run]│
├────────────────────────┬─────────────────────────────────────────────────────┤
│ PRIORITIES (ranked)    │ DRAFT: MISSION REQUEST  MR-011        Status: DRAFT │
│ 1 Interdict BA 607 ▲▼  │ Author: [BLUFOR AI ▾]  (AI draft · edited by you)  │
│ 2 Locate NVA HQ    ▲▼  │                                                     │
│ 3 Recover POWs     ▲▼  │ Mission type   [Area reconnaissance ▾] (profile)    │
│ [+ priority]           │ Objective      Confirm depot reconstitution         │
│                        │ Target zone    [BA 607 / grid 4517 ▾]               │
│ INTEL REQUIREMENTS     │ Linked intel   IR-4 "convoy sighted D+13" (conf: M) │
│ PIR-1 Depot rebuilt?   │ Linked priority 1                                   │
│ PIR-2 HQ location      │ Window         D+15 0500 – D+16 1800                │
│ [+ PIR]                │ Force          [RT Iowa ▾]  6 pax  readiness: READY │
│                        │ Insertion      [Helicopter — Hueys x2 ▾]            │
│ PLANS & REQUESTS       │ Extraction     [Helicopter — on call ▾]             │
│ MR-011 Draft      ●    │ Support        [✓] FAC  [ ] Gunship  [ ] Arty       │
│ MR-010 Submitted  ●    │ Constraints    No contact unless compromised        │
│ MR-009 Built → OP_006  │                                                     │
│ MR-008 Closed (OP_004) │ AI RATIONALE ▾                                      │
│                        │ "Depot destroyed D+14; convoy D+13 suggests ..."   │
│                        │ Sources: IR-4, AAR OP_004                           │
│                        ├─────────────────────────────────────────────────────┤
│                        │ Validation ✓ force available ✓ assets free          │
│                        │ [Ask AI to draft] [Save] [Discard] [Submit to GM ▶] │
└────────────────────────┴─────────────────────────────────────────────────────┘
```

| | |
|---|---|
| **Layout** | Left: priorities, intel requirements, list of plans/requests. Right: editor for the selected item |
| **Navigation** | In: Dashboard, BLUFOR Overview. Out: GM Dashboard (after submit, Dev mode), Intel Center (linked intel), Forces (selected team), Operations (status) |
| **Information** | Ranked priorities; PIRs; requests by status; request fields; AI rationale and sources; validation |
| **Controls** | Reorder priorities; add PIR; Ask AI to draft (runs BLUFOR agent); edit any field; Save; Discard; Submit to GM |
| **Interactions** | Mission types and insertion methods come from the profile, filtered by what the registry supports. Force picker lists only available units with readiness. Submitting creates a `MissionRequest` product; its decision level (default 2) decides whether it goes straight to the GM or to Approvals. Edited AI drafts are recorded as "AI draft, modified by user" in the decision log |
| **Data** | BLUFOR knowledge records; BLUFOR forces and assets; profile (mission types, methods); registry capability summary; products table |
| **Workflows** | Plan an operation; respond to new intel; re-prioritize after an AAR |
| **Permissions** | Both modes. Priority changes beyond a threshold are Level 3 (strategic) |

---

### W5. Game Master — Mission Builder

```
┌ shell ───────────────────────────────────────────────────────────────────────┐
│ GAME MASTER  [Dashboard] [Mission Builder] [World Events] [Agent]  🔒 Dev mode│
├──────────────────────┬──────────────────────────────────┬────────────────────┤
│ SOURCE               │ CYCLE 6 · OP_006 "Silver Fox" v2 │ VALIDATION         │
│ MR-011 (BLUFOR)      │ Status: BUILT — not approved     │ ✓ format 1         │
│ Area recon BA 607    │                                  │ ✓ campaign / map   │
│ RT Iowa · Hueys x2   │ INSTRUCTIONS            [+ Add ▾]│ ✓ ids unique (9)   │
│                      │ ┌──────────────────────────────┐ │ ✓ grids on map     │
│ TRUTH AT TARGET      │ │ destroy      DS_607_DEPOT  ✓ │ │ ✓ classnames in    │
│ (Game Master only)   │ │ camp         CP_607_A      ✓ │ │   profile lists    │
│ Depot: REBUILDING    │ │ camp         CP_607_B      ✓ │ │ ⚠ footPatrol x4    │
│ 1 plt + 1 sqd guard  │ │ footPatrol   FP_607_1..4   ⚠ │ │   > OPFOR plan (3) │
│ OPFOR patrol plan PP7│ │ tracker      TR_607        ✓ │ │                    │
│                      │ │ intelTurnIn  IT_FOB        ✓ │ │ BINDINGS           │
│ OPFOR PLAN IN EFFECT │ │ settings: weather, aiTweaks  │ │ CP_607_A → 7/2 Coy │
│ PP7: 3 patrols/day   │ └──────────────────────────────┘ │ DS_607_DEPOT → D-14│
│                      │ PARAMETERS — footPatrol FP_607_1 │ ...                │
│ MAP DATA             │ grid      [0451 1873] 8-digit *  │ AI RATIONALE ▾     │
│ trails ✓ flat areas ✓│ routeMode [loop ▾] loop|…        │ "OPFOR raised      │
│                      │ routeTypes[trail, track]         │  security after..."│
│                      │ (fields generated from registry) │                    │
├──────────────────────┴──────────────────────────────────┴────────────────────┤
│ [Ask GM to build] [Rebuild] [Preview rw_import.txt] [Save] [Propose for approval ▶] │
└──────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| **Layout** | Left: the request, the true situation at the target and available map data. Centre: the cycle's RW_2 instructions and settings sections, with a parameter form for the selected one. Right: validation, entity bindings, AI rationale |
| **Navigation** | In: GM Dashboard, Operations. Out: Approvals (propose), Module Registry (instruction type details), Mission Exchange (after approval) |
| **Information** | Source request; truth at target; OPFOR plan in effect; instructions (type + ID); parameters; validation; bindings (campaign entity ↔ RW_2 instruction ID) |
| **Controls** | Ask GM to build; Rebuild; add/remove instructions; edit parameters; pick a grid from flat areas or a route from the road network; Preview rw_import.txt; Save; Propose for approval |
| **Interactions** | Parameter forms are **generated from the registry** — only RW_2 instruction types and valid keys/values can be chosen, by the user or the AI. Objectives already completed in earlier cycles are carried forward with their completed `status` automatically. Validation mirrors RW_2's own import checks (MISSION_EXCHANGE_SPECIFICATION.md §7). "Propose" is disabled while any ✗ remains (⚠ allowed with a note). Warnings also check consistency with truth and OPFOR's plan |
| **Data** | Truth layer; OPFOR orders; BLUFOR request; Module Registry; profile (classnames, compositions); map data (roads, water, flat areas) |
| **Workflows** | Build mission from request; build GM-initiated mission (no source request); revise a rejected mission |
| **Permissions** | **Dev mode only** — this screen shows the true world. In Player mode, mission building runs without the screen, and the player sees only the BLUFOR-facing briefing |

---

### W6. Approvals (with Mission Approval detail)

```
┌ shell ───────────────────────────────────────────────────────────────────────┐
│ APPROVALS   Filter: [All agents ▾] [Level 2+3 ▾] [Pending ▾]                  │
├───────────────────────────────┬──────────────────────────────────────────────┤
│ QUEUE                         │ L2 · GAME MASTER · MissionProposal            │
│ ▶ L2 GM   OP_006 proposal     │ OP_006 "Silver Fox" v2      from MR-011       │
│   L3 BLUF 2nd Huey section    │                                              │
│   L2 OPFR Reinforce BA 607    │ [Briefing (BLUFOR view)] [Full build] [Diff] │
│                               │ ┌──────────────────────────────────────────┐ │
│ RECENTLY DECIDED              │ │ Situation, mission, execution, support  │ │
│ ✓ L2 GM  OP_005 approved      │ │ as players will receive it              │ │
│ ✗ L2 OPFR Move HQ (rejected)  │ └──────────────────────────────────────────┘ │
│                               │ Why this needs approval: product type default│
│                               │ level 2 (Settings ▸ Autonomy)                │
│                               │ AI rationale ▾   Sources ▾   Validation ✓    │
│                               │ Effect if approved: OP_006 → ready to export │
│                               │                     RT Iowa, Hueys reserved  │
│                               ├──────────────────────────────────────────────┤
│                               │ Note [_______________________________]       │
│                               │ [Approve] [Approve & export] [Modify…] [Reject]│
└───────────────────────────────┴──────────────────────────────────────────────┘
```

| | |
|---|---|
| **Layout** | Queue left, detail right; detail tabs depend on product type (for missions: player briefing, full build, diff vs previous version) |
| **Navigation** | In: shell badge, Dashboard. Out: the source screen (Modify… opens Mission Builder or Planning with the item loaded); Mission Exchange (Approve & export) |
| **Information** | Product type, agent, level and *why* that level applies; content; rationale; sources; validation; concrete effects of approving |
| **Controls** | Filters; Approve; Approve & export (missions only); Modify; Reject (note required); note field |
| **Interactions** | Every decision writes to AI Decision History with the user's note. Reject returns the item to its agent with the note as feedback for its next run. Modify creates a new version; the original is kept |
| **Data** | Products table; decision log; autonomy settings; validation results |
| **Workflows** | Approve mission; approve asset commitment; approve OPFOR major change; approve strategic changes |
| **Permissions** | Player mode: OPFOR and GM items appear as "hidden item — handled by policy" unless Dev mode set a policy that shows them. Level 3 always needs an explicit human click |

---

### W7. Mission Exchange

```
┌ shell ───────────────────────────────────────────────────────────────────────┐
│ MISSION EXCHANGE                  Mission folder: …\mpmissions\RW_Camp.cam_lao_nam │
├──────────────────────────────────────┬───────────────────────────────────────┤
│ OUTBOUND  → rw_import.txt            │ INBOUND  ← #rwexport                   │
│ Ready: cycle 6 · OP_006 "Silver Fox" │ In Arma: log in as admin, type         │
│ format 1 · 9 instructions · 2 settings│ #rwexport, copy the text, paste here: │
│ ✓ mission.sqm has RW Core,           │ ┌───────────────────────────────────┐ │
│   CampaignId = RW_RECONDO_7Q2        │ │ [["header",[["type","export"],... │ │
│ ⚠ folder already has cycle 5 import  │ │                                   │ │
│ [Preview] [WRITE TO MISSION FOLDER ▶]│ └───────────────────────────────────┘ │
│                                      │ [Load from .txt…]  [Check]             │
│ Delivered, awaiting export:          │ ✓ format 1  ✓ campaign  ✓ map          │
│ cycle 5 · OP_005  D+12  [Rewrite]    │ ✓ cycle 5 (status: IN_PLAY)            │
│         [Mark void] [Manual results] │ ⓘ newer export of cycle 5: replaces    │
│                                      │   the one accepted at 2310             │
│                                      │ ⚠ 1 result ID not in import: smarterAA │
│                                      │ Summary: DS_605 destroyed · 3 camps    │
│                                      │   engaged · 14 EKIA · 2 intel turn-ins │
│                                      │ [View raw] [Reject] [ACCEPT → AAR ▶]   │
├──────────────────────────────────────┴───────────────────────────────────────┤
│ PACKAGE LOG                                                                    │
│ Time      Dir  Cycle  Mission  Kind     Hash     Result                        │
│ D+12 1900 out  5      OP_005   import   9c1e…    written                       │
│ D+11 2310 in   4      OP_004   export   5a90…    accepted                      │
│ D+11 2312 in   4      OP_004   export   5a90…    ignored: identical            │
└──────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| **Layout** | Outbound left, inbound right, package log across the bottom |
| **Navigation** | In: Approvals (approve & export), Operations. Out: After Action Review (accept results), Settings (mission folder) |
| **Information** | Import metadata (format, campaign ID, map, cycle, instruction count); mission folder checks; paste validation results; result summary; full history including each file's content hash |
| **Controls** | Preview; Write to mission folder; Rewrite; Mark void; Manual results; paste box; Load from .txt; Check; View raw; Reject; Accept |
| **Interactions** | Writing is gated by approval rules [Confirmed]. Before writing, the backend checks the folder has a `mission.sqm` with an RW Core module whose `CampaignId` matches, and archives any import already there. Pasted text is checked against MISSION_EXCHANGE_SPECIFICATION.md §7 as soon as it is pasted. An identical paste is ignored; result IDs must match the delivered import's instruction IDs; a different export of the same cycle is offered as a replacement with a summary of what changed, and a warning if it looks older. Accept moves the cycle to `RESULTS_RECEIVED` and opens the AAR. Manual results is for cycles with no usable export (crash, forgot to export) |
| **Data** | Exchange log; cycle table; registry version; mission folder setting |
| **Workflows** | Deliver cycle; receive results; recover from crash (manual results / void); diagnose a rejected paste |
| **Permissions** | Both modes may export an approved mission and import results. The raw results view shows truth data (e.g. enemy totals) and is Dev-mode only |

## 5. The workflow these seven screens form

One full loop, start to finish:

1. **Campaign Selection (W1)** — *New campaign* → wizard. Or open an existing campaign in Dev or Player mode.
2. **Setup Wizard (W2)** — choose profile, map, zones, objectives, forces, autonomy and rules. Launch: the engine creates the initial world; the Game Master proposes initial intel for each side (approved in W6).
3. **Dashboard (W3)** — the cycle bar shows `PLANNING`; next step: "BLUFOR to submit a mission request".
4. **BLUFOR Planning (W4)** — the BLUFOR agent drafts a request from BLUFOR-only knowledge; the user edits or accepts it; *Submit to GM*.
5. **Mission Builder (W5)** — the Game Master reads the request, the truth at the target and OPFOR's current orders, and assembles the cycle's RW_2 instructions using only registered types and keys. Validation passes; *Propose*.
6. **Approvals (W6)** — the user reads the briefing as players will see it, checks the full build, and approves. (OPFOR's pending orders sit in the same queue.)
7. **Mission Exchange (W7)** — *Write to mission folder*: `rw_import.txt` lands next to `mission.sqm`. The cycle moves to `IN_PLAY`. The group plays the mission in Arma; at the end an admin types `#rwexport`, copies the text and pastes it into W7, where it is validated and accepted.
8. → **After Action Review** (next batch): engine applies casualties and destruction, rules generate observations for each side, the Game Master adjudicates gaps.
9. → **Dashboard** again: `STRATEGIC_TIME`. *Advance time*: engine simulates movement, supply, decay; OPFOR re-plans from what it now knows; BLUFOR re-assesses. New approvals appear. The loop starts over.

## 6. Next batch

Screens 8–20, in recommended order: After Action Review, OPFOR Headquarters, OPFOR Force Management, Intelligence Center, Order of Battle Manager, Campaign Map, Operations, AI Decision History, Module Registry, Campaign Settings (autonomy matrix), Asset Management, Campaign Timeline, Game Master Dashboard.
