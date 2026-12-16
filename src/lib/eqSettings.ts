import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { StudioSpaceId } from '@/lib/audioEngine';
import { isOutputStageActive } from '@/lib/outputStage';

export type SoundVibe = 'normal' | 'slowed' | 'nightcore';

export const EQ_SETTINGS_KEY = 'eq_settings';

export interface EQSettings {
  bands: number[];
  bassBoost: number;
  reverb: number;
  playbackSpeed: number;
  spatialAudio: boolean;
  studioSpace: StudioSpaceId;
  lateNight: boolean;
  headphoneSurround: boolean;
  /** 0..100 — harmonic exciter level. 100 = full saturation, 0 = neutral. */
  harmonicExciter: number;
  /** 0..100 — stereo widening. 100 = wide, 50 = normal, 0 = narrow/mono. */
  stereoWidth: number;
  /** 0..100 — how strongly the chosen Studio Space is heard. 0 = light, 50 = normal, 100 = full. */
  roomStrength: number;
  /** APK only: hear the Studio Space through two virtual speakers in front of you. */
  beThere: boolean;
  /** 0..100 — headphone crossfeed. 0 = off. */
  crossfeed: number;
  /** -100 (left) .. 100 (right). 0 = centre. */
  balance: number;
  /** Play both sides summed in each ear. */
  mono: boolean;
  activePreset: string;
  /** Slowed + Reverb / Nightcore: changes speed AND pitch together (tape style). */
  vibe: SoundVibe;
}

export const DEFAULT_EQ_SETTINGS: EQSettings = {
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoost: 0,
  reverb: 0,
  playbackSpeed: 1,
  spatialAudio: false,
  studioSpace: 'off',
  lateNight: false,
  headphoneSurround: false,
  harmonicExciter: 0,
  stereoWidth: 50,
  roomStrength: 50,
  beThere: false,
  crossfeed: 0,
  balance: 0,
  mono: false,
  activePreset: 'flat',
  vibe: 'normal',
};

/** Effective playback for a vibe: tape-style speed+pitch, plus a reverb floor for Slowed. */
export function effectivePlayback(s: Pick<EQSettings, 'playbackSpeed' | 'vibe' | 'reverb'>) {
  if (s.vibe === 'slowed') return { speed: 0.85, pitch: 0.85, reverb: Math.max(s.reverb, 30) };
  if (s.vibe === 'nightcore') return { speed: 1.2, pitch: 1.2, reverb: s.reverb };
  return { speed: s.playbackSpeed, pitch: 1, reverb: s.reverb };
}

const listeners = new Set<() => void>();
let currentSettings: EQSettings = readLocalSettings();

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeEQSettings(input: Partial<EQSettings> | null | undefined): EQSettings {
  const rawBands = Array.isArray(input?.bands) ? input.bands : DEFAULT_EQ_SETTINGS.bands;
  const bands = DEFAULT_EQ_SETTINGS.bands.map((fallback, i) => clamp(rawBands[i], -12, 12, fallback));
  return {
    bands,
    bassBoost: clamp(input?.bassBoost, 0, 100, DEFAULT_EQ_SETTINGS.bassBoost),
    reverb: clamp(input?.reverb, 0, 45, DEFAULT_EQ_SETTINGS.reverb),
    playbackSpeed: clamp(input?.playbackSpeed, 0.5, 2, DEFAULT_EQ_SETTINGS.playbackSpeed),
    spatialAudio: !!input?.spatialAudio,
    studioSpace: (input?.studioSpace as StudioSpaceId) || DEFAULT_EQ_SETTINGS.studioSpace,
    lateNight: !!input?.lateNight,
    headphoneSurround: !!input?.headphoneSurround,
    harmonicExciter: clamp(input?.harmonicExciter, 0, 100, DEFAULT_EQ_SETTINGS.harmonicExciter),
    stereoWidth: clamp(input?.stereoWidth, 0, 100, DEFAULT_EQ_SETTINGS.stereoWidth),
    roomStrength: clamp(input?.roomStrength, 0, 100, DEFAULT_EQ_SETTINGS.roomStrength),
    beThere: !!input?.beThere,
    crossfeed: clamp(input?.crossfeed, 0, 100, DEFAULT_EQ_SETTINGS.crossfeed),
    balance: clamp(input?.balance, -100, 100, DEFAULT_EQ_SETTINGS.balance),
    mono: !!input?.mono,
    activePreset: input?.activePreset || DEFAULT_EQ_SETTINGS.activePreset,
    vibe: input?.vibe === 'slowed' || input?.vibe === 'nightcore' ? input.vibe : 'normal',
  };
}

function readLocalSettings(): EQSettings {
  try {
    const stored = localStorage.getItem(EQ_SETTINGS_KEY);
    if (stored) return normalizeEQSettings(JSON.parse(stored));
  } catch {}
  return DEFAULT_EQ_SETTINGS;
}

