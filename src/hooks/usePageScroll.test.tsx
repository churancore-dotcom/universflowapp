// @vitest-environment jsdom
import { useRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('react', async () => {
  const { createRequire } = await import('node:module');
  const react = createRequire(import.meta.url)('react');
  return { ...react, default: react };
});
const location = vi.hoisted(() => ({ key: 'first' }));
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location.key }));
import { usePageScroll } from './usePageScroll';
function Page() {
  const ref = useRef<HTMLDivElement>(null);
  usePageScroll(ref);
  return <div ref={ref}><main id="main-scrollable-area" data-testid="content">Content</main></div>;
}
afterEach(cleanup);
describe('listener page scroll', () => {
  it('restores Back to the same history entry, but not a fresh tab visit', () => {
    location.key='original';
    let view=render(<Page />);
    const content=view.getByTestId('content');
    content.scrollTop=350;
    fireEvent.scroll(content);
    view.unmount();
    location.key='new-visit';
    view=render(<Page />);
    expect(view.getByTestId('content').scrollTop).toBe(0);
    view.unmount();
    location.key='original';
    view=render(<Page />);
    expect(view.getByTestId('content').scrollTop).toBe(350);
  });
  it('keeps a user-selected new position rather than forcing pending restoration', () => {
    location.key='gesture';
    let view=render(<Page />);
    view.getByTestId('content').scrollTop=500;
    fireEvent.scroll(view.getByTestId('content'));
    view.unmount();
    view=render(<Page />);
    const content=view.getByTestId('content');
    fireEvent.pointerDown(content);
    content.scrollTop=20;
    fireEvent.scroll(content);
    view.unmount();
    view=render(<Page />);
    expect(view.getByTestId('content').scrollTop).toBe(20);
  });
});
