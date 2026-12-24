import { ipcMain } from 'electron'
import type { EndResult, MissionResult } from '../shared/api'
import { isCampaignId } from '../shared/campaign'
import { CHAPTER_VIEWS, type ChapterView } from '../shared/aiEnding'
import type { StoryEditResult } from '../shared/aiStory'
import type { AiService } from './aiService'
import type { MissionService } from './missionService'
import type { OutcomeView } from '../shared/outcome'
import { ENEMY_SIDE_READ_KEY } from '../shared/ending'
import { accountsInDoubt, accountsWanted, buildOtherSide, draftFrom, draftPage, missionKey, otherSideOpen, RELEASE_COVERS, releasable, withAccount, withLeft, withWords, type OtherSideDraft, type OtherSideView, type SitePlace } from '../shared/otherSide'
import { OtherSideStore } from './storage/otherSideStore'
import { StoryStore } from './storage/storyStore'
import type { WorldStore } from './storage/worldStore'
import type { CampaignStore } from './storage/campaignStore'

// Ending a campaign (docs/CAMPAIGN_ENDING_PROPOSAL.md section 4.2), playing on and reopening it: the game master's, in
// Dev mode only, and only from the app's window (index.ts): neither the agent entry nor the e2e runner registers it.
// What an end and a reopening do to the campaign itself is MissionService's; this puts the rest in order before it: the
// AI at rest, nothing left waiting for a decision, what players have sent taken in, and a snapshot kept.

export interface EndingOptions {
  // Whether the campaign is open in Dev mode.
  isGm: (campaignId: string) => boolean
  // How many of the AI's and players' proposals wait for the game master's decision.
  waiting: (campaignId: string) => number
  // Takes in what players have sent from the site. Answers with why the inbox could not be read, or undefined when there
  // is nothing more to take in.
  collect: (campaignId: string) => Promise<string | undefined>
  // Whether the campaign is on the players' web site, where a release puts the enemy's side too.
  site: (campaignId: string) => SitePlace
}

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })

const viewOf = (value: unknown): ChapterView | undefined => CHAPTER_VIEWS.find((v) => v === value)

type Said = { ok: boolean; message: string }

