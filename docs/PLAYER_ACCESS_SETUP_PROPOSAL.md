# Player Access made simple: a setup wizard, a Connections card, fewer steps

Status: built. Written 2026-11-24, before the open boards: Player Access is now set up once for the app, not per campaign (`OPEN_BOARDS_PROPOSAL.md`). Builds on `docs/PLAYER_ACCESS_PROPOSAL.md` (steps 1 to 8, built and tested for real on 2026-11-24). Nothing here changes what players get; it changes how the Game Master sets it up and keeps it running.

## 1. The problem

Player Access works, but setting it up meant a long walk through with help at every step:

- **Player Access is one long screen of six panels** (Codes, Publish to the web, Inbox, Discord, While the app is closed, Try a code), each with its own instructions, tokens and buttons. Nothing says which to do first, which are optional, or when you are finished.
- **Whether it is working is spread out:** the Dashboard's Team boards panel, "Last brought in" under the inbox, "Receipts …" under Discord, Task Scheduler for the hourly run. A webhook someone deleted in Discord shows only as a failed post, under a panel the Game Master no longer opens.
- **Some steps are manual that need not be:** making the GitHub repository on GitHub's site, handing each player their code by hand, setting everything up again for a new campaign.

A Game Master who has never seen this needs to be able to set it up alone, and after that to see at a glance that all is well and press nothing.

## 2. What must stay true

Everything in `PLAYER_ACCESS_PROPOSAL.md` section 2 still holds. In particular:

- Tokens stay in `KeyStore` on this PC, never in a campaign file, never shown back.
- A code is shown once, when it is issued, and never stored. Nothing here may keep a code to show it later.
- Nothing of the enemy reaches a player, a card, a check or a log.
- Checks that touch the outside world must not post anything players see (no test message in a team channel unless the Game Master presses Test).

## 3. Idea 1: the setup wizard

### 3.1 Levels first

The wizard opens by asking how much the group wants. Each level is the one before plus more:

| Level | What players get | Accounts needed | About |
|---|---|---|---|
| **Basic** | Their team's board on the web, from a code | GitHub | 10 min |
| **Standard** | + spot reports, map notes and lines, debriefs from the board | + Cloudflare (free) | +10 min |
| **Full** | + Discord headlines, receipts and `/board` `/status` `/spotrep` | + a Discord server you manage | +15 min |

The **hourly run while the app is closed** is a separate switch at the end, at any level. The level can be raised or lowered later; lowering it never deletes anything, it only stops using it.

### 3.2 The steps

Player Access becomes a column of numbered steps. Each shows a status (**done ✓**, **next**, **later**, **optional**, **needs attention ✗**), and only one is open at a time. Finished steps fold to one line with a **Change** link.

| # | Step | Done when | Level |
|---|---|---|---|
| 1 | **Team boards site**: GitHub token, then the site (Idea 3.1 makes the repository for you) | Check passes and the first Publish reached GitHub | Basic |
| 2 | **Player codes**: everyone in an active team has a code, handed out as an invite (Idea 3.3) | Every active person in an active team has a code | Basic |
| 3 | **See it work**: open the board on your phone from your own invite | The page has signed in once with a code issued here (the board reports its first open, see 3.4) | Basic |
| 4 | **Inbox**: Cloudflare token, Set up the inbox, Publish | The inbox answers and the boards carry its address | Standard |
| 5 | **Try a report**: send a spot report from your phone | A report from a code of this campaign has been taken in | Standard |
| 6 | **Discord channels**: a webhook per team, each tested | Every active team has a webhook that Discord still knows | Full |
| 7 | **Slash commands**: application id, public key, bot token, install link, endpoint | Discord has the endpoint saved and the commands are on the server | Full |
| 8 | **While the app is closed** (optional) | The task exists | any |

