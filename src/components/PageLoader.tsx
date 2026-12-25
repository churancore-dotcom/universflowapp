import { useSplashActive } from './splash-context';
import { Skeleton } from './ui/skeleton';
import { LibrarySkeleton } from './PageSkeletons';

/** Shared by router pending state, lazy pages and account/access gates. */
export default function PageLoader() {
  // Never stack another loading screen beneath the opening splash.
  if (useSplashActive()) return null;
  return (
    <div className="uf-page-loading" role="status" aria-label="Loading page" aria-live="polite">
      <div className="w-full max-w-lg space-y-6" aria-hidden="true">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-3">
            <Skeleton className="h-2.5 w-20 rounded-full" />
            <Skeleton className="h-6 w-44 rounded-full" />
          </div>
          <Skeleton className="h-10 w-10 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="aspect-square rounded-3xl" />
          <Skeleton className="aspect-square rounded-3xl" />
        </div>
        <LibrarySkeleton />
      </div>
    </div>
  );
}
