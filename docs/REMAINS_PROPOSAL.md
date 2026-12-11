# The fallen left in the field: remains, MIA, recovery

The user's idea and choices of 11 December 2026. The RW_2 side is asked for in `docs/RW2_REMAINS_REQUEST.md`; this
is RWBM's side. Nothing here changes RW_2.

## The user's choices

1. A body bag or a dead player's body left outside every Home Base's area stays where it lay, **throughout the
   campaign**, put back in every session on that map (so the next day of a mission after a RON too), until a team
   brings it home.
2. Brought home means carried into a Home Base's exclusion area.
3. RW_2 records no identity: only that there was a body, its unit class, loadout and face, so it can be put back dead
   and looking the same.
4. The players see the remains only **where the team said they were**, never where the game says.
5. Left in the field for more than two sessions, the enemy has found them and uses them for propaganda.
6. The man left behind is **MIA until his remains are recovered**, then KIA.
7. Recovery is a mission: a follow-on while the team is out overnight, and for MACV-SOG a Bright Light.
8. The game master AI decides whether the enemy knows where remains lie (an enemy belief), and may use them as bait.
9. Not yet: what the enemy learns from gear on a body.
10. The team is asked in its debrief whether it left anyone behind, and where.
11. Inside a Home Base nothing is kept; single missions keep nothing; at most 10 sent per map.

## How it is built

**Two records, kept apart.**

- **The game's rows** (`remains` in the campaign file's `setting` table, `src/shared/remains.ts`): what RW_2 reports
  under the fixed result `remains`, merged by ID per map like the sensors, never replaced as a list; a removed one
  stays removed. The rows still in the field on a mission's map are stamped onto the mission at issue
  (`Mission.remains`) and sent in the `remains` section once the registry knows it. These rows are the truth: they
  go to the game master's AI jobs as grids only (never the loadout), and **never to a player view, a board, the
  order, the staff or the enemy commander**. No world entity is made from them (unlike a sensor), since a BLUFOR
  entity at the true grid would show on the Operations Map.
- **The team's word** (`fallen` in the same setting): who the team said it left behind, on which map, which mission,
  and the grid it gave. Written at a RON or at close from After Action's casualties panel: a person marked KIA there
  may be ticked **Left in the field**, with the grid. The app then records him MIA (never KIA first, so The Wall
  counts his death once, when he is brought home), keeps the entry, and files a BLUFOR spot report "Remains left in
  the field" at the team's grid, which the Operations Map and the boards already show.

**Brought home.** After Action lists the fallen still out on the mission's map under **Brought home**, with a tick each.
When the export reports remains recovered and exactly as many are out as came home, they are ticked already;
otherwise the team ticks who. At close each one ticked goes MIA → KIA through the change service, and the entry is
marked recovered. The after action report says how many remains the team brought home.

**The debrief question** ("Did you leave anyone behind? Where?") is asked on After Action's casualties panel, which
is part of the debrief and is filled at a RON too: **Body left behind** with a grid beside anyone marked KIA or MIA.
It is not a question of the debrief form, so the boards' debrief does not ask it. The panel says how many bodies and
body bags the game reports left on this mission (counts only, **never the grid**).

**The recovery mission** (`recover-remains`, both profiles): offered as a tasking or lead, a follow-on or a
call-out only while the team's fallen are out on that map. It has no RW_2 instruction of its own, so it needs no task (`RuleHistory.recovery`) and
is complete when the export reports remains recovered on its days, or the team ticks someone brought home.

## Build steps (all four built, 11 December 2026)

1. **Carry the game's rows** — `remains.ts` (read, merge, rows for a map, registry gate), the mission stamp,
   `buildImport`, `acceptExport`. Tests.
2. **The team's word** — Left in the field and Brought home on After Action, MIA then KIA, the spot report, the
   debrief question, the after action count. Tests, The Wall counted once.
3. **The recovery mission** — the mission type, the follow-on during a RON (the staff told of the team's fallen from
   the team's word only), SEAL and SOG taskings, the MACV-SOG Bright Light call-out for remains, the planner given the
   true grids, completion. Tests.
4. **The enemy** — the game master's world turn given the remains (true grid, sessions in the field, counted from
   the mission days issued since, never stored); the rule that after two sessions the enemy has found them and uses
   them for propaganda, and may wait by them; the staff hear the propaganda. The enemy commander is never given
   them. Tests.
