import { playerProgressStore } from '@/lib/playerProgressStore';
// Capacitor wrappers for the on-device InnerTube resolver and ExoPlayer
// MediaSessionService. Both no-op on web — callers must check
// `isNativePlayerAvailable()` first.

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface InnerTubeResult {
  url: string;
  itag: number;
  client: string;
}

export interface YouTubeDeviceAuth {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  /** Same page with the pairing code pre-filled, when Google supplies one. */
  verificationUrlComplete?: string;
  interval: number;
  expiresIn: number;
}

export type YouTubeAuthPollStatus = 'pending' | 'slow_down' | 'connected' | 'error';

interface InnerTubePluginShape {
  resolveAudio: (opts: { videoId: string }) => Promise<InnerTubeResult>;
  setQualityCap: (opts: { bitrateCap: number }) => Promise<{ bitrateCap: number }>;
  accountStatus: () => Promise<{ connected: boolean }>;
  openNotificationSettings?: () => Promise<{ opened: boolean }>;
  startAccountAuth: () => Promise<YouTubeDeviceAuth>;
  pollAccountAuth: (opts: { deviceCode: string }) => Promise<{ status: YouTubeAuthPollStatus; error?: string }>;
  disconnectAccount: () => Promise<{ connected: boolean }>;
  openPairingUrl: (opts: { url: string }) => Promise<{ opened: boolean }>;
}



interface StreamResolverResult {
  url: string;
  source?: string;
  client?: string;
  expiresAt?: number;
}

interface StreamResolverPluginShape {
  resolve: (opts: { videoId?: string; title?: string; artist?: string }) => Promise<StreamResolverResult>;
  resolveStream: (opts: { videoId?: string; title?: string; artist?: string }) => Promise<StreamResolverResult>;
  invalidate: (opts: { videoId: string }) => Promise<void>;
  prefetch: (opts: { tracks: Array<{ videoId?: string; title?: string; artist?: string }>; limit?: number }) => Promise<void>;
}

export interface ExoPlaybackState {
  state: 'playing' | 'starting' | 'paused' | 'buffering' | 'stopped' | 'ended' | 'unknown';
}

export interface ExoPlaybackProgress {
  position: number; // ms
  duration: number; // ms
}

export interface ExoPlaybackError {
  message: string;
}

/** Silent, rate-limited report of a mid-song break-up on the phone. */
export interface ExoPlaybackHealth {
  kind: 'rebuffer' | 'underrun' | 'load_error' | 'error';
  background: boolean;
  bufferedMs: number;
  positionMs: number;
  source: 'stream' | 'download';
  host?: string;
  code?: string;
  detail?: string;
  trackBufferMs?: number;
  sinceFeedMs?: number;
}

export interface ExoMediaItemTransition {
  mediaId: string;
  reason?: number;
}

export interface NativeQueueTrack {
  id: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  url?: string;
  videoId?: string;
}

