import { describe, it, expect } from 'vitest';
import { confirmsNativeStart, isNativeRepeatTransition, NativeRecoveryStability, showsPlayIntent } from './nativePlaybackPhase';

describe('native starting vs playing', () => {
  it('starting shows intent but does not confirm audio', () => {
    expect(showsPlayIntent('starting')).toBe(true);
    expect(confirmsNativeStart('starting')).toBe(false);
  });
  it('only playing confirms start', () => {
    expect(confirmsNativeStart('playing')).toBe(true);
    expect(confirmsNativeStart('buffering')).toBe(false);
    expect(showsPlayIntent('paused')).toBe(false);
  });

  it('recognizes only the native repeat transition reason', () => {
    expect(isNativeRepeatTransition(2)).toBe(true);
    expect(isNativeRepeatTransition(0)).toBe(false);
    expect(isNativeRepeatTransition(undefined)).toBe(false);
  });

  it('does not replenish recovery after repeated brief starts', () => {
    const stability = new NativeRecoveryStability();
    stability.onPlayingChanged(true, 1_000);
    stability.onPlayingChanged(true, 5_000);
    expect(stability.shouldReplenish(10_000)).toBe(false);
    stability.onPlayingChanged(false, 10_000);
    stability.onPlayingChanged(true, 11_000);
    expect(stability.shouldReplenish(20_000)).toBe(false);
  });

  it('replenishes recovery only after sustained playback', () => {
    const stability = new NativeRecoveryStability();
    stability.onPlayingChanged(true, 1_000);
    expect(stability.shouldReplenish(31_000)).toBe(true);
    expect(stability.shouldReplenish(62_000)).toBe(false);
  });
});
