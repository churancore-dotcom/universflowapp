export type RevenueCurrency = 'INR' | 'USD';
export type RevenueRate = { usdPerInr: number; updatedAt: number };
const MAX_RATE_AGE = 48 * 60 * 60 * 1000;

/** Only accept dated provider quotes; never use a guessed fallback for revenue. */
export function parseRevenueRate(value: unknown, now = Date.now()): RevenueRate {
  if (!value || typeof value !== 'object') throw new Error('Invalid exchange rate');
  const data = value as Record<string, unknown>;
  const rates = data['rates'];
  const usd = rates && typeof rates === 'object' ? (rates as Record<string, unknown>)['USD'] : null;
  const timestamp = data['time_last_update_unix'];
  if (data['result'] !== 'success' || data['base_code'] !== 'INR' ||
      typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0 ||
      typeof timestamp !== 'number' || !Number.isFinite(timestamp) ||
      timestamp * 1000 > now || now - timestamp * 1000 > MAX_RATE_AGE) {
    throw new Error('Current INR/USD exchange rate unavailable');
  }
  return { usdPerInr: usd, updatedAt: timestamp * 1000 };
}

export function formatRevenue(paise: number, currency: RevenueCurrency, rate: RevenueRate | null): string {
  if (currency === 'USD' && !rate) return '—';
  const amount = (paise / 100) * (currency === 'USD' ? (rate?.usdPerInr ?? 0) : 1);
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
}