import { useBigCoverEnabled } from '@/lib/bigCover';
import { useCoverGlow } from "@/hooks/useCoverGlow";
import { useState, memo, useCallback, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence, useMotionValue, animate } from 'framer-motion';
import { Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Shuffle, Repeat, Repeat1, ChevronDown, ListMusic, Share2, Sliders, ListOrdered, Mic2, Bookmark, AudioLines, ImagePlus, ThumbsDown } from 'lucide-react';
import SyncedLyricsView from './SyncedLyricsView';
import { usePlayer } from '@/contexts/PlayerContext';
import { playerProgressStore, usePlayerProgress } from '@/lib/playerProgressStore';
import MomentCaptureSheet from './MomentCaptureSheet';
import { useMoments } from '@/hooks/useMoments';
import { useNavigate } from '@/lib/router-compat';
import { Slider } from '@/components/ui/slider';
import { WaveSeekBar } from '@/components/WaveSeekBar';
import LikeButton from './LikeButton';

import DownloadButton from './DownloadButton';
import SocialShareModal from './SocialShareModal';
import AddToPlaylistModal from './AddToPlaylistModal';
import CreatePlaylistModal from './CreatePlaylistModal';
import EqualizerModal from './EqualizerModal';
import PremiumLockOverlay from './PremiumLockOverlay';
import QueueDrawer from './QueueDrawer';
import FollowArtistButton from './FollowArtistButton';
import SongArtwork from './SongArtwork';
import type { Song } from '@/contexts/PlayerContext';
import { fetchLyrics } from '@/lib/lyrics';
import { triggerHaptic } from '@/hooks/useHaptics';
import { canDownloadSong, canLikeSong, isIndexedSong } from '@/lib/songSupport';
import { usePremium } from '@/hooks/usePremium';
import { getEQPresetLabel, useEQSettings } from '@/lib/eqSettings';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { markNotInterested, notInterestedKey } from '@/lib/notInterested';
import { useTasteProfile } from '@/hooks/useTasteProfile';
import { fetchSongMix } from '@/lib/similarSongs';

const vibeCache = new Map<string, Song[]>();

const formatTime = (seconds: number) => {
  if (!seconds || isNaN(seconds) || !isFinite(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const songInfoVariants = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.25, 0.1, 0.25, 1] as const } },
  exit: { opacity: 0, y: -15, transition: { duration: 0.15 } },
};

const albumArtVariants = {
  initial: { opacity: 0, scale: 0.88, rotate: -2 },
  animate: { opacity: 1, scale: 1, rotate: 0, transition: { type: "spring" as const, stiffness: 300, damping: 25, mass: 0.8 } },
  exit: { opacity: 0, scale: 0.92, rotate: 2, transition: { duration: 0.25 } },
};

const VolumeSlider = memo(function VolumeSlider({
  value,
  onChange
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-2 w-full px-1">
      <VolumeX className="w-4 h-4 text-muted-foreground/80 flex-shrink-0" />
      <Slider 
        value={[value * 100]} 
        max={100} 
        step={1} 
        onValueChange={([v]) => onChange(v / 100)} 
        className="flex-1 [&_[role=slider]]:w-4 [&_[role=slider]]:h-4 [&_[role=slider]]:bg-foreground [&_[role=slider]]:border-0 [&_[data-radix-slider-track]]:h-[3px] [&_[data-radix-slider-track]]:bg-foreground/20 [&_[data-radix-slider-range]]:bg-primary" 
      />
      <Volume2 className="w-4 h-4 text-muted-foreground/80 flex-shrink-0" />
    </div>
  );
});

