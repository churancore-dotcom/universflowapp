import { useState, useEffect, memo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Crown, SkipForward, ArrowUpRight, LoaderCircle, Music2, Volume2, VolumeX } from 'lucide-react';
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

const PrerollAd = memo(function PrerollAd({ isOpen, onComplete, onSkip }: PrerollAdProps) {
  const { isPremium, isLoading } = usePremium();
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState<AdCampaign | null>(getScheduledAdCampaign());
  const [elapsed, setElapsed] = useState(0);
  const [entitlementTimedOut, setEntitlementTimedOut] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [visualReady, setVisualReady] = useState(false);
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
      setImageFailed(false);
      setVisualReady(false);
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
  const hasImage = !hasVideo && !!campaign?.image_url && !imageFailed;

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

  const visualLoading = showSkeleton || ((hasVideo || hasImage) && !visualReady);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Advertisement"
          className="uf-ad-screen fixed inset-0 z-[100] flex justify-center overflow-y-auto recap-surface"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <motion.div
            className="relative flex min-h-full w-full max-w-xl flex-col px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-[max(20px,env(safe-area-inset-top))]"
            initial={{ y: 12, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={iosSpring}
          >
            <header className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-b border-border pb-3">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <span className="shrink-0 font-medium text-foreground">Ad</span>
                {isBrand && (
                  <span className="truncate text-muted-foreground">· {campaign?.advertiser ?? 'Sponsored'}</span>
                )}
                {!showSkeleton && mediaReady && (
                  <span className="shrink-0 tabular-nums text-muted-foreground">{remaining}s</span>
                )}
              </div>
              {canSkip ? (
                <Button type="button" variant="ghost" size="sm" onClick={handleSkip} className="shrink-0 gap-2">
                  Skip ad <SkipForward />
                </Button>
              ) : !showSkeleton && mediaReady && campaign?.skippable ? (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  Skip in {Math.max(0, (campaign.skip_after_seconds ?? 0) - elapsed)}s
                </span>
              ) : null}
            </header>

            <div className="flex flex-1 flex-col justify-center py-5">
              <div className="relative flex h-[44dvh] min-h-40 max-h-[440px] w-full items-center justify-center overflow-hidden bg-background" aria-busy={visualLoading}>
                {!showSkeleton && hasVideo ? (
                  <video
                    key={campaign?.video_url}
                    src={campaign?.video_url ?? undefined}
                    className={`h-full w-full object-contain ${visualReady ? 'opacity-100' : 'opacity-0'}`}
                    ref={videoRef}
                    muted={muted}
                    loop
                    playsInline
                    preload="auto"
                    onLoadedData={() => { setVisualReady(true); setMediaReady(true); startVideo(); }}
                    onError={() => { setVideoFailed(true); setVisualReady(false); setMediaReady(true); }}
                  />
                ) : !showSkeleton && hasImage ? (
                  <img
                    src={campaign?.image_url ?? undefined}
                    alt={isBrand ? `${campaign?.advertiser ?? 'Sponsor'} advertisement` : headline}
                    className={`max-h-full max-w-full object-contain ${visualReady ? 'opacity-100' : 'opacity-0'}`}
                    loading="eager"
                    onLoad={() => { setVisualReady(true); setMediaReady(true); }}
                    onError={() => { setImageFailed(true); setMediaReady(true); }}
                  />
                ) : !showSkeleton ? (
                  <div className="flex flex-col items-center gap-4 text-primary">
                    {isBrand ? <Music2 className="h-10 w-10" /> : <Crown className="h-12 w-12" />}
                    <span className="text-sm font-medium text-foreground">{isBrand ? campaign?.advertiser ?? 'Sponsored' : 'Univers Flow Premium'}</span>
                  </div>
                ) : null}

                {visualLoading && (
                  <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 recap-surface">
                    <LoaderCircle className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
                    <span className="text-xs text-muted-foreground">Loading ad…</span>
                  </div>
                )}

                {hasVideo && visualReady && !showSkeleton && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="absolute bottom-3 right-3 rounded-full"
                    title={muted ? 'Unmute ad' : 'Mute ad'}
                    aria-label={muted ? 'Unmute ad' : 'Mute ad'}
                    onClick={() => {
                      const v = videoRef.current;
                      const next = !muted;
                      setMuted(next);
                      if (v) { v.muted = next; void v.play().catch(() => undefined); }
                    }}
                  >
                    {muted ? <VolumeX /> : <Volume2 />}
                  </Button>
                )}
              </div>

              {!showSkeleton && (
                <div className="mt-5">
                  <h2 className="break-words text-xl font-semibold leading-snug text-foreground">{headline}</h2>
                  {subtext && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{subtext}</p>}
                </div>
              )}
            </div>

            {!showSkeleton && (
              <footer className="shrink-0">
                <div className="mb-4 h-0.5 overflow-hidden bg-border" aria-hidden="true">
                  <motion.div className="h-full bg-primary" animate={{ width: `${progress}%` }} transition={{ duration: 0.9, ease: 'linear' }} />
                </div>
                <Button type="button" onClick={handleCta} className="h-12 w-full gap-2 rounded-lg text-sm font-semibold">
                  <span className="truncate">{ctaLabel}</span><ArrowUpRight />
                </Button>
                <p className="mt-3 text-center text-xs text-muted-foreground">Your music resumes after this ad.</p>
              </footer>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

export default PrerollAd;
