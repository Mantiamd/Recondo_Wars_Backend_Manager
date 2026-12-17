# Request to RW_2: a named VIP walking with a Foot Patrol

**Requested, not built.** From the Recondo Wars Backend Manager (RWBM), 16 December 2026. Everything here is new
settings and new fields in the Foot Patrol's own result. A Foot Patrol without a VIP plays and exports exactly as today.

## Why

The user wants missions such as *"ambush the tax party on the trail and take the collector alive"*: a named enemy (a
tax collector, a courier, a cadre officer) moving with an armed party, so that the ambush and the capture are one
action.

RW_2 cannot do this today:

- The **HVT** is the only named enemy (name, face, voice, captured or killed in the export), and he stays where he
  spawns: `fn_objectiveCaptive.sqf` disables `MOVE` and `PATH`, and the HVT site is fixed (`fn_hvSpawn.sqf`).
- A **Foot Patrol** is a list of classnames (`unitClassnames`; `fn_fpCache.sqf` picks the men from it): no man in it
  can be named or given a face, and nothing about one man is reported.

So RWBM now has to tell the players that a named man is always at a place, and an ambush never has one in it. This
request is what would lift that.

## What we ask

### 1. New Foot Patrol settings: the VIP

All optional. With `vipClass` empty the patrol has no VIP and nothing below happens.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `vipClass` | text | `""` | The VIP's unit classname. Empty: no VIP. |
| `vipName` | text | `""` | Name shown in game, as the HVT's name. Empty keeps the unit name. |
| `vipFace` | text | `""` | Face classname, as the HVT's face. |
| `vipSpeaker` | text | `""` | Speaker classname, as the HVT's voice. |
| `vipItems` | array | `[]` | Item or magazine classnames he always carries (for example `rw_inv_ledger`), turned in at an Intel Turn-In like any intel. Not rolled against `intelChance`. |

The names follow the HVT's; use whatever fits RW_2 best and RWBM will read it from the registry.

### 2. How the VIP behaves

- **On the march:** he walks inside the group, not at its head (the leader is still the first classname) and, if it
  can be arranged, not last. He is part of the patrol's data when it is cached (`"men"` in `fn_fpCache.sqf`), so he
  walks the route off the map with it and comes back with it. A cached patrol keeps each man as a `[classname,
  loadout]` pair and makes the units again when it comes back, so his name, face, voice, his being the VIP and his
  `vipItems` must be put on him again at every respawn, and his items kept like any loadout (never given twice).
- **He never fights:** no rifle or launcher, as the HVT (`fn_objectiveCaptive.sqf` strips them). Question 1 below.
- **In contact:** he goes to ground, or moves away from the firing with the survivors. He does not leave the
  route and walk off the map on his own.
- **Taken:** players restrain him with ACE as they do an HVT. Once handcuffed he leaves the patrol, as any handcuffed
  man already does (`_fnc_able` in `fn_fpCache.sqf`), and is watched from then on like an HVT captive: `free`,
  `restrained`, `extracted` (handcuffed and alive inside a Home Base turn-in cylinder) or `dead`, with `killedBy` and
  `extractedBy` credited the way `fn_objectiveCaptive.sqf` does.
- **Repeat:** with `repeat` on, only the first patrol from the module has the VIP. RWBM will leave the VIP settings out
  of the next import once he has been taken or killed (RW_2 does this itself for an HVT; for the VIP RWBM will).
- **Got away:** a VIP still `free` when the session ends got away; no separate state is needed.
- **Not in `prisoners`:** like the HVT and POW captives, he stays out of the `prisoners` fixed result, because his own
  state is reported below.

### 3. New fields in the Foot Patrol's result

| Field | Type | Meaning |
| --- | --- | --- |
| `vipState` | text | `""` with no VIP; else `free`, `restrained`, `extracted` or `dead` |
| `vipKilledBy` | text | Player group callsign, or `""` |
| `vipExtractedBy` | text | Player group callsign, or `""` |

Nothing else changes in the result. For background, how RWBM will judge the ambush itself from what RW_2 already
reports (the user's decision: an ambush is complete only when **every man of the party is killed**; a man taken alive
is not a loss, so the ambush is then not complete):

- `kia` goes up by one in each man's `Killed` handler (`fn_fpSpawn.sqf`, around line 107) and is never reset, so it
  counts every death among the module's patrols over the session.
- `groupSize` is set each time a patrol sets off or spawns (`fn_fpCache.sqf` around line 190, `fn_fpSpawn.sqf` around
  line 97), so it is the size of the latest patrol.

RWBM will judge the party killed when `kia` reaches `groupSize`, and will send `repeat` off for an ambush target, since
with `repeat` on `kia` runs across several patrols while `groupSize` is the last one's. That is why the VIP should not be
counted in either (question 2).

Please keep **no player names or Steam UIDs** in any of it; group callsigns, as the HVT reports now.

### Later, not now

The same VIP on a **Convoy** (a passenger), a **Boat Route** and a **Logistics Route** stage would give a courier on a
sampan or an officer in a truck. Foot Patrol first; RWBM will ask again once it is in use.

## Questions for the RW_2 side

1. **Armed or not?** The HVT has no weapon. A tax collector or cadre officer might carry a pistol. RWBM's suggestion:
   no weapon, as the HVT, so he is always worth taking alive.
2. **Do `groupSize` and `kia` include the VIP?** RWBM's suggestion: no, so `kia` against `groupSize` judges the
   escort, and `vipState` judges him. Otherwise taking him alive, the point of the mission, would always leave the
   escort one man short.
3. **Area Patrol too?** Not needed now; Foot Patrol is the one walking a trail between places.
4. **The escort all dead, the VIP free.** Is he still an "able" man, so the patrol is not finished and he walks the
   route on alone? RWBM's suggestion: he stays where he went to ground, so the team can come back for him.
5. **No Home Base in the mission.** The HVT objective is skipped then. RWBM's suggestion: the patrol still walks and
   the VIP is still made; he just cannot be extracted, only killed.

## What RWBM does with it

Once the registry lists `vipClass` on the Foot Patrol:

- A lead may be *"ambush the party and take the named man"*. The planner places the Foot Patrol with the VIP, and
  the app gives him a face from the campaign's cast (`faces.json`, `choosePerson`), as it does for an HVT. His name,
  role and file photo go into the order.
- The mission is judged by the game: the man by `vipState` (`extracted` is a capture, `dead` a kill), the ambush by
  `kia` against `groupSize`, and the documents by the `vipItems` turned in.
- Until then RWBM keeps the rule that a named man is always at a place and an ambush never has one in it.