const FullscreenPlayer = memo(function FullscreenPlayer() {
  const {
    currentSong,
    isPlaying,
    volume,
    shuffle,
    repeat,
    queue,
    isExpanded,
    playSong,
    togglePlay,
    nextSong,
    prevSong,
    seek,
    setVolume,
    toggleShuffle,
    toggleRepeat,
    setExpanded
  } = usePlayer();
  const { progress, duration } = usePlayerProgress();
  
  const [showShareOptions, setShowShareOptions] = useState(false);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [showEqualizer, setShowEqualizer] = useState(false);
  const [showEqPremium, setShowEqPremium] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showMomentSheet, setShowMomentSheet] = useState(false);
  const [showMomentPremium, setShowMomentPremium] = useState(false);
  const [momentPositionMs, setMomentPositionMs] = useState(0);
  const [showLyrics, setShowLyrics] = useState(false);
  const [direction, setDirection] = useState(0);
  // Local seek-drag state — prevents the live `progress` updates from snapping
  // the slider thumb back while the user is dragging it.
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const { isPremium } = usePremium();
  const { save: saveMoment } = useMoments();
  const eqSettings = useEQSettings();
  const eqLabel = getEQPresetLabel(eqSettings);
  const prevSongIdRef = useRef<string | null>(null);
  const navigate = useNavigate();

  const handleOpenEqualizer = useCallback(() => {
    triggerHaptic('selection');
    // Studio EQ is a Premium feature.
    if (!isPremium) { setShowEqPremium(true); return; }
    setShowEqualizer(true);
  }, [isPremium]);

  // Memory Tape — bookmark the exact second that's playing right now.
  const handleSaveMoment = useCallback(() => {
    triggerHaptic('selection');
    if (!isPremium) { setShowMomentPremium(true); return; }
    setMomentPositionMs(Math.max(0, Math.round(playerProgressStore.getEstimatedProgress() * 1000)));
    setShowMomentSheet(true);
  }, [isPremium]);


  // Like YouTube Music: every song gets its own mix of similar-sounding
  // songs, fetched per song (cached), independent of the current queue.
  const [vibeSuggestions, setVibeSuggestions] = useState<Song[]>([]);
  useEffect(() => {
    if (!currentSong) { setVibeSuggestions([]); return; }
    const key = `${currentSong.title}|${currentSong.artist}`.toLowerCase();
    const cached = vibeCache.get(key);
    if (cached) { setVibeSuggestions(cached); return; }
    setVibeSuggestions([]);
    let alive = true;
    const vid = /^yt-video:(.+)$/.exec(currentSong.audio_url || '')?.[1];
    const t = setTimeout(() => {
      fetchSongMix({ title: currentSong.title, artist: currentSong.artist, videoId: vid }, 12)
        .then((mix) => {
          const songs: Song[] = mix.map((m) => ({
            id: m.id, title: m.title, artist: m.artist, cover_url: m.cover_url,
            audio_url: m.audio_url || (m.videoId ? `yt-video:${m.videoId}` : 'resolving'),
            duration: m.duration, source: 'indexed' as const,
          }));
          if (vibeCache.size > 60) vibeCache.clear();
          vibeCache.set(key, songs);
          if (alive) setVibeSuggestions(songs);
        })
        .catch(() => {});
    }, 600);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSong?.title, currentSong?.artist]);
  const vibeTaste = useTasteProfile();
  const visibleVibeSuggestions = useMemo(() => {
    const queued = new Set(queue.map((s) => s.id));
    return vibeSuggestions
      .filter((s) => !queued.has(s.id) && !vibeTaste.hiddenSongs?.has(notInterestedKey(s.title, s.artist)))
      .slice(0, 10);
  }, [vibeSuggestions, queue, vibeTaste.hiddenSongs]);
  const suggestionsLabel = 'Same Vibe';


  useEffect(() => {
    if (currentSong?.id && currentSong.id !== prevSongIdRef.current) {
      prevSongIdRef.current = currentSong.id;
    }
  }, [currentSong?.id]);

  useEffect(() => {
    if (!currentSong) return;
    fetchLyrics(currentSong.artist, currentSong.title, currentSong.duration, currentSong.id);
    const currentIndex = queue.findIndex((song) => song.id === currentSong.id);
    const upcoming = currentIndex >= 0 ? queue.slice(currentIndex + 1, currentIndex + 3) : queue.slice(0, 2);
    upcoming.forEach((song) => fetchLyrics(song.artist, song.title, song.duration, song.id));
  }, [currentSong, queue]);

  const sheetRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetY = useMotionValue(0);
  const hasPlayer = !!currentSong && isExpanded;

  // Native, non-passive touch handling: pointer-based drag gets cancelled by
  // the browser as soon as it claims the gesture for scrolling, so swipe-down
  // never worked on phones. Here we own the gesture only when the content is
  // scrolled to top and the finger moves down.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!hasPlayer || !sheet) return;
    sheetY.set(0);
    let startY = 0, startX = 0, lastY = 0, lastT = 0, velocity = 0;
    let mode: 'idle' | 'undecided' | 'drag' | 'scroll' = 'idle';
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      const target = e.target as HTMLElement;
      if (e.touches.length > 1 || target.closest('[role="slider"], input, [data-no-drag]')) { mode = 'idle'; return; }
      startY = lastY = t.clientY; startX = t.clientX; lastT = e.timeStamp; velocity = 0;
      mode = 'undecided';
    };
    const onMove = (e: TouchEvent) => {
      if (mode === 'idle' || mode === 'scroll') return;
      const t = e.touches[0];
      const dy = t.clientY - startY;
      const dx = t.clientX - startX;
      if (mode === 'undecided') {
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        const atTop = (scrollRef.current?.scrollTop ?? 0) <= 0;
        mode = dy > 0 && Math.abs(dy) > Math.abs(dx) && atTop ? 'drag' : 'scroll';
        if (mode === 'scroll') return;
      }
      e.preventDefault();
      const dt = Math.max(1, e.timeStamp - lastT);
      velocity = (t.clientY - lastY) / dt;
      lastY = t.clientY; lastT = e.timeStamp;
      sheetY.set(Math.max(0, dy));
    };
    const onEnd = () => {
      if (mode !== 'drag') { mode = 'idle'; return; }
      mode = 'idle';
      const offset = sheetY.get();
      if (offset > 100 || velocity > 0.5) {
        triggerHaptic('impactLight');
        animate(sheetY, window.innerHeight, { duration: 0.22, ease: 'easeOut' })
          .then(() => setExpanded(false));
      } else {
        animate(sheetY, 0, { type: 'spring', stiffness: 500, damping: 40 });
      }
    };
    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: false });
    sheet.addEventListener('touchend', onEnd);
    sheet.addEventListener('touchcancel', onEnd);
    return () => {
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', onEnd);
    };
  }, [hasPlayer, sheetY, setExpanded]);

  const handleNext = useCallback(() => {
    triggerHaptic('impactMedium');
    setDirection(1);
    nextSong();
  }, [nextSong]);

  const { user } = useAuth();
  const handleNotInterested = useCallback(async () => {
    if (!currentSong) return;
    if (!user) { toast('Sign in to tune your feed'); return; }
    triggerHaptic('selection');
    try {
      await markNotInterested(user.id, currentSong);
      toast.success("Got it — you'll see less like this");
      setDirection(1);
      nextSong();
    } catch {
      toast.error("Couldn't save that. Try again.");
    }
  }, [currentSong, user, nextSong]);

  const handlePrev = useCallback(() => {
    triggerHaptic('impactMedium');
    setDirection(-1);
    prevSong();
  }, [prevSong]);

  const coverGlow = useCoverGlow(currentSong?.cover_url);
  if (!currentSong || !isExpanded) return null;

  const liveProgress = isFinite(progress) ? progress : 0;
  const safeProgress = dragProgress !== null ? dragProgress : liveProgress;
  const safeDuration = isFinite(duration) && duration > 0 ? duration : Math.max(safeProgress + 1, 100);
  const timeRemaining = Math.max(0, safeDuration - safeProgress);
  const showLikeAction = canLikeSong(currentSong);
  const showDownloadAction = canDownloadSong(currentSong);
  const isPlaybackOnlyStream = isIndexedSong(currentSong);

  const bigCover = useBigCoverEnabled();
  return (
    <>
      <AnimatePresence>
        <motion.div 
          className="fixed inset-0 z-50 bg-black flex flex-col will-change-transform" 
          initial={{ y: "100%" }} 
          animate={{ y: 0 }} 
          exit={{ y: "100%" }} 
          transition={{ type: "spring", stiffness: 380, damping: 36, mass: 0.9 }} 
          ref={sheetRef}
          style={{ y: sheetY }}
        >
          {/* Lightweight artwork wash: opacity animates, filters do not. */}
          <AnimatePresence initial={false}>
            <motion.div 
              key={currentSong.id + '-bg-' + coverGlow.primary}
              className="absolute inset-0 overflow-hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
            >
              {/* Ambient cover glow: sampled on-device, edges stay pure #000 for OLED. */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `radial-gradient(140% 70% at 50% 30%, rgba(${coverGlow.primary},0.8) 0%, rgba(${coverGlow.primary},0.35) 50%, transparent 82%), radial-gradient(90% 45% at 80% 68%, rgba(${coverGlow.secondary},0.35) 0%, transparent 70%)`,
                }}
              />
              <div className="absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-black to-transparent" />
            </motion.div>
          </AnimatePresence>

          {/* Big Cover: full-bleed artwork melting into black, no box edges. */}
          {bigCover && !showLyrics && (
            <AnimatePresence initial={false}>
              <motion.div
                key={currentSong.id + '-big'}
                className="absolute inset-x-0 top-0 pointer-events-none"
                style={{
                  height: 'min(100vw, 64dvh)',
                  maskImage: 'linear-gradient(to bottom, #000 0%, #000 62%, transparent 100%)',
                  WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, #000 62%, transparent 100%)',
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
              >
                <SongArtwork song={currentSong} size={760} alt={currentSong.title} className="w-full h-full object-cover" fetchPriority="high" />
                <div className="absolute inset-x-0 top-0 h-28 bg-linear-to-b from-black/60 to-transparent" />
              </motion.div>
            </AnimatePresence>
          )}

          {/* Main content - uses flex to fill space like screenshot */}
          <div ref={scrollRef} className="relative flex flex-col h-full px-5 pt-2 pb-3 overflow-y-auto overflow-x-hidden overscroll-contain hide-scrollbar" style={{ touchAction: 'pan-y' }}>
            {/* Drag indicator */}
            <div className="flex justify-center mb-1 flex-shrink-0">
              <div className="w-9 h-1 rounded-full bg-foreground/40" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between mb-2 flex-shrink-0">
              <button 
                className="w-10 h-10 flex items-center justify-center -ml-2 active:scale-90 transition-transform" 
                onClick={() => { triggerHaptic('impactLight'); setExpanded(false); }}
                aria-label="Close fullscreen player"
              >
                <ChevronDown className="w-6 h-6 text-foreground" />
              </button>
              
              <div className="text-center flex-1 px-2 min-w-0">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Now Playing · EQ {eqLabel.toUpperCase()}</p>
                <p className="text-xs font-semibold text-foreground truncate">{currentSong.album || 'Library'}</p>
              </div>
              
              <div className="flex items-center gap-1 -mr-2">
                <button
                  className={`w-10 h-10 flex items-center justify-center active:scale-90 transition-transform rounded-full ${showLyrics ? 'bg-primary/20 text-primary' : 'text-foreground'}`}
                  onClick={() => { triggerHaptic('impactLight'); setShowLyrics((v) => !v); }}
                  aria-label={showLyrics ? 'Hide lyrics' : 'Show lyrics'}
                >
                  <Mic2 className="w-5 h-5" />
                </button>
                <button
                  className="w-10 h-10 flex items-center justify-center active:scale-90 transition-transform"
                  onClick={() => { triggerHaptic('impactLight'); setShowQueue(true); }}
                  aria-label="Open queue"
                >
                  <ListOrdered className="w-5 h-5 text-foreground" />
                </button>
              </div>
            </div>

            {/* Album Art OR Lyrics — flex-1 to fill available space */}
            <div className="flex-1 flex items-center justify-center min-h-0 w-full overflow-hidden">
              {showLyrics ? (
                <div className="w-full h-full max-w-[420px]">
                  <SyncedLyricsView
                    songId={currentSong.id}
                    artist={currentSong.artist}
                    title={currentSong.title}
                    duration={currentSong.duration}
                    bare
                  />
                </div>
              ) : bigCover ? (
                <div className="w-full h-full" aria-hidden />
              ) : (
              <div
                className="relative"
                style={{
                  width: 'min(84vw, 100%, calc(100dvh - 430px), 380px)',
                  height: 'min(84vw, 100%, calc(100dvh - 430px), 380px)',
                  minWidth: '180px',
                  minHeight: '180px',
                  aspectRatio: '1 / 1',
                }}
              >
                <motion.div
                  className="absolute inset-0 rounded-[28px] overflow-hidden z-10"
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                >
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div
                      key={currentSong.id}
                      className="absolute inset-0"
                      variants={albumArtVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                    >
                      <div className="w-full h-full">
                        <SongArtwork song={currentSong} size={760} alt={currentSong.title} className="w-full h-full" fetchPriority="high" />
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </motion.div>
              </div>
              )}
            </div>

            {/* Controls Section - fixed at bottom */}
            <div className="flex-shrink-0 space-y-2 mt-2">
              {/* Title and Artist */}
              <div className="relative overflow-hidden flex items-start justify-between gap-3 rounded-[28px] px-4 py-3.5 uf-rose-gradient">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div 
                    key={currentSong.id + '-info'}
                    className="relative z-10 flex-1 min-w-0"
                    variants={songInfoVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    <h2
                      className="text-[24px] font-display tracking-wide text-primary-foreground leading-none"
                      style={{
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {currentSong.title}
                    </h2>
                    <button 
                      className="text-sm text-primary-foreground/80 font-bold block active:opacity-70 mt-1 text-left" 
                      style={{
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                      onClick={() => {
                        if (currentSong.artist_id) {
                          triggerHaptic('selection');
                          setExpanded(false);
                          navigate(`/artist/${currentSong.artist_id}`);
                        }
                      }}
                    >
                      {currentSong.artist}
                    </button>
                  </motion.div>
                </AnimatePresence>
                <div className="relative z-10 flex items-center gap-1 flex-shrink-0">
                  <FollowArtistButton
                    artistName={currentSong.artist}
                    artistImage={currentSong.artist_photo_url}
                    source={currentSong.artist_id ? 'catalog' : 'lastfm'}
                    size="sm"
                  />
                  <LikeButton songId={currentSong.id} song={currentSong} size="sm" />
                  <DownloadButton song={currentSong} size="sm" />
                </div>
              </div>

              {/* Progress bar */}
              <div className="py-0.5">
                <WaveSeekBar
                  seed={currentSong.id}
                  progress={safeProgress}
                  duration={isFinite(duration) && duration > 0 ? duration : 0}
                  onScrub={setDragProgress}
                  onSeek={(t) => { seek(t); }}
                  playing={isPlaying}
                />
                <div className="flex justify-between mt-1.5 text-[11px] font-semibold text-muted-foreground tabular-nums">
                  <span>{formatTime(safeProgress)}</span>
                  <span>-{formatTime(Math.max(0, timeRemaining))}</span>
                </div>
              </div>

              {/* Main Controls */}
              <div className="flex items-center justify-center gap-5">
                <motion.button 
                  className={`w-11 h-11 flex items-center justify-center rounded-full transition-colors ${shuffle ? 'text-primary bg-primary/15' : 'text-muted-foreground'}`} 
                  onClick={() => { triggerHaptic('impactLight'); toggleShuffle(); }}
                  whileTap={{ scale: 0.85 }}
                  aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                  aria-pressed={shuffle}
                >
                  <Shuffle className="w-[18px] h-[18px]" />
                </motion.button>

                <motion.button 
                  className="w-14 h-14 flex items-center justify-center" 
                  onClick={handlePrev}
                  whileTap={{ scale: 0.8, x: -4 }}
                  aria-label="Previous track"
                >
                  <SkipBack className="w-9 h-9 text-foreground" fill="currentColor" />
                </motion.button>
                
                <motion.button 
                  className="w-[74px] h-[74px] rounded-full bg-primary flex items-center justify-center shadow-xl ring-2 ring-primary/30"
                  onClick={() => { triggerHaptic('impactHeavy'); togglePlay(); }}
                  whileTap={{ scale: 0.9 }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={isPlaying ? 'pause' : 'play'}
                      initial={{ scale: 0.5, opacity: 0, rotate: -90 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={{ scale: 0.5, opacity: 0, rotate: 90 }}
                      transition={{ duration: 0.15 }}
                    >
                      {isPlaying ? (
                        <Pause className="w-9 h-9 text-primary-foreground" fill="currentColor" />
                      ) : (
                        <Play className="w-9 h-9 text-primary-foreground ml-1" fill="currentColor" />
                      )}
                    </motion.div>
                  </AnimatePresence>
                </motion.button>
                
                <motion.button 
                  className="w-14 h-14 flex items-center justify-center" 
                  onClick={handleNext}
                  whileTap={{ scale: 0.8, x: 4 }}
                  aria-label="Next track"
                >
                  <SkipForward className="w-9 h-9 text-foreground" fill="currentColor" />
                </motion.button>

                <motion.button 
                  className={`w-11 h-11 flex items-center justify-center rounded-full transition-colors ${repeat !== 'off' ? 'text-primary bg-primary/15' : 'text-muted-foreground'}`} 
                  onClick={() => { triggerHaptic('impactLight'); toggleRepeat(); }}
                  whileTap={{ scale: 0.85 }}
                  aria-label={`Repeat mode: ${repeat}`}
                >
                  {repeat === 'one' ? <Repeat1 className="w-[18px] h-[18px]" /> : <Repeat className="w-[18px] h-[18px]" />}
                </motion.button>
              </div>

              {/* Volume slider */}
              <VolumeSlider value={volume} onChange={setVolume} />

              {visibleVibeSuggestions.length > 0 && (
                <div className="flex items-center gap-2 -mx-1 px-1 overflow-x-auto hide-scrollbar">
                  <span className="flex-shrink-0 text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground/80 pr-1">{suggestionsLabel}</span>
                  {visibleVibeSuggestions.map((song) => (
                    <button
                      key={song.id}
                      type="button"
                      onClick={() => { triggerHaptic('selection'); playSong(song, undefined, [song, ...visibleVibeSuggestions.filter((v) => v.id !== song.id)]); }}
                      className="group flex items-center gap-2 flex-shrink-0 rounded-full bg-foreground/5 hover:bg-foreground/10 pl-1 pr-3 py-1 active:scale-[0.96] transition-all max-w-[180px]"
                      aria-label={`Play ${song.title}`}
                    >
                      <div className="h-7 w-7 flex-shrink-0 overflow-hidden rounded-full bg-foreground/10">
                        <SongArtwork song={song} size={72} alt="" className="h-full w-full" />
                      </div>
                      <span className="truncate text-[11px] font-medium text-foreground">{song.title}</span>
                    </button>
                  ))}
                </div>
              )}


              {/* "From Your Artists" rail removed — only Same Vibes is shown in the player. */}

              {/* Bottom actions */}
              <div className="flex items-center justify-around">
                <button 
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform" 
                  onClick={() => { triggerHaptic('selection'); setShowShareOptions(true); }}
                  aria-label="Share"
                >
                  <Share2 className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                <button 
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform" 
                  onClick={handleOpenEqualizer}
                  aria-label="Equalizer"
                >
                  <Sliders className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                <button
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform"
                  onClick={handleNotInterested}
                  aria-label="Not interested"
                >
                  <ThumbsDown className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                <button
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform"
                  onClick={handleSaveMoment}
                  aria-label="Save this moment"
                >
                  <Bookmark className="w-[18px] h-[18px] text-primary" />
                </button>
                <button
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform"
                  onClick={() => { triggerHaptic('selection'); navigate('/stemlab'); }}
                  aria-label="Stem Lab"
                >
                  <AudioLines className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                <button 
                  className="w-11 h-11 flex items-center justify-center active:scale-90 transition-transform" 
                  onClick={() => { triggerHaptic('selection'); setShowPlaylistModal(true); }}
                >
                  <ListMusic className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
              </div>


            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {showShareOptions && <SocialShareModal isOpen={showShareOptions} onClose={() => setShowShareOptions(false)} song={currentSong} />}
      {showPlaylistModal && <AddToPlaylistModal isOpen={showPlaylistModal} onClose={() => setShowPlaylistModal(false)} song={currentSong} onCreateNew={() => { setShowPlaylistModal(false); setShowCreatePlaylist(true); }} />}
      {showCreatePlaylist && <CreatePlaylistModal isOpen={showCreatePlaylist} onClose={() => setShowCreatePlaylist(false)} initialSong={currentSong} onCreated={() => setShowCreatePlaylist(false)} />}
      {showEqualizer && <EqualizerModal isOpen={showEqualizer} onClose={() => setShowEqualizer(false)} />}
      {showEqPremium && (
        <PremiumLockOverlay
          title="Studio Equalizer"
          description="Unlock live EQ and vocal or instrumental control on every song, including background playback on Android."
          onClose={() => setShowEqPremium(false)}
        />
      )}
      {showMomentSheet && (
        <MomentCaptureSheet
          song={currentSong}
          positionMs={momentPositionMs}
          onClose={() => setShowMomentSheet(false)}
          onSave={saveMoment}
        />
      )}
      {showMomentPremium && (
        <PremiumLockOverlay
          title="Memory Tape"
          description="Save the exact second of any song, tag how it felt, and replay every saved moment back to back as one tape."
          onClose={() => setShowMomentPremium(false)}
        />
      )}
      <QueueDrawer isOpen={showQueue} onClose={() => setShowQueue(false)} />

    </>
  );
});

export default FullscreenPlayer;
