import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { isMedianApp, getMedian } from '@/lib/median';

type HapticStyle = 'impactLight' | 'impactMedium' | 'impactHeavy' | 'selection' | 'success' | 'warning' | 'error';

const isCapacitorNative = Capacitor.isNativePlatform();

const vibrationPatterns: Record<HapticStyle, number | number[]> = {
  impactLight: 10,
  impactMedium: 20,
  impactHeavy: 30,
  selection: 5,
  success: [10, 50, 10],
  warning: [20, 40, 20],
  error: [30, 50, 30, 50, 30],
};

const vibrateFallback = (style: HapticStyle) => {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try { navigator.vibrate(vibrationPatterns[style]); } catch { /* Vibration is unsupported or blocked. */ }
};

// The plugin is imported once with this module, not fetched after a finger lands.
// Every bridge call starts synchronously; only its completion is observed later.
function triggerCapacitorHaptic(style: HapticStyle): boolean {
  if (!isCapacitorNative) return false;
  try {
    let completion: Promise<void>;
    switch (style) {
      case 'impactLight':
        completion = Haptics.impact({ style: ImpactStyle.Light });
        break;
      case 'impactMedium':
        completion = Haptics.impact({ style: ImpactStyle.Medium });
        break;
      case 'impactHeavy':
        completion = Haptics.impact({ style: ImpactStyle.Heavy });
        break;
      case 'selection':
        // selectionStart/End alone never vibrate on Android. The changed call
        // between them is the actual light tick.
        completion = Haptics.selectionStart()
          .then(() => Haptics.selectionChanged())
          .finally(() => Haptics.selectionEnd());
        break;
      case 'success':
        completion = Haptics.notification({ type: NotificationType.Success });
        break;
      case 'warning':
        completion = Haptics.notification({ type: NotificationType.Warning });
        break;
      case 'error':
        completion = Haptics.notification({ type: NotificationType.Error });
        break;
    }
    void completion.catch(() => vibrateFallback(style));
    return true;
  } catch {
    return false;
  }
}

/** Warm the native plugin without making a sound or vibration. */
export const preloadHaptics = () => {
  if (!isCapacitorNative) return;
  try {
    void Haptics.selectionStart()
      .then(() => Haptics.selectionEnd())
      .catch(() => {});
  } catch { /* The web fallback remains available if the plugin is absent. */ }
};

// Global haptics enabled state (can be toggled from settings)
let hapticsEnabled = true;

export const setHapticsEnabled = (enabled: boolean) => {
  hapticsEnabled = enabled;
  if (typeof window !== 'undefined') {
    localStorage.setItem('haptics_enabled', JSON.stringify(enabled));
  }
};

export const getHapticsEnabled = () => {
  if (typeof window !== 'undefined') {
    const stored = localStorage.getItem('haptics_enabled');
    if (stored !== null) {
      try {
        const parsed: unknown = JSON.parse(stored);
        if (typeof parsed === 'boolean') hapticsEnabled = parsed;
      } catch { /* Keep the default when storage contains malformed JSON. */ }
    }
  }
  return hapticsEnabled;
};

// Initialize from storage
if (typeof window !== 'undefined') {
  getHapticsEnabled();
}

type MedianType = Awaited<ReturnType<typeof getMedian>>;

const triggerMedianHaptic = (median: MedianType, style: HapticStyle) => {
  const medianStyle = style === 'selection' || style === 'success' || style === 'warning' || style === 'error'
    ? 'impactLight'
    : style;
  median.haptics.trigger({ style: medianStyle });
};

export const useHaptics = () => {
  const [median, setMedian] = useState<MedianType | null>(null);

  useEffect(() => {
    if (!isMedianApp || isCapacitorNative) return;
    let active = true;
    void getMedian().then(value => { if (active) setMedian(value); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const trigger = useCallback((style: HapticStyle = 'impactLight') => {
    if (!hapticsEnabled) return;

    // 1) Capacitor native (preferred on installed app)
    if (isCapacitorNative) {
      if (!triggerCapacitorHaptic(style)) vibrateFallback(style);
      return;
    }

    // 2) Median bridge (legacy native shell)
    if (isMedianApp && median) {
      try {
        triggerMedianHaptic(median, style);
        return;
      } catch (error) {
        console.warn('Median haptics failed:', error);
      }
    }

    // Web Vibration API fallback
    vibrateFallback(style);
  }, [median]);

  const light = useCallback(() => trigger('impactLight'), [trigger]);
  const medium = useCallback(() => trigger('impactMedium'), [trigger]);
  const heavy = useCallback(() => trigger('impactHeavy'), [trigger]);
  const selection = useCallback(() => trigger('selection'), [trigger]);
  const success = useCallback(() => trigger('success'), [trigger]);
  const warning = useCallback(() => trigger('warning'), [trigger]);
  const error = useCallback(() => trigger('error'), [trigger]);

  return {
    trigger,
    light,
    medium,
    heavy,
    selection,
    success,
    warning,
    error,
    isEnabled: hapticsEnabled,
    setEnabled: setHapticsEnabled,
  };
};

// Standalone function for use outside of React components
export const triggerHaptic = (style: HapticStyle = 'impactLight') => {
  if (!hapticsEnabled) return;

  if (isCapacitorNative) {
    if (!triggerCapacitorHaptic(style)) vibrateFallback(style);
    return;
  }

  if (isMedianApp) {
    getMedian().then((Median) => {
      try {
        triggerMedianHaptic(Median, style);
      } catch {
        vibrateFallback(style);
      }
    }).catch(() => vibrateFallback(style));
    return;
  }

  vibrateFallback(style);
};

export default useHaptics;
