import { describe, expect, it } from 'vitest';
import { formatRevenue, parseRevenueRate } from './revenueCurrency';

const now = Date.UTC(2026, 11, 5, 13);
const quote = { result: 'success', base_code: 'INR', rates: { USD: 0.010745 }, time_last_update_unix: now / 1000 - 3600 };

describe('Revenue currency conversion', () => {
  it('converts INR paise to USD using the provider quote, not relabeling INR', () => {
    expect(formatRevenue(100000, 'USD', parseRevenueRate(quote, now))).toBe('$10.75');
    expect(formatRevenue(100000, 'INR', null)).toBe('₹1,000.00');
  });
  it('does not invent dollar values when a quote is unavailable', () => {
    expect(formatRevenue(100000, 'USD', null)).toBe('—');
  });
  it('rejects stale quotes', () => {
    expect(() => parseRevenueRate({ ...quote, time_last_update_unix: now / 1000 - 49 * 3600 }, now)).toThrow();
  });
  it('rejects failed, wrong-base, future and invalid provider rates', () => {
    for (const invalid of [null, { ...quote, result: 'error' }, { ...quote, base_code: 'USD' },
      { ...quote, time_last_update_unix: now / 1000 + 1 }, ...[0, -1, NaN, '0.01'].map(USD => ({ ...quote, rates: { USD } }))]) {
      expect(() => parseRevenueRate(invalid, now)).toThrow();
    }
  });
});