interface ExoPlayerPluginShape {
  play: (opts: { id?: string; url: string; title: string; artist: string; artworkUrl?: string }) => Promise<void>;
  playQueue: (opts: { tracks: NativeQueueTrack[]; startIndex: number; shuffle?: boolean; repeat?: 'off' | 'all' | 'one' }) => Promise<void>;
  syncQueue: (opts: { tracks: NativeQueueTrack[]; currentIndex: number }) => Promise<void>;
  preloadQueue: (opts: { tracks: NativeQueueTrack[]; limit?: number }) => Promise<void>;
  configureTransitions: (opts: { crossfade: boolean; duration: number; curve: string; gaplessPro: boolean; gapless: boolean }) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  skipToNext: () => Promise<{ advanced: boolean }>;
  skipToPrevious: () => Promise<{ advanced: boolean; restarted?: boolean }>;
  setRepeatMode: (opts: { mode: 'off' | 'all' | 'one' }) => Promise<void>;
  stop: () => Promise<void>;
  seekTo: (opts: { positionMs: number }) => Promise<void>;
  setVolume: (opts: { volume: number }) => Promise<void>;
  getCurrentPosition: () => Promise<{ position: number }>;
  getDuration: () => Promise<{ duration: number }>;
  isPlaying: () => Promise<{ isPlaying: boolean; isStarting?: boolean }>;
  getAudioSessionId: () => Promise<{ sessionId: number }>;
  setEQEnabled: (opts: { enabled: boolean }) => Promise<void>;
  setEQBand: (opts: { band: number; levelMillibels: number }) => Promise<void>;
  setEQBands: (opts: { bands: Array<{ band: number; levelMillibels: number }> }) => Promise<void>;
  getEQBands: () => Promise<NativeEQBandsInfo>;
  setBassBoost: (opts: { strength: number }) => Promise<void>;
  setVirtualizer: (opts: { strength: number }) => Promise<void>;
  setLoudnessEnhancer: (opts: { gainMb: number }) => Promise<void>;
  setReverb: (opts: { amount: number }) => Promise<void>;
  setStemMix: (opts: { vocalMix: number; instrumentalMix: number; shine?: number; width?: number }) => Promise<void>;
  applyAudioEffects: (opts: {
    enabled: boolean;
    bands: Array<{ band: number; levelMillibels: number }>;
    bassStrength: number;
    virtualizerStrength: number;
    spatialStrength: number;
    surroundStrength: number;
    loudnessGainMb: number;
    reverbAmount: number;
    spaceWet?: number;
    spaceRoom?: number;
    spaceDamping?: number;
    spaceWidth?: number;
    spacePredelayMs?: number;
    spaceSize?: number;
    spaceKind?: string;
    spaceBeThere?: boolean;
    crossfeed?: number;
    balance?: number;
    mono?: boolean;
    vocalMix: number;
    instrumentalMix: number;
    playbackSpeed: number;
    playbackPitch?: number;
  }) => Promise<void>;

  setPlaybackSpeed: (opts: { speed: number; pitch?: number }) => Promise<void>;
  setSkipSilence: (opts: { enabled: boolean }) => Promise<void>;
  setBitPerfect: (opts: { enabled: boolean }) => Promise<{ status: BitPerfectStatus }>;
  setMiniPlayerState: (opts: { liked?: boolean; shuffle?: boolean; repeat?: 'off' | 'all' | 'one' }) => Promise<void>;
  addListener: (
    event: 'playbackStateChange' | 'playbackProgress' | 'playbackError' | 'mediaItemTransition' | 'mediaButton' | 'playbackHealth',
    cb: (data: ExoPlaybackState | ExoPlaybackProgress | ExoPlaybackError | ExoMediaItemTransition | ExoMediaButton | ExoPlaybackHealth) => void,
  ) => Promise<PluginListenerHandle>;
}

/** Lock-screen / Control-Center mini player button press. */
export interface ExoMediaButton {
  action: 'uf.like' | 'uf.shuffle' | 'uf.repeat';
}

export interface NativeEQBandInfo {
  index: number;
  centerFrequencyHz: number;
  minFrequencyHz: number;
  maxFrequencyHz: number;
}
export interface NativeEQBandsInfo {
  available: boolean;
  numberOfBands: number;
  minLevel: number; // millibels
  maxLevel: number; // millibels
  bands: NativeEQBandInfo[];
}


export const InnerTubePlugin = registerPlugin<InnerTubePluginShape>('InnerTube');
export const ExoPlayerPlugin = registerPlugin<ExoPlayerPluginShape>('ExoPlayer');
export const StreamResolverPlugin = registerPlugin<StreamResolverPluginShape>('StreamResolver');

export function isNativePlayerAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Push the user's Streaming Quality tier down to the on-device resolver so the
 * native InnerTube path picks a stream at or under that bitrate. The native
 * resolver drops its stream cache whenever the cap changes.
 */
export async function setNativeStreamBitrateCap(bitrateCap: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await InnerTubePlugin.setQualityCap({ bitrateCap: Math.max(0, Math.round(bitrateCap)) }); } catch { /* older shell */ }
}

