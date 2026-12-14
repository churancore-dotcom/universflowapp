export type NativePhase = 'playing' | 'starting' | 'paused' | 'buffering' | 'stopped' | 'ended' | 'unknown';

/** Only a real 'playing' event confirms that native audio has started. */
export function confirmsNativeStart(state: NativePhase): boolean {
  return state === 'playing';
}

/** States that reflect the user's play intent (button shows pause). */
export function showsPlayIntent(state: NativePhase): boolean {
  return state === 'playing' || state === 'starting' || state === 'buffering';
}

/** Media3's MEDIA_ITEM_TRANSITION_REASON_REPEAT. */
export function isNativeRepeatTransition(reason?: number): boolean {
  return reason === 2;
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
