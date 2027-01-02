# Proposal: one home page for the whole mission loop

Steps 1 and 2 of section 10 are built (1 January 2027); the menu (step 3) is next, and the server sign-in (step 4) waits for
the user's word. From the user's request and answers of 1 January 2027. The clickable mockup is
`docs/mockups/home-page.html` (open it in a browser). Revised the same day with the user's answers to the first draft.

**Marks**, as in the other proposals:
- **[code]** read in this app
- **[decided]** the user's decision
- **[proposed]** this proposal's suggestion, for the user to accept or change
- **[to check]** not known yet

## 1. The problem

The user still needs Claude to walk them through the app. In their words: they get stuck "remembering where to find what
page to do what task", it felt "random jumping around" instead of linear, and the bar at the top helped, "but even then
you'd have to scroll down to get to specifically what you needed to find".

What causes it [code]:
- **The guide describes a step but never does it.** The Dashboard and the Next bar link to another screen, where the button
  has to be found.
- **One day of a mission is spread over four screens**: Dashboard, S-3 Shop, the taskings screen and After Action. With
  everything set up it takes about 11 presses, plus packing and uploading by hand. Dev mode lists 24 screens.
- **Posting the order to Discord is not a step.** Its button is at the top of the S-3 Shop, and disappears without a word
  when the site or the channel is not set up.
- **A forgotten Accept costs the team its credit.** A mission is judged only on taskings the team has accepted.
- **Putting a mistake right is hidden.** Back to a Draft is in the Mission Builder, among the enemy's placements.

## 2. The decisions [decided]

1. One main page carries the routine: get the mission, publish the order, write `rw_import.txt` into the mission folder,
   bring the results back, repeat.
2. Posting to Discord is a tick box.
3. Sending the mission out counts as accepting the tasking.
4. Step 2 is called **Issue the Order**.
5. The missions run on a dedicated server. Today the app writes the file into the mission folder, and the user packs the PBO
   and uploads it by hand.
6. Other groups should be able to use the app later on.
7. **Report In names the callsign going out and who goes with it.** Nobody picks a group: the whole group rarely goes, and it
   is often a mix of people from several roster groups.
8. **The app packs the PBO and puts it in a folder the user chooses**, such as the Desktop. Uploading it to the server is an
   option beside that, as not everyone will want to give the app a server sign-in.
9. The PBO has the same name every time, and the server is stopped while it is replaced.
10. The old buttons leave the S-3 Shop and After Action once the home page has them.
11. The steps ahead can be opened. In the first mockup they were locked, and that looked like a fault.

## 3. The home page [proposed]

It replaces the Dashboard. Three things never change place:
- **The strip** across the top: the four steps, with the finished ones ticked. Any step can be opened: a finished
  one shows what was done, and one still to come says what will happen there. The main button then leads back.
- **The middle**: only what the current step needs.
- **The bar** along the bottom: one main button, always in the same corner and never scrolled away, with a line saying
  what it will do.

| Step | What the user sees | Main button |
|---|---|---|
| **1. Report In** | The callsign and who is going (section 4). SEAL Teams also pick a lead; a call-out is answered here | Report to the Ops Officer |
| **2. Issue the Order** | The order to read, and the Discord tick box | Issue the Order |
| **3. Launch** | What was done, then how the mission gets to the server (section 6) | Pack the Mission, then Save the Results |
| **4. Debrief** | Who went, anyone hurt, landings and air strikes, stay out or come home | Remain Overnight, or Close Cycle N |

- When a button's work is done, the page moves to the next step by itself. A day is five presses on one page, plus the
  answers.
- After **Remain Overnight** the page goes to step 2 for the next day. After **Close Cycle** it shows the after action
  report, then step 1.
- **Landings and air strikes** are not folded away: the enemy acts on the landings that night, and a strike decides
  the next day's task [code]. The rest of the debrief is optional and folded.
- A campaign that is not set up yet shows its setup steps here in the same way, one at a time.
- At 1280 by 720 nothing has to be scrolled for, except the order itself and lists the user opens.

## 4. Report In: the callsign and who goes

[decided] The user names the callsign and ticks the people. [proposed] How it works:

- **Callsign** is a box to type in, with the campaign's earlier callsigns beside it as buttons. An earlier one starts with the
  people who went last time.
- **Who is going** lists everyone on the roster, with their roster group only as a faint label. Each person is ticked
  **On the ground** or **In support** (pilots, boat crews), never both. Ticking someone the campaign does not have yet brings
  them in.
- A callsign and at least one person on the ground are needed.
- Once the order is written the callsign is fixed, because the order names it. Who went can be corrected until the mission
  closes.

Behind it, a callsign is the campaign's own team record, so orders, the journal, the board and the records keep working
[code]. Three things need care:

- **A callsign is not a roster group.** Today a team made in a campaign that uses the roster is added to the roster, and
  renaming it there renames the group [code]. A callsign typed here must do neither, and nobody's roster group changes. The
  roster is shared by every campaign.
- **Today only people are free, not the callsign.** The S-3 Shop makes the user choose a team first and ticks all of it;
  people from elsewhere are added as straphangers [code]. That picker is replaced.
- **Leads belong to a team** [code]. What a new callsign takes over from the last one is the question in section 11.

## 5. What Issue the Order does [proposed]

In this order, each with its own ✓ or ✗:

| Part | If it fails |
|---|---|
| Writes `rw_import.txt` into the mission folder and accepts the tasking, both or neither | Nothing else is done, and the page says what to fix |
| Updates the players' site | Try Again. Nothing is posted, as the link would open the old order |
| Posts a link to the order to Discord, if ticked | Try Again. The mission goes on meanwhile |

