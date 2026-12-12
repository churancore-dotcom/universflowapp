import { ListEnd, ListPlus, MoreHorizontal } from 'lucide-react';
import { usePlayer, type Song } from '@/contexts/PlayerContext';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { getQueueFingerprint } from '@/lib/playerQueue';
import { triggerHaptic } from '@/hooks/useHaptics';

export function SongQueueMenu({ song }: { song: Song }) {
  const { playNext, addToQueue, currentSong } = usePlayer();
  const isCurrent = Boolean(currentSong && getQueueFingerprint(currentSong) === getQueueFingerprint(song));
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="shrink-0"
      aria-label={`Queue options for ${song.title}`} title="Queue options"
      onPointerDown={e => { e.stopPropagation(); triggerHaptic('selection'); }}
      onClick={e => e.stopPropagation()}><MoreHorizontal /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="z-[90]" onClick={e => e.stopPropagation()}>
      <DropdownMenuItem disabled={isCurrent} onSelect={() => { triggerHaptic('selection'); playNext(song); toast.success('Set to play next'); }}><ListEnd className="mr-2 size-4" />Play Next</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => { triggerHaptic('selection'); addToQueue(song); }}><ListPlus className="mr-2 size-4" />Add to Queue</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
