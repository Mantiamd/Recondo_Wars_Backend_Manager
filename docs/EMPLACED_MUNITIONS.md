# Emplaced Munitions — exchange contract

A proposed RW_2 system. When a team remains overnight (RON), the mines and claymores its players placed are still in
place the next day, armed, and each claymore is linked again to the clacker of the player who placed it.

The backend side is ready (`nextDay` and `buildImport` in `src/shared/mission.ts`). The app passes the record
through untouched: whatever RW_2 exports under `munitions` is sent back the next day under `munitions`. **The row
format is entirely RW_2's.** The fields below are the suggested format, not something the app checks.

## Scope

- Player-placed explosives only. Anything RW_2 placed itself (booby traps carry `RW_bt`) is left out.
- Every row is treated as RON: the export records what is in place, and the next day's import puts it back. Only
  the same mission's next day gets the record. A new mission starts with none.
- Timers are not recorded.
- No world records, no AI, no map notes. The app does not look inside a row.

## Pattern: copy Player Persistence

Build it the way Player Persistence is built (`fn_modulePlayerPersistence.sqf`, `fn_ppParseSettings.sqf`,
`fn_ppReport.sqf`). The app's registry generator then picks it up with no app changes:

| Piece | Value |
|---|---|
| Module | One per mission, settings only, no instruction. |
| Settings section | `emplacedMunitions`, read with `["emplacedMunitions"] call RW_fnc_getSettings`. |
| Settings | `debug` (bool, default false) through `RW_fnc_readSettings`; `munitions` (list) read straight from the section, like `players`. |
| Fixed result ID | `emplaced`, claimed with `["emplaced", "Emplaced Munitions"] call RW_fnc_claimId`. |
| Result | `["type", "emplacedMunitions"]`, `["munitions", <rows>]`. |

After building it, run `npm run registry` in the backend. Once the registry lists the `emplacedMunitions` section,
the app starts writing it. Until then the mission check warns that the munitions aren't sent.

## Row format

One row per munition, as pairs:

```sqf
[
    ["ammo", "ACE_ClaymoreDirectionalMine_Remote_Ammo"],   // typeOf the placed object (ACE uses wrapper ammo classes)
    ["magazine", "ClaymoreDirectionalMine_Remote_Mag"],    // magazine it was placed from
    ["trigger", "Command"],                                // ACE_Triggers class: Command, MK16_Transmitter, DeadManSwitch,
                                                           // PressurePlate, Tripwire, IRSensor, ...
    ["pos", [x, y, z]],                                    // getPosATL
    ["vectorDirUp", [[dx, dy, dz], [ux, uy, uz]]],         // [vectorDir, vectorUp]: claymores face a direction
    ["owner", "7656119..."],                               // UID of the player whose clacker list holds it; "" for none
    ["detonator", "ACE_Clacker"]                           // the detonator item class it was linked through; "" for none
]
```

Tripwires and pressure plates have empty `owner` and `detonator`.

## Recording (server)

**Knowing what the players placed.** ACE raises `ace_explosives_place` as a global CBA event with
`[_explosive, _dir, _pitch, _unit]`. A server-side handler keeps
`[_explosive, magazine, trigger]` for every explosive placed by a player. The magazine and trigger can be read off the
placer's `ace_explosives_clackers` entry, or from the ammo's `ace_explosives_magazine` config value. Restored
munitions are added to the same list when they are created.

**On `#rwexport`** (as `ppCapture` is called from `fn_exportRequest.sqf`), rebuild the result:

1. Drop every entry whose object `isNull` or `!alive` (it went off or was defused).
2. For each one left, record `typeOf`, position, vectors and trigger.
3. Find the owner: look through every player's `ace_explosives_clackers` (rows are
   `[explosive, fuseTime, code, magazine, triggerName]`) for the object. The first match gives `owner = getPlayerUID`
   and the trigger name. Map the trigger to its detonator item with `ace_explosives_triggerType` in `CfgWeapons`
   (`Command` → `ACE_Clacker`, `MK16_Transmitter` → `ACE_M26_Clacker`, and so on).
4. For a claymore restored at the start of the session whose owner never connected, keep the `owner` and
   `detonator` from its import row, so it stays theirs for the night after.
5. Leave out timers (`trigger` `Timer`).

## Restoring (server, then the owner's machine)

On import, for each row:

```sqf
private _obj = _ammo createVehicle [0, 0, 0];
_obj setPosATL _pos;
_obj setVectorDirAndUp _vectorDirUp;
west revealMine _obj;     // the players' side: friendly AI avoid it, the enemy does not know it
```

This is the same way ACE creates a placed explosive (`fnc_placeExplosive.sqf`). Pressure plates and tripwires are
armed as soon as they are created. Nothing more is needed for them.

**Linking the claymore to its owner.** When the player with `owner`'s UID is in the session and has been restored
(after Player Persistence has given back their loadout, which holds the clacker), run on that player's machine:

```sqf
[_unit, _obj, _detonator] call ace_explosives_fnc_connectExplosive;
```

`connectExplosive` reads the magazine from the ammo's `ace_explosives_magazine` value and calls `addClacker`, which
adds the claymore to the player's clacker list (`setVariable` public) and shows the "Code N" message. If the
player doesn't have a matching detonator, ACE does nothing, and the claymore stays armed and unlinked.

**If the owner isn't in the session**, the claymore stays armed with nobody linked. Any player with a clacker can
link it with ACE's own Connect action on the claymore.

**Range** needs nothing extra. ACE checks the distance between the player and the explosive when they fire it
(`ace_explosives_range`: `ACE_Clacker` 250 m, `ACE_M26_Clacker` 5000 m, `ACE_DeadManSwitch` 100 m).

## What the app does

- `nextDay` takes `munitions` from the day's export (result `emplaced`) and keeps it on the next day's mission as
  `Mission.emplaced`. If the day reported none, or reported nothing, there is no record.
- `buildImport` writes it back as `["emplacedMunitions", [["munitions", <rows>]]]` (plus `debug` when the mission has
  debug on), once the registry knows the section.
- Editing the draft never changes it.