function writeLocalSettings(settings: EQSettings) {
  try {
    localStorage.setItem(EQ_SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
}

export function getEQSettings() {
  return currentSettings;
}

export function setEQSettings(update: Partial<EQSettings> | ((current: EQSettings) => EQSettings | Partial<EQSettings>)) {
  const patch = typeof update === 'function' ? update(currentSettings) : update;
  const next = normalizeEQSettings({ ...currentSettings, ...patch });
  if (JSON.stringify(next) === JSON.stringify(currentSettings)) return;
  currentSettings = next;
  writeLocalSettings(next);
  listeners.forEach((listener) => listener());
  try { window.dispatchEvent(new CustomEvent('uf-eq-changed', { detail: next })); } catch {}
}

export function subscribeEQSettings(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEQSettings() {
  return useSyncExternalStore(subscribeEQSettings, getEQSettings, getEQSettings);
}

/**
 * True when the user has any audio processing turned on. When this is FALSE
 * (flat EQ, no reverb, no spatial, no studio space, no late-night, 1x speed)
 * the player MUST play directly through HTMLAudioElement and NOT through
 * the WebAudio graph — otherwise Android WebView suspends the AudioContext
 * on lock screen / background and audio gaps 2-4s.
 */
export function isEqActive(settings = currentSettings): boolean {
  if (hasWebAudioEffects(settings)) return true;
  if (settings.playbackSpeed && settings.playbackSpeed !== 1) return true;
  if (settings.vibe && settings.vibe !== 'normal') return true;
  return false;
}

export function hasWebAudioEffects(settings = currentSettings): boolean {
  if (!settings) return false;
  if (settings.bands?.some((gain) => Math.abs(gain) >= 0.5)) return true;
  if (settings.bassBoost > 0) return true;
  if (settings.reverb > 0) return true;
  if (settings.spatialAudio) return true;
  if (settings.studioSpace && settings.studioSpace !== 'off') return true;
  if (settings.lateNight) return true;
  if (settings.headphoneSurround) return true;
  if (settings.harmonicExciter > 0) return true;
  if (settings.stereoWidth !== 50) return true;
  if (isOutputStageActive(settings)) return true;
  return false;
}

export function getEQPresetLabel(settings = currentSettings) {
  if (settings.activePreset && settings.activePreset !== 'custom') return settings.activePreset.replace(/-/g, ' ');
  if (settings.studioSpace && settings.studioSpace !== 'off') return settings.studioSpace.replace(/-/g, ' ');
  if (isEqActive(settings)) return 'custom';
  return 'flat';
}

export function useUserEQSettingsSync(userId?: string | null) {
  useEffect(() => {
    if (!userId) return;

    let cancelled = false;
    let saveTimer: number | null = null;
    let lastRemoteJSON = '';

    const loadRemote = async () => {
      const { data } = await supabase
        .from('user_eq_settings')
        .select('settings, updated_at')
        .eq('user_id', userId)
        .maybeSingle();
      if (cancelled) return;
      if (data?.settings) {
        const remote = normalizeEQSettings(data.settings as Partial<EQSettings>);
        lastRemoteJSON = JSON.stringify(remote);
        setEQSettings(remote);
      } else {
        await supabase.from('user_eq_settings').upsert({ user_id: userId, settings: getEQSettings() as never }, { onConflict: 'user_id' });
      }
    };

    const unsubscribe = subscribeEQSettings(() => {
      const settings = getEQSettings();
      const json = JSON.stringify(settings);
      if (json === lastRemoteJSON) return;
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(async () => {
        lastRemoteJSON = JSON.stringify(getEQSettings());
        await supabase.from('user_eq_settings').upsert({ user_id: userId, settings: getEQSettings() as never }, { onConflict: 'user_id' });
      }, 350);
    });

    const channel = supabase
      .channel(`user-eq-settings-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_eq_settings', filter: `user_id=eq.${userId}` }, (payload) => {
        const settings = normalizeEQSettings((payload.new as { settings?: unknown })?.settings as Partial<EQSettings> | null | undefined);
        lastRemoteJSON = JSON.stringify(settings);
        setEQSettings(settings);
      })
      .subscribe();

    loadRemote();

    return () => {
      cancelled = true;
      if (saveTimer) window.clearTimeout(saveTimer);
      unsubscribe();
      supabase.removeChannel(channel);
    };
  }, [userId]);
}
/** Room strength 0..100 -> multiplier on the space's wet level (light 0.25x, normal 1x, full 1.75x). */
export function roomStrengthFactor(strength: number): number {
  const v = Math.min(100, Math.max(0, Number.isFinite(strength) ? strength : 50));
  return v <= 50 ? 0.25 + (v / 50) * 0.75 : 1 + ((v - 50) / 50) * 0.75;
}
