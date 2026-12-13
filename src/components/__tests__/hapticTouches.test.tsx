// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('react', async () => {
  const { createRequire } = await import('node:module');
  const react = createRequire(import.meta.url)('react');
  return { ...react, default: react };
});
const mocks = vi.hoisted(() => ({ haptic: vi.fn(), play: vi.fn() }));
vi.mock('@/hooks/useHaptics', () => ({ triggerHaptic: mocks.haptic }));
vi.mock('@/contexts/PlayerContext', () => ({ usePlayer: () => ({ playSong: mocks.play }) }));
vi.mock('../OptimizedImage', () => ({ default: () => null }));
import SongCardRail from '../SongCardRail';
import { WaveSeekBar } from '../WaveSeekBar';

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);
function pointer(element: HTMLElement, type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number) {
  const event = createEvent[type](element);
  Object.defineProperties(event, { clientX: { value: x }, pointerId: { value: 1 } });
  fireEvent(element, event);
}
function slider() {
  const seek = vi.fn();
  const view = render(<WaveSeekBar seed="track" progress={10} duration={200} onSeek={seek} />);
  const element = view.getByRole('slider');
  element.setPointerCapture = vi.fn();
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 200 } as DOMRect);
  return { element, seek };
}

describe('primary touch feedback', () => {
  it('ticks on finger-down but waits for click before starting a song', () => {
    const songs = Array.from({ length: 4 }, (_, i) => ({ id: `song-${i}`, title: `Track ${i}`, artist: 'Artist', audio_url: 'resolving' }));
    const view = render(<SongCardRail title="Discover" songs={songs} hidePlayAll />);
    const card = view.getByRole('button', { name: /Track 0/ });
    fireEvent.pointerDown(card);
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
    expect(mocks.play).not.toHaveBeenCalled();
    fireEvent.click(card);
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith(songs[0], null, songs);
    expect(mocks.haptic).toHaveBeenCalledTimes(1);
  });

  it('ticks while scrubbing and still commits the exact released position once', () => {
    const { element, seek } = slider();
    pointer(element, 'pointerDown', 50);
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
    pointer(element, 'pointerMove', 100);
    pointer(element, 'pointerUp', 150);
    fireEvent.lostPointerCapture(element);
    expect(seek).toHaveBeenCalledExactlyOnceWith(150);
  });

  it('retains the last dragged position when Android cancels the touch', () => {
    const { element, seek } = slider();
    pointer(element, 'pointerDown', 50);
    pointer(element, 'pointerMove', 120);
    fireEvent.pointerCancel(element);
    fireEvent.lostPointerCapture(element);
    expect(seek).toHaveBeenCalledExactlyOnceWith(120);
  });

  it('does not flood the bridge when dragging rapidly through many positions', () => {
    const { element } = slider();
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    pointer(element, 'pointerDown', 50);
    for (let x = 51; x < 150; x++) pointer(element, 'pointerMove', x);
    expect(mocks.haptic).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
