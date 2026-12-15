import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { cn } from '@/lib/utils';

/** Leading edge snaps ahead, trailing edge is dragged behind: the pill stretches like a drop. */
const LEAD = { type: 'spring', stiffness: 620, damping: 30, mass: 0.7 } as const;
const TRAIL = { type: 'spring', stiffness: 210, damping: 21, mass: 0.9 } as const;
const SETTLE_MS = 700;

/**
 * Liquid tab highlight. Put it as the first child of a positioned
 * `role="tablist"`; it follows whichever `role="tab"` is selected, stretching
 * toward the new tab and springing back into shape. Until it has measured a
 * tab, the list keeps its plain static highlight (see `[data-liquid-tabs]`
 * in styles.css), so nothing flashes on first paint.
 */
export function LiquidTabIndicator({ listRef, className, style }: {
  listRef: RefObject<HTMLElement | null>;
  className?: string;
  style?: CSSProperties;
}) {
  const x0 = useMotionValue(0);
  const x1 = useMotionValue(0);
  const y = useMotionValue(0);
  const height = useMotionValue(0);
  const rest = useRef(1);
  const [ready, setReady] = useState(false);
  const width = useTransform([x0, x1], ([a, b]: number[]) => Math.max(0, (b ?? 0) - (a ?? 0)));
  // Thins slightly while stretched, like a drop being pulled.
  const scaleY = useTransform(width, (w) => 1 - Math.min(0.2, Math.max(0, w / rest.current - 1) * 0.25));

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last: HTMLElement | null = null;
    let running: AnimationPlaybackControls[] = [];
    let movingRight = true;
    let settleAt = 0;

    const measure = () => {
      const el = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!el || el.offsetWidth === 0) {
        last = null;
        list.removeAttribute('data-liquid-tabs');
        setReady(false);
        return;
      }
      const left = el.offsetLeft;
      const right = left + el.offsetWidth;
      rest.current = el.offsetWidth;
      height.set(el.offsetHeight);
      const changed = last !== null && last !== el;
      const sameRow = Math.abs(y.get() - el.offsetTop) < 1;
      y.set(el.offsetTop);
      running.forEach((a) => a.stop());
      running = [];
      if (changed && sameRow && !reduce) {
        movingRight = right > x1.get();
        settleAt = performance.now() + SETTLE_MS;
      }
      if (!reduce && sameRow && last !== null && performance.now() < settleAt) {
        // Also covers tabs that resize while the drop is still travelling.
        running = [animate(x0, left, movingRight ? TRAIL : LEAD), animate(x1, right, movingRight ? LEAD : TRAIL)];
      } else {
        x0.set(left);
        x1.set(right);
      }
      last = el;
      list.setAttribute('data-liquid-tabs', '');
      setReady(true);
    };

    measure();
    const mutations = new MutationObserver(measure);
    mutations.observe(list, { attributes: true, attributeFilter: ['aria-selected'], subtree: true, childList: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (resize) {
      resize.observe(list);
      list.querySelectorAll('[role="tab"]').forEach((tab) => resize.observe(tab));
    }
    return () => {
      mutations.disconnect();
      resize?.disconnect();
      running.forEach((a) => a.stop());
      list.removeAttribute('data-liquid-tabs');
    };
  }, [listRef, x0, x1, y, height]);

  return (
    <motion.div
      aria-hidden
      data-liquid-indicator
      className={cn('pointer-events-none absolute left-0 top-0', className)}
      style={{ ...style, x: x0, y, width, height, scaleY, opacity: ready ? 1 : 0 }}
    />
  );
}
