/** "Discover" shelf: new songs similar to what a listener saved and played,
 * never songs they already saved or recently heard. Pure + tested. */
export type DiscoverySeed = { title?: string; artist?: string; audio_url?: string };
export type DiscoveryTrack = { id: string; title: string; artist: string };

const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const trackKey = (t: { title?: string; artist?: string }) =>
  `${norm(t.title || '')}|${norm((t.artist || '').split(/,|&| feat\.? | x /i)[0] || '')}`;

/** Alternate saved and played seeds so both signals shape the shelf. */
export function interleaveSeeds<T extends DiscoverySeed>(saved: T[], played: T[], max = 4): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < max && (i < saved.length || i < played.length); i++) {
    for (const s of [saved[i], played[i]]) {
      if (!s?.title || !s.artist || out.length >= max) continue;
      const k = trackKey(s);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
  }
  return out;
}

/** Round-robin the per-seed mixes, dropping anything the listener already knows. */
export function buildDiscoveryShelf<T extends DiscoveryTrack>(mixes: T[][], known: DiscoverySeed[], limit = 20): T[] {
  const knownKeys = new Set(known.map(trackKey));
  const out: T[] = [];
  const longest = Math.max(0, ...mixes.map((m) => m.length));
  for (let i = 0; i < longest && out.length < limit; i++) {
    for (const mix of mixes) {
      const t = mix[i];
      if (!t?.id || !t.title || !t.artist) continue;
      const k = trackKey(t);
      if (knownKeys.has(k)) continue;
      knownKeys.add(k);
      out.push(t);
      if (out.length >= limit) break;
    }
  }
  return out;
}
