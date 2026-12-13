// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  impact: vi.fn(() => Promise.resolve()),
  notification: vi.fn(() => Promise.resolve()),
  selectionStart: vi.fn(() => Promise.resolve()),
  selectionChanged: vi.fn(() => Promise.resolve()),
  selectionEnd: vi.fn(() => Promise.resolve()),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/haptics', () => ({
  Haptics: native,
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
  NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
}));
vi.mock('@/lib/median', () => ({ isMedianApp: false, getMedian: vi.fn() }));
import { getHapticsEnabled, preloadHaptics, setHapticsEnabled, triggerHaptic } from './useHaptics';

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); setHapticsEnabled(true); });

describe('native touch feedback', () => {
  it('starts playback impact immediately without waiting for a module import', () => {
    triggerHaptic('impactMedium');
    expect(native.impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
  });

  it('produces a selection change between ordered start and end calls', async () => {
    triggerHaptic('selection');
    await vi.waitFor(() => expect(native.selectionEnd).toHaveBeenCalledTimes(1));
    expect(native.selectionChanged).toHaveBeenCalledTimes(1);
    const start = native.selectionStart.mock.invocationCallOrder[0];
    const change = native.selectionChanged.mock.invocationCallOrder[0];
    const end = native.selectionEnd.mock.invocationCallOrder[0];
    expect(start).toBeLessThan(change ?? 0);
    expect(change).toBeLessThan(end ?? 0);
  });

  it('prepares the plugin silently', async () => {
    preloadHaptics();
    await vi.waitFor(() => expect(native.selectionEnd).toHaveBeenCalledTimes(1));
    expect(native.selectionChanged).not.toHaveBeenCalled();
    expect(native.impact).not.toHaveBeenCalled();
  });

  it('honors the existing off switch for every feedback type', () => {
    setHapticsEnabled(false);
    triggerHaptic('selection'); triggerHaptic('impactMedium'); triggerHaptic('success');
    expect(native.selectionStart).not.toHaveBeenCalled();
    expect(native.impact).not.toHaveBeenCalled();
    expect(native.notification).not.toHaveBeenCalled();
    expect(localStorage.getItem('haptics_enabled')).toBe('false');
  });

  it('keeps malformed saved preferences from crashing startup', () => {
    localStorage.setItem('haptics_enabled', '{broken');
    expect(getHapticsEnabled()).toBe(true);
  });
});
