export type QueueSongIdentity = {
  id?: string | null;
  title?: string | null;
  artist?: string | null;
};

const cleanIdentityPart = (value?: string | null) =>
  (value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|video|audio|lyrics?|lyrical|full song|hd|4k|remaster(?:ed)?|visualizer|mv)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Words that mark a genuinely different recording of the same song. These stay
 * part of the identity so a Reprise, Live or Unplugged cut is never collapsed
 * into the studio version.
 */
const VARIANT_WORDS =
  /\b(reprise|live|unplugged|acoustic|instrumental|karaoke|remix|mix|version|edit|slowed|reverb|lofi|lo-fi|cover|mashup|medley|extended|radio|club|female|male|duet|title track|theme|sped up|bass boosted)\b/g;

/** Extract version markers (from anywhere in the title, including brackets). */
const getVariantTag = (title?: string | null) => {
  const matches = (title || '').toLowerCase().match(VARIANT_WORDS);
  if (!matches) return '';
  return Array.from(new Set(matches.map((m) => m.replace(/[^a-z0-9]+/g, '')))).sort().join('.');
};

/**
 * Human-readable version markers for a title, e.g. "Live · Reprise".
 * Shown in Up Next so two recordings of one song are told apart at a glance.
 */
export const getVersionLabel = (title?: string | null) => {
  const matches = (title || '').toLowerCase().match(VARIANT_WORDS);
  if (!matches) return '';
  const unique = Array.from(new Set(matches.map((m) => m.trim())));
  return unique
    .map((word) => word.replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(' · ');
};

/** Stable content identity across providers (catalog, Audius, and JioSaavn). */
export const getQueueFingerprint = (song: QueueSongIdentity) => {
  const title = cleanIdentityPart(song.title);
  const primaryArtist = cleanIdentityPart((song.artist || '').split(/[,&/]|feat|ft\./i)[0]);
  const variant = getVariantTag(song.title);
  if (title || primaryArtist) return `${title}~${primaryArtist}${variant ? `~${variant}` : ''}`;
  return cleanIdentityPart(song.id) || 'unknown';
};

/** Keep the first occurrence so a selected track's queue position remains stable. */
export const dedupePlayerQueue = <T extends QueueSongIdentity>(songs: T[]): T[] => {
  const seen = new Set<string>();
  return songs.filter((song) => {
    const fingerprint = getQueueFingerprint(song);
    if (seen.has(fingerprint)) return false;
    seen.add(fingerprint);
    return true;
  });
};

export const getNativeQueueMediaId = (song: QueueSongIdentity, index: number) =>
  `q${index}::${getQueueFingerprint(song)}`;

export const findNativeQueueIndex = <T extends QueueSongIdentity>(songs: T[], mediaId: string) => {
  const exact = songs.findIndex((song, index) => getNativeQueueMediaId(song, index) === mediaId);
  if (exact >= 0) return exact;
  const separator = mediaId.indexOf('::');
  const fingerprint = separator >= 0 ? mediaId.slice(separator + 2) : mediaId;
  if (!fingerprint) return -1;
  return songs.findIndex((song) => getQueueFingerprint(song) === fingerprint);
};

/** Keep a delayed queue edit tied to the song that was current when scheduled. */
export const resolveNativeQueueSync = <T extends QueueSongIdentity>(
  songs: T[],
  currentSong: T | null,
): { songs: T[]; currentIndex: number } | null => {
  if (!currentSong) return null;
  const fingerprint = getQueueFingerprint(currentSong);
  const currentIndex = songs.findIndex((song) => getQueueFingerprint(song) === fingerprint);
  return currentIndex >= 0
    ? { songs, currentIndex }
    : { songs: [currentSong], currentIndex: 0 };
};

/**
 * Where Previous goes: always the song before, never a restart while one
 * exists. `null` means there is nothing before, so the current song restarts.
 * In shuffle the song before is only known to the player that shuffled.
 */
export const previousQueueIndex = (
  index: number,
  length: number,
  shuffle: boolean,
  repeat: 'off' | 'all' | 'one',
): number | null => {
  if (length <= 1 || shuffle) return null;
  if (index > 0) return Math.min(index, length) - 1;
  return repeat === 'all' ? length - 1 : null;
};
