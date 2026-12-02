# Request to RW_2: a face and a voice for the Bright Light pilot

From the Recondo Wars Backend Manager (RWBM), December 2026. This is a small addition to the Bright Light objective. A
mission that does not set the new settings plays exactly as it does today.

## Why

RW_2 now ships TheDUDE's character faces (`docs/CHARACTERS.md`). The user wants the downed men of POW and Bright Light
missions to be the US Advisors characters, and wants each one to stay the same person across a campaign. RWBM will
choose the character and send his name and face in the import.

POW, HVT and Kit Carson already take a face and a voice: each person goes through `RW_fnc_objectivePerson` and
`RW_fnc_objectiveIdentity`. Bright Light takes only `pilotClass` and `pilotName`:

- `fn_blParseSettings.sqf` builds the pilot from `class` and `name` only (around line 208).
- `fn_blPilot.sqf` sends an empty face and voice (line 44:
  `[_unit, _person get "name", "", ""] remoteExec ["RW_fnc_objectiveIdentity", 0, _unit]`), and calls it only when a
  name is set.

## What we ask

### 1. Two new settings on the Bright Light module and in the import

| Key | Eden variable | Type | Default | Label | Help |
| --- | --- | --- | --- | --- | --- |
| `pilotFace` | `PilotFace` | text | `""` | Pilot face | Face classname. Empty keeps the unit face. |
| `pilotSpeaker` | `PilotSpeaker` | text | `""` | Pilot voice | Speaker classname. Empty keeps the unit voice. |

The labels and help text follow the HVT module's `HvtFace` and `HvtSpeaker`. RWBM reads them into its registry from
`config.cpp` and the parser, so please add them as normal `RW_A_STR` attributes next to `PilotName`, and as rows in
the `_spec` of `fn_blParseSettings.sqf`.

### 2. Pass them through to the pilot

In `fn_blParseSettings.sqf`, add `face` and `speaker` to the hashmap given to `RW_fnc_objectivePerson`:

```sqf
private _pilot = [createHashMapFromArray [
    ["class", _pilotClass],
    ["name", _settings get "pilotName"],
    ["face", _settings get "pilotFace"],
    ["speaker", _settings get "pilotSpeaker"]
], format ["%1 pilot", _label]] call RW_fnc_objectivePerson;
```

In `fn_blPilot.sqf`, apply all three whenever any of them is set, the same way `fn_objectiveCaptive.sqf` does:

```sqf
if ([_person get "name", _person get "face", _person get "speaker"] findIf { _x isNotEqualTo "" } != -1) then {
    [_unit, _person get "name", _person get "face", _person get "speaker"] remoteExec ["RW_fnc_objectiveIdentity", 0, _unit];
};
if ((_person get "name") isEqualTo "") then { _objective set ["pilotName", name _unit] };
```

This keeps today's behaviour: with no name, the export still reports the unit's own name as `pilotName`.

### 3. Carry them over a RON (only if Bright Light carries the pilot over today)

If a Bright Light that runs over several days rebuilds the pilot from the import, the face should come back with him.
RWBM sends the same `pilotFace` and `pilotSpeaker` on every day of a mission, so nothing needs to be exported.

## What RWBM does on its side

- Sends `pilotName`, `pilotFace` and `pilotSpeaker` only once `npm run registry` finds `pilotFace` in the mod. Until
  then the pilot gets the character's name only.
- Uses only the plain US Advisors faces, never the `_camo` ones.
- Never sends a face that is not in RW_2's `CfgFaces`. RWBM keeps the list of faces as data, checked against the mod
  by a test.

## How to test

The faces probe (`tools/probes/faces.sqf`) already checks faces set through `RW_fnc_objectiveIdentity` on a dedicated
server and on the client. A Bright Light import with `pilotFace` set to `rtbf_cc_us_advisors_05` should show that
face on the pilot, both in a hosted session and on a dedicated server with a client joining after he spawns.
