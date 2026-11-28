/** Unicode-safe search normalization: Hindi, Punjabi and other scripts must not disappear. */
export const normalizeSearchText = (value = '') =>
  value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * YouTube Music can match words inside lyrics even when none occur in the
 * title, artist or album. Keep a bounded number of its studio-song matches for
 * natural-language queries instead of replacing them with unrelated songs
 * that happen to share one keyword.
 */
export function allowProviderOnlyLyricMatch(
  query: string,
  providerIndex: number,
  isStudioSong: boolean,
): boolean {
  const words = normalizeSearchText(query).split(' ').filter(Boolean);
  return isStudioSong && providerIndex < 16 && words.length >= 3;
}

/** A version/noise label explicitly present in the query is not spam. */
export function isRequestedSearchLabel(query: string, match: string): boolean {
  const wanted = normalizeSearchText(match);
  return wanted.length > 1 && normalizeSearchText(query).includes(wanted);
}
