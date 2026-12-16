import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { cn } from '@/lib/utils';

/** Leading edge shoots ahead and overshoots; the trailing edge is dragged behind, so the pill stretches like a drop. */
const LEAD = { type: 'spring', stiffness: 520, damping: 24, mass: 0.7 } as const;
const TRAIL = { type: 'spring', stiffness: 150, damping: 17, mass: 0.9 } as const;
/** Two drops pinch off the back of the pill and catch up one after the other. */
const DROP_A = { type: 'spring', stiffness: 105, damping: 16, mass: 1 } as const;
const DROP_B = { type: 'spring', stiffness: 68, damping: 14, mass: 1 } as const;
const SETTLE_MS = 950;

/**
 * Liquid tab highlight. Put it as the first child of a positioned
 * `role="tablist"`; it follows whichever `role="tab"` is selected, stretching
 * toward the new tab and springing back into shape. Until it has measured a
 * tab, the list keeps its plain static highlight (see `[data-liquid-tabs]`
 * in styles.css), so nothing flashes on first paint.
 */
export function LiquidTabIndicator({ listRef, className, style, initialSelectedLabel }: {
  listRef: RefObject<HTMLElement | null>;
  className?: string;
  style?: CSSProperties;
  /** Previous page's selected tab, used when a page-owned nav mounts again. */
  initialSelectedLabel?: string;
}) {
  const x0 = useMotionValue(0);
  const x1 = useMotionValue(0);
  const y = useMotionValue(0);
  const height = useMotionValue(0);
  const rest = useRef(1);
  const dropA = useMotionValue(0);
  const dropB = useMotionValue(0);
  const [ready, setReady] = useState(false);
  const [flowing, setFlowing] = useState(false);
  const width = useTransform([x0, x1], ([a, b]: number[]) => Math.max(0, (b ?? 0) - (a ?? 0)));
  // Thins slightly while stretched, like a drop being pulled.
  const sizeA = useTransform(height, (h) => h * 0.66);
  const sizeB = useTransform(height, (h) => h * 0.44);
  const topA = useTransform([y, height], ([t, h]: number[]) => (t ?? 0) + (h ?? 0) * 0.17);
  const topB = useTransform([y, height], ([t, h]: number[]) => (t ?? 0) + (h ?? 0) * 0.28);
  const scaleY = useTransform(width, (w) => 1 - Math.min(0.3, Math.max(0, w / rest.current - 1) * 0.3));

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    let last: HTMLElement | null = tabs.find((tab) => tab.getAttribute('aria-label') === initialSelectedLabel) ?? null;
    if (last) {
      x0.set(last.offsetLeft);
      x1.set(last.offsetLeft + last.offsetWidth);
      y.set(last.offsetTop);
    }
    let running: AnimationPlaybackControls[] = [];
    let movingRight = true;
    let settleAt = 0;
    let settleTimer = 0;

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
        // The drops start where the back of the old pill was.
        const h = el.offsetHeight;
        const back = movingRight ? x0.get() : x1.get();
        dropA.set(back - (movingRight ? 0 : h * 0.66));
        dropB.set(back - (movingRight ? 0 : h * 0.44));
        setFlowing(true);
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => setFlowing(false), SETTLE_MS);
      }
      if (!reduce && sameRow && last !== null && performance.now() < settleAt) {
        // Also covers tabs that resize while the drop is still travelling.
        const h = el.offsetHeight;
        // Drops come to rest hidden inside the back of the pill.
        const restA = movingRight ? left + h * 0.17 : right - h * 0.83;
        const restB = movingRight ? left + h * 0.28 : right - h * 0.72;
        running = [
          animate(x0, left, movingRight ? TRAIL : LEAD),
          animate(x1, right, movingRight ? LEAD : TRAIL),
          animate(dropA, restA, DROP_A),
          animate(dropB, restB, DROP_B),
        ];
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
      window.clearTimeout(settleTimer);
      running.forEach((a) => a.stop());
      list.removeAttribute('data-liquid-tabs');
    };
  }, [listRef, x0, x1, y, height, dropA, dropB, initialSelectedLabel]);

  // The goo filter is only on while the drop is travelling: at rest the pill
  // keeps its exact shape and glow, and nothing is filtered every frame.
  return (
    <div
      aria-hidden
      data-liquid-layer
      className="pointer-events-none absolute inset-0"
      style={{ filter: flowing ? 'url(#uf-goo)' : undefined, opacity: ready ? 1 : 0 }}
    >
      {flowing && (
        <>
          <motion.div className={cn('absolute left-0 top-0', className, 'rounded-full shadow-none')} style={{ ...style, boxShadow: 'none', x: dropB, y: topB, width: sizeB, height: sizeB }} />
          <motion.div className={cn('absolute left-0 top-0', className, 'rounded-full shadow-none')} style={{ ...style, boxShadow: 'none', x: dropA, y: topA, width: sizeA, height: sizeA }} />
        </>
      )}
      <motion.div
        data-liquid-indicator
        className={cn('absolute left-0 top-0', className)}
        style={{ ...style, x: x0, y, width, height, scaleY }}
      />
    </div>
  );
}
