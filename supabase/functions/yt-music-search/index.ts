import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface SearchResult {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  audio_url: string;
  cover_url?: string;
  duration?: number;
  published?: number;
  kind?: 'song' | 'video';
  /** YouTube's own type tag; MUSIC_VIDEO_TYPE_ATV = original studio audio. */
  musicVideoType?: string;
  /** YouTube's public view/play count from the search listing (0 = unknown). */
  listeners?: number;

}


async function persistSearchResults(adminClient: any, results: SearchResult[]) {
  if (!results.length) return;
  const now = new Date().toISOString();
  // One result set can contain the same track_id twice (ATV song + music video
  // share an id after normalization). Postgres rejects an upsert batch that
  // touches the same conflict target twice, so collapse duplicates first.
  const byId = new Map<string, Record<string, unknown>>();
  for (const track of results) {
    if (!track.id) continue;
    byId.set(track.id, {
      track_id: track.id,
      source: 'indexed',
      title: track.title,
      artist: track.artist,
      cover_url: track.cover_url ?? null,
      audio_url: track.audio_url || `yt-video:${track.videoId}`,
      duration: track.duration ?? null,
      metadata: { provider: 'youtube', videoId: track.videoId },
      last_seen_at: now,
      updated_at: now,
    });
  }
  const rows = [...byId.values()];
  if (!rows.length) return;
  const { error } = await adminClient.from('stream_songs').upsert(rows, { onConflict: 'track_id' });

  if (error) console.warn('Unable to cache search results:', error.message);
}

const normalize = (v = '') => v.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
function decodeEntities(v = '') {
  return v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

const HARD_SPAM = [
  /\b(karaoke|instrumental|backing\s*track)\b/i,
  /\b(sped\s*up|slowed(\s*\+?\s*reverb)?|nightcore|8\s*d|bass\s*boost(ed)?)\b/i,
  /\b(non\s*stop|jukebox|mashup|medley|full album|all songs|playlist|compilation|collection)\b/i,
  /\b\d+\s*(hour|hours|hr|hrs)\b/i,
  /\b(whatsapp\s*status|ringtone|caller\s*tune)\b/i,
  /\b(ai\s*cover|ai\s*voice|deepfake)\b/i,
  /\b(shorts?|reels?|tiktok\s*version|status\s*video|lyric\s*video|with\s*lyrics?)\b/i,
  /\b(top|best)\s*\d+\b/i,
  /\b\d+\s*(top|best|hit|hits|songs)\b/i,
];
const SPAM_AUTHORS = [
  /\b(7clouds|cloudx|wave\s*music|unique\s*vibes|lyrics?|lyrical|lyric\s*zone|status|ringtone|karaoke|nightcore|cover\s*world|remix\s*(king|world))\b/i,
];
// "A x B" or an explicit remix/mashup search: fan remixes and mashups are the
// requested result, not compilation spam.
const MIX_QUERY = /\s(?:x|×)\s|\b(remix|mashup|bootleg|rework)\b/i;
/** "1.2M views" / "3.4B plays" / "12K views" -> number; null when not a count. */
function parseViewCount(text: string): number | null {
  const m = String(text).replace(/,/g, '').match(/^\s*([\d.]+)\s*([KMB])?\s*(views?|plays?)\s*$/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase() as 'K' | 'M' | 'B'] || 1;
  return Math.round(n * mult);
}

/** Same curve as the app's mixPopularityBonus: 1K≈900, 1M≈1800, 100M≈2400. */
const mixPopularityBonus = (views = 0) => (views > 0 ? Math.round(Math.log10(views + 1) * 300) : 0);

function looksHardSpam(title: string, author: string, q: string) {
  const hay = `${title} ${author}`;
  const mixIntent = MIX_QUERY.test(q);
  if (HARD_SPAM.some((p) => {
    if (!p.test(hay)) return false;
    if (mixIntent && /mashup/.test(p.source) && /\bmashup\b/i.test(hay)
      && !/\b(non\s*stop|jukebox|medley|full album|all songs|playlist|compilation|collection)\b/i.test(hay)) return false;
    return true;
  })) return true;
  if (SPAM_AUTHORS.some((p) => p.test(author))) return true;
  if (!MIX_QUERY.test(q) && /\bremix\b/i.test(title)) return true;
  return false;
}

/**
 * Non-music guard. YT Music's unfiltered ("all") shelf happily returns F1 race
 * edits, podcast clips and comedy uploads — none of which belong in a music
 * search. Anything matching these shapes is dropped unless the user explicitly
 * asked for it in the query.
 */
const NON_MUSIC = [
  /\b(podcast|episode|interview|talk\s*show|stand[\s-]?up|standup|comedy|sketch|skit|roast)\b/i,
  /\b(highlights?|grand\s*prix|formula\s*1|\bf1\b|race\s*(recap|review)|match|goals?|cricket|football|nba|nfl|wwe|ipl)\b/i,
  /(?<!radio\s)(?<!club\s)(?<!extended\s)(?<!special\s)(?<!clean\s)(?<!dirty\s)\bedits?\b/i,
  /\b(amv|montage|fan\s*cam|fancam|4k\s*edit|cinematic)\b/i,
  /\b(trailer|teaser|movie\s*clip|full\s*movie|web\s*series|documentary|scene\b)/i,
  /\b(gameplay|walkthrough|unboxing|review|reaction|vlog|tutorial|how\s*to|motivation(al)?|speech|seminar|leadership|business|mindset|success)\b/i,
  /\b(asmr|meditation|white\s*noise|sleep\s*sounds?|study\s*with\s*me|rain\s*sounds?)\b/i,
  /\b(news|breaking|q\s*&\s*a|explained|analysis)\b/i,
];
function looksNonMusic(title: string, author: string, q: string) {
  const hay = `${title} ${author}`;
  const qn = q.toLowerCase();
  return NON_MUSIC.some((p) => p.test(hay) && !p.test(qn));
}



function relevanceScore(r: SearchResult, q: string, index: number, pass: 'songs' | 'videos') {
  const tokens = normalize(q).split(' ').filter((t) => t.length > 1 && !['song', 'songs', 'music', 'official', 'video', 'audio'].includes(t));
  const title = normalize(r.title);
  const artist = normalize(r.artist);
  const hay = `${title} ${artist}`;
  const titleHits = tokens.reduce((n, t) => n + (title.includes(t) ? 1 : 0), 0);
  const artistHits = tokens.reduce((n, t) => n + (artist.includes(t) ? 1 : 0), 0);
  const qNorm = normalize(q);
  const titlePhrase = qNorm.length > 2 && title.includes(qNorm);
  const allTitle = tokens.length > 0 && tokens.every((t) => title.includes(t));
  const anyHit = tokens.length === 0 || tokens.some((t) => hay.includes(t));
  if (!anyHit) {
    // YouTube Music searches lyrics too. A studio-song match with no literal
    // title/artist overlap is still provider-relevant for a natural phrase.
    if (pass !== 'songs' || tokens.length < 3 || index >= 16) return -9999;
    return 220 - index * 6;
  }
  let score = pass === 'songs' ? 500 : 360;
  score += titlePhrase ? 900 : 0;
  score += title.startsWith(qNorm) ? 650 : 0;
  score += allTitle ? 420 : 0;
  score += titleHits * 150 + artistHits * 55;
  if (/\b(official\s*(music\s*)?(video|audio)|provided to youtube by|vevo|topic)\b/i.test(`${r.title} ${r.artist}`)) score += 140;
  const versionNoise = `${r.title} ${r.artist}`.match(/\b(lyrics?|status|shorts?|reels?|cover|remix|slowed|sped)\b/i)?.[0] || '';
  const mixAsked = /remix/i.test(versionNoise) && MIX_QUERY.test(q);
  if (versionNoise && !mixAsked && !new RegExp(`\\b${versionNoise}\\b`, 'i').test(q)) score -= 260;
  if (r.duration && (r.duration < 45 || r.duration > 900)) score -= 600;
  return score - index * 1.5;
}

// ---------- Innertube YouTube Music (WEB_REMIX) ----------
// Used by Echo Music, ViMusic, InnerTune, OuterTune, ytmusicapi. No key. No quota.
const YTM_CONTEXT = {
  client: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20241218.01.00',
    hl: 'en',
    gl: 'US',
  },
};
function ytmContext(gl = 'US') {
  return {
    client: {
      clientName: 'WEB_REMIX',
      clientVersion: '1.20241218.01.00',
      hl: 'en',
      gl: /^[A-Z]{2}$/.test(gl) ? gl : 'US',
    },
  };
}
const YTM_HEADERS = {
  'Content-Type': 'application/json',
  'Origin': 'https://music.youtube.com',
  'Referer': 'https://music.youtube.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'X-Goog-Visitor-Id': 'CgtsZG5pUVRMb2VUcyiMjuG6BjIKCgJVUxIEGgAgOA%3D%3D',
  'X-Youtube-Client-Name': '67',
  'X-Youtube-Client-Version': '1.20241218.01.00',
};
// Songs-only filter param for YT Music search ("EgWKAQIIAWoKEAkQBRAKEAMQBA").
const PARAMS_SONGS = 'EgWKAQIIAWoKEAkQBRAKEAMQBA';
// Videos-only filter param (used as a second pass for broader coverage).
const PARAMS_VIDEOS = 'EgWKAQIQAWoKEAkQBRAKEAMQBA';

