// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { primaryTabIndex, scrollPrimaryPageToTop } from './navigation';
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });
describe('primary navigation', () => {
  it.each(['/', '/home', '/index'])('recognises Home alias %s', path => expect(primaryTabIndex(path)).toBe(0));
  it('matches section children, not unrelated prefixes', () => {
    expect(primaryTabIndex('/library/playlist')).toBe(2);
    expect(primaryTabIndex('/library-other')).toBe(-1);
    expect(primaryTabIndex('/settings')).toBe(-1);
    expect(primaryTabIndex('/search')).toBe(1);
    expect(primaryTabIndex('/profile')).toBe(3);
  });
  it('scrolls only the page content, not an open overlay', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    document.body.innerHTML = '<main id="main-scrollable-area"></main><div id="sheet"></div>';
    const page = document.getElementById('main-scrollable-area')!;
    const sheet = document.getElementById('sheet')!;
    page.scrollTo = vi.fn(); sheet.scrollTo = vi.fn();
    scrollPrimaryPageToTop();
    expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
    expect(sheet.scrollTo).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('respects reduced motion and supports document scrolling', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    scrollPrimaryPageToTop();
    expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'auto' });
    vi.unstubAllGlobals();
  });
});
