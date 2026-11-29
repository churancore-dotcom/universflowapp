/**
 * Ad-break audience stats from raw ad_events rows. Only free listeners ever
 * see ads, so every viewer here is a free listener. A "watched" break is one
 * the listener sat through to the end (complete); skip and click are counted
 * separately. Hours use the admin device's local clock.
 */
export interface AdEventRow {
  campaign_id: string;
  user_id: string | null;
  action: string;
  created_at: string;
}

export interface CampaignBreakStats {
  campaignId: string;
  breaks: number;
  watched: number;
  skipped: number;
  clicks: number;
  listeners: number;
  watchRate: number; // 0..1, watched / breaks
}

export interface HourStats { hour: number; breaks: number; watched: number; watchRate: number }

const rate = (part: number, whole: number) => (whole > 0 ? Math.min(1, part / whole) : 0);

export function summarizeByCampaign(events: AdEventRow[]): CampaignBreakStats[] {
  const map = new Map<string, { breaks: number; watched: number; skipped: number; clicks: number; users: Set<string> }>();
  for (const e of events) {
    const s = map.get(e.campaign_id) ?? { breaks: 0, watched: 0, skipped: 0, clicks: 0, users: new Set<string>() };
    if (e.action === 'view') { s.breaks += 1; if (e.user_id) s.users.add(e.user_id); }
    else if (e.action === 'complete') s.watched += 1;
    else if (e.action === 'skip') s.skipped += 1;
    else if (e.action === 'click') s.clicks += 1;
    map.set(e.campaign_id, s);
  }
  return [...map.entries()]
    .map(([campaignId, s]) => ({ campaignId, breaks: s.breaks, watched: s.watched, skipped: s.skipped, clicks: s.clicks, listeners: s.users.size, watchRate: rate(s.watched, s.breaks) }))
    .sort((a, b) => b.breaks - a.breaks);
}

export function summarizeByHour(events: AdEventRow[], hourOf: (iso: string) => number = (iso) => new Date(iso).getHours()): HourStats[] {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, breaks: 0, watched: 0, watchRate: 0 }));
  for (const e of events) {
    const h = hours[hourOf(e.created_at)];
    if (!h) continue;
    if (e.action === 'view') h.breaks += 1;
    else if (e.action === 'complete') h.watched += 1;
  }
  return hours.map((h) => ({ ...h, watchRate: rate(h.watched, h.breaks) }));
}