function pickThumb(thumbs: any[]): string | undefined {
  if (!Array.isArray(thumbs) || !thumbs.length) return undefined;
  const raw = thumbs[thumbs.length - 1]?.url?.replace(/^http:/, 'https:');
  if (!raw) return undefined;
  if (raw.includes('googleusercontent.com')) return raw.replace(/=w\d+-h\d+[^&]*/i, '=w544-h544-l90-rj');
  return raw.replace(/\/default\.jpg/i, '/hqdefault.jpg');
}

async function ytMusicBrowse(browseId: string, gl = 'US', extra: Record<string, unknown> = {}): Promise<any | null> {
  const resp = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: YTM_HEADERS,
    body: JSON.stringify({ context: ytmContext(gl), browseId, ...extra }),
  });
  if (!resp.ok) return null;
  return await resp.json();
}

// ─── Real YouTube Music Charts (FEmusic_charts) ───
// Returns per-country shelves (Top songs, Trending, Top videos). YT uses a
// "formData.selectedValues" payload to switch regions. Falls back to Global
// when the requested country has no chart. This is the same endpoint the
// music.youtube.com/charts page fetches, so results are real and up-to-date.
const CHART_COUNTRIES = new Set([
  'ZZ','AR','AU','AT','BE','BO','BR','CA','CL','CO','CR','CZ','DK','DO','EC','EG','SV','FI','FR','DE','GT','HN','HU','IS','IN','ID','IE','IL','IT','JP','KE','LU','MX','NL','NZ','NI','NG','NO','PA','PY','PE','PL','PT','RO','RU','SA','RS','ZA','KR','ES','SE','CH','TZ','TH','TR','UG','UA','AE','GB','US','UY','VE','VN','ZW'
]);

function chartsCountryOrGlobal(gl: string): string {
  const cc = gl.toUpperCase();
  return CHART_COUNTRIES.has(cc) ? cc : 'ZZ';
}

