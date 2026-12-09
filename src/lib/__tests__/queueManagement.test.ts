import { describe, expect, it } from 'vitest';
import { insertPlayNext, moveListItem, replaceUpcoming, shuffleUpcoming, splitPlaybackQueue } from '../queueManagement';
const a = { id: 'a', title: 'A', artist: 'Artist' };
const b = { id: 'b', title: 'B', artist: 'Artist' };
const c = { id: 'c', title: 'C', artist: 'Artist' };
const d = { id: 'd', title: 'D', artist: 'Artist' };
const ids = (songs: typeof a[]) => songs.map(s => s.id);
describe('smart queue management', () => {
  it('inserts Play Next immediately after the current track', () => {
    expect(ids(insertPlayNext([a, b, c], b, d))).toEqual(['a', 'b', 'd', 'c']);
  });
  it('moves an existing queued track without making a duplicate', () => {
    expect(ids(insertPlayNext([a, b, c, d], b, d))).toEqual(['a', 'b', 'd', 'c']);
  });
  it('does not restart or duplicate the current track', () => {
    expect(insertPlayNext([a, b, c], b, b)).toEqual([a, b, c]);
  });
  it('preserves active playback when it is missing from the queue', () => {
    expect(ids(insertPlayNext([c], b, d))).toEqual(['b', 'd', 'c']);
  });
  it('clears only upcoming tracks and retains history and current song', () => {
    expect(ids(replaceUpcoming([a, b, c], b, []))).toEqual(['a', 'b']);
  });
  it('reorders only upcoming tracks', () => {
    expect(ids(replaceUpcoming([a, b, c, d], b, [d, c]))).toEqual(['a', 'b', 'd', 'c']);
  });
  it('treats the full queue as upcoming before playback begins', () => {
    expect(ids(splitPlaybackQueue([a, b], null).upcoming)).toEqual(['a', 'b']);
  });
  it('shuffles upcoming tracks without mutating input', () => {
    const input = [c, d];
    expect(ids(shuffleUpcoming(input, () => 0))).toEqual(['d', 'c']);
    expect(ids(input)).toEqual(['c', 'd']);
  });
});
describe('playlist ordering', () => {
  it('moves a playlist song while preserving every row', () => {
    expect(ids(moveListItem([a, b, c], 2, 0))).toEqual(['c', 'a', 'b']);
  });
  it('does not remove songs on out-of-bounds keyboard movement', () => {
    expect(moveListItem([a, b], 0, -1)).toEqual([a, b]);
  });
});