- Each step holds its own instructions, written for someone who has never used GitHub, Cloudflare or Discord's Developer Portal: numbered, with the exact button names, and a **?** that explains why the step exists.
- A step is only marked done by checking the result, never by the click: step 4 is done when the inbox answers `{"ok":true}`, step 7 when Discord reports the endpoint saved (Idea 2's check).
- Steps 3 and 5 are short, guided "see it work" moments. They replace the test guide for a new Game Master.
- The existing panels become the contents of the steps; nothing is lost. **Publish**, **Check inbox**, **Try a code**, the headline switches and the receipts switch move under **Advanced** at the foot of the screen, as automation does those jobs.

### 3.3 Where it lives

- Player Access (Game Master) shows the wizard until the chosen level is done, then the Connections card (Idea 2) at the top, the steps folded beneath it, and Advanced at the foot.
- The Dashboard's Team boards panel becomes the Connections card (Idea 2).
- The guide (`guide.ts`) points at the next wizard step while one is waiting, as an `aside` step that never holds the player loop up.

### 3.4 What has to be built for it

- `src/shared/playerSetup.ts`: the steps as data (id, level, title, what "done" means) and `setupSteps(state)`, which works out each step's status from what the app already keeps (settings, `BoardsStatus`, `CloudflareStatus`, `DiscordView`, `ScheduleStatus`, `lastBrought`) plus the checks of Idea 2. Like `guideSteps`, it stores nothing.
- `players:level` in the campaign's settings.
- For step 3, "the board was opened": the page tells the inbox once per sign-in that a code opened a board (a signed `opened` message, no content), so the app can see it. Without an inbox (Basic), the step asks the Game Master to confirm instead.
- `screens/PlayerSetup.tsx` with one component per step, reusing today's panels.

## 4. Idea 2: the Connections card

### 4.1 What it shows

One card, on the Dashboard and at the top of Player Access, with a line per part in use:

> **Team boards**: up to date · published 12 min ago ✓
> **Player codes**: 4 of 4 players ✓
> **Inbox**: last brought in 18:46 (Miller, 1 report) ✓
> **Discord**: Alpha ✓ · Bravo ✗ webhook deleted · *Fix*
> **Slash commands**: on JSAR's server ✓
> **Hourly run**: last ran 19:00, completed ✓
> **GitHub token**: expires in 23 days · *Renew*

- Each line is green, amber (works, but act soon: a token close to expiry, a player with no code, a Publish waiting) or red (broken).
- **Fix** opens the wizard at the right step with the problem explained. **Renew** walks through making a new token.
- Lines for parts not in use are left out; the card of a Basic campaign has three lines.
- Nothing in it is the enemy's, so it shows in both modes; the **Fix** buttons work in Dev mode only, as now.

### 4.2 The checks

The card is filled from two kinds of check. Neither posts anything players see.

**What the app already knows** (free, every time the card is drawn): the board status and last Publish, codes against the roster, the last collection, the last announce and receipt results, the scheduled task.

**What only the outside world can say** (`checkConnections`, run when the campaign opens, every hour while the app is open, after any setup step, and on **Check everything**):

| Part | Check | Reads only |
|---|---|---|
| GitHub | the token can write to the repository; the branch is this campaign's; the token's expiry date (GitHub sends it with every answer) | yes |
| Cloudflare token | `GET /user/tokens/verify`: valid, and when it expires | yes |
| Inbox | `GET /` on the Worker answers; `/config` holds this campaign's settings | yes |
| Each webhook | `GET` of the webhook (as `webhookPlace` does): Discord still knows it, and its channel | yes |
| Slash commands | with the bot token, `GET /applications/@me` (is the endpoint saved, and is it this inbox?) and the server's commands | yes |
| Hourly run | the task exists, its last run time and result (`schtasks /Query /V`) | yes |

Results are kept in `players:connections` with the time of each check, so the card shows "checked 20 min ago" and a failure stays visible until it is fixed.

### 4.3 Warnings, not chores

A red or amber line also:
- shows as a small badge on Player Access in the sidebar;
- adds an `aside` step to the guide ("Bravo's Discord webhook stopped working: Fix");
- is never more than one line: the card says what is wrong and what one button does about it.

## 5. Idea 3: fewer manual steps

### 5.1 The app makes the GitHub repository

Today the Game Master makes a public repository on GitHub's site, with a README so it is not empty, then makes a token for it. Two options:

**A. The app makes it** (fewest steps). The token is made once with **Administration: read and write** and **Contents: read and write** on **All repositories**, because a fine-grained token cannot name a repository that does not exist yet. The wizard asks for a name, and the app calls `POST /user/repos` (public, with a README) and publishes. Pages switches itself on when `gh-pages` appears, as it did on the first real Publish.
- *Cost:* the token can change any of the Game Master's repositories, not just the boards'. It stays on this PC, encrypted, and the app only ever calls the boards' repository, but a leaked token would reach further.

**B. One click on GitHub** (narrow token, as now). The wizard opens GitHub's new repository page with the name filled in (`github.com/new?name=team-boards&visibility=public`; to be confirmed that GitHub still takes these), and says "tick Add a README, press Create". Then the token, limited to that one repository, as now.

*Decided:* **B** only. The token stays limited to the boards' repository, so a leaked token can reach nothing else on the account (which holds RW_2 and this app). A second campaign's site is a second repository made the same way, and its token (or the first token, edited to include it) is pasted in its own wizard.

### 5.2 Setup carries over to a new campaign

Tokens (GitHub, Cloudflare, Discord bot) are already the app's, not a campaign's. What belongs to a campaign is its repository, its inbox, its webhooks, its Discord application and its codes. Two limits make "share it between campaigns" harder than it looks:

- A repository's `gh-pages` holds **one** campaign's site (the `rwbm-site.json` marker), so two campaigns cannot publish to the same repository.
- A Discord application has **one** interactions endpoint, so its slash commands answer from one campaign's inbox.

So the offer is **move**, not share: when a new campaign is started and another campaign on this PC already has Player Access, the wizard's first screen offers

> **Use Operation Cherry's setup** (moves its site, inbox, Discord channels and slash commands to this campaign; Operation Cherry stops publishing)
> **Start fresh** (a new repository, inbox and Discord application)

Moving copies `players:repo`, `players:inbox`, `players:discord` (webhooks, their channels, the application), and takes over the repository's marker at the next Publish (with the same yes the app asks today). The old campaign is marked **handed over**: automatic Publish and collection off, its Player Access screen saying where it went. The inbox's `/config` is rewritten for the new campaign at once. Anything still waiting in the inbox from the old campaign's codes is dropped as unsigned by the new one (its codes differ), so the move first collects the old campaign's inbox.

**Codes do not move**: each campaign has its own salt, and its own people. The new campaign issues new codes, which Idea 3.3 makes quick.

This is the "start fresh with the real group" case from earlier: the test campaign hands its setup to the real one, and the real one only needs codes.

### 5.3 Codes handed out for you

- **Issue codes for everyone**: one button issues a code to every active person in an active team who has none (and, on a second button, a new code to everyone, for a fresh start).
- Each code issued becomes an **invite** shown once, right then:

  > **Operation Cherry: JSAR's board**
  > For PO2 Miller
  > Open: https://mantiamd.github.io/team-boards/
  > Code: 5DXS-V9CW-A2BW
  > Sign in, tick Remember me, and keep the code to yourself.

  with **Copy as text** (to paste in a direct message) and **Print all** (one card per person, to hand out at the table).
- Anyone holding the card holds the code, as with the code on paper; the card says so. No QR code (decided): the link and the code are typed, as now.
- The invites are never stored. Closing them without copying means issuing that code again, as now.

### 5.4 The rest goes under Advanced

With automatic Publish, collection every five minutes and the hourly run, the Game Master does not need **Publish**, **Check inbox** or **Try a code** day to day. They move to **Advanced**, with the headline switches, the receipts switch, revoking a single code, and Set up the inbox again. **Publish boards** stays on the Connections card for "now, please".

## 6. What changes where

- `src/shared/playerSetup.ts` (new): the steps and levels as data, `setupSteps`, and the Connections card's lines (`connectionLines`), pure and tested.
- `src/main/playerAccess.ts`: `checkConnections`, `issueAll`, `handOver` / `takeOver`, `players:level`, `players:connections`, `players:handedOver`; the GitHub new-repository link for step 1; token checks in `src/main/cloudflare.ts` and `src/main/discord.ts`.
- `worker/index.js`: an `opened` message kind (no content) for step 3.
- `src/web/main.tsx`: send `opened` once per sign-in.
- `src/renderer/screens/PlayerAccess.tsx`: the wizard, the Connections card, Advanced; today's panels become the steps' contents.
- `src/renderer/Guide.tsx` and `src/shared/guide.ts`: the Dashboard's Team boards panel becomes the Connections card; the guide gains the wizard's next step and red lines as `aside` steps.
- `docs/archive/PLAYER_ACCESS_TEST_GUIDE.md`: shortened to the wizard's own "see it work" steps plus the checks a developer still wants.

## 7. Build order

1. **Connections card and `checkConnections`** (Idea 2). The most use for the least change, and the wizard's "done" depends on its checks. (Built: `src/shared/connections.ts` (`connectionLines`), `PlayerAccessService.connections` / `checkConnections` (`players:connections`, every hour from the once-a-minute tick and on the scheduled run, and when the card finds the last check over an hour old), `src/renderer/Connections.tsx` on the Dashboard in place of the Team boards panel and at the top of Player Access, a guide step when a line is red, and ⚠ / • beside Player Access in the sidebar. The inbox now keeps arrival order for reports stored in the same millisecond.)
2. **Invites and Issue codes for everyone** (Idea 3.3).
3. **The wizard** (Idea 1), with levels, built from today's panels; Advanced. (Built: `src/shared/playerSetup.ts` holds the levels and steps as data and `setupSteps` works out each step's state from what the app keeps; `PlayerAccessService.setup` / `setSetupLevel` / `confirmSeen` (`players:level`, `players:seenAt`). Step 2 is Send invites (the roster's Discord invites). Step 3 ticks itself when the page sends a signed `opened` once per sign-in, which the inbox stores without a receipt and leaves out of `/status`, or by **I saw my board** where there is no inbox. Every panel stays under **Advanced: every setting**. The guide does not point at the wizard: a guide step never names a Game Master screen; the Dashboard's Connections card does that job.)
4. **Repository from the wizard** (Idea 3.1, option B).
5. **Moving setup to a new campaign** (Idea 3.2). (Built: `PlayerAccessService.setupSources` / `takeOver`, offered as **Use *name*'s setup** above the level choice of a campaign with no site. It collects the old inbox first, moves `players:repo`, `players:siteId` (so Publish writes over the site without asking), `players:inbox`, `players:discord` (each team's webhook to the team here with the same roster link, else the same name; any left over are listed), the level and automatic Publish; the old campaign is marked `players:handedOver`, loses its site, inbox and Discord, and refuses to publish until given a site of its own. For two campaigns at once, the site step suggests a repository named after the campaign, and the slash commands step says one Discord application serves one campaign at a time.)

