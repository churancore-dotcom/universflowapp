import { supabase } from '@/integrations/supabase/client';
import { findSongStreamUrl } from '@/lib/jiosaavn';
import { getCachedStream as getYtmCached, setCachedStream as setYtmCached, invalidateStream as invalidateYtmCached, invalidateStreamUrl as invalidateYtmCachedByUrl } from '@/lib/ytmStreamCache';
import { withRequestLock, isInFailureCooldown, markRequestFailed, clearRequestFailure } from '@/lib/requestLock';
import { Capacitor } from '@capacitor/core';
import { recordPerfEvent } from '@/lib/perfMonitor';
import { isYouTubeMixSearch, youTubeMixSearchQueries } from '@/lib/searchQuery';
import { RELEASE_REFRESH_MS } from '@/lib/releaseRefreshPolicy';

/**
 * Resolver health telemetry. Every stream-resolution racer reports its own
 * outcome + latency so the admin Performance panel can show which source is
 * actually carrying playback and which one is failing, instead of guessing.
 */
/** Thrown when a fallback source is intentionally skipped — not a failure. */
class SourceSkipped extends Error { constructor() { super('skipped'); } }

function trackResolver<T extends { success?: boolean; streamUrl?: string } | null>(
  source: string,
  trackId: string,
  promise: Promise<T>,
): Promise<T> {
  const started = Date.now();
  return promise.then(
    (result) => {
      const ok = !!result?.streamUrl;
      noteSourceResult(source, ok);
      recordPerfEvent({
        event_type: ok ? 'resolve_hit' : 'resolve_miss',
        severity: 'info',
        source,
        track_id: trackId,
        latency_ms: Date.now() - started,
      });
      return result;
    },
    (err) => {
      if (err instanceof SourceSkipped) throw err;
      noteSourceResult(source, false);
      recordPerfEvent({
        event_type: 'resolve_error',
        severity: 'warn',
        source,
        track_id: trackId,
        latency_ms: Date.now() - started,
        message: String((err as Error)?.message || err).slice(0, 180),
      });
      throw err;
    },
  );
}

/**
 * CIRCUIT BREAKER — when a resolver source is hard-down (e.g. the YouTube
 * extractor being IP-blocked from the datacenter) every play attempt otherwise
 * keeps a slow racer alive for its full timeout and burns the invoke gate.
 * After 3 consecutive failures we skip that source for 3 minutes so the fast
 * sources (JioSaavn / caches) decide playback immediately.
 */
const breaker = new Map<string, { fails: number; openUntil: number }>();
const BREAKER_TRIP = 3;
const BREAKER_OPEN_MS = 3 * 60 * 1000;

function isSourceDown(source: string): boolean {
  const state = breaker.get(source);
  return !!state && state.openUntil > Date.now();
}

function noteSourceResult(source: string, ok: boolean) {
  if (ok) {
    breaker.delete(source);
    return;
  }
  const state = breaker.get(source) || { fails: 0, openUntil: 0 };
  state.fails += 1;
  if (state.fails >= BREAKER_TRIP) {
    state.openUntil = Date.now() + BREAKER_OPEN_MS;
    state.fails = 0;
  }
  breaker.set(source, state);
}


export interface IndexedTrack {
  id: string;
  title: string;
  artist: string;
  audio_url?: string;
  album?: string;
  cover_url?: string;
  duration?: number;
  listeners?: number;
  rank?: number;
  videoId?: string;
  /** 'song' = official audio (YT Music Songs shelf), 'video' = generic music video. */
  kind?: 'song' | 'video';
  /** Verified release/upload time (seconds) for New Releases. */
  published?: number;
}


interface IndexedTracksResponse {
  success: boolean;
  results?: IndexedTrack[];
  error?: string;
}

interface ResolveTrackResponse {
  success: boolean;
  streamUrl?: string;
  videoId?: string;
  duration?: number;
  title?: string;
  artist?: string;
  cover_url?: string;
  error?: string;
  fallback?: boolean;
}

interface YoutubeSearchResponse {
  success: boolean;
  results?: IndexedTrack[];
  error?: string;
}

interface YoutubeNewReleasesResponse {
  success: boolean;
  results?: IndexedTrack[];
  error?: string;
}

// ── Persistent stream cache (localStorage + memory) ──
// Memory cache for instant hits, localStorage for survival across reloads.
// TTL is 55min because most CDN signed URLs from the resolver are valid ~1h.
const streamCache = new Map<string, { url: string; expiresAt: number; meta?: Partial<ResolveTrackResponse> }>();
const inFlightResolutions = new Map<string, Promise<ResolveTrackResponse>>();
const STREAM_CACHE_TTL = 55 * 60 * 1000; // 55 min
const VOLATILE_STREAM_CACHE_TTL = 20 * 60 * 1000; // public mirror URLs go stale much faster
const LS_KEY = 'uf_stream_cache_v3';
const LS_MAX_ENTRIES = 200;
const SEARCH_CACHE_TTL = 20 * 60 * 1000;
const SEARCH_LS_KEY = 'uf_indexed_search_cache_v9_lyrics_remix_unicode';
const searchCache = new Map<string, { data: IndexedTrack[]; expiresAt: number }>();

function makeCacheKey(artist: string, title: string) {
  return `${artist.toLowerCase().trim()}::${title.toLowerCase().trim()}`;
}

// Hydrate from localStorage on module load (one-time)
(function hydrateFromLocalStorage() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { url: string; expiresAt: number; meta?: unknown }>;
    const now = Date.now();
    for (const [key, val] of Object.entries(parsed)) {
      if (val?.expiresAt > now && val?.url) streamCache.set(key, val as any);
    }
  } catch { /* ignore corrupted cache */ }
})();

(function hydrateSearchCache() {
  try {
    const raw = localStorage.getItem(SEARCH_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { data: IndexedTrack[]; expiresAt: number }>;
    const now = Date.now();
    Object.entries(parsed).forEach(([key, val]) => {
      if (val?.expiresAt > now && Array.isArray(val.data)) searchCache.set(key, val);
    });
  } catch { /* ignore corrupted cache */ }
})();

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function persistCache() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      // Trim to most recent N entries by expiresAt to stay under quota
      const entries = Array.from(streamCache.entries())
        .filter(([, v]) => v.expiresAt > Date.now())
        .sort((a, b) => b[1].expiresAt - a[1].expiresAt)
        .slice(0, LS_MAX_ENTRIES);
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* quota errors etc — ignore */ }
  }, 1500);
}

