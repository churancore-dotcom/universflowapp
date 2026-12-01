import { useState, useEffect, memo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Crown, SkipForward, ArrowUpRight, Zap, Download, Waves, Sparkle, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useNavigate } from '@/lib/router-compat';
import { usePremium } from '@/hooks/usePremium';
import { iosSpring } from '@/lib/animations';
import { loadAdCampaign, getScheduledAdCampaign, recordAdEvent, type AdCampaign } from '@/lib/adEngine';

interface PrerollAdProps {
  isOpen: boolean;
  onComplete: () => void;
  onSkip?: () => void;
  adType?: 'start' | 'end';
}

// Transparent 1x1 poster: replaces the WebView's default grey play icon.
const BLANK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const PERKS = [
  { icon: Zap, label: 'Zero ads' },
  { icon: Download, label: 'Offline' },
  { icon: Waves, label: 'Studio EQ' },
  { icon: Sparkle, label: 'Lossless' },
];

const PrerollAd = memo(function PrerollAd({ isOpen, onComplete, onSkip }: PrerollAdProps) {
  const { isPremium, isLoading } = usePremium();
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState<AdCampaign | null>(getScheduledAdCampaign());
  const [elapsed, setElapsed] = useState(0);
  const [entitlementTimedOut, setEntitlementTimedOut] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  // Android WebView paints a grey play-icon poster until the first frame;
  // keep the video hidden behind a shimmer until it is really playing.
  const [videoShown, setVideoShown] = useState(false);
  // The countdown waits until the picture/video is actually on screen, so the
  // listener never watches a blank box tick away.
  const [mediaReady, setMediaReady] = useState(false);
  const [campaignLoaded, setCampaignLoaded] = useState(() => !!getScheduledAdCampaign());
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewLoggedFor = useRef<string | null>(null);

  const duration = campaign?.duration_seconds ?? 8;
  const remaining = Math.max(0, duration - elapsed);
  const progress = Math.min(100, (elapsed / Math.max(1, duration)) * 100);
  const canSkip =
    !!campaign?.skippable && elapsed >= Math.max(0, campaign.skip_after_seconds ?? 0);
  const entitlementPending = isLoading && !entitlementTimedOut;

  useEffect(() => {
    if (!isOpen || !isLoading) {
      setEntitlementTimedOut(false);
      return;
    }
    const fallback = window.setTimeout(() => setEntitlementTimedOut(true), 1500);
    return () => window.clearTimeout(fallback);
  }, [isOpen, isLoading]);

  // Use the exact campaign snapshot that scheduled this break. Refresh only
  // when no campaign was primed; changing campaigns mid-ad changes duration
  // and skip rules while the listener is watching.
  useEffect(() => {
    if (!isOpen || isPremium) return;
    const scheduled = getScheduledAdCampaign();
    if (scheduled) {
      setCampaign(scheduled);
      setCampaignLoaded(true);
      return;
    }
    let alive = true;
    void loadAdCampaign().then((c) => {
      if (alive) { setCampaign(c); setCampaignLoaded(true); }
    });
    return () => {
      alive = false;
    };
  }, [isOpen, isPremium]);

  // Countdown + auto-dismiss.
  useEffect(() => {
    if (!isOpen) {
      setElapsed(0);
      setMuted(false);
      setVideoFailed(false);
      setVideoShown(false);
      setMediaReady(false);
      return;
    }
    if (isPremium && !isLoading) {
      onComplete();
      return;
    }
    if (entitlementPending || !campaignLoaded || !mediaReady) return;
    const timer = window.setInterval(() => setElapsed((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, isPremium, isLoading, entitlementPending, campaignLoaded, mediaReady, onComplete]);

  const hasVideo = !!campaign?.video_url && !videoFailed;
  const hasImage = !hasVideo && !!campaign?.image_url;

  // No media to wait for → ready at once. Slow media never holds the ad
  // open forever: after 4 s the countdown starts anyway.
  useEffect(() => {
    if (!isOpen || !campaignLoaded) return;
    if (!hasVideo && !hasImage) { setMediaReady(true); return; }
    const t = window.setTimeout(() => setMediaReady(true), 4000);
    return () => window.clearTimeout(t);
  }, [isOpen, campaignLoaded, hasVideo, hasImage]);

  // Video ads play with sound. If the phone refuses sound without a tap,
  // fall back to muted so the picture still plays, and show the unmute button.
  const startVideo = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = false;
    v.play().then(() => setMuted(false)).catch(() => {
      v.muted = true;
      setMuted(true);
      void v.play().catch(() => undefined);
    });
  }, []);

  useEffect(() => {
    if (!isOpen || !campaign || viewLoggedFor.current === campaign.id) return;
    viewLoggedFor.current = campaign.id;
    recordAdEvent(campaign.id, 'view');
  }, [isOpen, campaign]);

  useEffect(() => {
    if (!isOpen) {
      viewLoggedFor.current = null;
      return;
    }
    if (elapsed >= duration) {
      if (campaign) recordAdEvent(campaign.id, 'complete');
      onComplete();
    }
  }, [elapsed, duration, isOpen, campaign, onComplete]);

  // Locking the phone mid-ad ends the break and resumes the music, so the
  // song never sits stopped behind an ad nobody can see.
  useEffect(() => {
    if (!isOpen) return;
    const onHide = () => { if (document.visibilityState === 'hidden') onComplete(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [isOpen, onComplete]);

  const handleSkip = useCallback(() => {
    if (campaign) recordAdEvent(campaign.id, 'skip');
    (onSkip ?? onComplete)();
  }, [campaign, onSkip, onComplete]);

  const handleCta = useCallback(() => {
    const requestedUrl = campaign?.cta_url || '/premium';
    const url = requestedUrl.startsWith('/') || /^https?:\/\//i.test(requestedUrl)
      ? requestedUrl
      : '/premium';
    if (campaign) recordAdEvent(campaign.id, 'click');
    (onSkip ?? onComplete)();
    if (/^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      navigate(url.startsWith('/') ? url : `/${url}`);
    }
  }, [campaign, navigate, onSkip, onComplete]);

  if (isPremium && !isLoading) return null;
  const showSkeleton = entitlementPending || !campaignLoaded;

  const isBrand = campaign?.kind === 'brand';
  const headline = campaign?.headline ?? 'Music without limits';
  const subtext =
    campaign?.subtext ??
    'Go Premium for ad-free listening, offline downloads and Studio Sound EQ.';
  const ctaLabel = campaign?.cta_label ?? 'Get Premium';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          <div className="absolute inset-0 bg-background/90 backdrop-blur-2xl" />

          {/* Ambient glow */}
          <motion.div
            className="pointer-events-none absolute -top-24 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full opacity-40 blur-3xl"
            style={{ background: 'radial-gradient(circle, hsl(var(--primary)) 0%, transparent 70%)' }}
            animate={{ scale: [1, 1.15, 1] }}
            transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
          />

          <motion.div
            className="relative z-10 w-full max-w-[26rem] px-4 pb-6 sm:pb-0"
            initial={{ y: 40, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0, scale: 0.98 }}
            transition={iosSpring}
          >
            {/* Top bar: label + skip */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="rounded-full border border-border/60 bg-card/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {isBrand ? `Ad · ${campaign?.advertiser ?? 'Sponsored'}` : 'Univers Flow'}
                </span>
                <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                  {showSkeleton || !mediaReady ? 'Loading…' : `${remaining}s`}
                </span>
              </div>

              {canSkip ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleSkip}
                  className="h-8 gap-1.5 rounded-full px-3 text-[11px]"
                >
                  Skip ad
                  <SkipForward className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <span className="text-[11px] text-muted-foreground/70">
                  {campaign?.skippable
                    ? `Skip in ${Math.max(0, (campaign.skip_after_seconds ?? 0) - elapsed)}s`
                    : 'Ad'}
                </span>
              )}
            </div>

            {/* Progress */}
            <div className="mb-4 h-[3px] overflow-hidden rounded-full bg-muted/40">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-primary to-accent"
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.9, ease: 'linear' }}
              />
            </div>

            {showSkeleton ? (
              <div className="overflow-hidden rounded-[28px] border border-border/60 bg-card" aria-busy="true" aria-label="Loading ad">
                <div className="aspect-[16/10] w-full animate-pulse bg-muted/50" />
                <div className="space-y-3 p-5">
                  <div className="h-5 w-2/3 animate-pulse rounded-md bg-muted/60" />
                  <div className="h-3.5 w-full animate-pulse rounded-md bg-muted/40" />
                  <div className="h-3.5 w-4/5 animate-pulse rounded-md bg-muted/40" />
                  <div className="mt-2 h-12 w-full animate-pulse rounded-lg bg-muted/50" />
                </div>
              </div>
            ) : (
            <div className="overflow-hidden rounded-[28px] border border-border/60 bg-card/80 shadow-2xl backdrop-blur-xl">
              {campaign?.video_url && !videoFailed ? (
                <div className="relative aspect-[9/12] max-h-[56dvh] w-full overflow-hidden bg-muted">
                  <video
                    key={campaign.video_url}
                    src={campaign.video_url}
                    poster={campaign.image_url ?? BLANK_POSTER}
                    className={`h-full w-full object-cover transition-opacity duration-300 ${videoShown ? 'opacity-100' : 'opacity-0'}`}
                    ref={videoRef}
                    muted={muted}
                    loop
                    playsInline
                    preload="auto"
                    onLoadedData={() => { setMediaReady(true); startVideo(); }}
                    onPlaying={() => setVideoShown(true)}
                    onError={() => { setVideoFailed(true); setMediaReady(true); }}
                  />
                  {!videoShown && (
                    <div role="status" aria-label="Loading ad" className="absolute inset-0 animate-pulse bg-muted/50 motion-reduce:animate-none" />
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-card to-transparent" />
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="absolute right-3 top-3 rounded-full"
                    onClick={() => {
                      const v = videoRef.current;
                      const next = !muted;
                      setMuted(next);
                      if (v) { v.muted = next; void v.play().catch(() => undefined); }
                    }}
                    aria-label={muted ? 'Unmute ad' : 'Mute ad'}
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </Button>
                </div>
              ) : campaign?.image_url ? (
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted">
                  <motion.img
                    src={campaign.image_url}
                    alt={isBrand ? `${campaign.advertiser ?? 'Sponsor'} advertisement` : headline}
                    className="h-full w-full object-cover"
                    initial={{ scale: 1.06 }}
                    animate={{ scale: 1 }}
                    transition={{ duration: duration, ease: 'linear' }}
                    loading="eager"
                    onLoad={() => setMediaReady(true)}
                    onError={() => setMediaReady(true)}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-card via-card/20 to-transparent" />
                </div>
              ) : (
                <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-gradient-to-br from-primary/25 via-accent/15 to-transparent">
                  <motion.div
                    className="flex h-24 w-24 items-center justify-center rounded-3xl bg-gradient-to-br from-primary to-accent shadow-xl"
                    animate={{ y: [0, -8, 0] }}
                    transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                  >
                    <Crown className="h-11 w-11 text-primary-foreground" />
                  </motion.div>
                </div>
              )}

              <div className="p-5 pt-4">
                <h2 className="text-[22px] font-bold leading-tight tracking-tight text-foreground">
                  {headline}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{subtext}</p>

                {!isBrand && (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {PERKS.map(({ icon: Icon, label }) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 rounded-2xl border border-border/50 bg-background/40 px-3 py-2"
                      >
                        <Icon className="h-3.5 w-3.5 text-primary" />
                        <span className="text-xs font-medium text-foreground">{label}</span>
                      </div>
                    ))}
                  </div>
                )}

                <Button
                  type="button"
                  onClick={handleCta}
                  className="relative mt-5 h-12 w-full gap-2 overflow-hidden rounded-lg text-[15px] font-bold"
                >
                  <motion.span
                    className="absolute inset-0 bg-gradient-to-r from-transparent via-primary-foreground/25 to-transparent"
                    animate={{ x: ['-120%', '120%'] }}
                    transition={{ duration: 2.2, repeat: Infinity, repeatDelay: 0.8 }}
                  />
                  <span className="relative z-10">{ctaLabel}</span>
                  <ArrowUpRight className="relative z-10 h-4 w-4" />
                </Button>

                <p className="mt-3 text-center text-[11px] text-muted-foreground/70">
                  {isBrand
                    ? 'Premium removes all ads — including this one.'
                    : 'Your music resumes automatically.'}
                </p>
              </div>
            </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export default PrerollAd;
