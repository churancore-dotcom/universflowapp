import { getQueueFingerprint, type QueueSongIdentity } from './playerQueue';

/** Session-only exclusions survive queue edits; bounded so long sessions stay cheap. */
export class RadioHistory {
  private keys = new Set<string>();
  remember(songs: QueueSongIdentity[]) {
    for (const song of songs) {
      this.keys.add(getQueueFingerprint(song));
      if (song.id) this.keys.add(`id:${song.id}`);
    }
    while (this.keys.size > 2000) {
      const oldest = this.keys.values().next().value;
      if (oldest === undefined) break;
      this.keys.delete(oldest);
    }
  }
  has(song: QueueSongIdentity) {
    return this.keys.has(getQueueFingerprint(song)) || !!(song.id && this.keys.has(`id:${song.id}`));
  }
}

/** Stay close to the current sound, but explore less-used recent radio seeds. */
export function radioSeeds<T extends QueueSongIdentity>(seed: T, queue: T[], index: number, attempts: Map<string, number>): T[] {
  const seen = new Set([getQueueFingerprint(seed)]);
  const recent = queue.slice(Math.max(0, index - 8), index + 1).reverse().filter(song => {
    const key = getQueueFingerprint(song);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  recent.sort((a, b) => (attempts.get(getQueueFingerprint(a)) || 0) - (attempts.get(getQueueFingerprint(b)) || 0));
  return [seed, ...recent.slice(0, 3)];
}

export function unplayedShuffleIndices(index: number, length: number, heard: Set<number>, repeat: 'off' | 'all' | 'one'): number[] {
  const fresh = Array.from({ length }, (_, i) => i).filter(i => i !== index && !heard.has(i));
  if (fresh.length || repeat === 'off') return fresh;
  return Array.from({ length }, (_, i) => i).filter(i => length === 1 || i !== index);
}

export function remapHeardIndices<T extends QueueSongIdentity>(previous: T[], next: T[], heard: Set<number>): Set<number> {
  const keys = new Set([...heard].flatMap(i => previous[i] ? [getQueueFingerprint(previous[i])] : []));
  return new Set(next.flatMap((song, i) => keys.has(getQueueFingerprint(song)) ? [i] : []));
}