function persistSearchCache() {
  try {
    const entries = Array.from(searchCache.entries())
      .filter(([, v]) => v.expiresAt > Date.now())
      .sort((a, b) => b[1].expiresAt - a[1].expiresAt)
      .slice(0, 80);
    localStorage.setItem(SEARCH_LS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* ignore quota */ }
}

/** Drop expired entries, then oldest, so in-memory caches can't grow forever. */
function pruneCache<V extends { expiresAt: number }>(map: Map<string, V>, max: number) {
  if (map.size <= max) return;
  const now = Date.now();
  for (const [k, v] of map) if (v.expiresAt <= now) map.delete(k);
  while (map.size > max) { const oldest = map.keys().next().value; if (oldest === undefined) break; map.delete(oldest); }
}

function searchKey(source: string, query: string, limit: number) {
  return `${source}:${limit}:${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

async function cachedSearch(key: string, fetcher: () => Promise<IndexedTrack[]>): Promise<IndexedTrack[]> {
  const hit = searchCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  const data = await fetcher();
  searchCache.delete(key);
  searchCache.set(key, { data, expiresAt: Date.now() + SEARCH_CACHE_TTL });
  pruneCache(searchCache, 80);
  persistSearchCache();
  return data;
}

function getCachedStream(key: string): { url: string; meta?: Partial<ResolveTrackResponse> } | null {
  const hit = streamCache.get(key);
  if (!hit || hit.expiresAt < Date.now()) { streamCache.delete(key); return null; }
  if (isKnownBrokenStreamUrl(hit.url)) { streamCache.delete(key); return null; }
  return { url: hit.url, meta: hit.meta };
}

function setCachedStream(key: string, url: string, meta?: Partial<ResolveTrackResponse>) {
  if (isKnownBrokenStreamUrl(url)) return;
  const ttl = isVolatileMirrorStream(url) ? VOLATILE_STREAM_CACHE_TTL : STREAM_CACHE_TTL;
  streamCache.delete(key);
  streamCache.set(key, { url, expiresAt: Date.now() + ttl, meta });
  pruneCache(streamCache, 400);
  persistCache();
}

/**
 * Drop every cached stream URL. Called when the user changes the audio quality
 * tier so the new bitrate applies to the very next track instead of silently
 * replaying URLs resolved under the old setting.
 */
export function clearStreamCache(): void {
  streamCache.clear();
  try { persistCache(); } catch { /* ignore */ }
}


function isKnownBrokenStreamUrl(url?: string | null) {
  // `yt-video:` is an iframe fallback marker, not an audio stream. Keeping it
  // in the stream cache makes the player bypass real extraction on future plays,
  // so Premium WebAudio EQ/effects stay stuck forever.
  if (!url) return false;
  if (url.startsWith('yt-video:')) return true;
  return false;
}

function isVolatileMirrorStream(url?: string | null) {
  if (!url) return false;
  return url.includes('/latest_version')
    || url.includes('/videoplayback')
    || url.includes('proxy.piped.')
    || url.includes('googlevideo.com');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, timeoutMs);
    promise
      .then((value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(fallback);
      });
  });
}

function isSafeSharedCachedStream(url?: string | null) {
  if (!url) return false;
  // `yt-video:` is only an iframe fallback marker, not an audio stream. If we
  // return it from the shared DB cache, the player bypasses the HTMLAudio path
  // and the WebAudio equalizer can NEVER attach. Always keep resolving until we
  // get a real http(s)/blob stream; use `yt-video:` only as the final fallback.
  if (url.startsWith('yt-video:')) return false;
  // Public proxy URLs can expire or start returning bot-check HTML within minutes.
  // The edge resolver must re-probe those live instead of trusting shared DB cache.
  if (isVolatileMirrorStream(url)) return false;
  return true;
}

// Try to grab a cached audio_url directly from the DB (stream_songs table) before
// hitting the edge function. This is shared across ALL users — instant warm cache.
//
// Batches concurrent lookups within a 20ms window into a single `.in()` query so
// prefetching a queue of N tracks costs 1 round-trip instead of N (fixes the
// Sentry N+1 on `stream_songs`).
type DbCacheRow = {
  audio_url: string | null;
  title: string | null;
  artist: string | null;
  cover_url: string | null;
  duration: number | null;
  last_seen_at: string;
};
type PendingLookup = {
  artist: string;
  title: string;
  resolve: (r: ResolveTrackResponse | null) => void;
};
let dbLookupQueue: PendingLookup[] = [];
let dbLookupTimer: ReturnType<typeof setTimeout> | null = null;

function rowToResponse(row: DbCacheRow, artist: string, title: string): ResolveTrackResponse | null {
  if (!row.audio_url) return null;
  if (!isSafeSharedCachedStream(row.audio_url)) return null;
  if (isKnownBrokenStreamUrl(row.audio_url)) return null;
  const ageMs = Date.now() - new Date(row.last_seen_at).getTime();
  if (ageMs > 4 * 60 * 60 * 1000) return null;
  return {
    success: true,
    streamUrl: row.audio_url,
    title: row.title || title,
    artist: row.artist || artist,
    cover_url: row.cover_url || undefined,
    duration: row.duration || undefined,
  };
}

async function flushDbLookupQueue() {
  const batch = dbLookupQueue;
  dbLookupQueue = [];
  dbLookupTimer = null;
  if (batch.length === 0) return;

  // Deduplicate identical (artist,title) pairs so N players prefetching the same
  // track produce one row-result reused across all waiters.
  const uniqueArtists = Array.from(new Set(batch.map((b) => b.artist)));
  const uniqueTitles = Array.from(new Set(batch.map((b) => b.title)));

  try {
    const { data } = await supabase
      .from('stream_songs')
      .select('audio_url, title, artist, cover_url, duration, last_seen_at')
      .in('artist', uniqueArtists)
      .in('title', uniqueTitles)
      .order('last_seen_at', { ascending: false });

    const rows = (data || []) as DbCacheRow[];
    // Newest-first index by (artist|title)
    const byKey = new Map<string, DbCacheRow>();
    for (const row of rows) {
      const key = `${(row.artist || '').toLowerCase()}|${(row.title || '').toLowerCase()}`;
      if (!byKey.has(key)) byKey.set(key, row);
    }

    for (const item of batch) {
      const key = `${item.artist.toLowerCase()}|${item.title.toLowerCase()}`;
      const row = byKey.get(key);
      item.resolve(row ? rowToResponse(row, item.artist, item.title) : null);
    }
  } catch {
    for (const item of batch) item.resolve(null);
  }
}

async function tryDbCachedStream(artist: string, title: string): Promise<ResolveTrackResponse | null> {
  return new Promise<ResolveTrackResponse | null>((resolve) => {
    dbLookupQueue.push({ artist, title, resolve });
    if (!dbLookupTimer) {
      dbLookupTimer = setTimeout(() => { void flushDbLookupQueue(); }, 20);
    }
    // Flush eagerly if the batch is getting large (queue prefetch of 30+ tracks).
    if (dbLookupQueue.length >= 25) {
      if (dbLookupTimer) { clearTimeout(dbLookupTimer); dbLookupTimer = null; }
      void flushDbLookupQueue();
    }
  });
}

// ── Edge concurrency gate ────────────────────────────────────────────────────
// Home renders 4+ rails, each pre-warming several tracks, and every warm fans
// out to 2 edge functions. Unthrottled that is 40+ simultaneous invokes: the
// browser/edge drops them ("Failed to fetch"), which is exactly what shows up
// in the monitor as a low playback-success rate and a high error rate.
// Foreground (a real tap) always jumps ahead of background pre-warms.
type Priority = 'high' | 'low';
const MAX_EDGE_CONCURRENCY = 4;
let activeEdgeCalls = 0;
const edgeWaiters: { priority: Priority; run: () => void }[] = [];

function pumpEdgeQueue() {
  while (activeEdgeCalls < MAX_EDGE_CONCURRENCY && edgeWaiters.length) {
    let idx = edgeWaiters.findIndex((w) => w.priority === 'high');
    if (idx === -1) idx = 0;
    const [next] = edgeWaiters.splice(idx, 1);
    activeEdgeCalls += 1;
    next.run();
  }
}

function acquireEdgeSlot(priority: Priority): Promise<void> {
  if (activeEdgeCalls < MAX_EDGE_CONCURRENCY) {
    activeEdgeCalls += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    edgeWaiters.push({ priority, run: resolve });
  });
}

function releaseEdgeSlot() {
  activeEdgeCalls = Math.max(0, activeEdgeCalls - 1);
  pumpEdgeQueue();
}

async function invokeGated<T>(
  functionName: string,
  body: Record<string, unknown>,
  priority: Priority,
): Promise<{ data: T | null; error: { message?: string } | null }> {
  await acquireEdgeSlot(priority);
  try {
    // One retry for pure transport failures ("Failed to fetch"): those are
    // connection-pool casualties, not real resolver misses.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const startedAt = Date.now();
      const { data, error } = await supabase.functions.invoke(functionName, { body });
      const transport = /failed to fetch|network|load failed/i.test(error?.message || '');
      // Feed the on-device diagnostics panel: every attempt, its outcome and
      // whether a retry rescued it.
      recordPerfEvent({
        event_type: error ? 'edge_call_error' : 'edge_call_ok',
        severity: error ? (transport && attempt === 0 ? 'info' : 'warn') : 'info',
        source: functionName,
        latency_ms: Date.now() - startedAt,
        message: error?.message ?? null,
        details: { attempt: attempt + 1, retried: attempt > 0, priority },
      });
      if (!error || !transport || attempt === 1) {
        return { data: (data ?? null) as T | null, error: error as { message?: string } | null };
      }
      await new Promise((r) => setTimeout(r, 250 + Math.random() * 250));
    }

    return { data: null, error: { message: 'Function request failed' } };
  } finally {
    releaseEdgeSlot();
  }
}

async function requestFunction<T>(
  functionName: string,
  body: Record<string, unknown>,
  requireSuccess = false,
  priority: Priority = 'high',
): Promise<T> {
  const { data, error } = await invokeGated<T & { success?: boolean; error?: string }>(functionName, body, priority);

  if (error) {
    throw new Error(error.message || 'Function request failed');
  }

  if (requireSuccess && !data?.success) {
    throw new Error(data?.error || 'Function request failed');
  }

  return data as T;
}

async function requestIndexer<T>(body: Record<string, unknown>, priority: Priority = 'high'): Promise<T> {
  return requestFunction<T>('music-indexer', body, true, priority);
}

// ── Public API ──

export async function searchIndexedTracks(query: string, limit = 50): Promise<IndexedTrack[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  return cachedSearch(searchKey('indexer', q, limit), async () => {
    const data = await requestIndexer<IndexedTracksResponse>({
      action: 'search',
      query: q,
      limit,
    });
    return Array.isArray(data.results) ? data.results : [];
  });
}

/**
 * Rotating salt for *feed* surfaces (taste shelves, charts, hero).
 *
 * The search cache survives reloads for 20 minutes and every feed key is a
 * fixed string, so Home used to re-render a byte-identical set of rails all
 * day. Feed callers mix this salt into their cache key so the computed feed
 * rotates on a ~30 minute cadence (and once per fresh session), while
 * user-typed searches keep their fast, stable cache key.
 */
const SESSION_SALT = (() => {
  try {
    const k = 'uf_feed_session_salt';
    const prev = Number(sessionStorage.getItem(k) || '');
    if (Number.isFinite(prev) && prev > 0) return prev;
    const next = Math.floor(Math.random() * 1000);
    sessionStorage.setItem(k, String(next));
    return next;
  } catch {
    return Math.floor(Math.random() * 1000);
  }
})();

export function feedRotationSalt(): string {
  const bucket = Math.floor(Date.now() / (30 * 60 * 1000));
  return `${bucket}-${SESSION_SALT}`;
}

/**
 * DEEP MODE — YouTube Music catalogue search.
 *
 * Search runs server-side (that part is not IP-blocked); the *stream* for these
 * results is resolved entirely on the device by NativeYouTubeResolver, so these
 * rows are only surfaced where a native player exists. On web they would be
 * unplayable rows, which is worse than a shorter list.
 */
async function searchYouTubeDeepTracks(q: string, limit: number): Promise<IndexedTrack[]> {
  if (limit <= 0) return [];
  try {
    const { isNativePlayerAvailable } = await import('./nativePlayer');
    if (!isNativePlayerAvailable()) return [];
    const { supabase } = await import('@/integrations/supabase/client');
    const { data, error } = await supabase.functions.invoke<IndexedTracksResponse>('yt-music-search', {
      body: { query: q, limit: Math.min(40, limit), depth: 'fast' },
    });
    if (error || !data?.success || !Array.isArray(data.results)) return [];
    return data.results
      .filter((t) => t && t.title && (t.videoId || t.audio_url))
      .map((t) => ({
        ...t,
        id: t.id || (t.videoId ? `ytm-${t.videoId}` : t.title),
        audio_url: t.audio_url || (t.videoId ? `yt-video:${t.videoId}` : undefined),
        cover_url: t.cover_url
          || (t.videoId ? `https://i.ytimg.com/vi/${t.videoId}/maxresdefault.jpg` : undefined),
      }));
  } catch {
    return [];
  }
}