function extractShelfHeaderTitle(shelf: any): string {
  return runsText(shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.title)
    || runsText(shelf?.header?.musicResponsiveHeaderRenderer?.title)
    || '';
}

function* walkShelves(node: any): Generator<any> {
  if (!node || typeof node !== 'object') return;
  if (node.musicCarouselShelfRenderer) yield node.musicCarouselShelfRenderer;
  if (node.musicShelfRenderer) yield node.musicShelfRenderer;
  for (const k of Object.keys(node)) {
    const v = (node as any)[k];
    if (v && typeof v === 'object') yield* walkShelves(v);
  }
}

function classifyShelf(title: string): 'top' | 'trending' | 'videos' | 'artists' | 'other' {
  const t = title.toLowerCase();
  if (/(video)/.test(t)) return 'videos';
  if (/(trending|movers|shakers|fast[- ]rising|viral)/.test(t)) return 'trending';
  if (/(artist)/.test(t)) return 'artists';
  if (/(song|track|hit|chart|top)/.test(t)) return 'top';
  return 'other';
}

// Chart cards on FEmusic_charts are playlist tiles (VL<playlistId>), not song
// shelves — YT changed this. We read the tiles, then browse each chart playlist
// to get the real ranked tracks.
function extractChartPlaylistCards(json: any): { title: string; playlistId: string }[] {
  const out: { title: string; playlistId: string }[] = [];
  const seen = new Set<string>();
  for (const item of walkTwoRowItems(json)) {
    const title = decodeEntities(runsText(item?.title)).trim();
    const nav = item?.navigationEndpoint?.browseEndpoint?.browseId
      || item?.navigationEndpoint?.watchPlaylistEndpoint?.playlistId
      || '';
    if (!title || !nav) continue;
    const playlistId = String(nav);
    if (!/^VL|^PL|^OLAK/.test(playlistId)) continue;
    if (seen.has(playlistId)) continue;
    seen.add(playlistId);
    out.push({ title, playlistId });
  }
  return out;
}

// Chart rows are raw uploads: "#Video | लखनऊवा में #Akshara Singh",
// "Magale Video Song", "Parvati Song (8K Video)". Return the real song name
// segment without upload decoration, or '' when the title has none.
const GENERIC_SEGMENT = /^(?:bhojpuri|hindi|punjabi|haryanvi|tamil|telugu|kannada|malayalam|marathi|bengali|gujarati|new)$|^(?:new\s+)?(?:(?:bhojpuri|hindi|punjabi|haryanvi|tamil|telugu|kannada|malayalam|marathi|bengali|gujarati)\s+)?(?:(?:full|official|latest|hd|4k|8k)\s+)*(?:video|song|songs|audio|music\s+video|video\s+song|lyrical|lyrics?|trailer|teaser|status)(?:\s+\d{4})?$/i;
function cleanChartTitle(raw: string): string {
  // Keep " - " inside (From "Film - Subtitle") brackets from splitting the name.
  const protectedRaw = decodeEntities(raw).replace(/[([][^)\]]*[)\]]/g, (m) => m.replace(/\s[-–—]\s/g, ' \u0000 '));
  const segments = protectedRaw
    .split(/\s+[|｜•]\s+|\s+[-–—]\s+|\s*[-–—]\s*$/)
    .map((seg) => seg
      .replace(/\u0000/g, '-')
      // "#Akshara Singh" / "#Raushan Rohi" are tagged names, not song words.
      .replace(/#[^\s#|]+(?:\s+[A-Z][a-z]+)?/g, '')
      .replace(/[([][^)\]]*\b(?:official|music|video|audio|lyric(?:al)?s?|visuali[sz]er|4k|8k|hd|full\s+song)\b[^)\]]*[)\]]/gi, '')
      .replace(/\s+(?:full\s+)?(?:video|lyrical|audio)\s+song\b.*$/i, '')
      .replace(/\s+lyrical\b.*$/i, '')
      .replace(/\s+(?:song|video)$/i, '')
      .replace(/[\s\-–—:,]+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim())
    .filter((seg) => seg.length >= 2 && !GENERIC_SEGMENT.test(seg) && /[\p{L}\p{N}]/u.test(seg));
  return segments[0] || '';
}

