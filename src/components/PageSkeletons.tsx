import { memo } from 'react';
import { Music2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';

/** Quiet, artwork-shaped placeholders shared by every music loading surface. */
const Artwork = ({ className = '' }: { className?: string }) => (
  <Skeleton className={`grid place-items-center ${className}`}>
    <Music2 className="h-6 w-6 text-foreground/10" aria-hidden="true" />
  </Skeleton>
);

const Row = () => (
  <div className="flex items-center gap-3 rounded-2xl border border-foreground/5 bg-background p-3" aria-hidden="true">
    <Artwork className="h-12 w-12 shrink-0 rounded-xl" />
    <div className="min-w-0 flex-1 space-y-2">
      <Skeleton className="h-3 w-3/4 rounded-full" />
      <Skeleton className="h-2 w-1/2 rounded-full" />
    </div>
    <Skeleton className="h-7 w-7 shrink-0 rounded-full" />
  </div>
);

const RailHeader = ({ title = 'w-36' }: { title?: string }) => (
  <div className="mb-3.5 flex items-center justify-between gap-3" aria-hidden="true">
    <div className="min-w-0 space-y-2">
      <Skeleton className={`h-5 max-w-full rounded-full ${title}`} />
      <Skeleton className="h-2.5 w-28 rounded-full" />
    </div>
    <Skeleton className="h-6 w-12 shrink-0 rounded-full" />
  </div>
);

const MusicCard = () => (
  <div className="min-w-0 space-y-2.5" aria-hidden="true">
    <Artwork className="aspect-square w-full rounded-[20px]" />
    <Skeleton className="h-3 w-4/5 rounded-full" />
    <Skeleton className="h-2 w-1/2 rounded-full" />
  </div>
);

const Poster = ({ compact = false }: { compact?: boolean }) => (
  <div className={`relative flex items-end gap-4 overflow-hidden rounded-3xl border border-foreground/5 bg-background p-5 ${compact ? 'h-[164px]' : 'h-[210px]'}`} aria-hidden="true">
    <Artwork className="absolute inset-0 rounded-none opacity-50" />
    <div className="relative min-w-0 flex-1 space-y-3">
      <Skeleton className="h-2 w-20 rounded-full" />
      <Skeleton className="h-5 w-4/5 rounded-full" />
      <Skeleton className="h-2.5 w-1/2 rounded-full" />
    </div>
    <Skeleton className="relative h-11 w-11 shrink-0 rounded-full" />
  </div>
);

type RailSkeletonProps = { layout?: 'poster' | 'grid' | 'mix'; title?: string };
export const RailSkeleton = memo(({ layout = 'poster', title = 'w-40' }: RailSkeletonProps) => (
  <section role="status" aria-label="Loading music" className="uf-skeleton-screen space-y-3.5">
    <RailHeader title={title} />
    {layout === 'poster' && <>
      <Poster />
      <div className="flex gap-3 overflow-hidden" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <div key={i} className="w-[132px] shrink-0"><MusicCard /></div>)}
      </div>
    </>}
    {layout === 'grid' && <div className="grid grid-cols-2 gap-3.5">{[0, 1, 2, 3].map((i) => <MusicCard key={i} />)}</div>}
    {layout === 'mix' && <><Poster compact /><div className="space-y-2">{[0, 1, 2, 3].map((i) => <Row key={i} />)}</div></>}
  </section>
));
RailSkeleton.displayName = 'RailSkeleton';

export const HomeSkeleton = memo(() => (
  <div role="status" aria-label="Loading home" className="uf-skeleton-screen space-y-7">
    <Poster />
    <div className="grid grid-cols-2 gap-3">
      {[0, 1].map((i) => <div key={i} className="rounded-3xl border border-foreground/5 bg-background p-3"><MusicCard /></div>)}
    </div>
    <div className="space-y-2"><RailHeader />{[0, 1, 2].map((i) => <Row key={i} />)}</div>
    <RailSkeleton />
    <RailSkeleton layout="grid" />
  </div>
));
HomeSkeleton.displayName = 'HomeSkeleton';

export const LibrarySkeleton = memo(() => (
  <div role="status" aria-label="Loading library" className="uf-skeleton-screen space-y-2">
    {Array.from({ length: 8 }, (_, i) => <Row key={i} />)}
  </div>
));
LibrarySkeleton.displayName = 'LibrarySkeleton';

const ArtistCards = ({ columns = 2 }: { columns?: number }) => (
  <div className={columns === 3 ? 'grid grid-cols-3 gap-3' : 'grid grid-cols-2 gap-3'} aria-hidden="true">
    {Array.from({ length: 6 }, (_, i) => (
      <div key={i} className="flex min-w-0 flex-col items-center gap-3 rounded-3xl border border-foreground/5 bg-background px-3 py-5">
        <Artwork className="aspect-square w-3/4 max-w-20 rounded-full" />
        <Skeleton className="h-3 w-3/4 rounded-full" />
        <Skeleton className="h-2 w-1/2 rounded-full" />
      </div>
    ))}
  </div>
);
export const LibraryArtistsSkeleton = memo(() => <div role="status" aria-label="Loading artists" className="uf-skeleton-screen"><ArtistCards columns={3} /></div>);
LibraryArtistsSkeleton.displayName = 'LibraryArtistsSkeleton';
export const ArtistGridSkeleton = memo(() => <div role="status" aria-label="Loading artists" className="uf-skeleton-screen"><ArtistCards /></div>);
ArtistGridSkeleton.displayName = 'ArtistGridSkeleton';

export const SearchSkeleton = memo(() => (
  <div role="status" aria-label="Loading search results" className="uf-skeleton-screen space-y-2">
    <RailHeader />
    {Array.from({ length: 8 }, (_, i) => <Row key={i} />)}
  </div>
));
SearchSkeleton.displayName = 'SearchSkeleton';
export const PlaylistGridSkeleton = memo(() => (
  <div role="status" aria-label="Loading playlists" className="uf-skeleton-screen grid grid-cols-2 gap-x-3 gap-y-5">
    {Array.from({ length: 6 }, (_, i) => <MusicCard key={i} />)}
  </div>
));
PlaylistGridSkeleton.displayName = 'PlaylistGridSkeleton';

/** Same footprint as the player's compact, horizontally scrolling song chips. */
export const SameVibeSkeleton = memo(() => (
  <div role="status" aria-label="Loading Same Vibe" className="uf-skeleton-screen flex items-center gap-2 -mx-1 overflow-hidden px-1">
    <span className="shrink-0 pr-1 text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground/80">Same Vibe</span>
    {[0, 1, 2].map((i) => (
      <div key={i} aria-hidden="true" className="flex shrink-0 items-center gap-2 rounded-full border border-foreground/5 bg-background py-1 pl-1 pr-3">
        <Artwork className="h-7 w-7 rounded-full [&_svg]:h-3 [&_svg]:w-3" />
        <Skeleton className={`h-2.5 rounded-full ${i === 1 ? 'w-16' : 'w-20'}`} />
      </div>
    ))}
  </div>
));
SameVibeSkeleton.displayName = 'SameVibeSkeleton';