/**
 * Catalog search — JioSaavn + Audius + (deep) YouTube Music, in parallel.
 *
 * JioSaavn and Audius return a *directly playable* audio URL inside the search
 * response, so a tap on those needs zero extra resolution calls. YouTube fills
 * whatever those two do not cover, which is what closes the catalogue gaps on
 * rare, regional, and long-tail songs.
 *
 * The exported name is unchanged so every rail/search caller keeps working.
 */
export async function searchYouTubeMusicTracks(
  query: string,
  limit = 50,
  cacheBust?: string,
  _depth: 'fast' | 'deep' = 'fast',
): Promise<IndexedTrack[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const key = searchKey('catalog-v11', cacheBust ? `${q}#${cacheBust}` : q, limit);
  return cachedSearch(key, async () => {
    const saavnLimit = Math.min(240, limit);
    // "A x B" / remix searches are YouTube-only: JioSaavn answers them with an
    // unrelated album of plain originals, which buried the real remixes.
    if (isYouTubeMixSearch(q)) {
      const sets = await Promise.all(youTubeMixSearchQueries(q).map((v) => searchYouTubeDeepTracks(v, Math.min(40, limit))));
      // Never fall back to JioSaavn here: its answer is an unrelated album of
      // plain originals, which is worse than an empty list.
      const { isAiOrSpamTrack } = await import('./railQuality');
      return mergeTrackSources(...sets.map((s) => s.filter((t) => !isAiOrSpamTrack(t)))).slice(0, limit);
    }
    const [saavn, deepYt] = await Promise.all([
      import('./jiosaavn').then((m) => (
        saavnLimit > 40
          ? m.searchSongsAsTracksPaged(q, saavnLimit)
          : m.searchSongsAsTracks(q, saavnLimit)
      )).catch(() => []),
      searchYouTubeDeepTracks(q, Math.min(40, limit)),
    ]);
    // Unknown-uploader catalogs (Audius) are no longer mixed into search: they
    // filled thin results with non-viral / AI-made uploads.
    const { isAiOrSpamTrack } = await import('./railQuality');
    const real = (l: IndexedTrack[]) => l.filter((t) => !isAiOrSpamTrack(t));
    if (deepYt.length) return mergeTrackSources(real(deepYt), real(saavn)).slice(0, limit);
    return real(saavn).slice(0, limit);
  });
}