Each step is useful on its own and can be committed and tried before the next.

## 8. Questions (all answered, see section 9)

1. **GitHub repository:** option B by default with A as a choice (recommended), only B, or only A?
2. **Moving setup:** is "move from another campaign" enough, or should two campaigns be able to run Player Access at the same time (two repositories, two inboxes, two Discord applications)? The app already allows that by setting each up separately; the question is whether the wizard should make it easy.
3. **Invites:** is the QR code wanted, or is text to copy and a printable card enough?
4. **Levels:** are Basic, Standard and Full the right cut, and the right names?
5. **The Connections card in Player mode:** show it to whoever is at the PC in Player mode (it holds nothing of the enemy), or Dev mode only?
6. **Step 3, "see it work":** is a signed `opened` message from the page acceptable (the inbox learns when a code signed in, nothing more), or should the Game Master just tick it?

## 9. Decisions so far

- **Two campaigns at once:** the wizard must make it easy to run Player Access for two campaigns side by side, each with its own site, inbox and Discord setup, reusing the app's tokens; moving setup from one campaign to another (5.2) stays as the way to retire one. (2026-11-24)
- **Levels:** Basic, Standard and Full, as in 3.1. (2026-11-24)
- **The Connections card shows in Player mode too**; its Fix buttons work in Dev mode only. (2026-11-24)
- **"See it work":** the page tells the inbox when a code signs in (a signed `opened` message, no content), so step 3 ticks itself. (2026-11-24)
- **GitHub repository:** option B only: the Game Master makes it on GitHub from a prefilled link, and the token stays limited to it. (2026-11-24)
- **Invites:** text to copy and printable cards; no QR code. (2026-11-24)

