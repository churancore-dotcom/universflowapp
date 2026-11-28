import { fetchLyrics } from '@/lib/lyrics';
import { lyricMatchScore, normalizeSearchText } from '@/lib/searchQuery';
import type { IndexedTrack } from '@/lib/musicIndexer';

const MIN_QUERY_WORDS = 6;
const MAX_CANDIDATES = 8;
const MIN_MATCH = 0.8;

/**
 * For a long natural-language query, verify the strongest provider candidates
 * against their real lyrics. A verified phrase match leads; failures never
 * erase the provider results or block ordinary title/artist searches.
 */
export async function verifyLyricSearchResults(
  query: string,
  tracks: IndexedTrack[],
): Promise<IndexedTrack[]> {
  if (normalizeSearchText(query).split(' ').filter(Boolean).length < MIN_QUERY_WORDS || tracks.length < 2) {
    return tracks;
  }

  const candidates = tracks.slice(0, MAX_CANDIDATES);
  const checked = await Promise.all(candidates.map(async (track, index) => {
    const result = await fetchLyrics(track.artist, track.title, track.duration, track.id);
    const text = [result.plain, ...result.synced.map((line) => line.text)].filter(Boolean).join('\n');
    return { track, index, score: lyricMatchScore(query, text) };
  }));
  const verified = checked.filter((entry) => entry.score >= MIN_MATCH);
  if (!verified.length) return tracks;

  const orderedVerified = verified.sort((a, b) => b.score - a.score || a.index - b.index);
  const leading = new Set(orderedVerified.map((entry) => entry.track.id));
  return [
    ...orderedVerified.map((entry) => entry.track),
    ...tracks.filter((track) => !leading.has(track.id)),
  ];
}
