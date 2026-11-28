import { describe, expect, it } from 'vitest';
import { allowProviderOnlyLyricMatch, isRequestedSearchLabel, normalizeSearchText } from '../searchQuery';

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
});
