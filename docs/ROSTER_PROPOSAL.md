# The roster: one list of players for every campaign, invites by Discord DM, and straphangers

Status: built. Written 2026-11-24, before the open boards: a player now has one code for every campaign, needed only to write (`OPEN_BOARDS_PROPOSAL.md`). Changes where teams and people are kept, not what a campaign does with them. Builds on `docs/PLAYER_ACCESS_PROPOSAL.md` (codes, boards) and `docs/PLAYER_ACCESS_SETUP_PROPOSAL.md` (invites, the wizard); its build order puts this first (decision 4 below).

## 1. The idea in one paragraph

A gaming group plays campaign after campaign with the same people. Today each campaign's teams and people are typed in again, and each player's code handed out by hand. Instead there is **one roster** (decision 2): the group's members, their teams and their Discord accounts, on the main menu beside the map library, kept on this PC. Every campaign and single mission uses it directly: there is no separate list of people inside a campaign to keep in step. A campaign keeps only what is its own: which teams and members take part, and how each person is doing in it (active, wounded, KIA, MIA). **Send invites** gives every player of a campaign a new code and sends it to them in a Discord direct message. And a player from outside a team can go out with it on a mission as a **straphanger**.

## 2. What must stay true

- **One roster.** A member's name and team are kept once, in the roster; changing them anywhere (the Roster screen, Task Organization, the party picker) changes them everywhere, in every campaign.
- **Status is the campaign's own.** A player killed, wounded or missing in one campaign is not so in another. So is who went on which mission.
- **A campaign file still works on its own.** It carries a copy of the names and teams it uses, kept up to date by the app, so a campaign handed to someone else (Save a copy) still opens, plays and shows its people on a PC without this roster. There, the copy is read as it is, and **Add these people to my roster** brings them in.
- **Discord usernames and ids never go into a campaign**, so they can never reach an AI job, a board, a log or a campaign file handed over. They stay in the roster, on this PC.
- **Every write to a campaign's world still goes through the change service** (`applyChange`), so its Duty Log records each change, including those that came from the roster.
- **Codes are per campaign and never stored**, as now (decision 1). An invite is the only place a code is shown, and it is sent once.
- Nothing of the enemy reaches an invite, a DM or the roster.

## 3. The roster

### 3.1 What it holds

| Record | Fields | Notes |
|---|---|---|
| **Member** | name, Discord username and user id (both optional), team, notes, in the group / left the group | No rank (decision 3) |
| **Team** | name, notes, active | One set of teams for every campaign |

