# Proposal: air support, the pilots' part of a mission

Not built. From the user's direction of 22 December 2026: real pilots fly in most sessions, they put the ground team
in and then come when it is in contact, and today nothing in the app is theirs to do. This proposal says what the
order would give them, what they would be judged on, and what their kills do to the enemy.

**Marks**, as in the other proposals:
- **[code]** read in this app's code or data
- **[decided]** the user's decision
- **[proposed]** this proposal's suggestion, for the user to accept or change

## 1. What air has today [code]

- **Who they are.** Pilots and boat crews are people of a team whose `kind` is `support`. On the S-3 Shop they are
  ticked "In support" (`PartyPicker`), kept as `Mission.support`, never in the party.
- **The order** names them (`friendly.inSupport` in `writeOpordRequest`), and `prompts.json` tells the writer to
  invent no aircraft, boats or call signs beyond their roles. So it says almost nothing about what they are to do.
- **Landings.** The debrief asks for each insertion, extraction and feint landing: how, grid, time
  (`insertionPoints`, `extractionPoints`, `feintPoints`). The app judges which enemy positions saw each one by the
  rule `aircraft-noticed` (500 m at night, 800 m by day). An aircraft in flight alarms the enemy only within 150 m and
  below 200 m (`aircraft-in-flight-routine`, 21 December 2026).
- **The pilots' debrief.** `supportSeen` (what they saw, as SALUTE rows; filed as spot reports "Seen by support") and
  `supportReport` (free text: sorties, fire taken, aircraft damaged or lost). MACV-SOG also asks `air` (was the FAC or
  relay there when needed).
- **Air kills.** RW_2's `air` result credits men, vehicles and objects to player aircraft (`airKillsFrom`). The after
  action report gives counts and kinds only, what aircraft destroyed becomes an `airStrike` wreck site, and the
  evaluation reads the result whole.
- **Strikes the team calls in** (MACV-SOG, built by the Campaign Creation session, 27 December 2026, not yet
  committed when this was written): the debrief question `airStrikes` gives each target passed to air, and the team
  is sent back to assess it.
- **Threats.** Static Defense guns, and Mobile AA, which the AI may place since 21 December 2026.
- **The boards.** A mark sent from the site carries its element: Ground, Air or Boat.
- **No air task anywhere.** Nothing a pilot does is ever judged done or not done, and the service record counts only
  "missions in support".

## 2. Decided [decided 22 December 2026]

1. **Real pilots fly in most sessions**, usually three or four.
2. **Their work is a combination:** they insert the ground team, then respond to assist it when it comes into contact.
   No air-only sessions.
3. **The pilots' own debrief counts** as the proof of an air task, as the team's debrief does for a prisoner snatch
   or a road watch.
4. **Air kills wear the enemy down**, or bring more of him, as the campaign's lore and the game master's ideas suit.

## 3. The air part of the order [proposed]

When the mission has people in support, the order gets an air part of its own, written for the pilots:

- **Insertion:** the landing zone, an alternate, and any feint landings, with a time.
- **Routes in and out** that keep clear of the AA the players know of: intel reports and spot reports about guns,
  never the enemy's true placements.
