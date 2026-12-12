import { memo } from 'react';
import { Play } from 'lucide-react';
import { Song, usePlayer } from '@/contexts/PlayerContext';
import { triggerHaptic } from '@/hooks/useHaptics';
import { songFingerprint } from '@/lib/railQuality';
import OptimizedImage from './OptimizedImage';

/** Horizontal rail of square song cards. Hides itself when it has too few songs. */
const SongCardRail = ({ title, eyebrow, songs, size = 'md', hidePlayAll = false }: { title: string; eyebrow?: string; songs: Song[]; size?: 'md' | 'lg'; hidePlayAll?: boolean }) => {
  const { playSong } = usePlayer();
  if (songs.length < 4) return null;
  const w = size === 'lg' ? 'w-[200px]' : 'w-[148px]';
  return (
    <section className="mt-10 relative z-10">
      <div className="px-6 flex items-end justify-between">
        <div className="min-w-0">
          {eyebrow && <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.24em] text-primary"><span className="w-1.5 h-1.5 rounded-full bg-primary shadow-[0_0_8px_var(--primary)]" />{eyebrow}</p>}
          <h2 className="text-[22px] font-bold tracking-[-0.02em] leading-tight mt-1 truncate">{title}</h2>
        </div>
        {!hidePlayAll && <button
          onClick={() => { triggerHaptic('selection'); playSong(songs[0], null, songs); }}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 text-primary px-3.5 py-1.5 text-[12px] font-semibold active:scale-95 transition-transform"
        >
          <Play className="w-3 h-3" fill="currentColor" />Play all
        </button>}
      </div>
      <div className="mt-4 overflow-x-auto hide-scrollbar snap-x snap-mandatory scroll-px-6" style={{ WebkitOverflowScrolling: 'touch' }}>
        <div className="flex gap-3.5 px-6">
          {songs.slice(0, 12).map((song, i) => (
            <button
              key={songFingerprint(song)}
              onClick={() => { triggerHaptic('selection'); playSong(song, null, [...songs.slice(i), ...songs.slice(0, i)]); }}
              className={`${w} shrink-0 snap-start text-left active:scale-[0.95] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]`}
            >
              <div className="relative aspect-square rounded-[22px] overflow-hidden bg-muted ring-1 ring-inset ring-foreground/10 shadow-[0_12px_30px_-14px_rgba(0,0,0,0.9)]">
                <OptimizedImage src={song.cover_url} alt={song.title} className="w-full h-full" />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-background/70 to-transparent" />
                <span className="absolute right-2 bottom-2 w-8 h-8 rounded-full bg-primary text-primary-foreground grid place-items-center shadow-[0_6px_18px_-4px_var(--primary)]">
                  <Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" />
                </span>
              </div>
              <p className="mt-2.5 text-[14px] font-semibold tracking-[-0.01em] truncate">{song.title}</p>
              <p className="text-[12px] text-muted-foreground truncate">{song.artist}</p>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
export default memo(SongCardRail);