- The box starts ticked on day 1. On later days it starts ticked only when there is a new fragmentary order.
- A part that is not set up says so, with a link to set it up. Nothing disappears silently.
- Players see the site change within about ten minutes, so the page says that beside the tick [code].
- Without a mission folder the main button saves the file wherever the user chooses, as now.

## 6. Launch: the server

### 6.1 Three ways, chosen once [decided: the first two; proposed: the third]

| Choice | What the app does | Results come back by |
|---|---|---|
| **Pack it, and I upload it** (the default) | Packs the mission folder into `<mission folder name>.pbo` in the chosen folder, the Desktop until changed. **Show It in the Folder** opens it | Pasting `#rwexport`, or choosing a log file |
| **Pack it and upload it for me** | Packs it, uploads it over the old one and checks that the server lists it at the right size | **Get the Results**, which reads the server's log |
| **No packing** | Nothing: the user hosts on this PC from the mission folder | **Get the Results**, which reads this PC's Arma log |

- The first and third need no sign-in, so a new group can start without trusting the app with a server.
- Packing and uploading exist already, written for the end-to-end tests: the PBO packer (`src/main/pbo.ts`), SFTP and FTP,
  passwords encrypted by Windows, and reading the log back (`src/main/e2e/server.ts`). They have worked against the user's
  server [code].
- For uploads, **Your Server** in Settings holds the address, user, password, missions folder and log folder, with **Test the
  Connection**. The details saved for the tests can be copied over with one press.
- Results from any route go through the same checks. If a log has none, the page says so and offers the paste box.

### 6.2 Limits

- It writes one file, that mission's PBO. The first time it would replace one it did not make, it asks.
- On the server it never deletes anything, and never starts, stops or restarts the server or loads a mission.
- It connects only when a button is pressed. This is not the live-server agent idea the user shelved on 24 November 2026.
- The password is kept like the AI key: encrypted, in the main process, never in a campaign or a log. The server's identity
  is remembered at the first connection, and a change is a warning before anything is sent.

### 6.3 The server must be stopped

The user stops the server before replacing the PBO, and expects it to refuse a file in use. So the page says "stop the
server first" before an upload, by hand or by the app. If the server refuses, the page says why and offers Try Again. What
the server really answers is [to check].

## 7. When something goes wrong [proposed]

**Something Wrong?** sits beside the main button from step 3 on, and lists only what applies:
- Change the mission (back to a draft), until results are in
- Post the order to Discord again
- Bring the results in again
- Abandon this session, which asks first

Small lights at the top show the AI, mission folder, server, site and Discord. A red one is a button to where it is fixed.

## 8. The menu [built, 1 January 2027]

- **Home** and **Campaign Setup** stand alone. **Team Room** and **Game Master** are closed until opened. No screen is lost.
- **Where do I…?** is a search box over a plain list of tasks ("add a player", "change the mission folder"). Each answer
  opens the right place. This is the part that replaces asking Claude.
- **Each button has one home.** Get the mission, issue, results and close move to the home page and leave the S-3 Shop and
  After Action, so there is never a question of which to use. The S-3 Shop keeps the order to read; After Action leaves the
  menu.
- On other screens the Next bar becomes one line with **Go to Home**.

## 9. What must stay true

- **Nothing of the enemy on the home page**, in either mode. It is built from the player's own screens, and the tests that
  check those cover it too. In Player mode, answers that lead to the game master's screens are marked as locked.
- **RW_2 is not touched.**
- **The campaign engine does not change.** The page calls what the screens call today. Accepting the tasking moves into
  `issue`, and the server is new.
- **One rule in `CLAUDE.md` was widened** with the user's yes (1 January 2027): beside `rw_import.txt` and files saved from a
  dialog, the app may write the PBO into the chosen folder. Never inside `RW_2`, as before. The PBO on the user's server
  would be a further step.

## 10. Build steps

1. (Built.) **The home page**: strip, bar and four steps, using today's parts, with the callsign and who goes on Report In, and Pack
   the Mission.
2. (Built.) **Issue the Order** as one press, the tick box, Try Again, and Something Wrong?
3. (Built.) **The menu**: closed groups, Where do I…?, and one home for each button.
4. **The server sign-in**: Your Server, Load the Server, Get the Results. Trying it on the real server waits for the user's
   word.
5. **The real test**: someone who has never used the app runs one full cycle on the home page with no help. Whatever they
   trip on is fixed.
6. **For other groups**: a first-run wizard (AI key, maps, server, site, Discord), continuing
   `DISTRIBUTION_PROPOSAL.md` section 8.

Steps 1 to 3 fix what the user described. Step 4 is a convenience for those who want it.

**Done means**: a whole day runs without leaving the page; the main button is in view and in the same corner at every
step in a 1280 by 720 window; a new callsign leaves the roster as it was; the PBO the app packs is played in Arma once;
each part of Issue the Order can fail in a test and be tried again; `guideSteps`, the user guide and the screen rules
match.

## 11. The leads question [decided: yes, 1 January 2027]

**When a different callsign goes out next, does it take over what the last one left open?** Say RT Ohio finds a truck park,
and next week some of the same people go out as RT Delaware.

- **Yes** (chosen and built): open leads go to whoever reports in next, unless the callsign they belong to is still in the
  field. It is the same players, so nothing they earned is lost by changing a name.
- **No**: they wait for RT Ohio. Right for a group that runs separate teams side by side, each with its own story.