Kept in one file beside the map library (`roster.sqlite` in the app's data folder, `src/main/storage/rosterStore.ts`), not in any campaign file.

### 3.2 What a campaign keeps

A campaign's world keeps its team and person records, because everything already reads them (the order, the party, casualties, the boards, the codes, the AI's views of the players' side) and every change to them is in its Duty Log. What changes is where their names and teams come from:

- Each person record carries the member it is (`member`, a new field on `person` in `world.ts`), each team record the roster team it is (`rosterTeam`).
- **Name and team are the roster's.** They are not edited in the campaign's own record: Task Organization edits the roster, and the app then brings every linked campaign record into line through the change service (actor `app`, "Moved to Bravo (from the roster)"), at once for the campaign that is open and for the others when they are next opened.
- **Status and rank are the campaign's.** They are edited in the campaign as now. (Rank is not in the roster, decision 3; a campaign may still fill in its own.)
- The link fields are left out of every AI view, as the `wreck` fields are for other kinds.

### 3.3 Where it is

- **Main menu → Roster**: members and teams; add, edit, move between teams, mark someone as having left the group. Each member's line shows the campaigns they are in and their status in each.
- **Discord** on the same screen (section 5): who is linked to a Discord account, and **Match with Discord**.
- **Task Organization** in a campaign shows the campaign's teams and people as now, and editing a name or team there edits the roster (it says so).

### 3.4 Taking part in a campaign

- The Campaign Creation Wizard's team step and the Single Mission wizard's team step become **Who is playing**: the roster's teams and members, ticked; untick who is not in this one. The app makes the campaign's linked team and person records.
- Later, **Add from the roster** on Task Organization brings in someone who joins mid-campaign; someone who leaves is marked as such in the campaign (a status, as now), and stays in the roster.
- **An existing campaign** (Operation Cherry) gets **Link to the roster** on Task Organization: the app matches its people and teams to the roster by name, asks about any it cannot match, and adds the rest to the roster.

### 3.5 What changes for the AI and the boards

Nothing. The world has the same team and person records, with names and teams kept in line with the roster. The boards, the order, casualties and the after action report read them as now.

## 4. Straphangers

A straphanger is an outsider who goes out with a team on a mission: a player from another team, or from the roster but not in this campaign.

- The patrol picker (S-3 Shop's **Who is going out**, and After Action's correction of it) lists the team's own people first, then **From other teams**, then **From the roster, not in this campaign**.
- Choosing someone from another team only adds them to the party: `setParty` already accepts anyone in the campaign who can still play. They stay in their own team.
- Choosing a roster member who is not in this campaign brings them into it first (as in 3.4, in their own team if the campaign has it, otherwise in no team), then adds them to the party.
- Everything that reads the party already treats them right: the order names them, casualties list them, the Duty Log and the after action report name them, the debrief counts them among who went.
- The party picker marks them as straphangers ("PO3 Jones, Bravo"), and so do the after action report and the Duty Log.

A player's code opens their own team's board, so a straphanger's board does not show the mission they joined; they hear it from the team (decided).

## 5. Invites by Discord direct message

### 5.1 Is it possible?

Yes. A Discord bot may send a direct message through Discord's API, with no bot running all the time, when:

1. **The bot is a member of a server the player is in.** The app's Discord application (made for the slash commands) joins the server as a bot through an install link with the `bot` scope as well as `applications.commands`. It needs no permissions in any channel.
2. **The app knows the player's Discord user id**, not just their username. Usernames cannot be looked up across Discord, but a bot can list its server's members once **Server Members Intent** is switched on in the Developer Portal (one switch, allowed without review for a bot in under 100 servers).
3. **The player accepts direct messages from server members.** That is Discord's default; anyone who switched it off is reported as "could not DM", and their invite is copied by hand instead.
4. **To verify before building:** Discord has required a bot to connect once to its live gateway before it may send messages. If that still holds, the app connects for a few seconds, once, when DMs are first set up.

The bot token is the one the app already keeps (`discord/bot.bin`), app-wide.

### 5.2 Matching members to Discord

On the Roster screen, **Match with Discord** lists the server's members beside the roster's. The app pairs those whose name matches and the Game Master picks the rest from a list. Each match stores the Discord user id and the username in the roster, nowhere else.

### 5.3 Send invites

In a campaign (Player Access, and the setup wizard's Player codes step), **Send invites**:

1. issues a new code to every player in an active team who has none (or, with **Send new invites to everyone**, to all of them: their old codes stop at the next Publish);
2. sends each player linked to Discord a direct message:

   > **Operation Cherry: your team board**
   > You are in JSAR. Open https://mantiamd.github.io/team-boards/ and sign in with your code: `5DXS-V9CW-A2BW`
   > Tick Remember me on your phone. Keep the code to yourself; the Game Master can give you a new one at any time.

3. publishes, so the new codes work (within the usual ten minutes);
4. shows who got a DM, who could not be sent one (with the reason), and the invite text for those, to copy by hand.

The codes are not kept. A failed DM shows that player's code on screen once, to hand over another way; closing it without doing so means sending that player a new invite.

## 6. What changes where

- `src/main/storage/rosterStore.ts` (new), `src/shared/roster.ts` (new): members and teams as data, the checks, and linking by name (`linkByName`).
- `src/main/roster.ts` (new): the Roster service and its IPC; bringing linked campaign records into line through `WorldStore` with actor `app` (at once for the open campaign, on opening for the others).
- `src/shared/world.ts`: `member` on `person` and `rosterTeam` on `team`, left out of every AI view; Task Organization's name and team fields write to the roster for linked records.
- `src/renderer/screens/Roster.tsx` (new) on the main menu; **Who is playing** in `CampaignWizard` (campaign and single mission); **Add from the roster** and **Link to the roster** on Task Organization.
- `PartyPicker` in `screens/Play.tsx`: straphangers.
- `src/main/discord.ts`: list a server's members, open a DM and send it; the install link gains the `bot` scope.
- `src/main/playerAccess.ts`: `sendInvites`.

## 7. Build order

1. **The roster**: the store, the Roster screen on the main menu, **Who is playing** in both wizards, **Link to the roster** and **Add from the roster** for a campaign, names and teams kept in line. (Built. In a campaign it is on Campaign Setup's team step and Task Organization rather than the Campaign Creation Wizard, which has no team step; the Single Mission wizard picks who goes from the roster. Straphangers from the roster, step 2, came with it.)
2. **Straphangers** (section 4): the party picker. Small, and useful on its own. (Built with step 1: from another team already worked; from the roster is new.)
3. **Discord**: verify 5.1 (point 4), the bot joining, **Match with Discord**, **Send invites**. (Built: the bot token is the app's, set on the Roster screen or by the slash commands; the install link adds the bot as well as the commands; `serverMembers` lists a server's people, `suggestDiscordMatches` pairs a name with the one account going by it, and the Game Master picks the rest; `sendInvites` on Player Access makes a new code per player, DMs it with the board link as Team Boards, lists the rest once with their invite to hand over, and publishes. Discord's one gateway connection before a bot's first message is made on the first send (`identifyOnce`) and remembered in `discord/gateway-identified`. Not yet tried against the real Discord.)
4. Then the setup wizard of `PLAYER_ACCESS_SETUP_PROPOSAL.md`, its Player codes step becoming **Send invites**.

## 8. Questions

All answered; see section 9.

## 9. Decisions so far

- **Codes:** a new code per campaign, sent by Discord DM; the app still never stores a code. (2026-11-24)
- **One roster:** one overall roster of members and teams for every campaign, not a separate list in and out of campaigns; a campaign keeps only who takes part and each person's status in it. (2026-11-24)
- **No ranks** in the roster. (2026-11-24)
- **Order:** the roster first, then the setup wizard and invites, so invites are built once, for the roster. (2026-11-24)
- **Straphangers:** when choosing who goes out (patrol, mission, After Action), players from outside the team can be chosen; nothing else about the mission changes. (2026-11-24)
- **A straphanger's board** stays their own team's; they do not see the mission they joined on the web. (2026-11-24)
- **"Straphanger"** is an outsider who goes out with a team on a mission: a player from another team, or from the roster but not in the campaign. (2026-11-24)
- **Team patches:** each roster team may have a patch (decided over a group logo), uploaded on the Roster screen and shrunk in the window to a PNG of at most 256 pixels (`makePatch` in `TeamPatch.tsx`; `isPatch`, `PATCH_LIMIT` in `roster.ts`; kept in `roster.sqlite`, never in a campaign file). It shows beside the team's name in the app (the Working as bar, the patrol picker, Player Access), on the team's own board only (inside the encryption: nothing before sign-in), and as the avatar of the team's Discord webhook, set by `PlayerAccessService.syncAvatars` when the patch or webhook changes (it never clears a picture the app did not set). (2026-11-24)
