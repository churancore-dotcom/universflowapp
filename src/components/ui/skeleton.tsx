import { cn } from "@/lib/utils";

/**
 * Unified premium shimmer skeleton. Used app-wide.
 *
 * Replaces the old `animate-pulse bg-muted` block. A single light sweep
 * across a low-contrast tile reads as "loading" without strobing.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "uf-skeleton relative overflow-hidden rounded-2xl",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
