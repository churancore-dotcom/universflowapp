import { describe, it, expect } from 'vitest';
import { buildDiscoveryShelf, interleaveSeeds } from '../discoveryShelf';

const t = (id: string, title: string, artist: string) => ({ id, title, artist });

describe('discovery shelf', () => {
  it('never shows songs the listener already saved or played', () => {
    const shelf = buildDiscoveryShelf([[t('1', 'Known', 'A'), t('2', 'New', 'B')]], [{ title: 'Known', artist: 'A' }]);
    expect(shelf.map((s) => s.id)).toEqual(['2']);
  });
  it('mixes seeds round-robin and removes duplicates', () => {
    const shelf = buildDiscoveryShelf([[t('1', 'X', 'A'), t('2', 'Y', 'A')], [t('3', 'X', 'A'), t('4', 'Z', 'C')]], []);
    expect(shelf.map((s) => s.id)).toEqual(['1', '2', '4']);
  });
  it('uses both saved and played songs as seeds', () => {
    const seeds = interleaveSeeds([{ title: 'S1', artist: 'A' }, { title: 'S2', artist: 'B' }], [{ title: 'P1', artist: 'C' }], 3);
    expect(seeds.map((s) => s.title)).toEqual(['S1', 'P1', 'S2']);
  });
});