export async function resolveOnDevice(videoId: string): Promise<string | null> {
  if (!isNativePlayerAvailable()) return null;
  try {
    const res = await InnerTubePlugin.resolveAudio({ videoId });
    if (res?.url) {
      console.log('[InnerTube/native] ✓', videoId, 'via', res.client, 'itag', res.itag);
      return res.url;
    }
  } catch (e) {
    console.warn('[InnerTube/native] failed', videoId, (e as Error)?.message);
  }
  return null;
}

// ── Optional YouTube account pairing (Android only) ────────────────────────
// Connecting an account makes on-device InnerTube requests authenticated, which
// removes the LOGIN_REQUIRED refusals behind most "tap play, nothing happens"
// failures. Tokens are stored in the app's private storage on the phone; they
// never reach our servers.

export async function getYouTubeAccountStatus(): Promise<boolean> {
  if (!isNativePlayerAvailable()) return false;
  try {
    return (await InnerTubePlugin.accountStatus()).connected === true;
  } catch {
    return false;
  }
}

export async function startYouTubeAccountAuth(): Promise<YouTubeDeviceAuth | null> {
  if (!isNativePlayerAvailable()) return null;
  try {
    return await InnerTubePlugin.startAccountAuth();
  } catch (e) {
    console.warn('[YouTubeAccount] start failed', (e as Error)?.message);
    return null;
  }
}

export async function pollYouTubeAccountAuth(deviceCode: string): Promise<{ status: YouTubeAuthPollStatus; error?: string }> {
  if (!isNativePlayerAvailable()) return { status: 'error', error: 'unsupported' };
  try {
    return await InnerTubePlugin.pollAccountAuth({ deviceCode });
  } catch (e) {
    return { status: 'error', error: (e as Error)?.message ?? 'failed' };
  }
}

export async function disconnectYouTubeAccount(): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try {
    await InnerTubePlugin.disconnectAccount();
  } catch (e) {
    console.warn('[YouTubeAccount] disconnect failed', (e as Error)?.message);
  }
}

/**
 * Open the pairing page in the system browser. A plain anchor/`window.open`
 * inside the Capacitor WebView frequently does nothing, so the consent screen
 * never showed up; the native intent always resolves.
 */
export async function openYouTubePairingUrl(url: string): Promise<boolean> {
  if (isNativePlayerAvailable()) {
    try {
      await InnerTubePlugin.openPairingUrl({ url });
      return true;
    } catch (e) {
      console.warn('[YouTubeAccount] openPairingUrl failed', (e as Error)?.message);
    }
  }
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}




export async function resolveNativeMetadataStream(opts: { videoId?: string; title?: string; artist?: string }): Promise<string | null> {
  if (!isNativePlayerAvailable()) return null;
  try {
    const res = await StreamResolverPlugin.resolve(opts);
    return res?.url || null;
  } catch (firstError) {
    try {
      const res = await StreamResolverPlugin.resolveStream(opts);
      return res?.url || null;
    } catch (secondError) {
      console.warn(
        '[StreamResolver/native] failed',
        opts.videoId || `${opts.title || '?'} — ${opts.artist || '?'}`,
        (secondError as Error)?.message || (firstError as Error)?.message,
      );
      return null;
    }
  }
}

// ---------------- Native EQ helpers (Android-only) ----------------

let cachedNativeEQ: NativeEQBandsInfo | null = null;

export async function getNativeEQBands(): Promise<NativeEQBandsInfo | null> {
  if (!isNativePlayerAvailable()) return null;
  if (cachedNativeEQ?.available) return cachedNativeEQ;
  try {
    const info = await ExoPlayerPlugin.getEQBands();
    cachedNativeEQ = info;
    return info;
  } catch {
    return null;
  }
}

export async function setNativeEQEnabled(enabled: boolean): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setEQEnabled({ enabled }); } catch {}
}