async function fetchChartPlaylistTracks(playlistId: string, gl: string, limit: number): Promise<SearchResult[]> {
  const browseId = playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`;
  const json = await ytMusicBrowse(browseId, gl);
  if (!json) return [];
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of walkItems(json)) {
    const parsed = extractFromItem(item);
    if (!parsed?.videoId || !parsed.title) continue;
    if (seen.has(parsed.videoId)) continue;
    if (looksHardSpam(parsed.title, parsed.artist, parsed.title)) continue;
    // Upload titles like "#Video | #Singer" carry no song name; skipping that
    // row is better than showing "#Video" as a song. Chart order is kept.
    const chartTitle = cleanChartTitle(parsed.title);
    if (!chartTitle) continue;
    seen.add(parsed.videoId);
    out.push({
      id: `ytm-${parsed.videoId}`,
      videoId: parsed.videoId,
      title: chartTitle,
      artist: parsed.artist,
      audio_url: `yt-video:${parsed.videoId}`,
      cover_url: parsed.cover,
      duration: parsed.duration || undefined,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function getYouTubeMusicCharts(gl: string): Promise<Record<'top' | 'trending' | 'videos', SearchResult[]>> {
  const country = chartsCountryOrGlobal(gl);
  const out: Record<'top' | 'trending' | 'videos', SearchResult[]> = { top: [], trending: [], videos: [] };

  // `params` is the same selector blob music.youtube.com/charts sends; without
  // it YouTube sometimes returns a stripped shelf list with no chart tiles.
  const CHARTS_PARAMS = 'ggMGCgQIgAQ%3D';
  let json = await ytMusicBrowse('FEmusic_charts', country, {
    params: CHARTS_PARAMS,
    formData: { selectedValues: [country] },
  });
  let cards = json ? extractChartPlaylistCards(json) : [];
  // Region has no chart tiles → fall back to the Global chart so the rails
  // are never empty (that's what produced "no real trending songs").
  if (!cards.length && country !== 'ZZ') {
    json = await ytMusicBrowse('FEmusic_charts', 'ZZ', { params: CHARTS_PARAMS, formData: { selectedValues: ['ZZ'] } });
    cards = json ? extractChartPlaylistCards(json) : [];
  }

  if (!cards.length) return out;

  // Only the country's overall charts count. Genre ("Top 50 Jazz"), language
  // ("Top Weekly Videos Tamil") and "Live Performances" lists are niche shelves
  // and must never be picked as a blind fallback — that is what surfaced
  // random non-viral songs at the top of Trending.
  const NICHE = /live performance|jazz|rock|metal|country|americana|dance|electronic|hip hop|latin|pop|tamil|telugu|hindi|punjabi|bhojpuri|haryanvi|international|marathi|bengali|kannada|malayalam|gujarati/i;
  const general = cards.filter((c) => !NICHE.test(c.title));
  const pick = (re: RegExp, exclude: string[] = []) =>
    general.find((c) => re.test(c.title) && !exclude.includes(c.playlistId));

  const trendingCard = pick(/trending|rising|movers/i);
  const used = trendingCard ? [trendingCard.playlistId] : [];
  const topCard = pick(/top\s*songs|daily top/i, used) || pick(/top\s*100/i, used);
  if (topCard) used.push(topCard.playlistId);
  const videosCard = pick(/top\s*100|video/i, used);

  const [trending, top, videos] = await Promise.all([
    trendingCard ? fetchChartPlaylistTracks(trendingCard.playlistId, country, 40) : Promise.resolve([]),
    topCard ? fetchChartPlaylistTracks(topCard.playlistId, country, 40) : Promise.resolve([]),
    videosCard ? fetchChartPlaylistTracks(videosCard.playlistId, country, 40) : Promise.resolve([]),
  ]);

  out.trending = trending;
  out.top = top.length ? top : trending;
  out.videos = videos;

  // Keep buckets distinct so Trending Now and Viral Now never mirror each other.
  if (out.top.length && out.trending.length) {
    const topIds = new Set(out.top.slice(0, 10).map((t) => t.videoId));
    const distinct = out.trending.filter((t) => !topIds.has(t.videoId));
    if (distinct.length >= 5) out.trending = distinct;
  }
  return out;
}


function runsText(runs: any): string {
  if (!runs) return '';
  if (Array.isArray(runs?.runs)) return runs.runs.map((r: any) => r?.text || '').join('');
  if (typeof runs === 'string') return runs;
  return '';
}

function parseDuration(text: string): number {
  if (!text) return 0;
  const parts = text.split(':').map((n) => parseInt(n, 10) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

const SUBTITLE_BADGES = new Set(['song', 'video', 'single', 'album', 'ep', 'playlist', 'artist']);

// Walk the deeply-nested Innertube response and extract every musicResponsiveListItemRenderer.
function* walkItems(node: any): Generator<any> {
  if (!node || typeof node !== 'object') return;
  if (node.musicResponsiveListItemRenderer) yield node.musicResponsiveListItemRenderer;
  for (const k of Object.keys(node)) {
    const v = (node as any)[k];
    if (v && typeof v === 'object') yield* walkItems(v);
  }
}

function* walkTwoRowItems(node: any): Generator<any> {
  if (!node || typeof node !== 'object') return;
  if (node.musicTwoRowItemRenderer) yield node.musicTwoRowItemRenderer;
  for (const k of Object.keys(node)) {
    const v = (node as any)[k];
    if (v && typeof v === 'object') yield* walkTwoRowItems(v);
  }
}

function parseReleaseArtist(subtitle = ''): string {
  return decodeEntities(subtitle)
    .replace(/^(single|album|ep)\s*•\s*/i, '')
    .replace(/\s*•\s*YouTube Music$/i, '')
    .trim();
}

function extractReleaseCard(item: any): { browseId: string; title: string; artist: string; cover?: string; type: 'single' | 'album' | 'ep' } | null {
  const title = decodeEntities(runsText(item?.title)).trim();
  const subtitle = decodeEntities(runsText(item?.subtitle)).trim();
  const browseId = item?.navigationEndpoint?.browseEndpoint?.browseId || '';
  const type = /^single\b/i.test(subtitle) ? 'single' : /^ep\b/i.test(subtitle) ? 'ep' : /^album\b/i.test(subtitle) ? 'album' : null;
  if (!title || !browseId.startsWith('MPRE') || !type) return null;
  const artist = parseReleaseArtist(subtitle);
  if (!artist || /YouTube Music/i.test(artist)) return null;
  const cover = pickThumb(item?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  return { browseId, title, artist, cover, type };
}

function extractNewReleaseVideoCard(item: any): SearchResult | null {
  const title = decodeEntities(runsText(item?.title)).trim();
  const subtitle = decodeEntities(runsText(item?.subtitle)).trim();
  const videoId = item?.navigationEndpoint?.watchEndpoint?.videoId || item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
  if (!videoId || !title) return null;
  const artist = subtitle.split('•')[0]?.trim() || 'Unknown Artist';
  if (!artist || looksHardSpam(title, artist, title)) return null;
  const cover = pickThumb(item?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  return { id: `ytm-${videoId}`, videoId, title, artist, audio_url: `yt-video:${videoId}`, cover_url: cover };
}

// Devotional / bhakti uploads flood the regional release shelf but are not
// what people mean by "new music".
const DEVOTIONAL = /\b(bhakti|bhajan|aarti|aarati|chalisa|mantra|stotram?|kirtan|katha|jagran|mata\s*rani|bhole|shiv\s*bhajan|krishna\s*bhajan|hanuman|sai\s*baba|ganpati|navratri|devotional|bhagwan|bhakt|jai\s*shree|amritwani|gurbani|shabad|naat|qawwali|psalms?|worship|gospel)\b|भजन|आरती|भक्ति|चालीसा/i;
const isDevotional = (t: { title?: string; artist?: string }) => DEVOTIONAL.test(`${t.title || ''} ${t.artist || ''}`);

function extractReleaseTrack(item: any, fallbackArtist: string, fallbackCover?: string): SearchResult | null {
  const parsed = extractFromItem(item);
  if (!parsed?.videoId || !parsed.title) return null;
  const artist = parsed.artist && parsed.artist !== 'Unknown Artist' ? parsed.artist : fallbackArtist;
  if (looksHardSpam(parsed.title, artist, parsed.title)) return null;
  return {
    id: `ytm-${parsed.videoId}`,
    videoId: parsed.videoId,
    title: parsed.title,
    artist,
    audio_url: `yt-video:${parsed.videoId}`,
    cover_url: parsed.cover || fallbackCover,
    duration: parsed.duration || undefined,
  };
}

async function fetchTracksFromRelease(release: { browseId: string; artist: string; cover?: string; type: 'single' | 'album' | 'ep' }, gl: string): Promise<SearchResult[]> {
  const json = await ytMusicBrowse(release.browseId, gl);
  if (!json) return [];
  const out: SearchResult[] = [];
  for (const item of walkItems(json)) {
    const track = extractReleaseTrack(item, release.artist, release.cover);
    if (!track) continue;
    out.push(track);
    if (release.type === 'single' || out.length >= 2) break;
  }
  return out;
}

// ─── India: JioSaavn's explicit New Releases shelf ───
// YouTube Music's release shelf ignores `gl` for anonymous requests and follows
// the server's IP, so India got Mexican/US/Romanian uploads. JioSaavn's
// content.getAlbums is India's editorial new-release shelf with a real
// release_date. Its order is kept; YouTube Music search only finds each listed
// song's playable upload and never chooses or ranks songs.
const SAAVN_NEW_RELEASES_URL = 'https://www.jiosaavn.com/api.php?__call=content.getAlbums&api_version=4&_format=json&_marker=0&n=60&p=1&ctx=web6dot0';
const normName = (v = '') => decodeEntities(v).toLowerCase()
  .replace(/\(from[^)]*\)|\[from[^\]]*\]|\(feat[^)]*\)/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function resolvePlayable(title: string, artists: string[], cover?: string): Promise<SearchResult | null> {
  const wanted = normName(title);
  if (!wanted) return null;
  const results = await ytMusicSearch(`${title} ${artists.slice(0, 2).join(' ')}`, PARAMS_SONGS, 10, 0).catch(() => [] as SearchResult[]);
  const artistTokens = artists.map(normName).filter(Boolean);
  for (const r of results.slice(0, 6)) {
    const t = normName(r.title);
    const titleOk = t === wanted || t.startsWith(wanted) || wanted.startsWith(t);
    const ra = normName(r.artist);
    const artistOk = !artistTokens.length || artistTokens.some((a) => ra.includes(a) || a.includes(ra));
    if (titleOk && artistOk) return { ...r, cover_url: cover || r.cover_url };
  }
  return null;
}

async function getIndiaNewReleases(limit: number): Promise<SearchResult[]> {
  const resp = await fetch(SAAVN_NEW_RELEASES_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0', Cookie: 'L=hindi%2Cpunjabi%2Cenglish%2Ctamil%2Ctelugu%2Cbhojpuri; gdpr_acceptance=true' },
  }).catch(() => null);
  if (!resp?.ok) return [];
  const json = await resp.json().catch(() => null);
  const now = Date.now();
  const cutoff = now - NEW_RELEASE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const entries: { title: string; artists: string[]; cover?: string; released: number }[] = [];
  for (const item of (json?.data || []) as any[]) {
    if (item?.type !== 'song') continue; // album tiles have no single song to play
    const released = Date.parse(item?.more_info?.release_date || '');
    if (!Number.isFinite(released) || released < cutoff || released > now + 86400000) continue;
    const primary = ((item?.more_info?.artistMap?.primary_artists || []) as any[])
      .map((a) => decodeEntities(a?.name || '')).filter(Boolean);
    const fallback = decodeEntities(String(item?.subtitle || '').split(' - ')[0] || '');
    const artists = primary.length ? primary : (fallback ? [fallback] : []);
    const title = decodeEntities(item?.title || '').trim();
    if (!title || isDevotional({ title, artist: artists.join(' ') })) continue;
    const cover = typeof item?.image === 'string' ? item.image.replace(/\d+x\d+/, '500x500') : undefined;
    entries.push({ title, artists, cover, released });
  }
  // Newest release first: the shelf mixes dates, and slicing it unsorted left
  // today's songs behind month-old ones (or cut them off entirely).
  entries.sort((a, b) => b.released - a.released);
  const resolved = await Promise.all(entries.slice(0, Math.min(40, limit + 12)).map(async (e) => {
    const r = await resolvePlayable(e.title, e.artists, e.cover);
    if (r) {
      r.title = e.title;
      r.artist = e.artists.join(', ') || r.artist;
      r.published = Math.floor(e.released / 1000);
    }
    return r;
  }));
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of resolved) {
    if (!r || seen.has(r.videoId)) continue;
    seen.add(r.videoId);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

async function getLocalizedNewReleases(gl: string, limit: number): Promise<SearchResult[]> {
  if (gl === 'IN') return await getIndiaNewReleases(limit);
  // YouTube Music's anonymous release shelf is locked to the server's IP
  // (verified: JP, BR, DE and IN all returned the same US-market list), so it
  // is never a listener's country. Until a per-country release source exists
  // for this market, return nothing rather than another country's songs.
  return [];
  const [releasesJson, videosJson] = await Promise.all([
    ytMusicBrowse('FEmusic_new_releases', gl),
    ytMusicBrowse('FEmusic_new_releases_videos', gl),
  ]);

  const releaseCards: ReturnType<typeof extractReleaseCard>[] = [];
  for (const item of walkTwoRowItems(releasesJson)) {
    const card = extractReleaseCard(item);
    if (card) releaseCards.push(card);
  }

  const orderedCards = releaseCards
    .filter((card): card is NonNullable<typeof card> => !!card)
    .sort((a, b) => (a.type === 'single' ? 0 : 1) - (b.type === 'single' ? 0 : 1))
    .slice(0, Math.min(18, Math.max(8, limit)));

  const releaseTracks = (await Promise.all(orderedCards.map((card) => fetchTracksFromRelease(card, gl)))).flat();
  const videoTracks: SearchResult[] = [];
  for (const item of walkTwoRowItems(videosJson)) {
    const track = extractNewReleaseVideoCard(item);
    if (track) videoTracks.push(track);
  }

  // YouTube Music's country-specific new-release shelf IS the recency
  // selection — trust its order. Then verify each track's real upload date
  // through the player endpoint and drop anything that is not actually new
  // (the shelf occasionally carries old catalog uploads). View counts and
  // charting artists are demand signals, never proof a song is new.
  const candidates = [...releaseTracks, ...videoTracks].filter((t) => !isDevotional(t));
  const verified = await filterVerifiedNewReleases(candidates, gl);

  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const track of verified) {
    if (!track.videoId || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

// A track only counts as a new release when its real upload date is recent.
// Verified via the player endpoint microformat, not guessed from views/charts.
const NEW_RELEASE_MAX_AGE_DAYS = 35;

async function fetchUploadDate(videoId: string, gl: string): Promise<Date | null> {
  try {
    const resp = await fetch('https://music.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: YTM_HEADERS,
      body: JSON.stringify({ context: ytmContext(gl), videoId }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    const raw =
      json?.microformat?.playerMicroformatRenderer?.uploadDate ||
      json?.microformat?.playerMicroformatRenderer?.publishDate ||
      '';
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

async function filterVerifiedNewReleases(tracks: SearchResult[], gl: string): Promise<SearchResult[]> {
  const cutoff = Date.now() - NEW_RELEASE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const checks = await Promise.all(tracks.map(async (t) => ({ track: t, uploaded: await fetchUploadDate(t.videoId, gl) })));
  const fresh: SearchResult[] = [];
  const unknown: SearchResult[] = [];
  for (const { track, uploaded } of checks) {
    if (!uploaded) { unknown.push(track); continue; }
    track.published = Math.floor(uploaded.getTime() / 1000);
    if (uploaded.getTime() >= cutoff) fresh.push(track);
  }
  // Verified-fresh tracks first, in the shelf's own order. Unverifiable ones
  // follow only to keep the shelf from going empty; stale uploads are dropped.
  // Verified freshness only: an empty shelf beats mislabeled old songs.
  if (unknown.length) console.log(`[new-releases] dropped ${unknown.length} undated tracks`);
  return fresh;
}

function extractFromItem(item: any): { videoId?: string; title: string; artist: string; duration: number; cover?: string; musicVideoType?: string } | null {
  const watch =
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint ||
    item?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint;
  // MUSIC_VIDEO_TYPE_ATV = the studio "audio track" upload, i.e. the real
  // original song. Anything else (OMV music video, UGC re-upload, podcast) is
  // a video-shaped duplicate and must rank below it.
  const musicVideoType: string | undefined =
    watch?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
  const videoId =
    item?.playlistItemData?.videoId ||
    watch?.videoId ||
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    item?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
  if (!videoId) return null;

  const cols = item?.flexColumns || [];
  const title = runsText(cols?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
  const subRuns = cols?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
  // Subtitle format: [TypeBadge] • [Artist] • [Album] • [Duration] (or similar).
  const artistParts: string[] = [];
  const plainParts: string[] = [];
  let durationText = '';
  let views = 0;
  for (const r of subRuns) {
    const t = r?.text || '';
    if (t === ' • ') continue;
    const clean = normalize(t);
    if (!clean || SUBTITLE_BADGES.has(clean)) continue;
    if (/^\d+:\d+/.test(t)) { durationText = t; continue; }
    const count = parseViewCount(t);
    if (count !== null) { views = count; continue; }
    const browseId = r?.navigationEndpoint?.browseEndpoint?.browseId || '';
    const isArtist = !!browseId && !browseId.startsWith('MPRE') && !browseId.startsWith('VL');
    if (isArtist) artistParts.push(t);
    plainParts.push(t);
  }
  const artist = artistParts.length
    ? artistParts.join(', ')
    : (plainParts[0] || 'Unknown Artist');
  const cover = pickThumb(item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  return { videoId, title: decodeEntities(title), artist: decodeEntities(artist), duration: parseDuration(durationText), cover, musicVideoType, views };
}


function findContinuationToken(json: any): string | null {
  const stack: any[] = [json];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object') continue;
    const tok =
      n?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token ||
      n?.nextContinuationData?.continuation;
    if (tok && typeof tok === 'string') return tok;
    for (const k of Object.keys(n)) {
      const v = (n as any)[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return null;
}

function parseSearchPage(json: any, query: string, out: SearchResult[], seen: Set<string>) {
  for (const item of walkItems(json)) {
    const parsed = extractFromItem(item);
    if (!parsed?.videoId || seen.has(parsed.videoId)) continue;
    if (!parsed.title) continue;
    if (looksHardSpam(parsed.title, parsed.artist, query)) continue;
    seen.add(parsed.videoId);
    out.push({
      id: `ytm-${parsed.videoId}`,
      videoId: parsed.videoId,
      title: parsed.title,
      artist: parsed.artist,
      audio_url: `yt-video:${parsed.videoId}`,
      cover_url: parsed.cover,
      duration: parsed.duration || undefined,
      musicVideoType: parsed.musicVideoType,
      listeners: parsed.views || undefined,
    });
  }
}


async function ytMusicSearch(
  query: string,
  params: string,
  targetCount = 80,
  maxPages = 5,
): Promise<SearchResult[]> {
  const resp = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: YTM_HEADERS,
    body: JSON.stringify({ context: YTM_CONTEXT, query, params }),
  });
  if (!resp.ok) {
    console.warn('YT Music search failed', resp.status);
    return [];
  }
  const json = await resp.json();
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  parseSearchPage(json, query, out, seen);

  // Follow continuation tokens for deeper results (Innertube paginates ~20/page).
  let continuation = findContinuationToken(json);
  let pages = 0;
  while (continuation && out.length < targetCount && pages < maxPages) {
    pages += 1;
    try {
      const cResp = await fetch(
        `https://music.youtube.com/youtubei/v1/search?prettyPrint=false&ctoken=${encodeURIComponent(continuation)}&continuation=${encodeURIComponent(continuation)}&type=next`,
        {
          method: 'POST',
          headers: YTM_HEADERS,
          body: JSON.stringify({ context: YTM_CONTEXT }),
        },
      );
      if (!cResp.ok) break;
      const cJson = await cResp.json();
      const before = out.length;
      parseSearchPage(cJson, query, out, seen);
      if (out.length === before) break;
      continuation = findContinuationToken(cJson);
    } catch {
      break;
    }
  }
  return out;
}

