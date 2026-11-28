/** Unicode-safe search normalization: Hindi, Punjabi and other scripts must not disappear. */
export const normalizeSearchText = (value = '') =>
  value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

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

/** Reward a result that credits every side of an "A x B" / "A & B" search. */
export function collaborationBonus(query: string, haystack: string): number {
  const groups = query.trim().split(/\s+(?:x|×|&|and)\s+/i)
    .map((part) => normalizeSearchText(part).replace(/\b(remix|cover|slowed|reverb|sped up|song|songs)\b/g, '').trim())
    .map((part) => part.split(' ').filter((word) => word.length > 2));
  if (groups.length < 2 || groups.some((words) => words.length === 0)) return 0;
  const result = normalizeSearchText(haystack);
  return groups.every((words) => words.some((word) => result.includes(word))) ? 900 : 0;
}

/** Long lyric phrases pasted into a title are usually lyric-copy uploads. */
export function lyricStuffingPenalty(query: string, title: string, artistTokenHits: number): number {
  const q = normalizeSearchText(query);
  const t = normalizeSearchText(title);
  if (q.split(' ').length < 6 || t.split(' ').length < 2 || artistTokenHits > 0) return 0;
  return q.includes(t) || t.includes(q) ? 6000 : 0;
}

/** 1 for an exact lyric phrase; otherwise the coverage of meaningful words. */
export function lyricMatchScore(query: string, lyrics: string): number {
  const q = normalizeSearchText(query);
  const text = normalizeSearchText(lyrics);
  if (!q || !text) return 0;
  if (text.includes(q)) return 1;
  const ignored = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'got', 'have', 'i', 'if', 'in', 'is', 'it', 'like', 'me', 'my', 'of', 'on', 'or', 'out', 'that', 'the', 'to', 'we', 'with', 'you', 'your']);
  const words = [...new Set(q.split(' ').filter((word) => word.length > 1 && !ignored.has(word)))];
  if (!words.length) return 0;
  return words.filter((word) => text.includes(word)).length / words.length;
}