export async function setNativeEQBand(band: number, levelMillibels: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setEQBand({ band, levelMillibels: Math.round(levelMillibels) }); } catch {}
}

export async function setNativeEQBands(bands: Array<{ band: number; levelMillibels: number }>): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try {
    await ExoPlayerPlugin.setEQBands({
      bands: bands.map(({ band, levelMillibels }) => ({ band, levelMillibels: Math.round(levelMillibels) })),
    });
  } catch {}
}

export async function setNativeBassBoost(strength: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setBassBoost({ strength: Math.max(0, Math.min(1000, Math.round(strength))) }); } catch {}
}

export async function setNativeVirtualizer(strength: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setVirtualizer({ strength: Math.max(0, Math.min(1000, Math.round(strength))) }); } catch {}
}

export async function setNativeLoudnessEnhancer(gainMb: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setLoudnessEnhancer({ gainMb: Math.max(0, Math.min(2000, Math.round(gainMb))) }); } catch {}
}

export async function setNativeReverb(amount: number): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setReverb({ amount: Math.max(0, Math.min(100, Math.round(amount))) }); } catch {}
}

export async function setNativeStemMix(vocalMix: number, instrumentalMix: number, shine = 0, width = 50): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try {
    await ExoPlayerPlugin.setStemMix({
      vocalMix: Math.max(0, Math.min(140, Math.round(vocalMix))),
      instrumentalMix: Math.max(0, Math.min(140, Math.round(instrumentalMix))),
      shine: Math.max(0, Math.min(100, Math.round(shine))),
      width: Math.max(0, Math.min(100, Math.round(width))),
    });
  } catch {}
}

export async function setNativePlaybackSpeed(speed: number, pitch = 1): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  const clamped = Math.max(0.5, Math.min(2, Number.isFinite(speed) ? speed : 1));
  playerProgressStore.setRate(clamped);
  try { await ExoPlayerPlugin.setPlaybackSpeed({ speed: clamped, pitch: Math.max(0.5, Math.min(2, Number.isFinite(pitch) ? pitch : 1)) }); } catch {}
}

/** Trim dead air at song starts/ends (APK only). */
export async function setNativeSkipSilence(enabled: boolean): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setSkipSilence({ enabled }); } catch {}
}

export type BitPerfectStatus = 'active' | 'off' | 'no_usb_dac' | 'dac_no_bit_perfect' | 'unsupported_android' | 'rejected';

/** USB DAC bit-perfect output (APK, Android 14+). */
export async function setNativeBitPerfect(enabled: boolean): Promise<BitPerfectStatus> {
  if (!isNativePlayerAvailable()) return 'unsupported_android';
  try { return (await ExoPlayerPlugin.setBitPerfect({ enabled })).status; } catch { return 'rejected'; }
}

/** Room geometry for a Studio Space, applied by the native RoomReverb. */
export interface NativeSpaceGeometry {
  /** 0..100 tail length */
  room: number;
  /** 0..100 high-frequency absorption */
  damping: number;
  /** 0..100 reverb level */
  wet: number;
  /** 0..100 stereo spread of the tail */
  width: number;
  /** 0..240 ms initial gap — the main room-size cue */
  predelayMs: number;
  /** 50..240 % physical scaling of the comb network */
  size: number;
  /** Studio Space id; selects the native room fingerprint (reflections, echoes, decay). */
  kind?: string;
}

/**
 * Combine a 10-band web EQ curve into ONE native band level.
 *
 * The old code picked only the single nearest web slider for each native band.
 * Android exposes 5 bands, so five of the ten sliders (32Hz, 125Hz, 500Hz,
 * 2kHz, 8kHz) were silently thrown away — moving them did nothing at all on
 * the phone. Now every slider contributes, weighted by how close it sits to
 * the native band centre (one octave away counts half), so the curve the user
 * draws is the curve they hear.
 */
