import { describe, expect, it } from 'vitest';
import { crossfeedGains, isOutputStageActive, outputMatrix } from '../outputStage';
import { DEFAULT_EQ_SETTINGS, hasWebAudioEffects, normalizeEQSettings } from '../eqSettings';

describe('headphone crossfeed', () => {
  it('off leaves each side untouched', () => {
    expect(crossfeedGains(0)).toEqual({ direct: 1, feed: 0 });
  });
  it('rests under binaural sound and restores the selected strength afterwards', () => {
    expect(crossfeedGains(100, true)).toEqual({ direct: 1, feed: 0 });
    expect(crossfeedGains(100, false)).toEqual({ direct: 0.7, feed: 0.45 });
  });
  it('stronger settings send more to the other ear without getting louder than the direct sound', () => {
    const light = crossfeedGains(35);
    const strong = crossfeedGains(100);
    expect(strong.feed).toBeGreaterThan(light.feed);
    expect(strong.feed).toBeLessThan(strong.direct);
    expect(strong.direct + strong.feed).toBeLessThanOrEqual(1.15 + 1e-9);
  });
});

describe('balance and mono', () => {
  it('centre stereo is a straight pass-through', () => {
    expect(outputMatrix(0, false)).toEqual({ ll: 1, rl: 0, lr: 0, rr: 1 });
  });
  it('full left silences the right side and never boosts the left', () => {
    expect(outputMatrix(-100, false)).toEqual({ ll: 1, rl: 0, lr: 0, rr: 0 });
  });
  it('half right halves the left side only', () => {
    expect(outputMatrix(50, false)).toEqual({ ll: 0.5, rl: 0, lr: 0, rr: 1 });
  });
  it('mono puts the same half-sum of both sides in each ear', () => {
    expect(outputMatrix(0, true)).toEqual({ ll: 0.5, rl: 0.5, lr: 0.5, rr: 0.5 });
  });
  it('mono with full right keeps the whole song in the right ear', () => {
    expect(outputMatrix(100, true)).toEqual({ ll: 0, rl: 0, lr: 0.5, rr: 0.5 });
  });
});

describe('saved settings', () => {
  it('defaults are neutral and need no processing', () => {
    expect(isOutputStageActive(DEFAULT_EQ_SETTINGS)).toBe(false);
    expect(hasWebAudioEffects(DEFAULT_EQ_SETTINGS)).toBe(false);
  });
  it('old saved settings without the new fields load as neutral', () => {
    const s = normalizeEQSettings({ bassBoost: 20 });
    expect([s.crossfeed, s.balance, s.mono]).toEqual([0, 0, false]);
  });
  it('out-of-range values are clamped', () => {
    const s = normalizeEQSettings({ crossfeed: 400, balance: -900 });
    expect([s.crossfeed, s.balance]).toEqual([100, -100]);
  });
  it('each control alone switches the processing on', () => {
    expect(hasWebAudioEffects({ ...DEFAULT_EQ_SETTINGS, crossfeed: 35 })).toBe(true);
    expect(hasWebAudioEffects({ ...DEFAULT_EQ_SETTINGS, balance: -10 })).toBe(true);
    expect(hasWebAudioEffects({ ...DEFAULT_EQ_SETTINGS, mono: true })).toBe(true);
  });
});