/**
 * Interleave sources so neither one dominates the list, de-duplicating on
 * title+artist so the same song from both providers appears once.
 */
function mergeTrackSources(...lists: IndexedTrack[][]): IndexedTrack[] {
  const seen = new Set<string>();
  const out: IndexedTrack[] = [];
  const fingerprint = (t: IndexedTrack) =>
    `${(t.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}|${(t.artist || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24)}`;
  const max = Math.max(...lists.map((l) => l.length), 0);
  for (let i = 0; i < max; i += 1) {
    for (const list of lists) {
      const track = list[i];
      if (!track) continue;
      const fp = fingerprint(track);
      if (!fp || fp === '|' || seen.has(fp)) continue;
      seen.add(fp);
      out.push(track);
    }
  }
  return out;
}

const countryChartCache = new Map<string, { data: IndexedTrack[]; expiresAt: number }>();

/** Real national chart → playable tracks (JioSaavn match per title+artist). */
async function countryChartTracks(cc: string, limit: number): Promise<IndexedTrack[]> {
  const key = `${cc}:${limit}`;
  const hit = countryChartCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  try {
    const [{ getCountryChart }, { searchSongsAsTracks }] = await Promise.all([
      import('./countryCharts.functions'),
      import('./jiosaavn'),
    ]);
    const chart = await getCountryChart({ data: { cc: cc.toLowerCase(), limit: Math.min(100, Math.max(10, limit)) } });
    const norm = (v: string) => v.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, '');
    const matched = await Promise.all(chart.map(async (entry) => {
      const results = await searchSongsAsTracks(`${entry.title} ${entry.artist.split(/[,&]/)[0]}`, 5).catch(() => []);
      const want = norm(entry.title);
      const firstArtist = norm(entry.artist.split(/[,&]/)[0] || '');
      const m = results.find((r) => {
        const t = norm(r.title);
        return (t === want || t.startsWith(want) || want.startsWith(t)) && (!firstArtist || norm(r.artist).includes(firstArtist));
      });
      return m ? ({ ...m, cover_url: m.cover_url || entry.cover_url } as IndexedTrack) : null;
    }));
    const out = matched.filter((t): t is IndexedTrack => !!t).slice(0, limit);
    if (out.length) countryChartCache.set(key, { data: out, expiresAt: Date.now() + 30 * 60 * 1000 });
    return out;
  } catch {
    return [];
  }
}

/** Country-tuned YouTube Music rail (phone app only — web can't play these). */
async function youtubeCountryRail(cc: string, queries: string[], limit: number): Promise<IndexedTrack[]> {
  let place = '';
  if (cc !== 'ZZ') {
    try { place = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || ''; } catch { /* ignore */ }
  }
  const lists = await Promise.all(
    queries.map((q) => searchYouTubeDeepTracks(place ? `${q} ${place}` : `${q} global`, Math.min(40, limit))),
  );
  return mergeTrackSources(...lists).slice(0, limit);
}

/**
 * New releases come from the provider's release shelf, never search/chart hits.
 * An unavailable release feed is empty rather than mislabeled evergreen filler.
 */