export function blendWebBandsForNativeBand(
  webBands: number[],
  webFrequenciesHz: number[],
  nativeCenterHz: number,
): number {
  // The APK EQ has the same 10 bands as the sliders: a matching slider maps
  // 1:1. Blending smeared one +12 dB slider into ~+4.5 dB spread over 5 bands.
  for (let i = 0; i < webFrequenciesHz.length; i++) {
    if (Math.abs(Math.log2(Math.max(1, webFrequenciesHz[i]) / Math.max(1, nativeCenterHz))) < 0.25) return webBands[i] ?? 0;
  }
  let weighted = 0;
  let weight = 0;
  for (let i = 0; i < webFrequenciesHz.length; i++) {
    const octaves = Math.abs(Math.log2(Math.max(1, webFrequenciesHz[i]) / Math.max(1, nativeCenterHz)));
    if (octaves > 2) continue;
    const w = 1 / (1 + octaves);
    weighted += (webBands[i] ?? 0) * w;
    weight += w;
  }
  return weight > 0 ? weighted / weight : 0;
}

export async function applyNativeAudioEffects(opts: {

  enabled: boolean;
  webBands: number[];
  webFrequenciesHz: number[];
  nativeOffsetsMb?: number[];
  bassStrength: number;
  virtualizerStrength: number;
  spatialStrength?: number;
  surroundStrength?: number;
  loudnessGainMb: number;
  reverbAmount: number;
  space?: NativeSpaceGeometry | null;
  /** "Be There": hear the chosen space through two virtual front speakers. */
  beThere?: boolean;
  /** Output stage: headphone crossfeed 0..100, balance -100..100, mono. */
  crossfeed?: number;
  balance?: number;
  mono?: boolean;

  vocalMix: number;
  instrumentalMix: number;
  playbackSpeed: number;
  playbackPitch?: number;
}): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  // Never block an audible EQ change on device-capability discovery. The
  // native getEQBands call may wait for the playback service (up to 5s on a
  // cold start), which previously made the first slider/preset change look
  // dead. Apply the standard Android 5-band map immediately and warm the real
  // band description in the background for subsequent changes.
  const info = cachedNativeEQ?.available ? cachedNativeEQ : null;
  if (!info) void getNativeEQBands();
  const usable = info?.available && info.numberOfBands > 0 ? info : null;
  const nativeBands = usable ? usable.bands : FALLBACK_NATIVE_BANDS;
  const minLevel = usable ? usable.minLevel : -1500;
  const maxLevel = usable ? usable.maxLevel : 1500;
  const bands = nativeBands.map((native, bi) => {
    const dB = blendWebBandsForNativeBand(opts.webBands, opts.webFrequenciesHz, native.centerFrequencyHz);
    const level = Math.round(dB * 100) + (opts.nativeOffsetsMb?.[bi] ?? 0);
    return { band: native.index, levelMillibels: Math.max(minLevel, Math.min(maxLevel, level)) };
  });
  try {
    await ExoPlayerPlugin.applyAudioEffects({
      enabled: opts.enabled,
      bands,
      bassStrength: Math.max(0, Math.min(1000, Math.round(opts.bassStrength))),
      virtualizerStrength: Math.max(0, Math.min(1000, Math.round(opts.virtualizerStrength))),
      spatialStrength: Math.max(0, Math.min(1000, Math.round(opts.spatialStrength ?? 0))),
      surroundStrength: Math.max(0, Math.min(1000, Math.round(opts.surroundStrength ?? 0))),
      loudnessGainMb: Math.max(0, Math.min(2000, Math.round(opts.loudnessGainMb))),
      reverbAmount: Math.max(0, Math.min(100, Math.round(opts.reverbAmount))),
      // -1 tells native "no Studio Space selected — keep the plain reverb voicing".
      spaceWet: opts.space ? Math.max(0, Math.min(100, Math.round(opts.space.wet))) : -1,
      spaceRoom: Math.round(opts.space?.room ?? 50),
      spaceDamping: Math.round(opts.space?.damping ?? 45),
      spaceWidth: Math.round(opts.space?.width ?? 80),
      spacePredelayMs: Math.round(opts.space?.predelayMs ?? 14),
      spaceSize: Math.round(opts.space?.size ?? 100),
      spaceKind: opts.space?.kind ?? '',
      spaceBeThere: !!opts.space && !!opts.beThere,
      crossfeed: Math.max(0, Math.min(100, Math.round(opts.crossfeed ?? 0))),
      balance: Math.max(-100, Math.min(100, Math.round(opts.balance ?? 0))),
      mono: !!opts.mono,

      vocalMix: Math.max(0, Math.min(100, Math.round(opts.vocalMix))),
      instrumentalMix: Math.max(0, Math.min(100, Math.round(opts.instrumentalMix))),
      playbackSpeed: Math.max(0.5, Math.min(2, opts.playbackSpeed)),
      playbackPitch: Math.max(0.5, Math.min(2, opts.playbackPitch ?? 1)),
    });
  } catch {}
}

