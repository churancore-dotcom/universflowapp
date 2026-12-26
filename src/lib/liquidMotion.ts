/** Pure rules behind the liquid touches, kept separate so they can be tested. */

export type SwipeChoice = 'right' | 'left' | null;

/** A row swipe counts once it is dragged past the threshold, or flicked fast in that direction. */
export function swipeChoice(offset: number, velocity: number, threshold = 72): SwipeChoice {
  if (!Number.isFinite(offset) || !Number.isFinite(velocity)) return null;
  const flicked = Math.abs(velocity) > 520 && Math.abs(offset) > threshold * 0.4 && Math.sign(velocity) === Math.sign(offset);
  if (Math.abs(offset) < threshold && !flicked) return null;
  return offset > 0 ? 'right' : 'left';
}

/** How far a slider thumb stretches for a move of `fraction` of the track in `ms`: 0 at rest, capped at 0.45. */
export function thumbStretch(fraction: number, ms: number): number {
  if (!Number.isFinite(fraction) || !Number.isFinite(ms)) return 0;
  const perSecond = Math.abs(fraction) / Math.max(8, ms) * 1000;
  return Math.min(0.45, perSecond * 0.3);
}

/** A sheet closes when pulled down past a third of its height, or flicked downward. */
export function sheetShouldClose(offset: number, velocity: number, height: number): boolean {
  if (!Number.isFinite(offset) || !Number.isFinite(velocity) || offset <= 0) return false;
  return offset > Math.max(90, height / 3) || (velocity > 650 && offset > 24);
}
