import type { IndexedTrack } from './musicIndexer';
import { getStreamBitrateCap } from './userPrefs';


const API = 'https://jiosaavn-api.universflow.workers.dev';

interface SaavnImage {
  url?: string;
  link?: string;
}

interface SaavnDownloadUrl {
  quality?: string;
  url?: string;
  link?: string;
}

interface SaavnSong {
  id?: string;
  name?: string;
  title?: string;
  image?: string | SaavnImage[];
  downloadUrl?: string | SaavnDownloadUrl[];
  artists?: { primary?: Array<{ name?: string }> };
  primaryArtists?: string;
  artist?: string;
  album?: { name?: string } | string;
  duration?: number | string;
  playCount?: number | string;
}

interface SaavnStreamResult {
  streamUrl: string;
  id?: string;
  title: string;
  artist: string;
  album: string;
  duration?: number | string;
  image?: string;
}

const cache = new Map<string, SaavnStreamResult>();
// SPEED: JioSaavn's CDN answers in 150-400ms. An 8s ceiling only ever made a
// dead request hold playback hostage, so we cut it hard and let the caller's
// fallback chain (Audius) take over instead of waiting.
const SEARCH_TIMEOUT_MS = 2500;

// In-flight coalescing: a rail render, a pointerdown prewarm and the tap itself
// all ask for the same query within a few hundred ms. Without this they fired
// three identical network requests.
const inFlight = new Map<string, Promise<unknown | null>>();

// Persisted search cache — on the phone this makes a repeat search instant and
// survives app restarts (the biggest perceived speed win on the APK).
const SEARCH_TTL_MS = 30 * 60 * 1000;
const SEARCH_CACHE_KEY = 'uf_saavn_search_v1';
const searchMem = new Map<string, { data: SaavnSong[]; expiresAt: number }>();
let searchCacheLoaded = false;

function loadSearchCache(): void {
  if (searchCacheLoaded) return;
  searchCacheLoaded = true;
  try {
    const raw = localStorage.getItem(SEARCH_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { data: SaavnSong[]; expiresAt: number }>;
    const now = Date.now();
    Object.entries(parsed).forEach(([k, v]) => {
      if (v?.expiresAt > now && Array.isArray(v.data)) searchMem.set(k, v);
    });
  } catch { /* ignore corrupt cache */ }
}

let persistTimer: number | undefined;
function persistSearchCache(): void {
  if (typeof window === 'undefined') return;
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      const entries = Array.from(searchMem.entries()).slice(-80);
      localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* quota */ }
  }, 400);
}

async function fetchJson(url: string): Promise<unknown | null> {
  const existing = inFlight.get(url);
  if (existing) return existing;
  const p = (async () => {
    const controller = new AbortController();
    const timeout = globalThis.setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      globalThis.clearTimeout(timeout);
      inFlight.delete(url);
    }
  })();
  inFlight.set(url, p);
  return p;
}

export async function searchSongs(query: string, limit = 20, page = 1): Promise<SaavnSong[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  loadSearchCache();
  const safePage = Math.max(1, Math.floor(page));
  const key = `${q.toLowerCase()}|${limit}|${safePage}`;
  const hit = searchMem.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  try {
    const data = await fetchJson(`${API}/api/search/songs?query=${encodeURIComponent(q)}&limit=${limit}&page=${safePage}`) as { data?: { results?: SaavnSong[] } } | null;
    const results = Array.isArray(data?.data?.results) ? data.data.results : [];
    if (results.length) {
      searchMem.set(key, { data: results, expiresAt: Date.now() + SEARCH_TTL_MS });
      persistSearchCache();
    }
    return results;
  } catch {
    return [];
  }
}

function decodeEntities(value = ''): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function bestImage(images: SaavnSong['image']): string | undefined {
  if (!images) return undefined;
  if (typeof images === 'string') return images;
  if (Array.isArray(images)) {
    const last = images[images.length - 1];
    return last?.url || last?.link;
  }
  return undefined;
}

/**
 * Pick the audio variant that honours the user's quality preference.
 * JioSaavn exposes 12/48/96/160/320 kbps; we choose the highest variant that
 * still fits under the selected tier's bitrate cap (Saver ≈96, Normal ≈160,
 * High/Ultra → 320) instead of always grabbing 320 kbps.
 */
function bestAudio(downloadUrl: SaavnSong['downloadUrl'], capBps?: number): string | undefined {
  if (!downloadUrl) return undefined;
  if (typeof downloadUrl === 'string') return downloadUrl;
  if (Array.isArray(downloadUrl)) {
    const capKbps = Math.max(48, Math.round((capBps ?? getStreamBitrateCap()) / 1000));
    // JioSaavn has no 256 kbps rendition. Treat the app's High tier as the
    // provider's next available quality (320) instead of silently dropping to
    // 160; Saver and Normal remain strictly capped at 96/160.
    const providerCapKbps = capKbps >= 256 ? 320 : capKbps;
    const parsed = downloadUrl
      .map((u) => ({ u, kbps: Number(String(u.quality ?? '').replace(/[^0-9]/g, '')) || 0 }))
      .filter((e) => !!(e.u.url || e.u.link));
    const withBitrate = parsed.filter((e) => e.kbps > 0).sort((a, b) => a.kbps - b.kbps);
    if (withBitrate.length) {
      const underCap = withBitrate.filter((e) => e.kbps <= providerCapKbps);
      const chosen = (underCap.length ? underCap[underCap.length - 1] : withBitrate[0]).u;
      return chosen.url || chosen.link;
    }
    const last = parsed[parsed.length - 1]?.u ?? downloadUrl[downloadUrl.length - 1];
    return last?.url || last?.link;
  }
  return undefined;
}


