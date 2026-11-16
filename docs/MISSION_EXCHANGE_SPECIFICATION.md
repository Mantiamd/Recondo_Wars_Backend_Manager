# Mission Exchange Specification — RWBM ⇄ RW_2

> Status: draft 3 (2026-11-16). Describes **RW_2 format version 1 as the mod defines it** (read from `RW_2/addons/rw_core` and `RW_2/examples`).
> **Constraint [Confirmed]:** the backend works alongside RW_2 and never changes it. The format below is fixed; every gap is handled in the backend (§5).

## 1. Overview

| Direction | Carrier | How it moves | RW_2 code |
|---|---|---|---|
| Backend → Arma | `rw_import.txt` | Backend writes it into the campaign mission's folder before the mission starts. The RW Core module reads it at mission start (server side). | `fn_moduleCore.sqf`, `fn_importLoad.sqf` |
| Arma → Backend | Export text | A logged-in admin (or the host) types `#rwexport`; the server builds the text and shows it in a selectable dialog; the admin copies it and pastes it into the backend. | `fn_exportRequest.sqf`, `fn_exportReceive.sqf` |

Both documents use **SQF simple-array syntax**, the subset `parseSimpleArray` accepts: arrays, numbers, strings (`"..."`, a quote inside is doubled `""`), `true`/`false`. There are no objects. Maps are written as lists of `["key", value]` pairs and turned into hashmaps with `RW_fnc_pairsToHashMap`.

The file is parsed as data, never executed, so a broken file can't run code in the mission.

**Backend rule [Recommendation]:** inside the backend, packages are typed TypeScript objects. One codec module converts them to and from SQF array text at the boundary. Nothing else in the backend knows the SQF syntax.

## 2. Import document (`rw_import.txt`)

```sqf
[
  ["header", [
    ["type", "import"],              // must be "import"
    ["campaignId", "RW_Campaign1"],  // must equal the RW Core module's CampaignId attribute
    ["map", "Altis"],                // must equal worldName
    ["cycle", 1],                    // number; required
    ["formatVersion", 1]             // must equal RW_core_formatVersion (1)
  ]],
  ["state", []],                     // opaque to the mod; stored in RW_core_state
  ["instructions", [ ... ]],         // list of instruction pair-lists, see §2.2
  ["settings", [                     // per-section overrides for settings-only modules, see §2.3
    ["playerOptions", []],
    ["aiTweaks", []]
  ]]
]
```

The backend writes exactly these header keys. Its own bookkeeping for the file (package ID, mission ID, creation time, content hash) lives in the backend database's exchange log, not in the file.

### 2.1 Validation the mod performs

If any header check fails, the mod warns and **applies nothing** (`fn_importLoad.sqf`). Unknown instruction types are warned about and skipped. Invalid settings fall back to the module default with a warning (`fn_readSettings.sqf`).

The backend performs the same checks **before** writing the file, so the user never discovers a bad file in-game.

### 2.2 Instructions

Every instruction is a pair-list with `type` and `id`. Instructions that place something also need `grid`: an **8-digit grid as text** (leading zeros matter; spaces allowed, e.g. `"0712 0988"`). All other keys are optional and fall back to the module's defaults.

IDs must be unique across **all** instructions, because every result shares one table (`fn_claimId.sqf`).

| Type | Prefix | Category | Reports a result | Completed status |
|---|---|---|---|---|
| `camp` | cp | Enemy presence | yes | — (spawns once; backend drops a wiped-out camp next cycle) |
| `footPatrol` | fp | Enemy presence | yes | — |
| `areaPatrol` | ap | Enemy presence | yes | — |
| `convoy` | cv | Enemy presence | yes | — |
| `tracker` | tr | Enemy presence | yes | — |
| `staticDefense` | sd | Enemy presence | yes | — |
| `waterwayAmbience` | wa | Civilian / ambience | yes | — |
| `destroy` | ds | Objective | yes | `destroyed` |
| `poo` | ps | Objective | yes | `destroyed` |
| `hvt` | hv | Objective | yes | `captured` (or `failed`) |
| `pow` | pw | Objective | yes | `rescued` (or `failed`) |
| `photograph` | ph | Objective | yes | `photographed` |
| `soilSample` | ss | Objective | yes | `sampled` |
| `wiretap` | wt | Objective | yes | `retrieved` |
| `generic` | go | Objective | yes | type-defined |
| `intelTurnIn` | it | Facility | yes | — |
| `areaArsenal` | az | Facility | no | — |
| `disableRations` | dr | Facility | no | — |
| `jip` | jp | Facility | no | — |
| `spectator` | sp | Facility | no | — |

The mod is under active development; the registry (§6) is re-read from RW_2 when it changes.

Objective `status` values: `pending`, `spawned`, `engaged`, the type's completed status, or `failed`. **The import accepts the same status the export writes.** An objective imported in its completed status spawns completed and does not re-arm. This is how destroyed sites stay destroyed across cycles.

Complex values the backend must produce:

