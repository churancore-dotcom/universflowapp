import { describe, expect, it } from 'vitest';
import { summarizeByCampaign, summarizeByHour } from '../adBreakStats';

const ev = (action: string, user: string | null, hour = 10, campaign = 'a') => ({
  campaign_id: campaign, user_id: user, action, created_at: `2026-11-20T${String(hour).padStart(2, '0')}:00:00Z`,
});

describe('ad break audience stats', () => {
  it('counts breaks, watched-to-end, skips and distinct listeners per campaign', () => {
    const [s] = summarizeByCampaign([ev('view', 'u1'), ev('complete', 'u1'), ev('view', 'u1'), ev('skip', 'u1'), ev('view', 'u2'), ev('click', 'u2')]);
    expect(s).toMatchObject({ breaks: 3, watched: 1, skipped: 1, clicks: 1, listeners: 2 });
    expect(s!.watchRate).toBeCloseTo(1 / 3);
  });

  it('groups breaks and watch rate by hour of day', () => {
    const hours = summarizeByHour([ev('view', 'u1', 21), ev('complete', 'u1', 21), ev('view', 'u2', 21)], (iso) => new Date(iso).getUTCHours());
    expect(hours[21]).toMatchObject({ breaks: 2, watched: 1, watchRate: 0.5 });
    expect(hours[3]!.breaks).toBe(0);
  });
});
