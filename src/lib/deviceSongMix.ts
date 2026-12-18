// On-device YouTube Music song mix (APK only).
//
// The server-side mix lookup shares one datacenter address with every listener
// and comes back empty whenever YouTube refuses that address. The phone asks
// YouTube Music itself first (its own network, no CORS through native HTTP);
// the server stays as the fallback and the only path on the web.
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { SimilarTrack } from '@/lib/similarSongs';

const NEXT_URL = 'https://music.youtube.com/youtubei/v1/next?prettyPrint=false';
const CLIENT_VERSION = '1.20241218.01.00';
const MAX_TRACKS = 40;

const runsText = (r: any): string =>
  Array.isArray(r?.runs) ? r.runs.map((x: any) => x?.text || '').join('').trim() : '';

function parseDuration(text: string): number {
  const parts = text.split(':').map((n) => Number.parseInt(n, 10));
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

function* walk(node: any): Generator<any> {
  if (!node || typeof node !== 'object') return;
  if (node.playlistPanelVideoRenderer) yield node.playlistPanelVideoRenderer;
  for (const v of Object.values(node)) if (v && typeof v === 'object') yield* walk(v);
}

/** Songs of a YouTube Music "up next" panel, in YouTube's order, seed excluded. */
export function parseMixPanel(json: unknown, seedVideoId: string): SimilarTrack[] {
  const out: SimilarTrack[] = [];
  const seen = new Set<string>([seedVideoId]);
  for (const r of walk(json)) {
    const videoId: string = r?.videoId || r?.navigationEndpoint?.watchEndpoint?.videoId || '';
    const title = runsText(r?.title);
    const byline = runsText(r?.longBylineText) || runsText(r?.shortBylineText);
    const artist = (byline.split('•')[0] || '').trim();
    if (!/^[\w-]{11}$/.test(videoId) || !title || !artist || seen.has(videoId)) continue;
    const duration = parseDuration(runsText(r?.lengthText));
    // Under 45 s is a clip, over 15 min a compilation: not a song.
    if (duration && (duration < 45 || duration > 900)) continue;
    seen.add(videoId);
    const thumbs = r?.thumbnail?.thumbnails;
    const cover = Array.isArray(thumbs) ? thumbs[thumbs.length - 1]?.url : undefined;
    out.push({
      id: `ytm-${videoId}`,
      videoId,
      title,
      artist,
      audio_url: `yt-video:${videoId}`,
      ...(typeof cover === 'string' ? { cover_url: cover } : {}),
      ...(duration ? { duration } : {}),
    });
    if (out.length >= MAX_TRACKS) break;
  }
  return out;
}

export const isDeviceMixAvailable = (): boolean =>
  Capacitor.isNativePlatform() && typeof CapacitorHttp?.post === 'function';

/** The phone's own YouTube Music mix for a song; empty when unavailable. */
export async function getDeviceSongMix(videoId: string): Promise<SimilarTrack[]> {
  if (!isDeviceMixAvailable() || !/^[\w-]{11}$/.test(videoId)) return [];
  try {
    const res = await CapacitorHttp.post({
      url: NEXT_URL,
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
        'X-Youtube-Client-Name': '67',
        'X-Youtube-Client-Version': CLIENT_VERSION,
      },
      data: {
        context: { client: { clientName: 'WEB_REMIX', clientVersion: CLIENT_VERSION, hl: 'en' } },
        videoId,
        playlistId: `RDAMVM${videoId}`,
        isAudioOnly: true,
        tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
      },
      connectTimeout: 7000,
      readTimeout: 7000,
    });
    if (res.status < 200 || res.status >= 300) return [];
    return parseMixPanel(typeof res.data === 'string' ? JSON.parse(res.data) : res.data, videoId);
  } catch {
    return [];
  }
}
