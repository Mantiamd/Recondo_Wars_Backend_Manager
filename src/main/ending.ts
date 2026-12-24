import { ipcMain } from 'electron'
import type { EndResult, MissionResult } from '../shared/api'
import { isCampaignId } from '../shared/campaign'
import { CHAPTER_VIEWS, type ChapterView } from '../shared/aiEnding'
import type { StoryEditResult } from '../shared/aiStory'
import type { AiService } from './aiService'
import type { MissionService } from './missionService'
import type { OutcomeView } from '../shared/outcome'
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
}

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })

const viewOf = (value: unknown): ChapterView | undefined => CHAPTER_VIEWS.find((v) => v === value)

export class EndingService {
  constructor(
    private readonly campaigns: CampaignStore,
    private readonly missions: MissionService,
    private readonly ai: Pick<AiService, 'chapter' | 'writeEnding' | 'keepChapter'>,
    private readonly options: EndingOptions
  ) {}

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
}

export function registerEndingIpc(service: EndingService): void {
  const bad = fail('That campaign was not found.')
  ipcMain.handle('ending:end', (_event, id: unknown, withoutInbox: unknown) => (isCampaignId(id) ? service.end(id, withoutInbox === true) : bad))
  ipcMain.handle('ending:playOn', (_event, id: unknown) => (isCampaignId(id) ? service.playOn(id) : bad))
  ipcMain.handle('ending:reopen', (_event, id: unknown, choice: unknown) => (isCampaignId(id) ? service.reopen(id, choice) : bad))
  ipcMain.handle('ending:outcome', (_event, id: unknown) => (isCampaignId(id) ? service.outcome(id) : undefined))
  ipcMain.handle('ending:write', (_event, id: unknown, again: unknown) => (isCampaignId(id) ? service.write(id, again) : bad))
  ipcMain.handle('ending:keep', (_event, id: unknown, view: unknown, change: unknown) => (isCampaignId(id) ? service.keep(id, view, change) : bad))
  ipcMain.handle('ending:verdict', (_event, id: unknown, text: unknown) => (isCampaignId(id) ? service.setVerdict(id, text) : bad))
}