export class EndingService {
  private readonly pages: OtherSideStore
  private readonly story: StoryStore

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly missions: MissionService,
    private readonly ai: Pick<AiService, 'chapter' | 'writeEnding' | 'keepChapter' | 'writeOtherSide'>,
    private readonly world: WorldStore,
    private readonly options: EndingOptions
  ) {
    this.pages = new OtherSideStore(campaigns)
    this.story = new StoryStore(campaigns)
  }

  private notYet(id: string): string | undefined {
    const campaign = this.campaigns.get(id)
    if (!campaign) return 'That campaign was not found.'
    if (!this.options.isGm(id)) return 'A campaign is ended in Dev mode.'
    if (campaign.kind === 'single') return 'A single mission has no ending: its debrief is one.'
    if (campaign.ended) return 'The campaign has already ended.'
    if (this.missions.aiWorking(id)) return 'The AI is working on this campaign. Wait for it to finish, then end it.'
    const blocked = this.missions.ending(id)?.blocked
    if (blocked) return blocked
    const waiting = this.options.waiting(id)
    return waiting > 0 ? `${waiting} ${waiting === 1 ? 'change is' : 'changes are'} waiting under Game Master → Approvals. Decide ${waiting === 1 ? 'it' : 'them'} first: nothing can be approved once the campaign has ended.` : undefined
  }

  async end(id: string, withoutInbox: boolean, now = new Date()): Promise<EndResult> {
    const before = this.notYet(id)
    if (before) return fail(before)
    if (!withoutInbox) {
      const unread = await this.options.collect(id)
      if (unread) return { ...fail(`What players have sent could not be taken in: ${unread} Try again in a moment, or end the campaign without it; what is still in the inbox is then not taken in.`), inbox: true }
      // The inbox takes a moment, and may have brought in something that has to be decided.
      const since = this.notYet(id)
      if (since) return fail(since)
    }
    try {
      this.campaigns.keepBeforeEnding(id, now)
    } catch (e) {
      return fail(`The campaign was not ended, because a snapshot of it could not be kept first: ${(e as Error).message}`)
    }
    return this.missions.endCampaign(id, now)
  }

  playOn(id: string): MissionResult {
    if (!this.options.isGm(id)) return fail('This is decided in Dev mode.')
    return this.missions.playOn(id)
  }

  reopen(id: string, choice: unknown, now = new Date()): MissionResult {
    if (!this.options.isGm(id)) return fail('A campaign is reopened in Dev mode.')
    // The final chapter may be being written: it belongs to the campaign as it ended.
    if (this.missions.aiWorking(id)) return fail('The AI is working on this campaign. Wait for it to finish, then reopen it.')
    return this.missions.reopenCampaign(id, choice, now)
  }

  // How it came out, with the final chapter. The enemy's half, the verdict and the game master's own account leave the main
  // process only while the campaign is open in Dev mode.
  outcome(id: string): OutcomeView | undefined {
    const found = this.missions.outcome(id)
    if (!found) return undefined
    const chapter = this.ai.chapter(id, 'blufor')
    const players = { players: found.players, ...(chapter ? { chapter } : {}) }
    if (!this.options.isGm(id)) return players
    const own = this.ai.chapter(id, 'gm')
    return { ...players, gm: { ...found.gm, ...(own ? { chapter: own } : {}) } }
  }

  // The final chapter, written by the AI: whatever this end still lacks, or one of the two again.
  async write(id: string, again: unknown, now = new Date()): Promise<{ ok: boolean; message: string }> {
    if (!this.options.isGm(id)) return fail('The final chapter is written in Dev mode.')
    return this.ai.writeEnding(id, viewOf(again), now)
  }

  // The same, by hand.
  keep(id: string, view: unknown, change: unknown, now = new Date()): StoryEditResult {
    const which = viewOf(view)
    if (!which || !this.options.isGm(id)) return fail('The final chapter is written in Dev mode.')
    return this.ai.keepChapter(id, which, change, now)
  }

  setVerdict(id: string, text: unknown): { ok: true } | { ok: false; message: string } {
    if (!this.options.isGm(id)) return fail('The verdict is written in Dev mode.')
    return this.missions.setVerdict(id, text)
  }

  // --- The Other Side (shared/otherSide.ts; the proposal's sections 7 and 10) ---

  // What a screen is given of it. Players get the released page, only while otherSideOpen says they may, and never a word that
  // anything else exists. Undefined while the campaign runs.
  otherSide(id: string): OtherSideView | undefined {
    const campaign = this.campaigns.get(id)
    if (!campaign?.ended) return undefined
    const kept = this.pages.released(id)
    const open = kept !== undefined && otherSideOpen(campaign.ended, kept.release)
    const view: OtherSideView = open ? { released: { page: kept.page, at: kept.release.at } } : {}
    if (!this.options.isGm(id)) return view
    const draft = this.pages.draft(id)
    const onSite = kept !== undefined && otherSideOpen(campaign.ended, kept.release, 'site')
    const about = { site: this.options.site(id), ...(open && !onSite ? { appOnly: true as const } : {}) }
    if (!draft) return { ...view, gm: about }
    if (draft.end !== campaign.ended.at) return { ...view, gm: { ...about, outOfDate: true } }
    const asReleased = releasable(draft)
    return {
      ...view,
      gm: {
        ...about,
        draft: {
          page: draftPage(draft),
          asReleased,
          preparedAt: draft.preparedAt,
          left: draft.left,
          noAccount: draft.page.missions.filter((m) => !draft.accounts[missionKey(m.cycle)]?.text).map((m) => m.cycle),
          inDoubt: accountsInDoubt(draft),
          isReleased: open && onSite && JSON.stringify(kept.page) === JSON.stringify(asReleased)
        }
      }
    }
  }

  // The draft the game master may work on, or why not.
  private mine(id: string): { draft: OtherSideDraft } | { refused: string } {
    const campaign = this.campaigns.get(id)
    if (!campaign) return { refused: 'That campaign was not found.' }
    if (!this.options.isGm(id)) return { refused: 'The enemy’s side is prepared and released in Dev mode.' }
    if (!campaign.ended) return { refused: 'The enemy’s side can be shown once the campaign has ended.' }
    const draft = this.pages.draft(id)
    if (!draft || draft.end !== campaign.ended.at) return { refused: 'Prepare the enemy’s side first.' }
    return { draft }
  }

  // Changes the draft as it stands at that moment: the AI may have added to it since the screen last read it.
  private change(id: string, how: (draft: OtherSideDraft) => OtherSideDraft | undefined, no: string): Said {
    const mine = this.mine(id)
    if ('refused' in mine) return fail(mine.refused)
    const next = how(mine.draft)
    if (!next) return fail(no)
    this.pages.keepDraft(id, next)
    return { ok: true, message: 'Saved.' }
  }

  // Builds the page from the record as it stands and has the AI write the accounts it lacks. Nothing of it is shown to anyone.
  // The page is kept whatever becomes of the accounts.
  async prepareOtherSide(id: string, now = new Date()): Promise<Said> {
    const campaign = this.campaigns.get(id)
    if (!campaign) return fail('That campaign was not found.')
    if (!this.options.isGm(id)) return fail('The enemy’s side is prepared in Dev mode.')
    if (!campaign.ended) return fail('The enemy’s side can be shown once the campaign has ended.')
    if (this.missions.aiWorking(id)) return fail('The AI is working on this campaign. Wait for it to finish.')
    const facts = this.missions.otherSideFacts(id, this.story.all(id), now)!
    const draft = draftFrom(buildOtherSide(facts), this.pages.draft(id), campaign.ended.at, now)
    this.pages.keepDraft(id, draft)
    const wanted = accountsWanted(draft)
    if (wanted.length === 0) return { ok: true, message: 'The page is ready.' }
    const written = await this.accounts(id, wanted, now)
    return { ok: true, message: written.ok ? `The page is ready. ${written.message}` : `The page is ready, but not every mission has its account: ${written.message} You can have them written later, or write them yourself.` }
  }

  // Has the AI write one mission's account, or write it again.
  async writeAccount(id: string, cycle: unknown, now = new Date()): Promise<Said> {
    const mine = this.mine(id)
    if ('refused' in mine) return fail(mine.refused)
    if (!mine.draft.page.missions.some((m) => m.cycle === cycle)) return fail('That mission is not on the page.')
    return this.accounts(id, [cycle as number], now)
  }

  // The AI is given each mission as players would have it, so what is left out never finds its way into an account.
  private accounts(id: string, cycles: readonly number[], now: Date): Promise<Said> {
    const mine = this.mine(id)
    if ('refused' in mine) return Promise.resolve(fail(mine.refused))
    const missions = releasable(mine.draft).missions.filter((m) => cycles.includes(m.cycle))
    if (missions.length === 0) return Promise.resolve(fail('That mission is left out of the page.'))
    return this.ai.writeOtherSide(id, missions, (cycle, account) => void this.change(id, (draft) => withAccount(draft, cycle, account), ''), now)
  }

  editOtherSide(id: string, changes: unknown): Said {
    return this.change(id, (draft) => withWords(draft, changes), 'Those words could not be kept: one of them is too long, or is no longer on the page.')
  }

  leaveOut(id: string, key: unknown, out: boolean): Said {
    return this.change(id, (draft) => withLeft(draft, key, out), 'That part is not on the page.')
  }

  // Shows the players the page as it stands, frozen: nothing changed later reaches them until it is released again. `seen` is
  // when the page the game master read was prepared, so that one prepared again behind them is not released unread. One release
  // covers Player mode and the players' web site, where it goes with the next Publish while the campaign is shown there.
  releaseOtherSide(id: string, seen: unknown, now = new Date()): Said {
    const mine = this.mine(id)
    if ('refused' in mine) return fail(mine.refused)
    if (this.missions.aiWorking(id)) return fail('The AI is still working on this campaign. Wait for it to finish, then read the page and release it.')
    if (seen !== mine.draft.preparedAt) return fail('The page has been prepared again since you read it. Read it again, then release it.')
    const page = releasable(mine.draft)
    if (page.missions.length === 0 && Object.keys(page.whole).length === 0) return fail('Everything on the page is left out, so there is nothing to release.')
    const again = this.otherSide(id)?.released !== undefined
    this.campaigns.atomic(id, () => {
      this.pages.release(id, { at: now.toISOString(), end: mine.draft.end, covers: RELEASE_COVERS }, page)
      this.campaigns.withDb(id, (db) => db.prepare("INSERT INTO setting (key, value) VALUES (?, '1') ON CONFLICT (key) DO NOTHING").run(ENEMY_SIDE_READ_KEY))
      this.world.note(id, `The game master released the enemy’s side to the players${again ? ' again, as it now stands' : ''}: it can be read in Player mode, and on the players’ web site while the campaign is shown there.`, { actor: 'human' }, now)
    })
    return { ok: true, message: `Your players can now read the enemy’s side in Player mode.${this.options.site(id) === 'shown' ? ' It goes on your players’ web site with the next Publish.' : ''}` }
  }

  takeBackOtherSide(id: string, now = new Date()): Said {
    if (!this.options.isGm(id)) return fail('The enemy’s side is taken back in Dev mode.')
    const before = this.otherSide(id)
    if (!before?.released) return fail('The enemy’s side is not released.')
    this.campaigns.atomic(id, () => {
      this.pages.takeBack(id)
      this.world.note(id, 'The game master took back the enemy’s side: players can no longer read it.', { actor: 'human' }, now)
    })
    const site = before.gm?.site === 'shown' && !before.gm.appOnly ? ' It leaves your players’ web site with the next Publish (to do that at once, press Publish on Player Access), and GitHub may go on showing the old page for up to ten minutes after that.' : ''
    return { ok: true, message: `The enemy’s side is locked again in this app.${site} What your players have already read, they have read.` }
  }
}

