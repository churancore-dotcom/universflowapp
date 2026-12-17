/**
 * Final listening stage shared by the web engine and (mirrored in
 * OutputStage.kt) the Android engine: headphone crossfeed, left/right
 * balance and mono. Pure maths only, so both engines stay in step.
 */
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));

/** Crossfeed: a low-passed, slightly delayed copy of each side reaches the other ear. */
export const CROSSFEED_CUTOFF_HZ = 700;
export const CROSSFEED_DELAY_S = 0.0003;

export function crossfeedGains(percent: number, binauralActive = false): { direct: number; feed: number } {
  const x = binauralActive ? 0 : clamp(percent, 0, 100) / 100;
  return { direct: 1 - 0.3 * x, feed: 0.45 * x };
}

/**
 * Output mix: `ll` is left-in to left-out, `rl` is right-in to left-out, etc.
 * Balance only ever turns the far side down, so it can never clip.
 */
export function outputMatrix(balance: number, mono: boolean): { ll: number; rl: number; lr: number; rr: number } {
  const b = clamp(balance, -100, 100) / 100;
  const left = b > 0 ? 1 - b : 1;
  const right = b < 0 ? 1 + b : 1;
  const own = mono ? 0.5 : 1;
  const other = mono ? 0.5 : 0;
  return { ll: own * left, rl: other * left, lr: other * right, rr: own * right };
}

export function isOutputStageActive(s: { crossfeed?: number; balance?: number; mono?: boolean }): boolean {
  return (s.crossfeed ?? 0) > 0 || (s.balance ?? 0) !== 0 || !!s.mono;
}
