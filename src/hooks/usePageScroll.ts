import { useLayoutEffect, type RefObject } from 'react';
import { useLocation } from '@tanstack/react-router';

// Bounded session-only UI state: a new history entry starts at the top;
// Back restores its own entry even when the listener screen mounts lazily.
const positions = new Map<string, number>();
export function usePageScroll(root: RefObject<HTMLDivElement | null>) {
  const key = useLocation({ select: location => location.state.__TSR_key });
  useLayoutEffect(() => {
    const content = root.current?.querySelector<HTMLElement>('#main-scrollable-area');
    if (!content || !key) return;
    const desired = positions.get(key) ?? 0;
    let pending = desired > 0;
    const restore = () => {
      if (!pending) return;
      content.scrollTop = desired;
      if (content.scrollHeight - content.clientHeight >= desired) {
        pending = false;
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(restore);
    if (pending) {
      observer.observe(content, { childList: true, subtree: true });
      restore();
    }
    const save = () => {
      if (pending) return;
      positions.delete(key);
      positions.set(key, content.scrollTop);
      if (positions.size > 40) {
        const oldest = positions.keys().next().value;
        if (oldest) positions.delete(oldest);
      }
    };
    // A user's new gesture always wins over a deferred restoration.
    const cancelRestore = () => { pending = false; observer.disconnect(); };
    content.addEventListener('scroll', save, { passive: true });
    content.addEventListener('pointerdown', cancelRestore, { passive: true });
    content.addEventListener('wheel', cancelRestore, { passive: true });
    return () => {
      save();
      observer.disconnect();
      content.removeEventListener('scroll', save);
      content.removeEventListener('pointerdown', cancelRestore);
      content.removeEventListener('wheel', cancelRestore);
    };
  }, [key, root]);
}
