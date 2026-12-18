import { beforeEach, describe, expect, it, vi } from 'vitest';
const { getDeviceSongMix, invoke } = vi.hoisted(() => ({ getDeviceSongMix: vi.fn(), invoke: vi.fn() }));
vi.mock('@/lib/deviceSongMix', () => ({ getDeviceSongMix }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
import { fetchSongMix } from '@/lib/similarSongs';

const seed = { title: 'Seed Song', artist: 'Seed Artist', videoId: 'seedseed111' };
const track = { id: 'ytm-aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', title: 'Different Song', artist: 'Other Artist', audio_url: 'yt-video:aaaaaaaaaaa' };

beforeEach(() => { vi.resetAllMocks(); });
describe('song radio source choice', () => {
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
});
