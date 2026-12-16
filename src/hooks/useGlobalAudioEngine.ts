import { playerProgressStore } from '@/lib/playerProgressStore';
import { useEffect, useState } from 'react';
import { bypassAudioElement, connectAudioElement, getState, setBands, setReverb, setSpatial, setLateNight, setHeadphoneSurround, setStudioSpace as engineSetStudioSpace, setVocalMix, setInstrumentalMix, setOutputStage, resume, subscribe } from '@/lib/audioEngine';
import { getEQSettings, hasWebAudioEffects, roomStrengthFactor, effectivePlayback } from '@/lib/eqSettings';
import { getRuntimePremium } from '@/lib/premiumState';
import { getActiveStemMix, isDefaultMix } from '@/lib/stemLab';
import {
  isNativePlayerAvailable,
  applyNativeAudioEffects,
  setNativeStemMix,
  type NativeSpaceGeometry,
} from '@/lib/nativePlayer';
import { nativeSpatialSettings } from '@/lib/nativeSpatialSettings';

/**
 * Harmonic exciter / stereo width can be set from two screens: the Equalizer's
 * Master Chain and Stem Lab's Shine/Width faders. Whichever one the listener
 * moved away from neutral wins, so neither set of controls is ever dead.
 */
function effectiveStemFx(
  s: { harmonicExciter?: number; stereoWidth?: number },
  stem: { shine: number; width: number },
): { shine: number; width: number } {
  const eqShine = Math.max(0, Math.min(100, s.harmonicExciter ?? 0));
  const eqWidth = Math.max(0, Math.min(100, s.stereoWidth ?? 50));
  return {
    shine: Math.max(eqShine, stem.shine),
    width: stem.width !== 50 ? stem.width : eqWidth,
  };
}

// nativeMirror removed — on Android, ExoPlayer always owns audio when available.

// Web EQ band center frequencies — must mirror BAND_DEFS in audioEngine.ts.
const WEB_BAND_FREQS_HZ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

const RETRY_DELAYS_MS = [0, 40, 120, 280, 600];


/**
 * Mount once at app root.
 *
 * Critical Android background-audio rule:
 *   - When EQ is FLAT (default state), do NOT create a MediaElementSource
 *     or touch the WebAudio graph at all. The <audio> element plays directly
 *     through Android's native MediaPlayer, which the foreground music
 *     notification service keeps alive on lock screen / in background with
 *     ZERO gaps.
 *   - When the user actually enables an EQ effect (slider, reverb, spatial,
 *     studio space, late-night, playback speed), THEN we attach WebAudio.
 *     Once attached the element is tainted forever (Web Audio limitation),
 *     but that's an acceptable trade because the user explicitly chose the
 *     effect.
 *
 * This single change eliminates the 2-4s lock-screen gap and the
 * background glitchiness that the WebAudio graph caused on Android WebView
 * (the AudioContext suspends when the WebView backgrounds).
 */