/**
 * Map a 10-band web EQ (centers in Hz, gains in dB ±12) onto the device's
 * native AudioEffect Equalizer (typically 5 bands). For each native band we
 * pick the nearest web band by center frequency and convert dB → millibels.
 *
 * Robustness: when the native Equalizer hasn't bound yet (no audio session
 * id — happens BEFORE first play), we still push levels using a canonical
 * 5-band layout. The plugin caches them in `savedEqBands` and re-applies
 * the instant effects bind — so tweaking EQ before hitting play works.
 */
// Matches the APK's own 10-band equalizer (31 Hz .. 16 kHz). The old 5-band
// guess put e.g. the 14 kHz value onto native band 4 (500 Hz) on cold start.
const FALLBACK_NATIVE_BANDS: NativeEQBandInfo[] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map(
  (hz, index) => ({ index, centerFrequencyHz: hz, minFrequencyHz: Math.round(hz / 1.414), maxFrequencyHz: Math.round(hz * 1.414) }),
);

export async function pushNativeEQFromWebBands(
  webBands: number[],
  webFrequenciesHz: number[],
  nativeOffsetsMb?: number[],
): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  const info = await getNativeEQBands();
  const usable = info?.available && info.numberOfBands > 0 ? info : null;
  const nativeBands = usable ? usable.bands : FALLBACK_NATIVE_BANDS;
  const minLevel = usable ? usable.minLevel : -1500;
  const maxLevel = usable ? usable.maxLevel : 1500;
  await setNativeEQEnabled(true);
  const updates: Array<{ band: number; levelMillibels: number }> = [];
  for (let bi = 0; bi < nativeBands.length; bi++) {
    const native = nativeBands[bi];
    const dB = blendWebBandsForNativeBand(webBands, webFrequenciesHz, native.centerFrequencyHz);
    const offset = nativeOffsetsMb?.[bi] ?? 0;
    const mb = Math.max(minLevel, Math.min(maxLevel, Math.round(dB * 100) + offset));
    updates.push({ band: native.index, levelMillibels: mb });
  }
  await setNativeEQBands(updates);
}


/**
 * Mirror the app's like / shuffle / repeat state onto the Android lock-screen
 * and Control-Center mini player so its buttons show real state.
 */
export async function setNativeMiniPlayerState(state: {
  liked?: boolean;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
}): Promise<void> {
  if (!isNativePlayerAvailable()) return;
  try { await ExoPlayerPlugin.setMiniPlayerState(state); } catch { /* older shell */ }
}

/** Subscribe to mini player button presses coming from the notification. */
export async function onNativeMediaButton(
  cb: (action: 'uf.like' | 'uf.shuffle' | 'uf.repeat' | 'uf.previous') => void,
): Promise<(() => void) | null> {
  if (!isNativePlayerAvailable()) return null;
  try {
    const handle = await ExoPlayerPlugin.addListener('mediaButton', (data) => {
      const action = (data as ExoMediaButton)?.action;
      if (action) cb(action);
    });
    return () => { void handle.remove(); };
  } catch {
    return null;
  }
}
