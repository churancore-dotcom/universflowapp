import { memo, useState } from 'react';
import { motion, Reorder, useDragControls, useReducedMotion } from 'framer-motion';
import { X, Play, Pause, Trash2, Shuffle, Loader2, ListEnd } from 'lucide-react';
import { usePlayer, type Song } from '@/contexts/PlayerContext';
import SongArtwork from './SongArtwork';
import { SortableSongRow } from './SortableSongRow';
import { Button } from './ui/button';
import { iosSpring } from '@/lib/animations';
import { getQueueFingerprint } from '@/lib/playerQueue';
import { moveListItem, replaceUpcoming, shuffleUpcoming, splitPlaybackQueue } from '@/lib/queueManagement';
import { toast } from 'sonner';
import { sheetShouldClose } from '@/lib/liquidMotion';

interface QueueDrawerProps { isOpen: boolean; onClose: () => void; }

const QueueDrawer = memo(({ isOpen, onClose }: QueueDrawerProps) => {
  const { queue, setQueue, currentSong, isPlaying, playSong, togglePlay, fillSmartQueue, playNext } = usePlayer();
  const [isMixing, setIsMixing] = useState(false);
  const dragControls = useDragControls();
  const reduceMotion = useReducedMotion();
  const { upcoming } = splitPlaybackQueue(queue, currentSong);
  const updateUpcoming = (songs: Song[]) => setQueue(replaceUpcoming(queue, currentSong, songs));
  const smartMix = async () => {
    if (isMixing) return;
    setIsMixing(true);
    try {
      const count = await fillSmartQueue();
      if (count) toast.success(`Added ${count} songs to Up Next`);
      else toast.info('No more matching songs right now');
    } catch { toast.error('Could not add a mix'); }
    finally { setIsMixing(false); }
  };
  if (!isOpen) return null;
  return <motion.div className="fixed inset-0 z-[80] flex items-end justify-center bg-background/80"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onClose}>
    <motion.section role="dialog" aria-modal="true" aria-label="Up Next queue"
      className="w-full max-w-md h-[75dvh] rounded-t-3xl bg-background border-t border-border flex flex-col overflow-hidden"
      initial={{ y: '100%' }} animate={{ y: 0 }} onClick={e => e.stopPropagation()}
      transition={reduceMotion ? iosSpring : { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 }}
      drag="y" dragControls={dragControls} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.06, bottom: 0.7 }} dragSnapToOrigin
      onDragEnd={(event, info) => {
        const height = event.target instanceof HTMLElement ? event.target.closest('section')?.clientHeight ?? 600 : 600;
        if (sheetShouldClose(info.offset.y, info.velocity.y, height)) onClose();
      }}>
      <div className="flex justify-center pt-2 pb-1 shrink-0 cursor-grab touch-none" data-testid="queue-grab"
        onPointerDown={event => { dragControls.start(event); }}>
        <span className="h-1 w-10 rounded-full bg-foreground/25" />
      </div>
      <header className="flex items-center justify-between px-4 py-3 shrink-0">
        <h2 className="text-xl font-bold">Up Next <span className="text-sm text-muted-foreground font-normal">{upcoming.length}</span></h2>
        <div className="flex gap-1">
          <Button variant="ghost" size="icon" title="Add smart mix" aria-label="Add smart mix" disabled={isMixing || !currentSong} onClick={smartMix}>
            {isMixing ? <Loader2 className="animate-spin" /> : <ListEnd />}
          </Button>
          <Button variant="ghost" size="icon" title="Shuffle upcoming songs" aria-label="Shuffle upcoming songs" disabled={upcoming.length < 2}
            onClick={() => updateUpcoming(shuffleUpcoming(upcoming))}><Shuffle /></Button>
          <Button variant="ghost" size="icon" title="Clear upcoming songs" aria-label="Clear upcoming songs" disabled={!upcoming.length}
            onClick={() => updateUpcoming([])}><Trash2 /></Button>
          <Button variant="ghost" size="icon" aria-label="Close queue" onClick={onClose}><X /></Button>
        </div>
      </header>
      {currentSong && <div className="px-4 py-3 border-y border-border shrink-0">
        <p className="text-xs font-semibold text-primary mb-2">Now Playing</p>
        <div className="flex items-center gap-3">
          <SongArtwork song={currentSong} size={120} className="size-12 rounded-md object-cover shrink-0" />
          <div className="min-w-0 flex-1"><p className="truncate font-medium">{currentSong.title}</p><p className="truncate text-xs text-muted-foreground">{currentSong.artist}</p></div>
          <Button variant="ghost" size="icon" aria-label={isPlaying ? 'Pause current song' : 'Resume current song'} onClick={togglePlay}>{isPlaying ? <Pause /> : <Play />}</Button>
        </div>
      </div>}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-10" >
        {!upcoming.length ? <div className="py-12 text-center text-muted-foreground">No upcoming songs</div> :
          <Reorder.Group axis="y" values={upcoming} onReorder={updateUpcoming} className="divide-y divide-border" layoutScroll>
            {upcoming.map((song, index) => <SortableSongRow key={getQueueFingerprint(song)} value={song} label={song.title}
              onMove={direction => updateUpcoming(moveListItem(upcoming, index, index + direction))} className="py-2">
              <Button variant="ghost" className="flex-1 min-w-0 h-auto justify-start px-0" onClick={() => playSong(song, null, queue)} aria-label={`Play ${song.title}`}>
                <SongArtwork song={song} size={120} className="size-11 rounded-md object-cover shrink-0" />
                <span className="min-w-0 text-left"><span className="block truncate text-sm">{song.title}</span><span className="block truncate text-xs text-muted-foreground">{song.artist}</span></span>
              </Button>
              <Button variant="ghost" size="icon" title="Play Next" aria-label={`Play ${song.title} next`} onClick={() => playNext(song)}><ListEnd /></Button>
              <Button variant="ghost" size="icon" title="Remove from queue" aria-label={`Remove ${song.title} from queue`}
                onClick={() => updateUpcoming(upcoming.filter(s => getQueueFingerprint(s) !== getQueueFingerprint(song)))}><X /></Button>
            </SortableSongRow>)}
          </Reorder.Group>}
      </div>
    </motion.section>
  </motion.div>;
});
QueueDrawer.displayName = 'QueueDrawer';
export default QueueDrawer;
