import { memo, useCallback, useMemo, useRef, useState } from 'react';

interface Props {
  seed: string;
  progress: number;
  duration: number;
  onSeek: (time: number) => void;
  onScrub?: (time: number | null) => void;
}

const BAR_COUNT = 56;

/** Stable decorative wave shape per song (not a measured waveform). */
function buildBars(seed: string): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out: number[] = [];
  for (let i = 0; i < BAR_COUNT; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const rnd = ((h >>> 0) % 1000) / 1000;
    const shape = 0.55 + 0.45 * Math.sin((i / BAR_COUNT) * Math.PI);
    out.push(Math.max(0.18, Math.min(1, shape * (0.45 + rnd * 0.6))));
  }
  return out;
}

export const WaveSeekBar = memo(function WaveSeekBar({ seed, progress, duration, onSeek, onScrub }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const bars = useMemo(() => buildBars(seed), [seed]);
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
      className="relative h-12 w-full cursor-pointer touch-none select-none flex items-center gap-[2px]"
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
      {bars.map((h, i) => {
        const played = (i + 0.5) / BAR_COUNT <= ratio;
        return (
          <span
            key={i}
            className={`flex-1 rounded-full transition-colors duration-150 ${played ? 'bg-primary' : 'bg-foreground/20'}`}
            style={{ height: `${Math.round(h * (scrub !== null ? 100 : 80))}%` }}
          />
        );
      })}
      <span
        className="pointer-events-none absolute top-1/2 h-9 w-[3px] -translate-y-1/2 rounded-full bg-foreground shadow"
        style={{ left: `calc(${ratio * 100}% - 1.5px)` }}
      />
    </div>
  );
});