- **On call:** where to hold while the team is on the ground, how the team calls them in (radio, call signs as their
  roles give them), and what they bring (a gunship's fire, a medevac, a hot extraction).
- **Extraction:** the planned pickup and its alternate.
- **Altitude:** above 200 m outside the landing zones, since a low pass alarms the enemy (the rule above).

How it is built [proposed]:
- The form is data, in each profile's `order` in `guidance/<profile>.json`: a new paragraph, "Aviation" for MACV-SOG
  and "Air support" for the SEAL Teams, used only when the request has `inSupport`. The words in `prompts.json` that
  forbid inventing aircraft stay; the paragraph uses the roles given and the places below.
- **Suggested landing zones come from the map and the players' own picture only.** The app picks two or three from
  the Map Index's flat sites within the area of operations, each at least 800 m from every grid the players hold a
  report of enemy at, and hands them to the order writer as squares. Nothing of the enemy's real layout is used, so a
  suggested zone may still be watched: that is the game. The team and the pilots may choose others.
- **A holding area:** a square outside the area of operations, on the side away from the reported AA.
- On a mission of several days, the FRAGO repeats the on-call and extraction lines when they change.

## 4. The pilots' tasks [proposed]

Every mission with people in support carries three air tasks:

| Task | Done when the pilots' debrief says |
|---|---|
| Put the team in | the insertion was flown (as planned, or at the alternate) |
| On call | they were called and came; "Not called" when the team never needed them |
| Take the team out | the extraction was flown (cold or hot) |

- **New debrief questions** for the pilots, in `guidance/debrief.json` beside `supportReport`, short choices and
  counts instead of free text: how the insertion went, whether they were called and how long they took to arrive,
  how the extraction went, aircraft damaged and lost. `supportReport` stays for the rest.
- **On a RON**, the RON card asks only about being on call that day; the insertion is asked on the first day's card
  and the extraction at the close.
- **They never decide the ground team's lead.** A mission's lead or tasking is judged as now; the air tasks are judged
  beside it.
- **The after action report gets an Air line** (app and board): the three tasks and their outcome, how many times
  they were called, aircraft damaged and lost. Counts and words only, as the air kills already are.
- **The service record** of each person in support counts the missions they flew, as it does now; nothing per sortie.

## 5. Air recon, now and then [proposed]

- The staff may add one air side task to a lead or tasking: "on the way out, look over square 1408 and report what
  you see". It suits low-graded intel that needs firming up.
- It reaches the players as its square, in the order's air part and on the board.
- **Done when the pilots' `supportSeen` has a row in that square.** Those rows already become spot reports, so the
  staff see them and may raise or lower the lead's grade.
- **It is a real trade-off:** to see anything the aircraft must go low, and low and close alarms the enemy (the rule
  of 21 December 2026).
- The staff choose when to give one; about one mission in three, as a tendency.

## 6. Aircraft damaged and lost [proposed]

- The counts from the new questions go to the game master's evaluation and the digest, and to the enemy as what his
  side saw: a helicopter that went down near his guns is a belief of his, and his gunners' confidence.
- No pool of aircraft: a lost aircraft is story, not a missing slot in the next session.

## 7. Air kills and the enemy [proposed: rules only]

- **Game master rule:** men and sites the air result credits to player aircraft are real losses. A force is worn
  down; a site destroyed is already a wreck site. Answer heavy air losses as the lore and your ideas suit: more AA
  (Static Defense, Mobile AA) in the next missions there, moving by night, keeping off open ground, or digging in.
- **Enemy commander rule:** when your guns or men are lost to aircraft (your own side's belief says so), you may ask
  for more anti-aircraft guns, move by night, or keep to cover, as you judge.
- The commander hears it only through his own side's beliefs, as now; never the players' debrief.

## 8. What the players see [proposed]

- The order's air part, the air tasks and the air recon square, as squares.
- The after action report's Air line.
- Nothing of the enemy: the suggested zones come from the map and the players' reports, the routes avoid only the AA
  they were told of.

## 9. Not part of this [proposed]

- Air-only sessions (decided against).
- Aircraft classnames or loadouts in the import: RW_2 is not asked for anything.
- Artillery and boat crews: the SEAL boat crews are support too. Section 13 asks whether they get the same three tasks.

## 10. What is reused [code]

- `Mission.support`, `supportOf`, `PartyPicker`: who flies.
- The debrief questions as data, `cleanAnswers`, the RON card (`RonReport`).
- `supportSeen` → spot reports "Seen by support".
- The Map Index's flat sites (`flatSitesNear`) and `operatingArea` for the suggested zones.
- `squares.ts` for every grid the players get.
- `afterActionReport` and the board's after action report for the Air line.

## 11. Tests [proposed]

- The order's air part appears only with people in support, and its request holds no enemy entity, belief or
  placement (the existing order test extended).
- Every suggested landing zone is a flat site, inside the area of operations and at least 800 m from every enemy grid
  the players hold; none comes from the enemy's placements.
- The three air tasks are judged from the pilots' answers only; "Not called" is neither done nor failed.
- An air recon task is done by a `supportSeen` row in its square and by nothing else.
- The air line in the after action report holds counts and words only.
- The rules on air kills reach the game master and the enemy commander, each only his own.

## 12. Build order [proposed]

1. **The rules on air kills** (section 7): rules only, no code.
2. **The air part of the order** (section 3): the form, the suggested zones, the holding area.
3. **The pilots' tasks** (section 4): the debrief questions, the judging, the Air line.
4. **Air recon** (section 5): the staff's side task and its judge.
5. **Aircraft damaged and lost** (section 6).

## 13. Questions for the user

1. **Suggested landing zones:** should the app suggest them (section 3), or should the order leave the zones to the
   team leader and the pilots?
2. **On call, never called:** "Not called", neither done nor failed (proposed), or counted as done?
3. **Air recon:** about one mission in three, at the staff's choice (proposed), or more or less often?
4. **SEAL boat crews:** the same three tasks for them (insert by boat, on call, extract), or air only for now?
5. **Aircraft lost:** story only, no pool of aircraft (proposed)?
