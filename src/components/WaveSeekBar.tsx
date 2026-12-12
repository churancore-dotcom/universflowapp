import { memo, useCallback, useRef, useState } from 'react';
import { triggerHaptic } from '@/hooks/useHaptics';

interface Props {
  seed: string;
  progress: number;
  duration: number;
  onSeek: (time: number) => void;
  onScrub?: (time: number | null) => void;
  playing?: boolean;
}

export const WaveSeekBar = memo(function WaveSeekBar({ seed: _seed, progress, duration, onSeek, onScrub, playing = true }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const safeDur = duration > 0 ? duration : 0;
  const shown = scrub ?? progress;
  const ratio = safeDur > 0 ? Math.min(1, Math.max(0, shown / safeDur)) : 0;
  const lastHapticBucket = useRef<number | null>(null);
  const lastHapticAt = useRef(Number.NEGATIVE_INFINITY);

  const timeAt = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el || safeDur <= 0) return 0;
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * safeDur;
  }, [safeDur]);

  const scrubRef = useRef<number | null>(null);
  const update = (t: number | null) => { scrubRef.current = t; setScrub(t); onScrub?.(t); };
  const tickAt = (time: number) => {
    if (safeDur <= 0) return;
    // Forty small detents across the song, rate-limited so fast drags do not
    // queue overlapping native vibrations.
    const bucket = Math.round((time / safeDur) * 40);
    const now = performance.now();
    if (bucket === lastHapticBucket.current || now - lastHapticAt.current < 35) return;
    lastHapticBucket.current = bucket;
    lastHapticAt.current = now;
    triggerHaptic('selection');
  };
  // Commit the last dragged position even when Android cancels the touch
  // (pointercancel / lost capture) instead of silently dropping the seek.
  const commit = (t?: number) => {
    const target = t ?? scrubRef.current;
    if (target === null || target === undefined) return;
    update(null);
    lastHapticBucket.current = null;
    onSeek(target);
  };

  return (
    <div
      ref={ref}
      role="slider"
      aria-label="Song position"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDur)}
      aria-valuenow={Math.round(shown)}
      tabIndex={0}
      data-no-drag
      className="relative h-12 w-full cursor-pointer touch-none select-none "
      onPointerDown={(e) => {
        if (safeDur <= 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const time = timeAt(e.clientX);
        tickAt(time);
        update(time);
      }}
      onPointerMove={(e) => {
        if (scrubRef.current === null) return;
        const time = timeAt(e.clientX);
        tickAt(time);
        update(time);
      }}
      onPointerUp={(e) => {
        if (scrubRef.current === null) return;
        commit(timeAt(e.clientX));
      }}
      onPointerCancel={() => commit()}
      onLostPointerCapture={() => commit()}
      onKeyDown={(e) => {
        if (safeDur <= 0) return;
        if (e.key === 'ArrowRight') {
          triggerHaptic('selection');
          onSeek(Math.min(safeDur, progress + 5));
        }
        if (e.key === 'ArrowLeft') {
          triggerHaptic('selection');
          onSeek(Math.max(0, progress - 5));
        }
      }}
    >
      {/* Played part: a moving water-style wave. Remaining part: flat line. */}
      <div
        className="pointer-events-none absolute left-0 top-1/2 h-4 -translate-y-1/2 overflow-hidden"
        style={{ width: `${ratio * 100}%` }}
      >
        <svg
          className="absolute left-0 top-0 h-4 text-primary"
          style={{
            width: 'calc(100vw + 24px)',
            animation: playing && scrub === null ? 'wave-seek-flow 1.1s linear infinite' : 'none',
          }}
          preserveAspectRatio="none"
          aria-hidden
        >
          <defs>
            <pattern id="wave-seek-pattern" width="24" height="16" patternUnits="userSpaceOnUse">
              <path d="M0 8 Q6 2.5 12 8 T24 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </pattern>
          </defs>
          <rect width="100%" height="16" fill="url(#wave-seek-pattern)" />
        </svg>
      </div>
      <div
        className="pointer-events-none absolute right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-foreground/20"
        style={{ width: `${(1 - ratio) * 100}%` }}
      />
      <span
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-foreground shadow transition-[height,width] ${scrub !== null ? 'h-7 w-[6px]' : 'h-5 w-1'}`}
        style={{ left: `calc(${ratio * 100}% - 2px)` }}
      />
      <style>{`@keyframes wave-seek-flow { from { transform: translateX(-24px); } to { transform: translateX(0); } }`}</style>
    </div>
  );
});
