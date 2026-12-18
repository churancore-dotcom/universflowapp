import { beforeEach, describe, expect, it, vi } from 'vitest';
const { post, native } = vi.hoisted(() => ({ post: vi.fn(), native: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: native }, CapacitorHttp: { post } }));
import { getDeviceSongMix } from '@/lib/deviceSongMix';
const panel = { playlistPanelVideoRenderer: {
  videoId: 'aaaaaaaaaaa', title: { runs: [{ text: 'Other Song' }] },
  shortBylineText: { runs: [{ text: 'Other Artist' }] },
} };
beforeEach(() => { vi.resetAllMocks(); native.mockReturnValue(true); });

describe('phone song-mix request', () => {
  it('asks YouTube Music directly on the phone using the actual song id', async () => {
    post.mockResolvedValue({ status: 200, data: JSON.stringify(panel) });
    expect((await getDeviceSongMix('seedseed111')).map((t) => t.videoId)).toEqual(['aaaaaaaaaaa']);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://music.youtube.com/youtubei/v1/next?prettyPrint=false',
      data: expect.objectContaining({ videoId: 'seedseed111', playlistId: 'RDAMVMseedseed111' }),
      connectTimeout: 7000, readTimeout: 7000,
    }));
  });
  it('never makes browser-side YouTube requests on the web', async () => {
    native.mockReturnValue(false);
    expect(await getDeviceSongMix('seedseed111')).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });
  it('lets the caller fall back after rejection or malformed response', async () => {
    post.mockResolvedValueOnce({ status: 403, data: panel }).mockResolvedValueOnce({ status: 200, data: 'not json' });
    expect(await getDeviceSongMix('seedseed111')).toEqual([]);
    expect(await getDeviceSongMix('seedseed111')).toEqual([]);
  });
  it('lets the caller fall back after a network error', async () => {
    post.mockRejectedValue(new Error('Disconnected'));
    expect(await getDeviceSongMix('seedseed111')).toEqual([]);
  });
});
