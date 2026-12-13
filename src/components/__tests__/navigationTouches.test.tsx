// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentPropsWithoutRef } from 'react';
vi.mock('react', async () => {
  const { createRequire } = await import('node:module');
  const react = createRequire(import.meta.url)('react');
  return { ...react, default: react };
});
const mocks = vi.hoisted(() => ({ haptic: vi.fn(), scroll: vi.fn(), preload: vi.fn(), path: '/', navigate: vi.fn() }));
vi.mock('@/hooks/useHaptics', () => ({ triggerHaptic: mocks.haptic }));
vi.mock('@/lib/navigation', async importOriginal => ({ ...await importOriginal<object>(), scrollPrimaryPageToTop: mocks.scroll }));
vi.mock('@/contexts/PlayerContext', () => ({ usePlayer: () => ({ currentSong: null }) }));
vi.mock('@/hooks/useChromeVisibility', () => ({ useChromeVisibility: () => true }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ preloadRoute: mocks.preload }) }));
vi.mock('@/lib/router-compat', async () => {
  const { forwardRef } = await import('react');
  return { useLocation: () => ({ pathname: mocks.path }), Link: forwardRef<HTMLAnchorElement, ComponentPropsWithoutRef<'a'> & { to: string; preload?: string }>(({ to, preload, onClick, ...props }, ref) => <a {...props} ref={ref} href={to} onClick={event => { onClick?.(event); if (!event.defaultPrevented) mocks.navigate(to); event.preventDefault(); }} />) };
});
import BottomNav from '../BottomNav';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../ui/dropdown-menu';
beforeEach(() => { vi.clearAllMocks(); mocks.path = '/'; });
afterEach(cleanup);
describe('navigation touches', () => {
  it('reselects the current tab without navigation or duplicate feedback', () => {
    const view = render(<BottomNav />);
    const listen = view.getByRole('tab', { name: 'Listen' });
    fireEvent.pointerDown(listen, { button: 0 });
    fireEvent.click(listen, { detail: 1 });
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
    expect(mocks.scroll).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it('switches sections instead of scrolling the old page', () => {
    const view = render(<BottomNav />);
    fireEvent.click(view.getByRole('tab', { name: 'Search' }), { detail: 1 });
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/search');
    expect(mocks.scroll).not.toHaveBeenCalled();
  });
  it('returns from a section child to its root', () => {
    mocks.path = '/library/playlist';
    const view = render(<BottomNav />);
    fireEvent.click(view.getByRole('tab', { name: 'Library' }), { detail: 1 });
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/library');
    expect(mocks.scroll).not.toHaveBeenCalled();
  });
  it('ticks on keyboard activation and moves focus with arrow keys', () => {
    const view = render(<BottomNav />);
    const listen = view.getByRole('tab', { name: 'Listen' });
    fireEvent.click(listen, { detail: 0 });
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
    fireEvent.keyDown(listen, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(view.getByRole('tab', { name: 'Search' }));
  });
  it('activates tabs with Space once and ignores key repeat', () => {
    const view = render(<BottomNav />);
    const search = view.getByRole('tab', { name: 'Search' });
    fireEvent.keyDown(search, { key: ' ' });
    fireEvent.keyDown(search, { key: ' ', repeat: true });
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/search');
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
  });
  it('does not intercept modified clicks on the current section', () => {
    const view = render(<BottomNav />);
    fireEvent.click(view.getByRole('tab', { name: 'Listen' }), { ctrlKey: true, detail: 1 });
    expect(mocks.scroll).not.toHaveBeenCalled();
  });
  it('gives keyboard feedback for enabled inner tabs, never disabled tabs', () => {
    const view = render(<Tabs defaultValue="liked"><TabsList><TabsTrigger value="liked">Liked</TabsTrigger><TabsTrigger value="saved" disabled>Saved</TabsTrigger></TabsList></Tabs>);
    fireEvent.keyDown(view.getByRole('tab', { name: 'Liked' }), { key: 'Enter' });
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
    fireEvent.keyDown(view.getByRole('tab', { name: 'Saved' }), { key: 'Enter' });
    expect(mocks.haptic).toHaveBeenCalledTimes(1);
  });
  it('ticks only once when an enabled menu action is selected', () => {
    const select = vi.fn();
    const view = render(<DropdownMenu open><DropdownMenuTrigger>Options</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={select}>Add to Queue</DropdownMenuItem><DropdownMenuItem disabled>Unavailable</DropdownMenuItem></DropdownMenuContent></DropdownMenu>);
    fireEvent.click(view.getByRole('menuitem', { name: 'Add to Queue' }));
    expect(select).toHaveBeenCalledTimes(1);
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('selection');
  });
});
