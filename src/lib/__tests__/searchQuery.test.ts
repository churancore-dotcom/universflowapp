import { describe, expect, it } from 'vitest';
import { allowProviderOnlyLyricMatch, collaborationBonus, isRequestedSearchLabel, isYouTubeMixSearch, lyricMatchScore, mixPopularityBonus, lyricStuffingPenalty, normalizeSearchText, youTubeMixSearchQueries } from '../searchQuery';

describe('natural YouTube-style search', () => {
  it('keeps Hindi and Punjabi words instead of normalizing them to nothing', () => {
    expect(normalizeSearchText('सिधु moose वाला')).toBe('सिधु moose वाला');
    expect(normalizeSearchText('ਸਿੱਧੂ ਮੂਸੇਵਾਲਾ')).toBe('ਸਿੱਧੂ ਮੂਸੇਵਾਲਾ');
  });

  it('allows a studio song YouTube matched through a multi-word lyric phrase', () => {
    expect(allowProviderOnlyLyricMatch('clap along if you feel happy', 2, true)).toBe(true);
  });

  it('does not use lyric fallback for a short ambiguous query or a generic video', () => {
    expect(allowProviderOnlyLyricMatch('happy', 2, true)).toBe(false);
    expect(allowProviderOnlyLyricMatch('clap along if you feel happy', 2, false)).toBe(false);
  });

  it('bounds lyric fallback to the provider’s strongest matches', () => {
    expect(allowProviderOnlyLyricMatch('clap along if you feel happy', 16, true)).toBe(false);
  });

  it('recognizes a remix the listener explicitly requested', () => {
    expect(isRequestedSearchLabel('sidhu x karan aujla remix', 'remix')).toBe(true);
    expect(isRequestedSearchLabel('sidhu x karan aujla', 'remix')).toBe(false);
  });

  it('lifts a song crediting both artists in a collaboration search', () => {
    expect(collaborationBonus('sidhu x karan aujla remix', 'Gang Sign Sidhu x Karan Nick Singla')).toBe(2600);
    expect(collaborationBonus('sidhu x karan aujla remix', 'They Know Karan Aujla')).toBe(0);
  });

  it('treats "A x B" and remix searches as YouTube-only mix searches', () => {
    expect(isYouTubeMixSearch('sidhu x karan aujla')).toBe(true);
    expect(isYouTubeMixSearch('daytona remix')).toBe(true);
    expect(isYouTubeMixSearch('karan aujla')).toBe(false);
    expect(youTubeMixSearchQueries('sidhu x karan aujla')).toEqual(['sidhu x karan aujla', 'sidhu x karan aujla remix']);
  });

  it('pushes down a lyric-title copy but not the actual short song title', () => {
    expect(lyricStuffingPenalty('clap along if you feel like a room without a roof', 'Clap Along', 0)).toBe(6000);
    expect(lyricStuffingPenalty('I got my peaches out in Georgia', 'Peaches', 0)).toBe(0);
  });

  it('verifies the real lyric phrase and rejects unrelated keyword overlap', () => {
    const query = 'clap along if you feel like a room without a roof';
    expect(lyricMatchScore(query, 'Because I’m happy\nClap along if you feel like a room without a roof')).toBe(1);
    expect(lyricMatchScore(query, 'A lonely room without any windows')).toBeLessThan(0.8);
  });

  it('ranks a heavily watched remix above a barely watched one', () => {
    expect(mixPopularityBonus(100_000_000)).toBeGreaterThan(mixPopularityBonus(10_000) + 500);
    expect(mixPopularityBonus(undefined)).toBe(0);
  });
});
