export type NativePhase = 'playing' | 'starting' | 'paused' | 'buffering' | 'stopped' | 'ended' | 'unknown';

/** Only a real 'playing' event confirms that native audio has started. */
export function confirmsNativeStart(state: NativePhase): boolean {
  return state === 'playing';
}

/** States that reflect the user's play intent (button shows pause). */
export function showsPlayIntent(state: NativePhase): boolean {
  return state === 'playing' || state === 'starting' || state === 'buffering';
}

/** Media3's MEDIA_ITEM_TRANSITION_REASON_REPEAT (0). */
export function isNativeRepeatTransition(reason?: number): boolean {
  return reason === 0;
}

/**
 * Media3's MEDIA_ITEM_TRANSITION_REASON_AUTO (1): the song finished by itself.
 * Manual next/previous arrive as SEEK (2) and must never count as a completed
 * song (ad breaks pause playback).
 */
export function isNativeAutoTransition(reason?: number): boolean {
  return reason === 1;
}

export type PendingNativeSeek = { time: number; at: number; identity: string | null };
export type NativeSeekProgressAction = 'clear' | 'suppress' | 'accept';

export function nativeSeekProgressAction(
  pending: PendingNativeSeek,
  activeIdentity: string | null,
  positionSeconds: number,
  now: number,
): NativeSeekProgressAction {
  if (pending.identity !== activeIdentity) return 'clear';
  if (Math.abs(positionSeconds - pending.time) > 1.5 && now - pending.at < 2500) return 'suppress';
  return 'accept';
}

type RemovableListener = { remove: () => void };

/** Own each acquired handle immediately, including partial async setup. */
export class NativeListenerHandles {
  private cancelled = false;
  private handles: RemovableListener[] = [];

  retain(handle: RemovableListener): boolean {
    if (this.cancelled) {
      try { handle.remove(); } catch { /* noop */ }
      return false;
    }
    this.handles.push(handle);
    return true;
  }

  drain(): void {
    for (const handle of this.handles.splice(0)) {
      try { handle.remove(); } catch { /* noop */ }
    }
  }

  cancel(): void {
    this.cancelled = true;
    this.drain();
  }
}

/** A brief start is not proof that a failing native stream has recovered. */
export class NativeRecoveryStability {
  private playingSince: number | null = null;

  constructor(private readonly stableMs = 30_000) {}

  reset(): void {
    this.playingSince = null;
  }

  onPlayingChanged(playing: boolean, now: number): void {
    if (playing) {
      if (this.playingSince === null) this.playingSince = now;
      return;
    }
    this.playingSince = null;
  }

  shouldReplenish(now: number): boolean {
    if (this.playingSince === null || now - this.playingSince < this.stableMs) return false;
    this.playingSince = null;
    return true;
  }
}
