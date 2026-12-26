import React, { memo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Heart } from 'lucide-react';
import { useLike } from '@/hooks/useLike';
import { iosBounce } from '@/lib/animations';
import type { Song } from '@/contexts/PlayerContext';

interface LikeButtonProps {
  songId: string;
  song?: Song | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeClasses = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
};

const iconSizes = {
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
};

/** Six drops that splash out of the heart when a song is liked. */
const SPLASH = [0, 1, 2, 3, 4, 5].map((i) => {
  const angle = (-90 + i * 60 + (i % 2 ? 14 : -10)) * (Math.PI / 180);
  const reach = i % 2 ? 19 : 25;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, size: i % 2 ? 4 : 6, delay: i * 0.012 };
});

const LikeButton = memo(({ songId, song, size = 'md', className = '' }: LikeButtonProps) => {
  const { isLiked, isLoading, toggleLike } = useLike(songId, song);
  const [splash, setSplash] = useState({ songId: '', event: 0 });
  const [dip, setDip] = useState({ songId: '', event: 0 });
  const dipEvent = dip.songId === songId ? dip.event : 0;
  const splashEvent = splash.songId === songId ? splash.event : 0;
  const reduceMotion = useReducedMotion();

  return (
    <motion.button
      type="button"
      aria-label={isLiked ? 'Unlike song' : 'Like song'}
      aria-pressed={isLiked}
      className={`rounded-full flex items-center justify-center relative transition-colors ${sizeClasses[size]} ${className}`}
      onPointerDown={(e) => {
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (!isLiked) setSplash((previous) => ({ songId, event: previous.event + 1 }));
        else setDip((previous) => ({ songId, event: previous.event + 1 }));
        toggleLike();
      }}
      whileTap={reduceMotion ? undefined : { scale: 0.9 }}
      transition={iosBounce}
      disabled={isLoading}
    >
      {splashEvent > 0 && isLiked && !reduceMotion && (
        <motion.span
          key={`ring-${splashEvent}`}
          aria-hidden
          data-testid="like-ring"
          className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -ml-3 -mt-3 rounded-full border-2 border-primary"
          initial={{ scale: 0.4, opacity: 0.7 }}
          animate={{ scale: 2, opacity: 0 }}
          transition={{ duration: 0.45, ease: [0.2, 0.8, 0.3, 1] }}
        />
      )}
      {splashEvent > 0 && isLiked && !reduceMotion && SPLASH.map((drop, i) => (
        <motion.span
          key={`${splashEvent}-${i}`}
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 rounded-full bg-primary"
          style={{ width: drop.size, height: drop.size, marginLeft: -drop.size / 2, marginTop: -drop.size / 2 }}
          initial={{ x: 0, y: 0, scale: 1.4, opacity: 0.95 }}
          animate={{ x: drop.x, y: [drop.y * 0.7, drop.y, drop.y + 5], scale: [1.4, 1, 0], opacity: [0.95, 0.9, 0] }}
          transition={{ duration: 0.55, delay: drop.delay, ease: [0.2, 0.8, 0.3, 1] }}
        />
      ))}
      <motion.span
        key={isLiked ? `on-${splashEvent}` : `off-${dipEvent}`}
        className="flex"
        initial={reduceMotion ? false : splashEvent > 0 && isLiked ? { scale: 0.5 } : dipEvent > 0 && !isLiked ? { scale: 0.78 } : false}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 520, damping: 13 }}
      >
      <Heart
        className={`${iconSizes[size]} transition-colors ${
          isLiked 
            ? 'text-primary fill-primary' 
            : 'text-muted-foreground hover:text-primary'
        }`}
        fill={isLiked ? 'currentColor' : 'none'}
      />
      </motion.span>
    </motion.button>
  );
});

LikeButton.displayName = 'LikeButton';

export default LikeButton;