// ---------- Optional fallback: official YouTube Data API ----------
async function dataApiSearch(query: string, limit: number): Promise<SearchResult[]> {
  const apiKeys = [Deno.env.get('YOUTUBE_API_KEY'), Deno.env.get('YOUTUBE_API_KEY_2')].filter(Boolean) as string[];
  for (const apiKey of apiKeys) {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('q', query);
    url.searchParams.set('type', 'video');
    url.searchParams.set('videoCategoryId', '10');
    url.searchParams.set('maxResults', String(Math.min(50, limit)));
    url.searchParams.set('key', apiKey);
    const r = await fetch(url.toString());
    if (!r.ok) continue;
    const j = await r.json();
    const out: SearchResult[] = [];
    for (const item of j.items || []) {
      const vid = item?.id?.videoId;
      if (!vid) continue;
      const s = item.snippet || {};
      const title = decodeEntities(s.title || '');
      const author = decodeEntities(s.channelTitle || '');
      if (looksHardSpam(title, author, query)) continue;
      out.push({
        id: `ytm-${vid}`,
        videoId: vid,
        title,
        artist: author,
        audio_url: `yt-video:${vid}`,
        cover_url: s.thumbnails?.high?.url || s.thumbnails?.medium?.url,
      });
    }
    if (out.length) return out;
  }
  return [];
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ success: false, error: 'Authentication required' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );
    const token = authHeader.replace('Bearer ', '');
    const { data: userData, error: authError } = await supabaseClient.auth.getUser(token);
    if (authError || !userData?.user) {
      return new Response(JSON.stringify({ success: false, error: 'Invalid authentication' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );
    const { data: allowed } = await adminClient.rpc('check_and_increment_rate_limit', {
      _user_id: userData.user.id,
      _endpoint: 'yt-music-search',
      _max_per_minute: 120,
    });
    if (allowed === false) {
      return new Response(JSON.stringify({ success: false, error: 'Rate limit exceeded. Try again in a minute.' }), {
        status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { query, limit: requestedLimit, mode, country, depth } = await req.json();
    const limit = Math.max(1, Math.min(200, typeof requestedLimit === 'number' ? requestedLimit : 50));

    if (mode === 'new-releases') {
      const gl = typeof country === 'string' && /^[A-Z]{2}$/i.test(country) ? country.toUpperCase() : 'US';
      const results = await getLocalizedNewReleases(gl, limit);
      if (results.length === 0) {
        return new Response(JSON.stringify({ success: true, results: [], source: 'youtube-music-new-releases' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await persistSearchResults(adminClient, results);
      return new Response(JSON.stringify({ success: true, results, source: 'youtube-music-new-releases' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (mode === 'charts') {
      const gl = typeof country === 'string' && /^[A-Z]{2}$/i.test(country) ? country.toUpperCase() : 'US';
      const buckets = await getYouTubeMusicCharts(gl);
      const top = buckets.top.slice(0, limit);
      const trending = buckets.trending.slice(0, limit);
      const videos = buckets.videos.slice(0, limit);
      const all = [...top, ...trending, ...videos];
      if (all.length === 0) {
        // Return 200 with empty buckets so the client can silently fall back
        // to keyword-search rails instead of surfacing a runtime error.
        return new Response(JSON.stringify({
          success: false,
          fallback: true,
          error: 'Charts unavailable',
          source: 'youtube-music-charts',
          country: chartsCountryOrGlobal(gl),
          top: [], trending: [], videos: [],
        }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      // Persist all real chart tracks so the resolver can use their metadata.
      await persistSearchResults(adminClient, all);
      return new Response(JSON.stringify({
        success: true,
        source: 'youtube-music-charts',
        country: chartsCountryOrGlobal(gl),
        top, trending, videos,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    if (!query || typeof query !== 'string' || query.trim().length < 2) {
      return new Response(JSON.stringify({ success: false, error: 'A search query is required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const cleanQuery = query.trim().replace(/^new:\s*/i, '');

    // PRIMARY: YouTube Music Innertube. Run songs + videos + "all" in parallel,
    // each following continuation tokens so we return 100-200 hits, not 20.
    const PARAMS_ALL = '';
    // depth 'fast' (default): first page only from each shelf -> one round trip
    // (~500ms) instead of up to 6 chained Innertube calls (~4s). Deep paging is
    // reserved for the explicit 'deep' request the client fires in the
    // background / on infinite scroll.
    const deep = depth === 'deep';
    const target = deep ? Math.max(limit, 100) : limit;
    const maxPages = deep ? 5 : 0;
    const [songs, videos, all] = await Promise.all([
      ytMusicSearch(cleanQuery, PARAMS_SONGS, target, maxPages).catch(() => []),
      ytMusicSearch(cleanQuery, PARAMS_VIDEOS, target, maxPages).catch(() => []),
      ytMusicSearch(cleanQuery, PARAMS_ALL, target, maxPages).catch(() => []),
    ]);

    const merged: Array<SearchResult & { _score?: number; _kind: 'song' | 'video' }> = [];
    const seen = new Set<string>();
    for (const [pass, list, shelf] of [['songs', songs, 'songs'], ['videos', videos, 'videos'], ['videos', all, 'all']] as const) {
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (seen.has(r.videoId)) continue;
        // Non-music uploads (race edits, podcasts, comedy clips) are never songs.
        if (looksNonMusic(r.title, r.artist, cleanQuery)) continue;
        // The unfiltered "all" shelf is the main leak of non-music content:
        // only accept entries YouTube itself tags as a music entity there.
        if (shelf === 'all' && !r.musicVideoType) continue;
        // Anything outside a plausible track length is not a song.
        if (r.duration && (r.duration < 45 || r.duration > 900)) continue;
        const score = relevanceScore(r, cleanQuery, i, pass);
        if (score < 0) continue;
        seen.add(r.videoId);
        // YouTube's own musicVideoType beats shelf provenance: ATV is the real
        // studio track even when it surfaced from the "all"/videos pass, and a
        // non-ATV item is a duplicate music video even inside the songs shelf.
        const kind: 'song' | 'video' = r.musicVideoType
          ? (r.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV' ? 'song' : 'video')
          : (pass === 'songs' ? 'song' : 'video');
        merged.push({ ...r, _score: score, _kind: kind, kind });
      }
    }


    // Keep REAL songs (from YT Music SONGS shelf) strictly above generic videos,
    // then sort each bucket by relevance score.
    const requestedVersion = cleanQuery.match(/\b(remix|cover|slowed|reverb|acoustic|live|karaoke)\b/i)?.[0]?.toLowerCase() || '';
    const hasRequestedVersion = (track: SearchResult) => requestedVersion && normalize(track.title).includes(requestedVersion);
    // "A x B" searches want the uploads that cross both artists (remixes and
    // mashups), which are videos; without this they sat behind every solo song.
    const mixSides = MIX_QUERY.test(cleanQuery)
      ? cleanQuery.split(/\s+(?:x|×)\s+/i).map((side) => normalize(side.replace(/\b(remix|mashup)\b/gi, '')).split(' ').filter((w) => w.length > 2)).filter((w) => w.length)
      : [];
    const isMix = (t: SearchResult) => {
      if (!mixSides.length) return false;
      const hay = normalize(`${t.title} ${t.artist}`);
      const crossesAll = mixSides.length > 1 && mixSides.every((words) => words.some((w) => hay.includes(w)));
      return crossesAll || (/\b(remix|mashup)\b/i.test(t.title) && mixSides.some((words) => words.some((w) => hay.includes(w))));
    };
    let results = merged
      .sort((a, b) => {
        if (mixSides.length && isMix(a) !== isMix(b)) return isMix(a) ? -1 : 1;
        // Among real remixes/mashups, the ones people actually watch go first.
        if (mixSides.length && isMix(a)) {
          // Every mix here already credits the searched artists, so exact title
          // wording only breaks near-ties; views carry the order.
          const mixRank = (t: typeof a) => (t._score || 0) * 0.25 + mixPopularityBonus(t.listeners);
          return mixRank(b) - mixRank(a);
        }
        // A songs-only catalogue cutoff can hide every requested remix behind
        // unrelated original studio recordings. Explicit intent comes first.
        if (requestedVersion && hasRequestedVersion(a) !== hasRequestedVersion(b)) {
          return hasRequestedVersion(a) ? -1 : 1;
        }
        if (a._kind !== b._kind) return a._kind === 'song' ? -1 : 1;
        return (b._score || 0) - (a._score || 0);
      })
      .slice(0, limit)
      .map(({ _score, _kind, ...r }) => r);

    let source = 'youtube-music-innertube';

    // FALLBACK: official Data API only if Innertube returns nothing.
    if (results.length === 0) {
      results = (await dataApiSearch(cleanQuery, limit)).slice(0, limit);
      source = 'youtube-data-api';
    }

    if (results.length === 0) {
      return new Response(JSON.stringify({ success: false, error: 'No results' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // The catalog upsert must never delay the response the user is waiting on.
    const persist = persistSearchResults(adminClient, results).catch(() => {});
    const waitUntil = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil;
    if (typeof waitUntil === 'function') waitUntil(persist);
    return new Response(JSON.stringify({ success: true, results, source }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unexpected error';
    console.error('yt-music-search error:', message);
    return new Response(JSON.stringify({ success: false, error: 'Search is temporarily unavailable' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
