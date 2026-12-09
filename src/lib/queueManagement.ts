import { dedupePlayerQueue, getQueueFingerprint, type QueueSongIdentity } from './playerQueue';

export function splitPlaybackQueue<T extends QueueSongIdentity>(queue: T[], current: T | null) {
  const index = current ? queue.findIndex(s => getQueueFingerprint(s) === getQueueFingerprint(current)) : -1;
  return { history: index >= 0 ? queue.slice(0, index) : [], current, upcoming: queue.slice(index + 1) };
}

export function insertPlayNext<T extends QueueSongIdentity>(queue: T[], current: T | null, song: T): T[] {
  if (current && getQueueFingerprint(current) === getQueueFingerprint(song)) return queue;
  const filtered = queue.filter(s => getQueueFingerprint(s) !== getQueueFingerprint(song));
  const index = current ? filtered.findIndex(s => getQueueFingerprint(s) === getQueueFingerprint(current)) : -1;
  if (current && index < 0) return dedupePlayerQueue([current, song, ...filtered]);
  return [...filtered.slice(0, index + 1), song, ...filtered.slice(index + 1)];
}

export function replaceUpcoming<T extends QueueSongIdentity>(queue: T[], current: T | null, upcoming: T[]): T[] {
  const { history } = splitPlaybackQueue(queue, current);
  return dedupePlayerQueue([...history, ...(current ? [current] : []), ...upcoming]);
}

export function moveListItem<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item === undefined) return items;
  next.splice(to, 0, item);
  return next;
}

export function shuffleUpcoming<T>(items: T[], random = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = result[i], b = result[j];
    if (a !== undefined && b !== undefined) { result[i] = b; result[j] = a; }
  }
  return result;
}