export async function getYouTubeMusicNewReleases(country = 'ZZ', limit = 24): Promise<IndexedTrack[]> {
  const cc = /^[A-Z]{2}$/.test((country || '').toUpperCase()) ? country.toUpperCase() : 'ZZ';
  const key = `fresh-releases-v5:${cc}:${limit}`;
  const hit = newReleasesMemCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  // Unknown market: no country-correct release shelf, so show none.
  if (cc === 'ZZ') return [];
  // The last good shelf is kept on the phone. A cold APK start (network still
  // waking up, slow first request) used to come back empty and the whole
  // New Releases rail vanished until the next refresh.
  const diskKey = `uf:fresh-releases-v5:${cc}`;
  const disk = readSavedReleases(diskKey);
  if (disk && Date.now() - disk.savedAt < RELEASE_REFRESH_MS) {
    newReleasesMemCache.set(key, { data: disk.data.slice(0, limit), expiresAt: disk.savedAt + RELEASE_REFRESH_MS });
    return disk.data.slice(0, limit);
  }
  const save = (out: IndexedTrack[]) => {
    if (!out.length) return out;
    newReleasesMemCache.set(key, { data: out, expiresAt: Date.now() + RELEASE_REFRESH_MS });
    try { localStorage.setItem(diskKey, JSON.stringify({ data: out, savedAt: Date.now() })); } catch { /* storage full/unavailable */ }
    return out;
  };
  // Only a recently verified shelf may stand in for a failed fetch; it is the
  // same provider shelf, never chart or search filler.
  const fallback = (): IndexedTrack[] =>
    disk && Date.now() - disk.savedAt < NEW_RELEASES_FALLBACK_MS ? disk.data.slice(0, limit) : [];
  const { isJunkRailTrack } = await import('./railQuality');
  // Outside India the phone asks YouTube Music itself, so the shelf follows
  // the listener's own network (the server's shelf is locked to its IP).
  if (cc !== 'IN') {
    try {
      const { getDeviceNewReleases } = await import('./deviceNewReleases');
      let device = await getDeviceNewReleases(cc, Math.min(40, limit));
      if (!device.length) device = await getDeviceNewReleases(cc, Math.min(40, limit));
      const out = save(device.filter((t) => !isJunkRailTrack(t)).slice(0, limit));
      return out.length ? out : fallback();
    } catch {
      return fallback();
    }
  }
  const fetchShelf = async (): Promise<IndexedTrack[] | null> => {
    try {
      const { data, error } = await supabase.functions.invoke<YoutubeNewReleasesResponse>('yt-music-search', {
        body: { mode: 'new-releases', country: cc, limit: Math.min(40, limit) },
      });
      if (error || !data?.success || !Array.isArray(data.results)) return null;
      return data.results.filter(track => track && !isJunkRailTrack(track)).slice(0, limit);
    } catch {
      return null;
    }
  };
  // One quick second attempt covers the first request of a cold start.
  let shelf = await fetchShelf();
  if (!shelf?.length) {
    await new Promise((r) => setTimeout(r, NEW_RELEASES_RETRY_MS));
    shelf = await fetchShelf();
  }
  return shelf?.length ? save(shelf) : fallback();
}

const NEW_RELEASES_FALLBACK_MS = 24 * 60 * 60 * 1000;
const NEW_RELEASES_RETRY_MS = 1200;

function readSavedReleases(diskKey: string): { data: IndexedTrack[]; savedAt: number } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(diskKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: IndexedTrack[]; savedAt?: number };
    if (!Array.isArray(parsed?.data) || !parsed.data.length || typeof parsed.savedAt !== 'number') return null;
    return { data: parsed.data, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

const newReleasesMemCache = new Map<string, { data: IndexedTrack[]; expiresAt: number }>();

export interface YtmCharts {
  top: IndexedTrack[];
  trending: IndexedTrack[];
  videos: IndexedTrack[];
  country: string;
}

interface YoutubeChartsResponse {
  success: boolean;
  top?: IndexedTrack[];
  trending?: IndexedTrack[];
  videos?: IndexedTrack[];
  country?: string;
  error?: string;
}

// Official YouTube Music chart first. Never synthesize a chart from keyword
// search results: a search response is relevance-ranked, not a popularity rank.
export async function getYouTubeMusicCharts(country = 'ZZ', limit = 40): Promise<YtmCharts> {
  const cc = /^[A-Z]{2}$/.test(country.toUpperCase()) ? country.toUpperCase() : 'ZZ';
  const cacheKey = `charts-v3::${cc}::${limit}`;
  const memHit = chartsMemCache.get(cacheKey);
  const now = Date.now();
  if (memHit && memHit.expiresAt > now) return memHit.data;
  // Device cache: charts saved within the last 30 min open instantly on launch.
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(`uf:${cacheKey}`) : null;
    if (raw) {
      const disk = JSON.parse(raw) as { data: YtmCharts; savedAt: number };
      if (now - disk.savedAt < 30 * 60 * 1000) {
        chartsMemCache.set(cacheKey, { data: disk.data, expiresAt: disk.savedAt + 30 * 60 * 1000 });
        return disk.data;
      }
    }
  } catch { /* ignore corrupt cache */ }
  const inflight = chartsInflight.get(cacheKey);
  if (inflight) return inflight;
  const p = (async () => {
    try {
      const { supabase } = await import('@/integrations/supabase/client');
      const { data } = await supabase.functions.invoke<YoutubeChartsResponse>('yt-music-search', {
        body: { mode: 'charts', country: cc, limit: Math.min(40, limit) },
      });
      const top = Array.isArray(data?.top) ? data.top : [];
      const trending = Array.isArray(data?.trending) ? data.trending : [];
      const videos = Array.isArray(data?.videos) ? data.videos : [];
      if (top.length >= 8 || trending.length >= 8) {
        const out: YtmCharts = {
          top: top.slice(0, limit),
          trending: trending.slice(0, limit),
          videos: videos.slice(0, limit),
          country: data?.country || cc,
        };
        chartsMemCache.set(cacheKey, { data: out, expiresAt: Date.now() + 30 * 60 * 1000 });
        try { localStorage.setItem(`uf:${cacheKey}`, JSON.stringify({ data: out, savedAt: Date.now() })); } catch { /* quota */ }
        return out;
      }
      return { top: [], trending: [], videos: [], country: cc } as YtmCharts;
    } catch {
      return { top: [], trending: [], videos: [], country: cc } as YtmCharts;
    } finally {
      chartsInflight.delete(cacheKey);
    }
  })();
  chartsInflight.set(cacheKey, p);
  return p;
}

const chartsMemCache = new Map<string, { data: YtmCharts; expiresAt: number }>();
const chartsInflight = new Map<string, Promise<YtmCharts>>();

