import { describe, expect, it, vi } from 'vitest';
const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, CapacitorHttp: { post } }));
import { getDeviceNewReleases, isFreshUpload, newestFirst, parseReleaseCards } from '@/lib/deviceNewReleases';

const DAY = 86400000;
const now = Date.parse('2026-11-05T10:00:00Z');

describe('device new releases', () => {
  it('pipelines date checks with at most six requests and preserves provider order on equal dates', async () => {
    const calls: string[] = [];
    let active = 0;
    let peak = 0;
    post.mockImplementation(async ({ data }: { data: { browseId?: string; videoId?: string } }) => {
      const key = data.browseId ?? data.videoId ?? '';
      calls.push(key);
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, key === 'MPRE0' ? 30 : 1));
      active--;
      if (key === 'FEmusic_new_releases_albums') return { status: 200, data: { items: Array.from({ length: 8 }, (_, i) => ({ musicTwoRowItemRenderer: { title: { runs: [{ text: `Single ${i}` }] }, subtitle: { runs: [{ text: 'Single • Artist' }] }, navigationEndpoint: { browseEndpoint: { browseId: `MPRE${i}` } } } })) } };
      if (key.startsWith('MPRE')) return { status: 200, data: { musicResponsiveListItemRenderer: { playlistItemData: { videoId: `v${key.slice(4)}` }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: `Single ${key.slice(4)}` }] } } }] } } };
      return { status: 200, data: { microformat: { playerMicroformatRenderer: { uploadDate: new Date().toISOString().slice(0, 10) } } } };
    });
    const tracks = await getDeviceNewReleases('US', 8);
    expect(peak).toBe(6);
    expect(calls.indexOf('v1')).toBeLessThan(calls.indexOf('v0'));
    expect(tracks.map(t => t.videoId)).toEqual(['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']);
  });
  it('accepts an upload from 34 days ago', () => {
    expect(isFreshUpload(new Date(now - 34 * DAY).toISOString(), now)).toBe(true);
  });

  it('drops an upload from 36 days ago', () => {
    expect(isFreshUpload(new Date(now - 36 * DAY).toISOString(), now)).toBe(false);
  });

  it('drops tracks with no upload date', () => {
    expect(isFreshUpload(undefined, now)).toBe(false);
  });

  it('puts the newest verified release first and keeps undated ones after', () => {
    const out = newestFirst([
      { id: 'month-old', published: (now - 30 * DAY) / 1000 },
      { id: 'undated' },
      { id: 'today', published: now / 1000 },
      { id: 'last-week', published: (now - 7 * DAY) / 1000 },
    ]);
    expect(out.map((t) => t.id)).toEqual(['today', 'last-week', 'month-old', 'undated']);
  });

  it('keeps shelf order and skips YouTube mix tiles', () => {
    const tile = (title: string, subtitle: string, browseId: string) => ({
      musicTwoRowItemRenderer: {
        title: { runs: [{ text: title }] },
        subtitle: { runs: [{ text: subtitle }] },
        navigationEndpoint: { browseEndpoint: { browseId } },
      },
    });
    const cards = parseReleaseCards({
      items: [
        tile('New Release Mix', 'Mix • YouTube Music', 'RDCLAK'),
        tile('Song B', 'Single • Artist B', 'MPREb_b'),
        tile('Song A', 'Album • Artist A', 'MPREb_a'),
      ],
    });
    expect(cards.map((c) => c.title)).toEqual(['Song B', 'Song A']);
    expect(cards[1].type).toBe('album');
  });
});
