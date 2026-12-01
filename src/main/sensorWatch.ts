import { prepareReport } from '../shared/briefing'
import { readSensorStore, SENSOR_READ_SETTING, SENSOR_SETTING, sensorHits, sensorReports } from '../shared/sensors'
import type { BriefingStore } from './storage/briefingStore'
import type { CampaignStore } from './storage/campaignStore'
import type { WorldStore } from './storage/worldStore'

// What the players' sensors pick up (sensors.ts), filed as intel reports in the S-2 Shop. It reads the world's history
// since the last look, so it may be called after any change to the world: each activation is reported once.
export class SensorWatch {
  constructor(
    private readonly campaigns: CampaignStore,
    private readonly world: WorldStore,
    private readonly briefing: BriefingStore
  ) {}

  // Files a report for each sensor that picked something up since the last look. Returns how many were filed. It never
  // throws: a reading that cannot be filed must not undo or stop the change that caused it.
  sweep(campaignId: string, now = new Date()): number {
    try {
      return this.look(campaignId, now)
    } catch {
      return 0
    }
  }

  private look(campaignId: string, now: Date): number {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return 0
    const get = (key: string) =>
      this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value)
    const store = readSensorStore(get(SENSOR_SETTING))
    if (store.sensors.length === 0) return 0
    const after = Number(get(SENSOR_READ_SETTING) ?? 0) || 0
    const events = this.world.events(campaignId, now)
    const latest = events.at(-1)?.id ?? 0
    if (latest <= after) return 0
    let filed = 0
    for (const report of sensorReports(sensorHits(events, store, after, campaign.maps))) {
      const checked = prepareReport(report, campaign, now)
      if ('problem' in checked) continue
      this.briefing.addReport(campaignId, checked.value)
      filed++
    }
    this.campaigns.withDb(campaignId, (db) =>
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(SENSOR_READ_SETTING, String(latest))
    )
    return filed
  }
}