// Session-level cache for Global Top tracks so they don't refetch every time
// the user navigates back to Home. Survives across mounts during the session;
// localStorage layer survives across reloads (TTL 30 minutes).
const TOP_TRACKS_TTL = 30 * 60 * 1000;
const TOP_TRACKS_LS_KEY = 'uf_top_tracks_v1';
const topTracksMemCache = new Map<number, { data: IndexedTrack[]; expiresAt: number }>();
let topTracksInflight = new Map<number, Promise<IndexedTrack[]>>();

(function hydrateTopTracksCache() {
  try {
    const raw = localStorage.getItem(TOP_TRACKS_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { data: IndexedTrack[]; expiresAt: number }>;
    const now = Date.now();
    Object.entries(parsed).forEach(([k, v]) => {
      if (v?.expiresAt > now && Array.isArray(v.data)) {
        topTracksMemCache.set(Number(k), v);
      }
    });
  } catch { /* ignore */ }
})();

function persistTopTracksCache() {
  try {
    const obj: Record<string, { data: IndexedTrack[]; expiresAt: number }> = {};
    topTracksMemCache.forEach((v, k) => { obj[String(k)] = v; });
    localStorage.setItem(TOP_TRACKS_LS_KEY, JSON.stringify(obj));
  } catch { /* ignore quota */ }
}

export async function getTopIndexedTracks(limit = 30): Promise<IndexedTrack[]> {
  const cached = topTracksMemCache.get(limit);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = topTracksInflight.get(limit);
  if (inflight) return inflight;

  const promise = (async () => {
    const data = await requestIndexer<IndexedTracksResponse>({
      action: 'top',
      limit,
    });
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length > 0) {
      topTracksMemCache.set(limit, { data: results, expiresAt: Date.now() + TOP_TRACKS_TTL });
      persistTopTracksCache();
    }
    return results;
  })();
  topTracksInflight.set(limit, promise);
  try {
    return await promise;
  } finally {
    topTracksInflight.delete(limit);
  }
}

/**
 * Drop the cached stream URL for a track (memory + localStorage). Use this
 * when a previously cached URL has gone stale (e.g. the audio element fired
 * MEDIA_ERR_SRC_NOT_SUPPORTED) so the next resolve hits the network instead
 * of returning the dead URL.
 */
export function invalidateStreamCache(artist: string, title: string) {
  const cacheKey = makeCacheKey(artist, title);
  streamCache.delete(cacheKey);
  inFlightResolutions.delete(cacheKey);
  recentlyFailed.delete(cacheKey);
  persistCache();
}

// Songs every source just failed for are not retried for a few minutes:
// telemetry showed the same few songs re-looked-up 30+ times, each one
// delaying the listener and the next songs. A user-forced refresh still retries.
const FAILED_TTL_MS = 10 * 60 * 1000;
// A listener tapping a song again after a network blip must get a real retry
// soon; only background prefetches honour the long cooldown.
const FAILED_TTL_FOREGROUND_MS = 30 * 1000;
const recentlyFailed = new Map<string, number>();

export async function resolveIndexedTrack(
  artist: string,
  title: string,
  opts: { forceRefresh?: boolean; background?: boolean } = {},
): Promise<ResolveTrackResponse> {
  const priority: Priority = opts.background ? 'low' : 'high';
  const cacheKey = makeCacheKey(artist, title);
  if (opts.forceRefresh) {
    streamCache.delete(cacheKey);
    inFlightResolutions.delete(cacheKey);
  }
  if (!opts.forceRefresh) {
    const failedAt = recentlyFailed.get(cacheKey);
    const ttl = opts.background ? FAILED_TTL_MS : FAILED_TTL_FOREGROUND_MS;
    if (failedAt && Date.now() - failedAt < ttl) {
      throw new Error('Could not find a playable stream for this track');
    }
  } else {
    recentlyFailed.delete(cacheKey);
  }
  const cached = opts.forceRefresh ? null : getCachedStream(cacheKey);
  if (cached) {
    return {
      success: true,
      streamUrl: cached.url,
      title: cached.meta?.title || title,
      artist: cached.meta?.artist || artist,
      cover_url: cached.meta?.cover_url,
      duration: cached.meta?.duration,
      videoId: cached.meta?.videoId,
    };
  }

  const existing = inFlightResolutions.get(cacheKey);
  if (existing) return existing;

  const pending = (async () => {
    const startedAt = Date.now();
    // INSTANT PLAY: race every source in parallel. Whichever returns a usable
    // stream URL first wins — no more waiting for the DB cache to miss before
    // pinging Saavn, or waiting for Saavn to miss before hitting the edge.
    const dbP: Promise<ResolveTrackResponse | null> = opts.forceRefresh
      ? Promise.resolve(null)
      : trackResolver('db-cache', cacheKey, tryDbCachedStream(artist, title)).catch(() => null);

    const saavnP: Promise<ResolveTrackResponse | null> = trackResolver('jiosaavn', cacheKey, findSongStreamUrl(title, artist, opts)
      .then((s) => s?.streamUrl ? ({
        success: true,
        streamUrl: s.streamUrl,
        title: s.title || title,
        artist: s.artist || artist,
        cover_url: s.image,
        duration: Number(s.duration) || undefined,
      } as ResolveTrackResponse) : null))
      .catch(() => null);

    // Audius replaces the old YouTube-backed edge resolver: keyless, licensed,
    // CORS-clean, and it hands back a directly playable URL.
    const audiusP: Promise<ResolveTrackResponse | null> = trackResolver('audius', cacheKey, saavnP.then((r) => { if (r?.success && r.streamUrl) throw new SourceSkipped(); return import('./audius'); })
      .then((m) => m.findAudiusStream(title, artist))
      .then((t) => t?.audio_url ? ({
        success: true,
        streamUrl: t.audio_url,
        title: t.title || title,
        artist: t.artist || artist,
        cover_url: t.cover_url,
        duration: t.duration,
      } as ResolveTrackResponse) : null))
      .catch(() => null);

    const racers = [dbP, saavnP, audiusP];
    const first = await new Promise<ResolveTrackResponse | null>((resolve) => {
      let settled = false;
      let remaining = racers.length;
      const done = (r: ResolveTrackResponse | null) => {
        if (settled) return;
        if (r?.success && r.streamUrl) {
          settled = true;
          resolve(r);
          return;
        }
        remaining -= 1;
        if (remaining <= 0) { settled = true; resolve(null); }
      };
      racers.forEach((p) => p.then(done, () => done(null)));
    });

    if (first?.streamUrl) {
      setCachedStream(cacheKey, first.streamUrl, {
        title: first.title,
        artist: first.artist,
        cover_url: first.cover_url,
        duration: first.duration,
        videoId: first.videoId,
      });
      if (!opts.background) recordPerfEvent({
        event_type: 'resolve_complete',
        severity: 'info',
        source: 'catalog',
        track_id: cacheKey,
        latency_ms: Date.now() - startedAt,
      });
      return first;
    }

    recentlyFailed.set(cacheKey, Date.now());
    if (recentlyFailed.size > 300) {
      const oldest = recentlyFailed.keys().next().value;
      if (oldest !== undefined) recentlyFailed.delete(oldest);
    }
    if (!opts.background) recordPerfEvent({
      event_type: 'resolve_failed',
      // In the Android app this lookup only runs beside the on-device one, which
      // usually still plays the song; the real failure is reported as 'native'.
      severity: Capacitor.isNativePlatform() ? 'info' : 'error',
      source: 'catalog',
      track_id: cacheKey,
      latency_ms: Date.now() - startedAt,
      message: 'All sources failed',
    });
    throw new Error('Could not find a playable stream for this track');

  })().finally(() => {
    inFlightResolutions.delete(cacheKey);
  });


  inFlightResolutions.set(cacheKey, pending);
  return pending;
}

