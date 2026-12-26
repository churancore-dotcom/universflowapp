import { useRef, useState, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type PanInfo } from 'framer-motion';
import { ListEnd, ListPlus } from 'lucide-react';
import { toast } from 'sonner';
import { usePlayer, type Song } from '@/contexts/PlayerContext';
import { swipeChoice } from '@/lib/liquidMotion';

const THRESHOLD = 72;
const SNAP = { type: 'spring', stiffness: 520, damping: 30, mass: 0.6 } as const;

/**
 * Song row that slides sideways: right sets the song to play next, left adds
 * it to the end of the queue. Vertical scrolling stays with the list.
 */
export function SwipeSongRow({ song, children, className = '' }: { song: Song; children: ReactNode; className?: string }) {
  const { playNext, addToQueue } = usePlayer();
  const reduceMotion = useReducedMotion();
  const x = useMotionValue(0);
  const dragged = useRef(false);
  const [armed, setArmed] = useState<'right' | 'left' | null>(null);
  const rightOpacity = useTransform(x, [8, THRESHOLD], [0, 1]);
  const leftOpacity = useTransform(x, [-THRESHOLD, -8], [1, 0]);
  const rightScale = useTransform(x, [0, THRESHOLD, THRESHOLD * 1.6], [0.6, 1, 1.12]);
  const leftScale = useTransform(x, [-THRESHOLD * 1.6, -THRESHOLD, 0], [1.12, 1, 0.6]);

  const end = (_: unknown, info: PanInfo) => {
    const choice = swipeChoice(info.offset.x, info.velocity.x, THRESHOLD);
    setArmed(null);
    void animate(x, 0, reduceMotion ? { duration: 0 } : SNAP);
    if (choice === 'right') { playNext(song); toast.success('Set to play next'); }
    else if (choice === 'left') addToQueue(song);
    window.setTimeout(() => { dragged.current = false; }, 0);
  };

  return (
    <div className={`relative overflow-hidden rounded-[inherit] ${className}`} data-testid="swipe-song-row">
      <motion.div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex items-center gap-2 pl-4 text-primary"
        style={{ opacity: rightOpacity }}>
        <motion.span style={{ scale: rightScale }} className={`flex size-9 items-center justify-center rounded-full ${armed === 'right' ? 'bg-primary text-primary-foreground' : 'bg-primary/15'}`}>
          <ListEnd className="size-4" />
        </motion.span>
        <span className="text-xs font-semibold">Play next</span>
      </motion.div>
      <motion.div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-2 pr-4 text-foreground"
        style={{ opacity: leftOpacity }}>
        <span className="text-xs font-semibold">Add to queue</span>
        <motion.span style={{ scale: leftScale }} className={`flex size-9 items-center justify-center rounded-full ${armed === 'left' ? 'bg-foreground text-background' : 'bg-foreground/15'}`}>
          <ListPlus className="size-4" />
        </motion.span>
      </motion.div>
      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.55}
        dragMomentum={false}
        style={{ x, touchAction: 'pan-y' }}
        className="relative"
        onDragStart={() => { dragged.current = true; }}
        onDrag={(_, info) => {
          const next = Math.abs(info.offset.x) >= THRESHOLD ? (info.offset.x > 0 ? 'right' : 'left') : null;
          setArmed((previous) => (previous === next ? previous : next));
        }}
        onDragEnd={end}
        onClickCapture={(event) => { if (dragged.current) { event.stopPropagation(); event.preventDefault(); } }}
      >
        {children}
      </motion.div>
    </div>
  );
}
