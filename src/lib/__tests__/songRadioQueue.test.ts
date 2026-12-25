import { describe, expect, it } from 'vitest';
import { RadioHistory, radioSeeds, remapHeardIndices, unplayedShuffleIndices } from '../songRadioQueue';
import { getQueueFingerprint } from '../playerQueue';

const track = (id: string) => ({ id, title: `Song ${id}`, artist: 'Artist' });
describe('continuous related radio', () => {
  it('keeps heard songs excluded after queue reordering and additions', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(track);
    const heard = remapHeardIndices([a!, b!, c!], [c!, a!, d!, b!], new Set([0, 1]));
    expect([...heard]).toEqual([1, 3]);
    expect(unplayedShuffleIndices(0, 4, heard, 'off')).toEqual([2]);
  });
  it('never cycles exhausted shuffle when repeat is off', () => {
    expect(unplayedShuffleIndices(2, 3, new Set([0, 1]), 'off')).toEqual([]);
  });
  it('discovers newly appended songs rather than previously heard ones', () => {
    expect(unplayedShuffleIndices(2, 5, new Set([0, 1]), 'off')).toEqual([3, 4]);
  });
  it('preserves intentional repeat-all cycling', () => {
    expect(unplayedShuffleIndices(2, 3, new Set([0, 1, 2]), 'all')).toEqual([0, 1]);
  });
  it('does not repeat a single song with shuffle and repeat off', () => {
    expect(unplayedShuffleIndices(0, 1, new Set(), 'off')).toEqual([]);
  });
  it('remembers removed songs and alternate provider IDs across refills', () => {
    const history = new RadioHistory();
    history.remember([{ id: 'catalog', title: 'Excuses (Official Audio)', artist: 'AP Dhillon' }]);
    history.remember([track('new')]);
    expect(history.has({ id: 'youtube', title: 'Excuses', artist: 'AP Dhillon' })).toBe(true);
    expect(history.has(track('unheard'))).toBe(false);
  });
  it('keeps non-Latin songs distinct', () => {
    const history = new RadioHistory();
    history.remember([{ id: 'one', title: 'दिल', artist: 'अरिजीत' }]);
    expect(history.has({ id: 'two', title: 'रात', artist: 'अरिजीत' })).toBe(false);
  });
  it('tries the current sound then less-used recent seeds, never upcoming songs', () => {
    const queue = ['a', 'b', 'c', 'd', 'e', 'future'].map(track);
    const seed = queue[4]!;
    const attempts = new Map([[getQueueFingerprint(queue[3]!), 5]]);
    expect(radioSeeds(seed, queue, 4, attempts).map(s => s.id)).toEqual(['e', 'c', 'b', 'a']);
  });
  it('keeps radio exclusion memory bounded', () => {
    const history = new RadioHistory();
    history.remember(Array.from({ length: 1100 }, (_, i) => track(String(i))));
    expect(history.has(track('0'))).toBe(false);
    expect(history.has(track('1099'))).toBe(true);
  });
});