export function useGlobalAudioEngine(
  audioElement: HTMLAudioElement | null,
  options?: { skipNative?: boolean },
) {
  const skipNative = options?.skipNative ?? false;
  useEffect(() => {
    if (!audioElement) return;

    let reapplyTimer: number | null = null;
    let reapplyFrame: number | null = null;
    let retryTimers: number[] = [];
    let nativeApplyRevision = 0;
    let nativeApplyChain: Promise<void> = Promise.resolve();
    let nativeApplyTimer: number | null = null;
    let pendingNativeSnapshot: ReturnType<typeof getEQSettings> | null = null;
    let pendingNativeStem: ReturnType<typeof getActiveStemMix> | null = null;
    let lastNativeSnapshotJSON = '';

    // Once we've attached WebAudio for this element, we can't detach — the
    // MediaElementSource permanently routes audio through the graph. We just
    // keep re-pushing settings on every src/play change.
    let isAttached = false;

    const clearRetries = () => {
      retryTimers.forEach((id) => window.clearTimeout(id));
      retryTimers = [];
    };

    // Per-space NATIVE profile. Tone/width still come from the AudioEffect
    // chain, but the room itself is now real: `geo` drives the native
    // RoomReverb (pre-delay, comb feedback, damping, width, size), so Hall,
    // Cathedral, Stadium and Bedroom are distinct rooms instead of one wash.
    //                                          60Hz  230Hz 910Hz 3.6k  14k
    const NATIVE_SPACES: Record<string, {
      virt: number; bass: number; loud: number; reverb: number; eqMb: number[];
      geo: NativeSpaceGeometry | null;
    }> = {
      off:       { virt: 0,    bass: 0,   loud: 0,   reverb: 0,  eqMb: [0, 0, 0, 0, 0],            geo: null },
      // Rooms never recolour the song itself: no bass or EQ boosts on the dry
      // track (those were what made every space sound boomy and lo-fi). The
      // character of each place lives only in the room geometry below.
      // Tight, dark, almost no tail — a lacquer cut, not a room.
      vinyl:     { virt: 0, bass: 0, loud: 0, reverb: 14, eqMb: [0, 0, 0, 0, 0], geo: { room: 18, damping: 85, wet: 26, width: 45,  predelayMs: 2,   size: 60 } },
      // Dry control room: short, bright, controlled.
      studio:    { virt: 0, bass: 0, loud: 0, reverb: 12, eqMb: [0, 0, 0, 0, 0], geo: { room: 30, damping: 40, wet: 32, width: 70,  predelayMs: 6,   size: 75 } },
      bedroom:   { virt: 0, bass: 0, loud: 0, reverb: 18, eqMb: [0, 0, 0, 0, 0], geo: { room: 42, damping: 70, wet: 38, width: 65,  predelayMs: 11,  size: 85 } },
      hall:      { virt: 0, bass: 0, loud: 0, reverb: 28, eqMb: [0, 0, 0, 0, 0], geo: { room: 78, damping: 32, wet: 50, width: 95,  predelayMs: 32,  size: 150 } },
      cathedral: { virt: 0, bass: 0, loud: 0, reverb: 42, eqMb: [0, 0, 0, 0, 0], geo: { room: 94, damping: 24, wet: 62, width: 100, predelayMs: 55,  size: 210 } },
      stadium:   { virt: 0, bass: 0, loud: 0, reverb: 34, eqMb: [0, 0, 0, 0, 0], geo: { room: 86, damping: 50, wet: 56, width: 100, predelayMs: 105, size: 190 } },
      car:       { virt: 0, bass: 0, loud: 0, reverb: 12, eqMb: [0, 0, 0, 0, 0], geo: { room: 12, damping: 60, wet: 40, width: 60,  predelayMs: 1,   size: 50 } },
      living:    { virt: 0, bass: 0, loud: 0, reverb: 18, eqMb: [0, 0, 0, 0, 0], geo: { room: 46, damping: 55, wet: 40, width: 80,  predelayMs: 9,   size: 90 } },
      cinema:    { virt: 0, bass: 0, loud: 0, reverb: 22, eqMb: [0, 0, 0, 0, 0], geo: { room: 56, damping: 65, wet: 44, width: 100, predelayMs: 38,  size: 150 } },
      club:      { virt: 0, bass: 0, loud: 0, reverb: 20, eqMb: [0, 0, 0, 0, 0], geo: { room: 52, damping: 58, wet: 40, width: 80,  predelayMs: 18,  size: 100 } },
      arena:     { virt: 0, bass: 0, loud: 0, reverb: 32, eqMb: [0, 0, 0, 0, 0], geo: { room: 82, damping: 42, wet: 55, width: 100, predelayMs: 72,  size: 175 } },
      chapel:    { virt: 0, bass: 0, loud: 0, reverb: 26, eqMb: [0, 0, 0, 0, 0], geo: { room: 66, damping: 28, wet: 48, width: 88,  predelayMs: 26,  size: 130 } },
      opera:     { virt: 0, bass: 0, loud: 0, reverb: 30, eqMb: [0, 0, 0, 0, 0], geo: { room: 84, damping: 26, wet: 56, width: 100, predelayMs: 42,  size: 180 } },
      canyon:    { virt: 0, bass: 0, loud: 0, reverb: 40, eqMb: [0, 0, 0, 0, 0], geo: { room: 96, damping: 34, wet: 62, width: 100, predelayMs: 180, size: 220 } },
    };



    const applyNativeSnapshot = async (s: ReturnType<typeof getEQSettings>, stem: ReturnType<typeof getActiveStemMix>, revision: number) => {
      if (revision !== nativeApplyRevision) return;
      if (!isNativePlayerAvailable()) return;
      if (!hasWebAudioEffects(s) && isDefaultMix(stem)) {
        await applyNativeAudioEffects({
          enabled: false,
          webBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
          webFrequenciesHz: WEB_BAND_FREQS_HZ,
          bassStrength: 0,
          virtualizerStrength: 0,
          spatialStrength: 0,
          surroundStrength: 0,
          loudnessGainMb: 0,
          reverbAmount: 0,
          space: null,

          vocalMix: stem.vocals,
          instrumentalMix: stem.backing,
          playbackSpeed: effectivePlayback(s).speed,
          playbackPitch: effectivePlayback(s).pitch,
        });
        await setNativeStemMix(100, 100, 0, 50);
        return;
      }
      const space = NATIVE_SPACES[s.studioSpace] || NATIVE_SPACES.off;
      const exciter = Math.max(0, Math.min(100, s.harmonicExciter ?? 0)) / 100;
      // Real Mid/Side isolation runs inside ExoPlayer's PCM pipeline now.
      // The old tonal EQ "simulation" stacked on top of it and made isolated
      // vocals sound hollow/phasey, so the stem curve is gone — the processor
      // is the single source of truth.
      const nativeOffsets = space.eqMb;

      // Bass boost: user slider OR space profile — whichever is stronger.
      const userBass = Math.round((s.bassBoost / 100) * 1000);
      // Late Night: real +14 dB loudness compression makeup, not the old +6 dB
      // that was inaudible on phone speakers. Combine with space loudness.
      const lateNightMb = s.lateNight ? 500 : 0;
      const stemMakeupMb = Math.round(exciter * 450);

      // One native bridge call applies one coherent snapshot. The previous
      // sequence of 6–8 calls could be overtaken by a newer slider event and
      // leave a mixture of old/new values on the audio session.
      await applyNativeAudioEffects({
        enabled: true,
        webBands: s.bands,
        webFrequenciesHz: WEB_BAND_FREQS_HZ,
        nativeOffsetsMb: nativeOffsets,
        bassStrength: Math.max(userBass, space.bass),
        virtualizerStrength: space.virt,
        ...nativeSpatialSettings(s),
        loudnessGainMb: Math.max(lateNightMb, space.loud, stemMakeupMb),
        reverbAmount: Math.max(effectivePlayback(s).reverb, space.reverb),
        space: space.geo ? { ...space.geo, wet: Math.min(100, Math.round(space.geo.wet * roomStrengthFactor(s.roomStrength))), kind: s.studioSpace } : null,
        beThere: s.beThere,
        crossfeed: s.crossfeed,
        balance: s.balance,
        mono: s.mono,

        vocalMix: stem.vocals,
        instrumentalMix: stem.backing,
        playbackSpeed: effectivePlayback(s).speed,
        playbackPitch: effectivePlayback(s).pitch,
      });
      if (revision !== nativeApplyRevision) return;
      // The PCM stem processor is the only thing that can hear these four, so
      // push the coherent snapshot (faders + Master Chain) straight to it.
      const nativeFx = effectiveStemFx(s, stem);
      await setNativeStemMix(stem.vocals, stem.backing, nativeFx.shine, nativeFx.width);
      if (revision !== nativeApplyRevision) return;

    };

    const pushNative = (s: ReturnType<typeof getEQSettings>, stemMix: ReturnType<typeof getActiveStemMix>) => {
      // The secondary (crossfade) element must not duplicate native AudioEffect
      // writes — ExoPlayer owns a single global effect chain.
      if (skipNative) return;
      if (!isNativePlayerAvailable()) return;
      pendingNativeSnapshot = s;
      pendingNativeStem = stemMix;
      // Coalesce continuous slider events so Android hears the newest state
      // instead of draining a backlog of obsolete Capacitor bridge calls.
      if (nativeApplyTimer != null) return;
      nativeApplyTimer = window.setTimeout(() => {
        nativeApplyTimer = null;
        const snapshot = pendingNativeSnapshot;
        const stemSnapshot = pendingNativeStem ?? { vocals: 100, backing: 100, shine: 0, width: 50 };
        pendingNativeSnapshot = null;
        pendingNativeStem = null;
        if (!snapshot) return;
        // Media events (loadstart/loadedmetadata/canplay/play/playing) all
        // funnel here on every track change. Re-writing an identical effect
        // snapshot rebuilds the native AudioEffect params mid-stream, which is
        // exactly what users hear as EQ glitching on the APK. Skip no-ops.
        //
        // The dedupe key MUST include the Premium flag: entitlement resolves
        // asynchronously after cold boot, so a false -> true flip with an
        // unchanged EQ snapshot used to be swallowed here and left the whole
        // effect chain disabled until the user nudged a slider.
        const json = `${getRuntimePremium() ? 1 : 0}|${JSON.stringify(snapshot)}|${JSON.stringify(stemSnapshot)}`;
        if (json === lastNativeSnapshotJSON) return;
        lastNativeSnapshotJSON = json;
        const revision = ++nativeApplyRevision;
        nativeApplyChain = nativeApplyChain
          .catch(() => undefined)
          .then(() => applyNativeSnapshot(snapshot, stemSnapshot, revision))
          .catch(() => {
            // Bridge/session error: forget the snapshot so the next media or EQ
            // event genuinely retries instead of being deduped away.
            if (revision === nativeApplyRevision) lastNativeSnapshotJSON = '';
          });
      }, 80);
    };

    // ExoPlayer builds a NEW audio session per track, and a fresh session comes
    // up with no AudioEffect attached. Forget the last pushed snapshot so the
    // very next reapply re-arms EQ/bass/virtualizer on the new session — this
    // is the "EQ works on one song then goes dead" bug.
    const invalidateNativeSnapshot = () => { lastNativeSnapshotJSON = ''; };



    const doReapply = () => {
      const saved = getEQSettings();
      // Studio effects are a Premium entitlement. Free users keep clean,
      // flat playback: no bands, no space, no stems, normal speed.
      const premium = getRuntimePremium();
      const s = premium
        ? saved
        : { ...saved, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bassBoost: 0, reverb: 0,
            spatialAudio: false, studioSpace: 'off' as const, lateNight: false,
            headphoneSurround: false, harmonicExciter: 0, stereoWidth: 50, crossfeed: 0, playbackSpeed: 1, vibe: 'normal' as const };
      const stem = premium ? getActiveStemMix() : { vocals: 100, backing: 100, shine: 0, width: 50 };

      // Always honor playback rate — native <audio> property, no graph needed.
      const eff = effectivePlayback(s);
      // Vibes are tape-style: pitch follows speed (deep Slowed, bright Nightcore).
      audioElement.preservesPitch = s.vibe === 'normal' || !s.vibe;
      audioElement.playbackRate = eff.speed;
      playerProgressStore.setRate(eff.speed);

      // Always push the native AudioEffect chain on Android — that path is
      // what's actually audible while ExoPlayer is active. Cheap no-op on web.
      pushNative(s, stem);

      const needsWebAudio = hasWebAudioEffects(s) || !isDefaultMix(stem);

      // Android APK audible playback is ExoPlayer. Attaching WebAudio to the
      // muted WebView shadow cannot affect what users hear, and it can also
      // taint/steal the element during startup. Keep EQ on the native
      // AudioEffect path while ExoPlayer is active; use WebAudio only after the
      // native mirror has genuinely fallen back to audible WebView playback.
      if (isNativePlayerAvailable()) {
        if (isAttached) bypassAudioElement(audioElement);
        return;
      }

      // Background playback wins over an always-on transparent graph. Android
      // WebView commonly suspends AudioContext after lock/background, so keep
      // flat/default playback on the native <audio> path and only attach the
      // WebAudio chain when the user actually enables EQ/effects.
      if (!needsWebAudio) {
        if (isAttached) bypassAudioElement(audioElement);
        setBands([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0);
        setReverb(0);
        engineSetStudioSpace('off');
        setSpatial(false);
        setLateNight(false);
        setHeadphoneSurround(false);
        setOutputStage(0, 0, false);
        const offFx = effectiveStemFx(s, stem);
        setVocalMix(offFx.shine);
        setInstrumentalMix(offFx.width);
        return;
      }

      const ok = connectAudioElement(audioElement);
      if (ok) isAttached = true;

      if (getState() !== 'processed') return;

      setBands(s.bands, s.bassBoost);
      setReverb(s.reverb);
      engineSetStudioSpace(s.studioSpace);
      setSpatial(s.spatialAudio);
      setLateNight(s.lateNight);
      setHeadphoneSurround(s.headphoneSurround);
      setOutputStage(s.crossfeed, s.balance, s.mono);
      const webFx = effectiveStemFx(s, stem);
      setVocalMix(webFx.shine);
      setInstrumentalMix(webFx.width);
    };


    const scheduleRecoveryBurst = () => {
      // The burst only exists to recover the WebAudio graph. On Android
      // ExoPlayer owns audio, so bursting there just re-pokes native effects.
      if (isNativePlayerAvailable()) return;
      clearRetries();

      retryTimers = RETRY_DELAYS_MS.map((delay) => window.setTimeout(() => {
        doReapply();
        if (getState() === 'processed') clearRetries();
      }, delay));
    };

    // Two coalescing paths:
    //   - reapplyFrame: instant (next paint frame) — used for user-driven UI
    //     events like uf-eq-changed. 60 rapid slider moves collapse to 60
    //     frame-aligned applies with zero queued timers.
    //   - reapplyTimer: small delay (30ms) — used for media-readiness bursts
    //     (loadstart + loadedmetadata + canplay fire in quick succession).
    const reapplyNow = () => {
      // Apply synchronously. AudioParam smoothing already prevents clicks, and
      // waiting for requestAnimationFrame made controls feel delayed while the
      // modal or WebView was under load/background throttling.
      if (reapplyFrame != null) {
        window.cancelAnimationFrame(reapplyFrame);
        reapplyFrame = null;
      }
      doReapply();
    };
    const reapply = (delay = 30) => {
      if (delay === 0) { reapplyNow(); return; }
      if (reapplyTimer != null) window.clearTimeout(reapplyTimer);
      reapplyTimer = window.setTimeout(() => {
        reapplyTimer = null;
        doReapply();
      }, delay);
    };
    const onMediaReady = (event: Event) => {
      // Only loadstart identifies a new source. loadedmetadata/canplay/playing
      // are the same session and must not repeatedly rewrite live DSP state.
      if (event.type === 'loadstart') invalidateNativeSnapshot();
      reapply();
      // Some mobile WebViews briefly report a direct/idle engine while the new
      // proxied source is still committing. Keep trying for <1s so the EQ never
      // gets stuck in the "Reloading stream for effects…" state after a swap.
      scheduleRecoveryBurst();
    };

    const onPlay = () => {
      if (isAttached) resume();
      // Playback start is the first moment the native session definitely
      // exists, so re-arm rather than trusting the previous push.
      reapplyNow();
    };
    const onPointer = () => { if (isAttached) resume(); };

    const onVisibility = () => {
      if (document.visibilityState !== 'hidden' && isAttached) resume();
    };

    // User toggled EQ in modal — apply in the same event turn. The graph is
    // already attached, so this is only a set of AudioParam updates.
    let lastSpaceId = getEQSettings().studioSpace;
    const onEqChanged = () => {
      // Switching Studio Space must rebuild the native room reverb right away.
      // Without forgetting the last snapshot the change could be deduped and
      // the new space wouldn't be heard until the next track.
      const nextSpace = getEQSettings().studioSpace;
      if (nextSpace !== lastSpaceId) {
        lastSpaceId = nextSpace;
        invalidateNativeSnapshot();
      }
      reapplyNow();
      scheduleRecoveryBurst();
    };

    // Entitlement resolved (or changed) — force a full re-arm of both the
    // WebAudio graph and the native effect chain.
    const onPremiumChanged = () => {
      invalidateNativeSnapshot();
      reapplyNow();
      scheduleRecoveryBurst();
    };


    doReapply();
    audioElement.addEventListener('loadstart', onMediaReady);
    audioElement.addEventListener('loadedmetadata', onMediaReady);
    audioElement.addEventListener('canplay', onMediaReady);
    audioElement.addEventListener('play', onPlay);
    audioElement.addEventListener('playing', onPlay);
    document.addEventListener('pointerdown', onPointer, { once: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('uf-eq-changed', onEqChanged);
    window.addEventListener('uf-eq-source-ready', onEqChanged);
    window.addEventListener('uf-premium-changed', onPremiumChanged);
    window.addEventListener('uf-eq-force-reattach', onEqChanged);
    window.addEventListener('uf-stem-changed', onEqChanged);

    return () => {
      if (reapplyTimer != null) clearTimeout(reapplyTimer);
      if (reapplyFrame != null) cancelAnimationFrame(reapplyFrame);
      if (nativeApplyTimer != null) clearTimeout(nativeApplyTimer);
      pendingNativeSnapshot = null;
      clearRetries();

      audioElement.removeEventListener('loadstart', onMediaReady);
      audioElement.removeEventListener('loadedmetadata', onMediaReady);
      audioElement.removeEventListener('canplay', onMediaReady);
      audioElement.removeEventListener('play', onPlay);
      audioElement.removeEventListener('playing', onPlay);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('uf-eq-changed', onEqChanged);
      window.removeEventListener('uf-eq-source-ready', onEqChanged);
      window.removeEventListener('uf-premium-changed', onPremiumChanged);
      window.removeEventListener('uf-eq-force-reattach', onEqChanged);
      window.removeEventListener('uf-stem-changed', onEqChanged);
    };
  }, [audioElement, skipNative]);
}

export function useEngineState() {
  const [mode, setMode] = useState(() => getState());
  useEffect(() => {
    setMode(getState());
    return subscribe(setMode);
  }, []);
  return mode;
}