function primaryArtists(song: SaavnSong): string {
  const primary = song?.artists?.primary;
  if (Array.isArray(primary) && primary.length) {
    return primary.map((a) => a.name).filter(Boolean).join(', ');
  }
  if (typeof song?.primaryArtists === 'string') return song.primaryArtists;
  return song?.artist || '';
}

function albumName(album: SaavnSong['album']): string {
  if (!album) return '';
  return typeof album === 'string' ? album : album.name || '';
}

const clean = (value = '') => decodeEntities(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

const SPAM_TRACK_PATTERNS = [
  /\b(top|best)\s*\d+\b/i,
  /\b\d+\s*(top|best|hit|hits|songs)\b/i,
  /\b(non\s*stop|jukebox|mashup|medley|playlist|compilation|collection|mixtape|full\s*album|all\s*songs)\b/i,
  /\b(sped\s*up|slowed(\s*\+?\s*reverb)?|nightcore|8\s*d|bass\s*boost(ed)?|reverb(ed)?)\b/i,
  /\b(karaoke|instrumental|backing\s*track|cover(\s*by)?|unofficial|tribute|ai\s*cover|ai\s*voice)\b/i,
  /\b(lyric\s*video|with\s*lyrics?|tutorial|reaction|whatsapp\s*status|ringtone|bgm|loop(ed)?|tiktok\s*version|reels?\s*version|shorts?)\b/i,
  /\b\d+\s*(hour|hours|hr|hrs|minute|minutes|min)\b/i,
  /\b(dj\s*remix|club\s*mix|extended\s*mix|edm\s*remix|trap\s*remix|phonk\s*remix)\b/i,
];

function numericPlayCount(value: SaavnSong['playCount']): number | undefined {
  const n = typeof value === 'number' ? value : Number(String(value || '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function looksSpammy(song: SaavnSong, query = ''): boolean {
  const name = song.name || song.title || '';
  const artist = primaryArtists(song);
  const haystack = `${name} ${artist} ${albumName(song.album)}`;
  const duration = typeof song.duration === 'number' ? song.duration : Number(song.duration) || 0;
  
  // Reasonable song length: 60s to 11m
  if (duration && (duration < 60 || duration > 660)) return true;
  
  // Generic "Originals" artist check - common for low-quality automated uploads
  const artistNorm = artist.toLowerCase().trim();
  if (artistNorm === 'original' || artistNorm === 'originals') return true;
  
  // Never surface synthetic voice/copycat uploads, even when requested.
  if (/\b(ai\s*cover|ai\s*voice|deepfake)\b/i.test(haystack)) return true;
  // A deliberately searched remix/cover/version is a valid destination.
  return SPAM_TRACK_PATTERNS.some((pattern) => pattern.test(haystack) && !pattern.test(query));
}

function scoreSong(song: SaavnSong, title: string, artist = ''): number {
  const songTitle = clean(song?.name || song?.title || '');
  const songArtist = clean(primaryArtists(song));
  const wantedTitle = clean(title);
  const wantedArtist = clean(artist);
  const titleScore = songTitle === wantedTitle
    ? 100
    : songTitle.includes(wantedTitle) || wantedTitle.includes(songTitle)
      ? 65
      : 0;
  const artistScore = wantedArtist && songArtist.includes(wantedArtist) ? 35 : 0;
  return titleScore + artistScore + Math.min(20, Math.log10(Math.max(1, Number(song?.playCount) || 1)) * 4);
}

function isConfidentMatch(song: SaavnSong, title: string, artist = ''): boolean {
  const songTitle = clean(song?.name || song?.title || '');
  const songArtist = clean(primaryArtists(song));
  const wantedTitle = clean(title);
  const wantedArtist = clean(artist);

  if (!songTitle || !wantedTitle) return false;
  const titleMatches = songTitle === wantedTitle || songTitle.includes(wantedTitle) || wantedTitle.includes(songTitle);
  if (!titleMatches) return false;

  // Loosened: prefer instant CORS-clean JioSaavn CDN playback over a YouTube
  // fallback that will hit IP-blocked edge functions on web. If artists don't
  // overlap, still accept an exact title match. Otherwise a low score (>=45)
  // is enough — we would rather stream a plausible match instantly than stall.
  if (wantedArtist && songArtist && !songArtist.includes(wantedArtist)
      && !wantedArtist.split(' ').some((tok) => tok.length > 2 && songArtist.includes(tok))) {
    return songTitle === wantedTitle;
  }

  return scoreSong(song, title, artist) >= 45;
}

/**
 * Search JioSaavn and return results in IndexedTrack shape so the existing
 * Search UI and ranking code can consume them unchanged.
 */
export async function searchSongsAsTracks(query: string, limit = 30, page = 1): Promise<IndexedTrack[]> {
  const results = await searchSongs(query, Math.min(40, limit), page);
  return (results || [])
    .filter((song) => !looksSpammy(song, query))
    .map((song): IndexedTrack | null => {
      if (!song?.id) return null;
      const audio = bestAudio(song.downloadUrl);
      return {
        id: `saavn-${song.id}`,
        title: decodeEntities(song.name || song.title || ''),
        artist: decodeEntities(primaryArtists(song)),
        album: decodeEntities(albumName(song.album)),
        cover_url: bestImage(song.image),
        duration: typeof song.duration === 'number' ? song.duration : Number(song.duration) || undefined,
        audio_url: audio || 'resolving',
        listeners: numericPlayCount(song.playCount),
      };
    })
    .filter((t): t is IndexedTrack => !!t && !!t.title && !!t.artist);
}

/**
 * Fetch enough real provider pages to satisfy a deep search. Page one stays
 * independently cached, while later pages are requested only for scrolling or
 * resilient-search enrichment.
 */
export async function searchSongsAsTracksPaged(query: string, limit = 80): Promise<IndexedTrack[]> {
  const pageSize = Math.min(40, Math.max(10, limit));
  const pageCount = Math.min(8, Math.max(1, Math.ceil(limit / pageSize)));
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, index) => searchSongsAsTracks(query, pageSize, index + 1)),
  );
  const seen = new Set<string>();
  const out: IndexedTrack[] = [];
  for (const track of pages.flat()) {
    const fingerprint = `${clean(track.title)}~${clean(track.artist).split(' ')[0] || ''}`;
    if (!fingerprint || seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

export async function getSongStreamUrl(songId: string, opts: { forceRefresh?: boolean; bitrateCap?: number } = {}) {
  // Strip our own prefix if caller forgot
  const id = songId.startsWith('saavn-') ? songId.slice(6) : songId;
  const cap = opts.bitrateCap ?? getStreamBitrateCap();
  // Quality tier is part of the identity of a stream URL — never serve a
  // cached 320 kbps link to a Saver-tier listener (or vice versa).
  const cacheKey = `${id}@${cap}`;
  if (!opts.forceRefresh && cache.has(cacheKey)) return cache.get(cacheKey);

  try {
    const data = await fetchJson(`${API}/api/songs/${id}`) as { data?: SaavnSong[] | SaavnSong } | null;
    const song = Array.isArray(data?.data) ? data.data[0] : data?.data;
    if (!song) return null;

    const streamUrl = bestAudio(song.downloadUrl, cap);
    if (!streamUrl) return null;

    const result = {
      streamUrl,
      id: song.id,
      title: decodeEntities(song.name || ''),
      artist: decodeEntities(primaryArtists(song)),
      album: decodeEntities(albumName(song.album)),
      duration: song.duration,
      image: bestImage(song.image),
    };

    cache.set(cacheKey, result);
    if (cache.size > 60) {
      const firstKey = cache.keys().next().value;
      if (firstKey !== undefined) cache.delete(firstKey);
    }
    return result;
  } catch {
    return null;
  }
}

export async function findSongStreamUrl(title: string, artist = '', opts: { forceRefresh?: boolean; bitrateCap?: number } = {}) {
  const query = [title, artist].filter(Boolean).join(' ').trim();
  if (query.length < 2) return null;

  const results = await searchSongs(query, 8);
  const best = (results || [])
    .filter((song): song is SaavnSong & { id: string } => !!song?.id)
    .filter((song) => !looksSpammy(song))
    .sort((a, b) => scoreSong(b, title, artist) - scoreSong(a, title, artist))[0];
  if (!best?.id) return null;
  if (!isConfidentMatch(best, title, artist)) return null;

  const cap = opts.bitrateCap ?? getStreamBitrateCap();
  const direct = bestAudio(best.downloadUrl, cap);
  if (direct && !opts.forceRefresh) {
    const result = {
      streamUrl: direct,
      id: best.id,
      title: decodeEntities(best.name || best.title || title),
      artist: decodeEntities(primaryArtists(best) || artist),
      album: decodeEntities(albumName(best.album)),
      duration: best.duration,
      image: bestImage(best.image),
    };
    cache.set(`${best.id}@${cap}`, result);
    return result;
  }

  return getSongStreamUrl(best.id, { ...opts, bitrateCap: cap });
}


export function prefetchSong(songId: string) {
  const id = songId.startsWith('saavn-') ? songId.slice(6) : songId;
  const cacheKey = `${id}@${getStreamBitrateCap()}`;
  if (!cache.has(cacheKey)) void getSongStreamUrl(id);
}


export function preloadNext(queue: Array<{ id?: string }>, currentIndex: number) {
  const next = queue[currentIndex + 1];
  if (next?.id) prefetchSong(next.id);
}
