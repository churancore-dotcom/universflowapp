import { describe, expect, it } from 'vitest';
import { dayPartOf, favoriteListeningTime } from './listeningInsights';

const at = (h: number) => new Date(2026, 5, 10, h, 15).getTime();

describe('favorite listening time', () => {
  it('buckets hours into parts of the day', () => {
    expect(dayPartOf(6)).toBe('Morning');
    expect(dayPartOf(13)).toBe('Afternoon');
    expect(dayPartOf(19)).toBe('Evening');
    expect(dayPartOf(23)).toBe('Late Night');
    expect(dayPartOf(3)).toBe('Late Night');
  });
  it('picks the part with the most plays and its share', () => {
    const r = favoriteListeningTime([at(23), at(1), at(2), at(9)].map((a) => ({ at: a })));
    expect(r?.part).toBe('Late Night');
    expect(r?.share).toBe(0.75);
  });
  it('returns null with no plays', () => {
    expect(favoriteListeningTime([])).toBeNull();
  });
});
