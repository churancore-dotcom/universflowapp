import { memo, useCallback, useRef, useState } from 'react';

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

  const timeAt = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el || safeDur <= 0) return 0;
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * safeDur;
  }, [safeDur]);

  const update = (t: number | null) => { setScrub(t); onScrub?.(t); };

  const flow = (speed: string) =>
    playing && scrub === null ? `wave-seek-flow ${speed} linear infinite` : 'none';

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
        update(timeAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (scrub === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        update(timeAt(e.clientX));
      }}
      onPointerUp={(e) => {
        if (scrub === null) return;
        const t = timeAt(e.clientX);
        onSeek(t);
        update(null);
      }}
      onPointerCancel={() => update(null)}
      onKeyDown={(e) => {
        if (safeDur <= 0) return;
        if (e.key === 'ArrowRight') onSeek(Math.min(safeDur, progress + 5));
        if (e.key === 'ArrowLeft') onSeek(Math.max(0, progress - 5));
      }}
    >
      {/* Remaining part: a dimmer water wave drifting behind the played wave. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <svg
          className="absolute left-0 top-1/2 h-4 w-full -translate-y-1/2 text-foreground/25"
          style={{ animation: flow('1.9s') }}
          preserveAspectRatio="none"
          aria-hidden
        >
          <defs>
            <pattern id="wave-seek-remaining-pattern" width="24" height="16" patternUnits="userSpaceOnUse">
              <path d="M0 8 Q6 2.5 12 8 T24 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </pattern>
          </defs>
          <rect width="100%" height="16" fill="url(#wave-seek-remaining-pattern)" />
        </svg>
      </div>
      {/* Played part: the same wave in rose, clipped to where the song has reached. */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${(1 - ratio) * 100}% 0 0)` }}
      >
        <svg
          className="absolute left-0 top-1/2 h-4 w-full -translate-y-1/2 text-primary"
          style={{ animation: flow('1.1s') }}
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
      <span
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-foreground shadow transition-[height,width] ${scrub !== null ? 'h-7 w-[6px]' : 'h-5 w-1'}`}
        style={{ left: `calc(${ratio * 100}% - 2px)` }}
      />
      <style>{`@keyframes wave-seek-flow { from { transform: translate(-24px, -50%); } to { transform: translate(0, -50%); } }`}</style>
    </div>
  );
});