| Value | Shape | Notes |
|---|---|---|
| `composition` | `[[classname, [x,y,z], dir, isTarget?], ...]` | The **backend owns the composition library** and sends compositions inline. Captured in-game with the Composition Grabber module. |
| `decoys` | `[[grid, dir?], ...]` | Decoy sites with the objective's composition and defenders, but no objective. |
| `prisoners` / persons | classname, or `[["class",..],["name",..],["face",..],["speaker",..],["loadout",..],["state",..]]` | POW and HVT. `state` `"dead"` imports a person already dead. |
| Sides | `"east"`, `"west"`, `"independent"`, `"civilian"` | Lower case. |
| Lists of classnames | `["O_Soldier_F", ...]` | Validated in-game against `CfgVehicles`; invalid entries dropped with a warning. |
| Cargo | classname list, repeated for quantity | Convoy cargo, target inventory. |
| Intel drops | `intelChance` (percent), `intelCarriers`, `intelItems` (repeat for weight) | On every system that spawns enemy AI. |

The full per-type parameter list lives in each `fn_xxParseSettings.sqf` spec (`[importKey, EdenVariable, default, allowedValues]`) plus the extra keys read by `fn_xxInstruction.sqf`. That is the input for the Module Registry (§6).

### 2.3 Settings sections

Settings-only modules read a section of `settings` with `RW_fnc_getSettings`: `playerOptions`, `aiTweaks`, `smarterAA`, `weather` (and any added to the mod later). An empty or missing section means "use the Eden values placed in the mission". See `examples/rw_import_settings_override.txt`.

### 2.4 The `state` section

`state` is stored by the mod in `RW_core_state` and not otherwise read or exported. The backend sends it empty and does not rely on it.

## 3. Export document (`#rwexport`)

```sqf
[
  ["header", [
    ["type", "export"],
    ["campaignId", "RW_Campaign1"],
    ["map", "Altis"],
    ["cycle", 1],            // -1 when no import was loaded
    ["formatVersion", 1]
  ]],
  ["results", [
    ["CP_Ridge", [ ["type","camp"], ["grid","03561310"], ["spawned",true], ... ]],
    ["DS_Bridge", [ ["type","destroy"], ["status","destroyed"], ... ]]
  ]]
]
```

`results` is a list of `[id, resultPairs]`. A module overwrites its own entry whenever its state changes, so the export always shows **current state at the moment of export**, not a history.

### 3.1 Result fields

Field names are stable: per the RW_2 standards, renaming one is a format change.

**Every objective** (`fn_objectiveResult.sqf`): `type`, `status`, `progress` (`[done, required]`), `grid`, `completedBy`, `completedAt`, `detected`, `kia`, `enemyKilled`, `contacts`, then type-specific fields:

| Type | Extra fields |
|---|---|
| destroy | `targetClass` |
| photograph | `targetClass`, `photoTaken`, `photoTakenBy`, `photoTakenAt` |
| pow | `prisoners[]` → `name`, `class`, `state`, `extractedBy`, `killedBy` |
| hvt, poo, soilSample, wiretap, generic | see each `fn_xxReport.sqf` |

**Presence systems and facilities:**

| Type | Fields |
|---|---|
| camp | `grid`, `spawned`, `alerted`, `sentries`, `detected`, `kia`, `enemyKilled`, `contacts` |
| footPatrol | `routeMode`, `routeLength`, `spawnCount`, `groupSize`, `detected`, `kia`, `enemyKilled`, `contacts` |
| convoy | `routeLength`, `spawnCount`, `reachedEnd`, `vehiclesLost`, `kia`, `enemyKilled`, `contacts` |
| tracker | `spawnCount`, `groupSize`, `dogs`, `dogsKilled`, `gaveUp`, `despawned`, `detected`, `kia`, `enemyKilled`, `contacts` |
| waterwayAmbience | `spawnCount`, `reachedEnd`, `stuck`, `boatsDestroyed`, `civiliansKilled`, `killsBySide[]` |
| intelTurnIn | `grid`, `itemsTotal`, `turnIns[]` (player name, UID, group callsign, `[class, count]` items, photograph IDs, soil-sample IDs, time) |
| smarterAA (fixed ID) | `detected`, `contacts`, `aircraftKilled`, `kills` |

Meaning of the shared counters, from each system's point of view: `kia` = this system's own units killed; `enemyKilled` = how many of *its* enemies (normally the players) its units killed; `detected` = its units spotted the enemy.

**Contacts** (`fn_recordContact.sqf`, newest 5 kept): `kind` (`"detected"` = enemy spotted at grid, `"loss"` = one of its units died at grid), `clock` (in-game HH:MM), `seconds` (mission time), `grid`. The code comment says these exist "so the OPFOR commander can see where and when it happened" — they are the main input for OPFOR knowledge (ARCHITECTURE.md §3.3).

## 4. Transport facts and constraints