export function registerEndingIpc(service: EndingService): void {
  const bad = fail('That campaign was not found.')
  ipcMain.handle('ending:end', (_event, id: unknown, withoutInbox: unknown) => (isCampaignId(id) ? service.end(id, withoutInbox === true) : bad))
  ipcMain.handle('ending:playOn', (_event, id: unknown) => (isCampaignId(id) ? service.playOn(id) : bad))
  ipcMain.handle('ending:reopen', (_event, id: unknown, choice: unknown) => (isCampaignId(id) ? service.reopen(id, choice) : bad))
  ipcMain.handle('ending:outcome', (_event, id: unknown) => (isCampaignId(id) ? service.outcome(id) : undefined))
  ipcMain.handle('ending:write', (_event, id: unknown, again: unknown) => (isCampaignId(id) ? service.write(id, again) : bad))
  ipcMain.handle('ending:keep', (_event, id: unknown, view: unknown, change: unknown) => (isCampaignId(id) ? service.keep(id, view, change) : bad))
  ipcMain.handle('ending:otherSide', (_event, id: unknown) => (isCampaignId(id) ? service.otherSide(id) : undefined))
  ipcMain.handle('ending:prepare', (_event, id: unknown) => (isCampaignId(id) ? service.prepareOtherSide(id) : bad))
  ipcMain.handle('ending:account', (_event, id: unknown, cycle: unknown) => (isCampaignId(id) ? service.writeAccount(id, cycle) : bad))
  ipcMain.handle('ending:words', (_event, id: unknown, changes: unknown) => (isCampaignId(id) ? service.editOtherSide(id, changes) : bad))
  ipcMain.handle('ending:leaveOut', (_event, id: unknown, key: unknown, out: unknown) => (isCampaignId(id) ? service.leaveOut(id, key, out === true) : bad))
  ipcMain.handle('ending:release', (_event, id: unknown, seen: unknown) => (isCampaignId(id) ? service.releaseOtherSide(id, seen) : bad))
  ipcMain.handle('ending:takeBack', (_event, id: unknown) => (isCampaignId(id) ? service.takeBackOtherSide(id) : bad))
  ipcMain.handle('ending:verdict', (_event, id: unknown, text: unknown) => (isCampaignId(id) ? service.setVerdict(id, text) : bad))
}
