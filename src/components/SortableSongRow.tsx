import type { ReactNode } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { triggerHaptic } from '@/hooks/useHaptics';

export function SortableSongRow<T>({ value, label, enabled = true, onMove, children, className = '' }: {
  value: T; label: string; enabled?: boolean; onMove: (direction: number) => void; children: ReactNode; className?: string;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={value} dragListener={false} dragControls={controls}
      className={`relative flex items-center gap-2 bg-background ${className}`}>
      {enabled && <Button variant="ghost" size="icon" className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
        aria-label={`Reorder ${label}`} title={`Reorder ${label}`}
        onPointerDown={e => { e.stopPropagation(); triggerHaptic('selection'); controls.start(e); }}
        onKeyDown={e => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault(); onMove(e.key === 'ArrowUp' ? -1 : 1);
          }
        }}><GripVertical /></Button>}
      {children}
    </Reorder.Item>
  );
}