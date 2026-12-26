import { beforeEach, describe, expect, it, vi } from 'vitest';
const { getDeviceSongMix, invoke } = vi.hoisted(() => ({ getDeviceSongMix: vi.fn(), invoke: vi.fn() }));
vi.mock('@/lib/deviceSongMix', () => ({ getDeviceSongMix }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
import { fetchSongMix } from '@/lib/similarSongs';
import { RadioHistory } from '@/lib/songRadioQueue';

const seed = { title: 'Seed Song', artist: 'Seed Artist', videoId: 'seedseed111' };
const track = { id: 'ytm-aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', title: 'Different Song', artist: 'Other Artist', audio_url: 'yt-video:aaaaaaaaaaa' };

beforeEach(() => { vi.resetAllMocks(); });
describe('song radio source choice', () => {
  it('adds different related songs over repeated refills instead of recycling the first mix', async () => {
    const history = new RadioHistory();
    const tracks = Array.from({ length: 3 }, (_, i) => ({ ...track, id: `related-${i}`, title: `Related Song ${i}` }));
    getDeviceSongMix.mockResolvedValue([]);
    invoke.mockResolvedValue({ data: { tracks }, error: null });
    const added = [];
    for (let refill = 0; refill < 3; refill++) {
      const next = await fetchSongMix(seed, 1, t => history.has(t));
      added.push(...next);
      history.remember(next);
    }
    expect(added.map(t => t.id)).toEqual(['related-0', 'related-1', 'related-2']);
    expect(await fetchSongMix(seed, 1, t => history.has(t))).toEqual([]);
  });
  it('excludes heard songs before applying the limit so later new songs survive', async () => {
    const heard = Array.from({ length: 25 }, (_, i) => ({ ...track, id: `heard-${i}`, title: `Heard ${i}` }));
    getDeviceSongMix.mockResolvedValue([...heard, track]);
    expect(await fetchSongMix(seed, 1, t => t.id.startsWith('heard-'))).toEqual([track]);
  });
  it('tries the server when the phone mix contains only already-heard songs', async () => {
    getDeviceSongMix.mockResolvedValue([track]);
    const fresh = { ...track, id: 'fresh', title: 'Fresh Song' };
    invoke.mockResolvedValue({ data: { tracks: [track, fresh] }, error: null });
    expect(await fetchSongMix(seed, 25, t => t.id === track.id)).toEqual([fresh]);
  });
  it('uses the phone mix without making a server call when it has relevant songs', async () => {
    getDeviceSongMix.mockResolvedValue([track]);
    expect(await fetchSongMix(seed)).toEqual([track]);
    expect(getDeviceSongMix).toHaveBeenCalledWith(seed.videoId);
    expect(invoke).not.toHaveBeenCalled();
  });
  it('falls back to the server when the device response has no usable songs', async () => {
    getDeviceSongMix.mockResolvedValue([{ ...track, title: 'Seed Song Cover' }]);
    invoke.mockResolvedValue({ data: { tracks: [track] }, error: null });
    expect(await fetchSongMix(seed)).toEqual([track]);
    expect(invoke).toHaveBeenCalledWith('ytm-radio', { body: { videoId: seed.videoId } });
  });
  it('keeps server failures visible to the caller rather than claiming an empty mix succeeded', async () => {
    getDeviceSongMix.mockResolvedValue([]);
    invoke.mockResolvedValue({ data: null, error: new Error('Unavailable') });
    await expect(fetchSongMix(seed)).rejects.toThrow('Unavailable');
  });
  it('pauses song matching after YouTube refuses the server instead of asking again for every seed', async () => {
    invoke.mockResolvedValue({ data: { success: false, unavailable: true, results: [] }, error: null });
    const unmatched = { title: 'Seed Song', artist: 'Seed Artist' };
    expect(await fetchSongMix(unmatched)).toEqual([]);
    expect(await fetchSongMix(unmatched)).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
