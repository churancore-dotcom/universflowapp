import { describe, expect, it } from 'vitest';
import { parseMixPanel } from '@/lib/deviceSongMix';

const row = (videoId: string, title: string, byline: string, length: string) => ({
  playlistPanelVideoRenderer: {
    videoId,
    title: { runs: [{ text: title }] },
    longBylineText: { runs: [{ text: byline }] },
    lengthText: { runs: [{ text: length }] },
    thumbnail: { thumbnails: [{ url: 'small' }, { url: 'large' }] },
  },
});

describe('parseMixPanel', () => {
  const panel = {
    contents: { deep: { contents: [
      row('seedseed111', 'Seed Song', 'Seed Artist • Album • 2020', '3:10'),
      row('aaaaaaaaaaa', 'First', 'Artist A • Album • 2021', '3:45'),
      row('bbbbbbbbbbb', 'Clip', 'Artist B', '0:20'),
      row('ccccccccccc', 'Compilation', 'Artist C', '1:02:00'),
      row('aaaaaaaaaaa', 'First again', 'Artist A', '3:45'),
      row('ddddddddddd', 'Second', 'Artist D • Single', '4:01'),
      row('short', 'Bad id', 'Artist E', '3:00'),
    ] } },
  };

  it('keeps YouTube order and drops the seed, repeats, clips and compilations', () => {
    const mix = parseMixPanel(panel, 'seedseed111');
    expect(mix.map((t) => t.videoId)).toEqual(['aaaaaaaaaaa', 'ddddddddddd']);
    expect(mix[0]).toMatchObject({
      id: 'ytm-aaaaaaaaaaa', title: 'First', artist: 'Artist A',
      audio_url: 'yt-video:aaaaaaaaaaa', cover_url: 'large', duration: 225,
    });
  });

  it('returns nothing for a response without a mix panel', () => {
    expect(parseMixPanel({ error: 'blocked' }, 'seedseed111')).toEqual([]);
    expect(parseMixPanel(null, 'seedseed111')).toEqual([]);
  });
});
