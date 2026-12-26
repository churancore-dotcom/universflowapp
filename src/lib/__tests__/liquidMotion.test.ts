import { describe, expect, it } from 'vitest';
import { sheetShouldClose, swipeChoice, thumbStretch } from '@/lib/liquidMotion';

describe('row swipe', () => {
  it('ignores a small nudge so scrolling never queues a song', () => {
    expect(swipeChoice(30, 100)).toBeNull();
    expect(swipeChoice(-71, 0)).toBeNull();
  });
  it('acts once the row is dragged past the threshold', () => {
    expect(swipeChoice(72, 0)).toBe('right');
    expect(swipeChoice(-90, 0)).toBe('left');
  });
  it('accepts a quick flick, but only in the direction it was dragged', () => {
    expect(swipeChoice(40, 900)).toBe('right');
    expect(swipeChoice(40, -900)).toBeNull();
    expect(swipeChoice(10, 900)).toBeNull();
  });
});

describe('slider thumb stretch', () => {
  it('is at rest without movement and never exceeds its cap', () => {
    expect(thumbStretch(0, 16)).toBe(0);
    expect(thumbStretch(1, 1)).toBe(0.45);
    expect(thumbStretch(Number.NaN, 16)).toBe(0);
  });
  it('stretches more for a faster drag', () => {
    expect(thumbStretch(0.02, 16)).toBeGreaterThan(thumbStretch(0.005, 16));
  });
});

describe('sheet pull-down', () => {
  it('stays open after a short pull and never closes on an upward drag', () => {
    expect(sheetShouldClose(40, 100, 600)).toBe(false);
    expect(sheetShouldClose(-300, 900, 600)).toBe(false);
  });
  it('closes after a long pull or a downward flick', () => {
    expect(sheetShouldClose(210, 0, 600)).toBe(true);
    expect(sheetShouldClose(40, 800, 600)).toBe(true);
  });
});