export async function resolveYouTubeVideoStream(
  videoId: string,
  opts: { forceRefresh?: boolean; title?: string; artist?: string; background?: boolean } = {},
): Promise<ResolveTrackResponse> {
  const id = videoId.trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return { success: false, error: 'Invalid video id' };
  }

  // RACE GUARD: a prewarm, a tap and an error-recovery retry can all ask for the
  // same videoId at once. Without a lock they run independent resolver chains and
  // the last one to finish overwrites the cache — that is how a listener ends up
  // hearing the wrong track. One lock key per (videoId, forceRefresh).
  const lockKey = `yt:${id}:${opts.forceRefresh === true ? 'force' : 'cached'}`;
  // A YouTube-side cooldown must NOT block playback: JioSaavn is a fully
  // independent source and is usually the one that actually works. Only give up
  // early when we have no title/artist to search with.
  if (!opts.forceRefresh && isInFailureCooldown(lockKey) && !getYtmCached(id)?.url
      && !opts.title && !opts.artist) {
    return { success: false, error: 'No audio stream available' };
  }
  return withRequestLock(lockKey, () => resolveYouTubeVideoStreamInner(id, opts, lockKey));
}

async function resolveYouTubeVideoStreamInner(
  id: string,
  opts: { forceRefresh?: boolean; title?: string; artist?: string; background?: boolean },
  lockKey: string,
): Promise<ResolveTrackResponse> {

  // 1) 6h client cache
  if (!opts.forceRefresh) {
    const cached = getYtmCached(id);
    if (cached?.url) {
      return {
        success: true,
        streamUrl: cached.url,
        videoId: id,
        title: cached.meta?.title,
        artist: cached.meta?.artist,
        cover_url: cached.meta?.cover_url,
        duration: cached.meta?.duration,
      };
    }
  } else {
    invalidateYtmCached(id);
  }

  const ytStartedAt = Date.now();
  // YOUTUBE REMOVED: legacy catalog ids still flow through here, so we now
  // resolve them purely by title/artist against JioSaavn and Audius, in
  // parallel. First real audio URL wins — no edge functions, no InnerTube.
  const saavnRacer: Promise<ResolveTrackResponse | null> = (opts.title || opts.artist)
    ? trackResolver('jiosaavn', id, findSongStreamUrl(opts.title || '', opts.artist || '', {
        forceRefresh: opts.forceRefresh === true,
      })
        .then((s) => s?.streamUrl ? ({
          success: true,
          streamUrl: s.streamUrl,
          videoId: id,
          title: s.title || opts.title,
          artist: s.artist || opts.artist,
          cover_url: s.image,
          duration: Number(s.duration) || undefined,
        } as ResolveTrackResponse) : null))
        .catch(() => null)
    : Promise.resolve(null);

  const audiusRacer: Promise<ResolveTrackResponse | null> = (opts.title || opts.artist)
    ? trackResolver('audius', id, saavnRacer.then((r) => { if (r?.success && r.streamUrl) throw new SourceSkipped(); return import('./audius'); })
        .then((m) => m.findAudiusStream(opts.title || '', opts.artist || ''))
        .then((t) => t?.audio_url ? ({
          success: true,
          streamUrl: t.audio_url,
          videoId: id,
          title: t.title || opts.title,
          artist: t.artist || opts.artist,
          cover_url: t.cover_url,
          duration: t.duration,
        } as ResolveTrackResponse) : null))
        .catch(() => null)
    : Promise.resolve(null);

  const resolvers: Promise<ResolveTrackResponse | null>[] = [saavnRacer, audiusRacer];

  const winner = await withTimeout(new Promise<ResolveTrackResponse | null>((resolve) => {
    let settled = false;
    let remaining = resolvers.length;
    const done = (result: ResolveTrackResponse | null) => {
      if (settled) return;
      if (result?.success && result.streamUrl && !result.streamUrl.startsWith('yt-video:')) {
        settled = true;
        resolve(result);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        settled = true;
        resolve(null);
      }
    };
    resolvers.forEach((resolver) => resolver.then(done).catch(() => done(null)));
  }), 6500, null);


  if (winner?.streamUrl) {
    clearRequestFailure(lockKey);
    setYtmCached(id, winner.streamUrl, {
      title: winner.title,
      artist: winner.artist,
      cover_url: winner.cover_url,
      duration: winner.duration,
    });
    if (!opts.background) recordPerfEvent({
      event_type: 'resolve_complete',
      severity: 'info',
      source: 'youtube',
      track_id: id,
      latency_ms: Date.now() - ytStartedAt,
    });
    return winner;
  }

  if (!opts.background) recordPerfEvent({
    event_type: 'resolve_failed',
    severity: 'error',
    source: 'catalog',
    track_id: id,
    latency_ms: Date.now() - ytStartedAt,
    message: 'Catalog fallbacks failed for YouTube catalog item',
  });


  // LAST RESORT — if YouTube resolvers all failed AND we have title/artist,
  // retry JioSaavn with a looser (non-confident) match. Better to play a close
  // cover than nothing at all when the user is on a blocked network.
  if (opts.title || opts.artist) {
    try {
      const saavn = await findSongStreamUrl(opts.title || '', opts.artist || '');
      if (saavn?.streamUrl) {
        setYtmCached(id, saavn.streamUrl, {
          title: saavn.title,
          artist: saavn.artist,
          cover_url: saavn.image,
          duration: Number(saavn.duration) || undefined,
        });
        return {
          success: true,
          streamUrl: saavn.streamUrl,
          videoId: id,
          title: saavn.title || opts.title,
          artist: saavn.artist || opts.artist,
          cover_url: saavn.image,
          duration: Number(saavn.duration) || undefined,
        };
      }
    } catch { /* nothing left */ }
  }

  markRequestFailed(lockKey);
  return { success: false, error: 'No audio stream available' };
}

