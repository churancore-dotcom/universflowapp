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

const MIX_SEARCH_LABEL = /\b(remix|mashup|bootleg|rework|flip)\b/;

/** "A x B" is YouTube-style mashup/remix intent, not a catalogue-album query. */
export function isCollaborationSearch(query: string): boolean {
  return /\s+(?:x|×)\s+/i.test(query.trim());
}

/** These searches must never be replaced by JioSaavn album results. */
export function isYouTubeMixSearch(query: string): boolean {
  return isCollaborationSearch(query) || MIX_SEARCH_LABEL.test(normalizeSearchText(query));
}

/**
 * Popularity weight for remix/mashup results, from YouTube's public view count.
 * Log scale so a 100M-view remix beats a 10K re-upload, but relevance still
 * matters: 1K ≈ 900, 1M ≈ 1800, 100M ≈ 2400, unknown = 0.
 */
export function mixPopularityBonus(views: number | undefined): number {
  const n = Number(views) || 0;
  return n > 0 ? Math.round(Math.log10(n + 1) * 300) : 0;
}

/** Add a remix pass for an "A x B" query while preserving YouTube's own wording first. */
export function youTubeMixSearchQueries(query: string): string[] {
  const q = query.trim();
  return isCollaborationSearch(q) && !MIX_SEARCH_LABEL.test(normalizeSearchText(q)) ? [q, `${q} remix`] : [q];
}

/** Reward a result that credits every side of an "A x B" / "A & B" search. */
export function collaborationBonus(query: string, haystack: string): number {
  const groups = query.trim().split(/\s+(?:x|×|&|and)\s+/i)
    .map((part) => normalizeSearchText(part).replace(/\b(remix|cover|slowed|reverb|sped up|song|songs)\b/g, '').trim())
    .map((part) => part.split(' ').filter((word) => word.length > 2));
  if (groups.length < 2 || groups.some((words) => words.length === 0)) return 0;
  const result = normalizeSearchText(haystack);
  // A both-artist remix must beat an unrelated one-artist studio remix. The
  // latter otherwise wins just from YouTube's studio-recording kind bonus.
  return groups.every((words) => words.some((word) => result.includes(word))) ? 2600 : 0;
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
