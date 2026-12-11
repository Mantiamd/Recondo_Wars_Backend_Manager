# Request to RW_2: keep the players' fallen in the field between sessions

From the Recondo Wars Backend Manager (RWBM), 11 December 2026. This proposes a new settings-only RW_2 system,
built like the Sensor System and Emplaced Munitions. A mission without the module plays and exports exactly as today.

## Why

When a player dies away from base, the team may not be able to bring him home. The user wants the body to still be
there in the next session of the campaign, so a team can go back and recover it:

1. An ACE body bag left outside every Home Base's area is kept: where it lay, and the same bag is put there again
   next session.
2. A dead player's body left outside every Home Base's area is kept: where it lay, its unit class, loadout and face,
   and it is put there again next session, dead, looking the same.

Bringing a bag or body back into a Home Base's area recovers it. RWBM records the dead man as missing in action until
then, and gives a team a mission to recover the remains.

**RW_2 does not need to know who the dead man was.** The team says who in its debrief. A row carries no player name
and no Steam UID.

## What we ask

### 1. A Remains module (settings only)

| Piece | Value |
|---|---|
| Module | One per mission, settings only, no instruction, like the Sensor System (`fn_moduleSensorSystem.sqf`). |
| Settings section | `remains`, read with `["remains"] call RW_fnc_getSettings`. When the import has the section it replaces the Eden values entirely, as the Sensor System does. |
| Settings | `debug` (bool, default false) through `RW_fnc_readSettings`; `remains` (list of rows, below) read straight from the section, like `sensors`. |
| Fixed result ID | `remains`, claimed with `["remains", "Remains"] call RW_fnc_claimId`. |
| Result | `["type", "remains"]`, `["remains", <rows still in the field>]`, `["removed", <rows recovered or gone this session>]`. |

After it is built, RWBM's `npm run registry` picks up the section. RWBM writes the section only once its registry
lists it.

### 2. What counts

- **A body**: a player's unit (`isPlayer` when it died, any BLUFOR side) that died this session or was put back from
  the import, and is still a dead body (not deleted, not bagged).
- **A bag**: an `ACE_bodyBagObject` (or a subclass: the coloured variants) made from such a body, or put back from the
  import. A bag made from an enemy or AI body is not counted.
- Neither is counted while it is inside any Home Base's **exclusion cylinder** (`RW_fnc_hbContains` with the fourth
  element of each `RW_hb_areas` entry, as the `prisoners` result does).
- One carried by a player, dragged, or loaded in a vehicle's cargo (ACE cargo) is where that player or vehicle is.

### 3. Capture at death, not at export

ACE's body bag deletes the corpse, so by the time a bag exists the unit's class, loadout and face are gone. Please
record them when the player dies (a `Killed` or `EntityKilled` handler on the server):

- `class`: `typeOf` the unit
- `loadout`: `getUnitLoadout` the unit
- `face`: `face` the unit

and carry them onto the bag when ACE makes one (`ace_medical_treatment_bodyBagObject` or the
`ace_placedInBodyBag` event, whichever RW_2 prefers; the event gives the body and the bag). The bag row keeps the
same `id` as the body it came from.

### 4. Corpses must stay

- A body RW_2 is tracking must not be removed by the garbage collector: `removeFromRemainsCollector [_body]`, and
  check the mission's `corpseManagerMode` and any CBA or ACE corpse removal.
- When the player respawns, his old body stays where it fell (it is the one that is recorded).
- A body put back from the import is also kept from every collector.

### 5. Put them back from the import

For each row in the section:

- `kind` `bag`: create the bag's class at `pos` with `dir`, as a body bag ACE can drag, carry and load (the
  draggable and carryable setup in `fn_poBodyBags.sqf` already covers the class).
- `kind` `body`: create a unit of `class` (side and group of RW_2's choosing, away from any player group), set the
  loadout and the face, put it at `pos` with `dir`, then kill it (`setDamage 1`) so it lies dead with the loadout.
  It must not drop its weapon in a way that loses it from the loadout, if that can be helped. It must be bag-able
  with ACE like any body.
- Tag each with its row's `id` (for example `_obj setVariable ["RW_rm_id", _id, true]`), so the next export reports it
  under the same ID.

### 6. Row format

One row per body or bag, as pairs:

```sqf
[
    ["id", "rm7"],                            // RW_2's own ID, kept for life; restored ones keep theirs
    ["kind", "body"],                         // "body" or "bag"
    ["class", "vn_b_men_sog_05"],             // typeOf the unit (for a bag: the bag's class, e.g. ACE_bodyBagObject)
    ["unitClass", "vn_b_men_sog_05"],         // the dead man's unit class (same as class for a body)
    ["loadout", [...]],                       // getUnitLoadout at death; [] for a bag if not known
    ["face", "rtbf_cc_..."],                  // face at death; "" if not known
    ["pos", [x, y, z]],                       // getPosATL
    ["dir", 123.4],                           // getDir
    ["diedDate", "1968-03-14"],               // in-game date of death (first session), as the Sensor System writes dates
    ["diedTime", "14:32"]
]
```

A row in `removed` adds:

```sqf
    ["how", "recovered"],                     // "recovered": brought into a Home Base's exclusion cylinder; "gone": deleted
    ["base", "hb1"],                          // the Home Base it was brought into, or ""
    ["date", "1968-03-15"], ["time", "06:10"] // in-game date and time it was recovered or found gone
```

`recovered` is decided the moment a tracked body or bag (or the player or vehicle carrying it) enters the exclusion
cylinder; it is then no longer tracked, even if carried out again. **No player names and no Steam UIDs in any row.**

### 7. Report

Report it like `sensors`: the result is built at export time from what is tracked then. A session with the module and
nothing left out reports `remains` and `removed` empty. RWBM reads a missing result as "the module was not in that
session" and changes nothing.

## Questions for the RW_2 side

1. Is `ace_placedInBodyBag` the best hook for carrying the class, loadout and face onto the bag, or is a variable on the
   body read when the bag appears simpler?
2. Respawn templates differ between missions: is there any setting under which the old body is deleted on respawn that
   RW_2 cannot stop? If so, the module should warn.
3. A body in water: Arma may let it sink or drift. RWBM is fine with whatever position RW_2 reads at export time.
4. Is there a cap you want? RWBM sends at most 10 per map (the oldest first).

## What RWBM does with it (already built or being built)

- Keeps every row per map in the campaign file, merged by ID, and sends the ones still in the field on that map in
  every import, untouched (`src/shared/remains.ts`).
- The team says in the debrief who was left behind and where. That person is missing in action until the remains
  come home, then killed in action.
- A recovery mission: a follow-on during a night out, a tasking, and for MACV-SOG a Bright Light call-out. It is
  complete when this result reports remains recovered.
- After more than two sessions in the field, the enemy has found the remains and uses them for propaganda (the game
  master AI decides how).
