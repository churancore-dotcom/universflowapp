import { describe, expect, it } from 'vitest';
import { dedupePlayerQueue, findNativeQueueIndex, getNativeQueueMediaId, resolveNativeQueueSync } from '../playerQueue';

const tracks = [
  { id: 'catalog-1', title: 'Song Name (Official Audio)', artist: 'Artist' },
  { id: 'audius-2', title: 'Song Name', artist: 'Artist' },
  { id: 'catalog-3', title: 'Another Song', artist: 'Artist' },
];

describe('player queue normalization', () => {
  it('removes provider duplicates by title and primary artist', () => {
    expect(dedupePlayerQueue(tracks).map((track) => track.id)).toEqual(['catalog-1', 'catalog-3']);
  });

  it('maps native media transitions to the exact queue position', () => {
    const queue = dedupePlayerQueue(tracks);
    const mediaId = getNativeQueueMediaId(queue[1], 1);
    expect(findNativeQueueIndex(queue, mediaId)).toBe(1);
    expect(findNativeQueueIndex(queue, getNativeQueueMediaId(queue[0], 0))).toBe(0);
  });

  it('recovers a native transition when its embedded index is stale', () => {
    const queue = dedupePlayerQueue(tracks);
    const staleMediaId = getNativeQueueMediaId(queue[1], 7);
    expect(findNativeQueueIndex(queue, staleMediaId)).toBe(1);
  });

  it('uses the latest current song when a delayed queue edit is applied', () => {
    const queue = [tracks[0]!, tracks[1]!, tracks[2]!];
    const sync = resolveNativeQueueSync(queue, tracks[2]!);
    expect(sync?.currentIndex).toBe(2);
    expect(sync?.songs).toBe(queue);
  });

  it('keeps only the current song after the rest of the queue is cleared', () => {
    expect(resolveNativeQueueSync([], tracks[2]!)).toEqual({ songs: [tracks[2]!], currentIndex: 0 });
    expect(resolveNativeQueueSync([], null)).toBeNull();
  });
});
describe('song version handling', () => {
  it('keeps genuinely different recordings of the same song', () => {
    const versions = [
      { id: 'a', title: 'Kesariya (Title Track)', artist: 'Arijit Singh' },
      { id: 'b', title: 'Kesariya (Reprise)', artist: 'Arijit Singh' },
      { id: 'c', title: 'Kesariya (Live)', artist: 'Arijit Singh' },
      { id: 'd', title: 'Kesariya', artist: 'Arijit Singh' },
      { id: 'e', title: 'Kesariya (Official Video)', artist: 'Arijit Singh' },
    ];
    expect(dedupePlayerQueue(versions).map((t) => t.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
