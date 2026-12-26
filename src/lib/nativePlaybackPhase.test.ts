import { describe, it, expect, vi } from 'vitest';
import { confirmsNativeStart, isNativeAutoTransition, isNativeRepeatTransition, NativeListenerHandles, NativeRecoveryStability, nativeSeekProgressAction, showsPlayIntent } from './nativePlaybackPhase';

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
    expect(isNativeRepeatTransition(0)).toBe(true);
    expect(isNativeRepeatTransition(2)).toBe(false);
    // Only a song that ended by itself counts as completed; manual skips don't.
    expect(isNativeAutoTransition(1)).toBe(true);
    expect(isNativeAutoTransition(2)).toBe(false);
    expect(isNativeAutoTransition(undefined)).toBe(false);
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

  it('never applies the previous song seek window to the next song', () => {
    const pending = { time: 190, at: 1_000, identity: 'song-a' };
    expect(nativeSeekProgressAction(pending, 'song-b', 0.2, 1_100)).toBe('clear');
    expect(nativeSeekProgressAction(pending, 'song-a', 100, 1_100)).toBe('suppress');
    expect(nativeSeekProgressAction(pending, 'song-a', 190.2, 1_100)).toBe('accept');
  });

  it('cleans up every acquired listener after partial setup failure', () => {
    const handles = new NativeListenerHandles();
    const first = { remove: vi.fn() };
    const second = { remove: vi.fn() };
    expect(handles.retain(first)).toBe(true);
    handles.drain();
    expect(first.remove).toHaveBeenCalledTimes(1);
    handles.cancel();
    expect(handles.retain(second)).toBe(false);
    expect(second.remove).toHaveBeenCalledTimes(1);
  });
});