1. **Mission folder.** `rw_import.txt` is loaded mission-relative (`fileExists "rw_import.txt"`), so it must sit next to `mission.sqm`. The backend needs the path of the campaign mission's folder (Settings). For an unpacked mission (Eden `missions\`/`mpmissions\` folder, or a dedicated server running an unpacked folder in `MPMissions`), the backend can write it directly. **A mission packed as a PBO needs repacking**: research item R1.
2. **One file per mission folder.** Only one cycle can be loaded at a time; the backend keeps its own archive of every import it wrote.
3. **Export is copy-paste.** `copyToClipboard` is server-only in multiplayer, so the mod shows a text dialog. The backend's inbound path is a paste box (plus "load from .txt" for a user who saved the text).
4. **Export is a snapshot.** If the admin exports twice, the second contains everything in the first plus later changes. A later export of the same cycle is a **replacement**, not a second set of results.
5. **No timestamp or package ID in the export.** The backend identifies an export by its header and its contents (§5, §7).
6. **Server-side.** Import and results live on the server; on a dedicated server the admin must be logged in (`#login`). Voted admins are refused.
7. **Map data.** RW_2's indexing tools export road networks, water networks and flat areas (`examples/rw_road_network_*.txt`, `rw_water_network_*.txt`, `*_flatareas.txt`). The backend imports these per map to place camps on flat ground, route patrols and convoys, and draw the Campaign Map without map imagery.

## 5. Gaps against the brief, handled in the backend

| # | Gap | How the backend handles it | Phase |
|---|---|---|---|
| G1 | No package ID: can't tell "same export pasted twice" from "later export of the same cycle" | Records each paste with its paste time and content hash. Identical text → ignored. Different text for the same `(campaignId, map, cycle)` → shows what changed and asks whether to replace. Later exports normally show the same or more progress, and contact `seconds` values the same or higher; the backend points out an export that looks older | 1 |
| G2 | No timestamp in either header | Backend records when it wrote each import and when each export was pasted | 1 |
| G3 | **No friendly-force results** | Friendly casualties are entered in the **debrief** step of the AAR. The backend keeps a **people roster** (campaign characters) that can be edited at any time, so adding a new name mid-campaign is one step. The export supplies cross-checks: total `enemyKilled` across systems (how many player deaths the enemy caused), `intelTurnIn` player names/UIDs/callsigns (who was present), POW `prisoners` states | 1–2 |
| G4 | No friendly asset results (aircraft, boats, vehicles) | Asset losses entered in the debrief alongside casualties | 2 |
| G5 | No mission-level outcome | Derived from objective statuses plus the debrief | 2 |
| G6 | Export only shows current state, not event order | Contacts carry time; acceptable for the AAR | — |
| G7 | Campaigns identified only by `campaignId` + `map` | Backend generates campaign IDs with a short random suffix (e.g. `RW_RECONDO_7Q2`); campaign setup tells the user what to type into the mission's RW Core `CampaignId` | 1 |
| G8 | No machine-readable registry | §6 | 1 |

**Possible mod suggestions** (for you to decide on and make in RW_2 yourself, if ever — the backend never depends on them): a package ID echoed from import to export; an export timestamp; a player roster result. If RW_2 ever adds such fields, the backend would read them when present and fall back to the methods above when absent.

## 6. Module Registry source [Recommendation]

Each RW_2 system declares its settings in one place (`readSettings` spec) with defaults, types (from the default) and allowed values; range clamps follow in `xxParseSettings`.

| | A. Hand-written registry in the backend | B. Extracted by the backend from RW_2 source |
|---|---|---|
| How | JSON Schema per instruction type, written from the spec arrays | A backend tool **reads** (never writes) `RW_2/addons/rw_core/functions/fn_*ParseSettings.sqf` and `fn_*Instruction.sqf`, parses the spec arrays, and generates registry entries |
| Pros | Simple; can start now | Keeps up with a mod that is changing; shows a diff when RW_2 changes |
| Cons | Drifts as the mod changes | Needs a small parser for the spec arrays plus hand-written entries for complex keys (`composition`, `prisoners`, `decoys`) |

**Recommendation:** A for the first few types to settle the schema, then B with hand-written overrides. The backend refuses to write an import whose registry `formatVersion` doesn't match the mod's.

## 7. Backend validation checklist

**Before writing `rw_import.txt`:**
- Header: `type`, `campaignId` (matches campaign), `map` (matches campaign map), `cycle` (next cycle), `formatVersion` (registry version).
- Every instruction: known type; non-empty unique `id`; valid 8-digit `grid` inside the map; every key in the registry with the right type and allowed value; classnames in the profile's allowed lists.
- Serialized text round-trips through the codec to the same structure.

**On paste of an export:**
- Parses as a simple array; `header.type == "export"`; `formatVersion` supported.
- `campaignId` and `map` match the open campaign; `cycle` equals the cycle that was delivered (cycle `-1` = mission ran without an import → reject).
- **Result IDs match that cycle's import**: every reporting instruction's ID should appear, and every result ID should be an instruction ID or a fixed ID (`smarterAA`, and any the registry lists). A mismatch means the mission loaded a different import with the same cycle number → warn strongly.
- Identical text to an accepted export → ignored. Different text for the same cycle → replacement, with a summary of what changed and a warning if it looks older (§5 G1).
- Field types checked against the registry's result schema.