export function invalidateYouTubeStream(videoId: string) {
  invalidateYtmCached(videoId);
}

/** Forget a specific stream URL after it failed to play (expired signature etc). */
export function invalidateStreamUrl(url?: string | null) {
  invalidateYtmCachedByUrl(url);
}

async function resolveViaEdgeFunction(artist: string, title: string, cacheKey: string, forceRefresh = false, priority: Priority = 'high'): Promise<ResolveTrackResponse> {
  const result = await requestIndexer<ResolveTrackResponse>({
    action: 'resolve',
    artist,
    title,
    forceRefresh,
  }, priority);

  if (!result?.success || !result.streamUrl) {
    throw new Error(result?.error || 'Could not find a playable stream for this track');
  }

  setCachedStream(cacheKey, result.streamUrl, {
    title: result.title,
    artist: result.artist,
    cover_url: result.cover_url,
    duration: result.duration,
    videoId: result.videoId,
  });

  return result;
}


export function prefetchIndexedTrack(artist: string, title: string) {
  const cacheKey = makeCacheKey(artist, title);
  if (getCachedStream(cacheKey) || inFlightResolutions.has(cacheKey)) return;
  void resolveIndexedTrack(artist, title, { background: true }).catch(() => null);
}

// YouTube-only items can't be matched by the web catalog sources (JioSaavn /
// Audius), and the native player streams them directly on tap, so background
// warm-ups for them only produced impossible lookups. Kept as a no-op for callers.
export function prefetchYouTubeVideoStream(_videoId?: string | null, _hint?: { title?: string; artist?: string }) {
  return;
}

// ── Artist directory (with real PFPs from Deezer) ──

export interface IndexedArtistInfo {
  name: string;
  image_url?: string;
  listeners?: number;
}

interface ArtistDirectoryResponse {
  success: boolean;
  results?: IndexedArtistInfo[];
  error?: string;
}

interface ArtistImagesResponse {
  success: boolean;
  results?: Record<string, string>;
  error?: string;
}

export async function searchArtistDirectory(query: string, limit = 30): Promise<IndexedArtistInfo[]> {
  if (!query || query.trim().length < 2) return [];
  try {
    const data = await requestIndexer<ArtistDirectoryResponse>({
      action: 'search-artists',
      query: query.trim(),
      limit,
    });
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

export async function getTopArtistsByTag(tag: string, limit = 40): Promise<IndexedArtistInfo[]> {
  try {
    const data = await requestIndexer<ArtistDirectoryResponse>({
      action: 'top-artists',
      tag,
      limit,
    });
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

const PORTRAIT_CACHE_KEY = 'uf_artist_portraits_v1';
const PORTRAIT_TTL = 7 * 24 * 60 * 60 * 1000;

type PortraitCache = Record<string, { url: string; at: number }>;

function readPortraitCache(): PortraitCache {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PORTRAIT_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as PortraitCache) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePortraitCache(cache: PortraitCache) {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(cache)
      .filter(([, v]) => v && Date.now() - v.at < PORTRAIT_TTL)
      .slice(-400);
    window.localStorage.setItem(PORTRAIT_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* quota — cache is best-effort */ }
}

/** Read the locally cached portrait for a name (instant paint, no network). */
export function cachedArtistPortrait(name: string): string | null {
  const hit = readPortraitCache()[name.trim().toLowerCase()];
  return hit && Date.now() - hit.at < PORTRAIT_TTL ? hit.url : null;
}

export async function enrichArtistImages(names: string[]): Promise<Record<string, string>> {
  const filtered = names.filter((n) => typeof n === 'string' && n.trim()).slice(0, 60);
  if (!filtered.length) return {};

  // Serve known portraits instantly and only ask the backend for the rest, so a
  // cold start (or a failing request) never leaves artist cards blank.
  const cache = readPortraitCache();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of filtered) {
    const hit = cache[name.trim().toLowerCase()];
    if (hit && Date.now() - hit.at < PORTRAIT_TTL) out[name] = hit.url;
    else missing.push(name);
  }
  if (!missing.length) return out;

  try {
    const data = await requestIndexer<ArtistImagesResponse>({
      action: 'enrich-artist-images',
      names: missing,
    });
    const fresh = data.results && typeof data.results === 'object' ? data.results : {};
    for (const [name, url] of Object.entries(fresh)) {
      if (typeof url !== 'string' || !url) continue;
      out[name] = url;
      cache[name.trim().toLowerCase()] = { url, at: Date.now() };
    }
    writePortraitCache(cache);
    return out;
  } catch {
    return out;
  }
}


// Country viral chart (Last.fm geo.getTopTracks). Returns real per-country trending tracks.
export async function getGeoTopTracks(country: string, limit = 30): Promise<IndexedTrack[]> {
  if (!country) return [];
  try {
    const data = await requestIndexer<IndexedTracksResponse & { country?: string }>({
      action: 'geo-top',
      country,
      limit,
    });
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

// Mood/genre tag chart (Last.fm tag.getTopTracks). e.g. "chill", "sad", "workout".
export async function getTagTopTracks(tag: string, limit = 30): Promise<IndexedTrack[]> {
  if (!tag) return [];
  return cachedSearch(searchKey('tag', tag, limit), async () => {
    try {
      const data = await requestIndexer<IndexedTracksResponse & { tag?: string }>({
        action: 'tag-top',
        tag,
        limit,
      });
      return Array.isArray(data.results) ? data.results : [];
    } catch {
      return [];
    }
  });
}

// Top tracks for a single artist (used for non-catalog followed artists).
export async function getArtistTopTracksByName(artist: string, limit = 12): Promise<IndexedTrack[]> {
  if (!artist) return [];
  try {
    const data = await requestIndexer<IndexedTracksResponse>({
      action: 'artist-top',
      artist,
      limit,
    });
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}
