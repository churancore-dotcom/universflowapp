import { playerProgressStore } from '@/lib/playerProgressStore';
import { confirmAction } from '@/lib/confirmDialog';
import { useState, useEffect, useCallback } from 'react';
import {
  ChevronLeft, ChevronRight, Crown, MessageSquare, Gauge, RotateCcw, Sliders,
  KeyRound, Trash2, Smartphone, Mail, CheckCircle2, Wifi, Download,
  Radio, Bell, Music2, Vibrate, HardDrive, FileText, Info, ShieldCheck,
  Waves, Zap, Repeat, PlayCircle, HelpCircle, Flag,
  AudioLines, Bookmark,
} from 'lucide-react';


import { useNavigate } from '@/lib/router-compat';
import BottomNav from '@/components/BottomNav';
import PageTransition from '@/components/PageTransition';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { usePremium } from '@/hooks/usePremium';
import { usePlayer } from '@/contexts/PlayerContext';
import { toast } from 'sonner';
import SupportChatModal from '@/components/SupportChatModal';
import ReportProblemModal from '@/components/ReportProblemModal';
import EmailVerificationCard from '@/components/EmailVerificationCard';
import EqualizerModal from '@/components/EqualizerModal';
import PremiumLockOverlay from '@/components/PremiumLockOverlay';
import { SettingsUpdateButton } from '@/components/SettingsUpdateButton';
import ChangePasswordModal from '@/components/ChangePasswordModal';
import DeleteAccountModal from '@/components/DeleteAccountModal';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useEmailVerified } from '@/hooks/useEmailVerified';
import PremiumBadge from '@/components/PremiumBadge';
import { getIosStyleMode, setIosStyleMode, getIosGlassTint, setIosGlassTint, type IosStyleMode } from '@/lib/iosStyle';

import { setEQSettings } from '@/lib/eqSettings';
import { setHapticsEnabled, getHapticsEnabled, triggerHaptic } from '@/hooks/useHaptics';
import { emitPrefsChanged } from '@/lib/userPrefs';
import SEOHead from '@/components/SEOHead';
import { isNativePlayerAvailable, setNativePlaybackSpeed, setNativeSkipSilence, setNativeBitPerfect, type BitPerfectStatus } from '@/lib/nativePlayer';
import { useMotionCanvasEnabled, setMotionCanvasEnabled } from '@/lib/motionCanvas';
import { APP_RELEASE, getInstalledAppVersion } from '@/lib/buildInfo';
import { cancelAccountDeletion } from '@/lib/accountDeletion.functions';
import { useServerFn } from '@tanstack/react-start';


const EQ_KEY = 'eq_settings';

const readEq = () => {
  try { return JSON.parse(localStorage.getItem(EQ_KEY) || '{}'); } catch { return {}; }
};
const writeEq = (patch: Record<string, unknown>) => {
  try {
    const cur = readEq();
    localStorage.setItem(EQ_KEY, JSON.stringify({ ...cur, ...patch }));
    setEQSettings(patch as Parameters<typeof setEQSettings>[0]);
  } catch { /* ignore */ }
};

type CapacitorWindow = Window & typeof globalThis & {
  Capacitor?: { isNativePlatform?: () => boolean };
};

type QualityTier = 'saver' | 'normal' | 'high' | 'very_high';
const QUALITY_OPTIONS: { id: QualityTier; label: string; hint: string }[] = [
  { id: 'saver',     label: 'Saver',  hint: '~96 kbps' },
  { id: 'normal',    label: 'Normal', hint: '~160 kbps' },
  { id: 'high',      label: 'High',   hint: 'Best YouTube audio (~160 kbps)' },
  { id: 'very_high', label: '320 kbps', hint: 'Real 320 kbps when the original has it' },
];
const readQuality = (key: string, fallback: QualityTier): QualityTier => {
  try {
    const v = localStorage.getItem(key) as QualityTier | null;
    return v && QUALITY_OPTIONS.some(o => o.id === v) ? v : fallback;
  } catch { return fallback; }
};

const monthsBetween = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  const now = new Date();
  const m = Math.max(0, (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth()));
  if (m < 1) return 'Joined this month';
  if (m < 12) return `${m} month${m === 1 ? '' : 's'} on Univers Flow`;
  const y = Math.floor(m / 12);
  const r = m % 12;
  return r ? `${y}y ${r}mo on Univers Flow` : `${y} year${y === 1 ? '' : 's'} on Univers Flow`;
};

// --- reusable row primitives -------------------------------------------------
const Section = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <section className="uf-settings-section">
    <div className="flex items-center gap-2 mb-2.5 px-1">
      <h2 className="uf-settings-label text-[10px] font-extrabold text-white/40 uppercase tracking-[0.2em]">{label}</h2>
    </div>
    <div className="uf-settings-group rounded-3xl overflow-hidden bg-card/50 border border-white/5 backdrop-blur-sm">
      {children}
    </div>
  </section>
);

type RowProps = {
  icon: React.ReactNode;
  label: string;
  sub?: string;
  right?: React.ReactNode;
  onClick?: () => void;
  destructive?: boolean;
  chevron?: boolean;
  last?: boolean;
};
const Row = ({ icon, label, sub, right, onClick, destructive, chevron, last }: RowProps) => {
  const base = `w-full px-4 py-3 flex items-center gap-3 ${last ? '' : 'border-b border-white/5'} ${onClick ? (destructive ? 'active:bg-destructive/10' : 'active:bg-muted/30') : ''} text-left`;
  const inner = (
    <>
      <span className={`w-4 h-4 shrink-0 flex items-center justify-center ${destructive ? 'text-destructive' : 'text-primary'}`}>{icon}</span>
      <div className="flex-1 min-w-0">
        <p className={`text-sm ${destructive ? 'text-destructive' : ''} truncate`}>{label}</p>
        {sub && <p className="text-[11px] text-white/40 truncate">{sub}</p>}
      </div>
      {right}
      {chevron && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
    </>
  );
  return onClick
    ? <button onClick={onClick} className={base}>{inner}</button>
    : <div className={base}>{inner}</div>;
};

const QualitySelector = ({ value, onChange }: { value: QualityTier; onChange: (v: QualityTier) => void }) => (
  <div className="px-4 py-3 border-b border-white/5">
    <div className="grid grid-cols-4 gap-1.5">
      {QUALITY_OPTIONS.map((o) => {
        const active = value === o.id;
        return (
          <button
            key={o.id}
            onClick={() => onChange(o.id)}
            className={`py-2 rounded-lg text-[11px] font-semibold transition-colors ${
              active ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-foreground/70 active:bg-muted'
            }`}
          >
            <div>{o.label}</div>
            <div className={`text-[9px] font-normal mt-0.5 ${active ? 'text-primary-foreground/70' : 'text-white/40'}`}>{o.hint}</div>
          </button>
        );
      })}
    </div>
  </div>
);


const Settings = () => {
  const navigate = useNavigate();
  const { isPremium } = usePremium();
  const { user } = useAuth();
  const { isVerified: emailVerified } = useEmailVerified();
  const { crossfade: cfEnabled, crossfadeDuration: cfDuration, crossfadeCurve, gaplessPro, toggleCrossfade, setCrossfadeDuration, setCrossfadeCurve, toggleGaplessPro, audioElement } = usePlayer();

  const [gaplessPlayback, setGaplessPlayback] = useState(() => localStorage.getItem('uf_gapless') !== 'false');
  const [autoplay, setAutoplay] = useState(() => localStorage.getItem('uf_autoplay') !== 'false');
  const [notifications, setNotifications] = useState(() => localStorage.getItem('uf_notifications') !== 'false');
  const [moodPushes, setMoodPushes] = useState(true);
  const [haptics, setHaptics] = useState(() => getHapticsEnabled());
  const [iosMode, setIosModeState] = useState<IosStyleMode>(() => getIosStyleMode());
  const [glassTint, setGlassTint] = useState(() => getIosGlassTint());
  const [cacheSize, setCacheSize] = useState('0 MB');
  const [showSupport, setShowSupport] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showEq, setShowEq] = useState(false);
  const [showEqPremium, setShowEqPremium] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [profileCreated, setProfileCreated] = useState<string | null>(null);
  const [streamQuality, setStreamQuality] = useState<QualityTier>(() => readQuality('uf_stream_quality', 'very_high'));
  const [downloadQuality, setDownloadQuality] = useState<QualityTier>(() => readQuality('uf_download_quality', 'very_high'));
  const [wifiOnlyDownload, setWifiOnlyDownload] = useState<boolean>(() => localStorage.getItem('uf_download_wifi_only') === 'true');
  type DeviceRow = { id: string; platform: string | null; device_info: Record<string, unknown> | null; updated_at: string | null };
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => {
    const s = readEq();
    return typeof s.playbackSpeed === 'number' ? s.playbackSpeed : 1;
  });
  const [appVersion, setAppVersion] = useState<{ versionName: string; versionCode: string }>({
    versionName: APP_RELEASE.versionName,
    versionCode: String(APP_RELEASE.versionCode),
  });
  const [deletionDeadline, setDeletionDeadline] = useState<string | null>(null);
  const cancelDeletion = useServerFn(cancelAccountDeletion);

  useEffect(() => { void getInstalledAppVersion().then(setAppVersion); }, []);

  const loadDevices = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from('device_tokens')
      .select('id, platform, device_info, updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false });
    setDevices((data as DeviceRow[] | null) || []);
  }, [user]);

  const loadProfileMeta = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from('profiles')
      .select('created_at, mood_pushes_enabled')
      .eq('user_id', user.id)
      .single();
    const row = data as { created_at?: string; mood_pushes_enabled?: boolean } | null;
    if (typeof row?.mood_pushes_enabled === 'boolean') {
      setMoodPushes(row.mood_pushes_enabled);
    }
    setProfileCreated(row?.created_at || user.created_at || null);
  }, [user]);

  useEffect(() => { loadDevices(); loadProfileMeta(); }, [loadDevices, loadProfileMeta]);

  useEffect(() => {
    if (!user) { setDeletionDeadline(null); return; }
    void supabase.from('account_deletion_requests').select('delete_after, cancelled_at, completed_at').eq('user_id', user.id).maybeSingle()
      .then(({ data }) => setDeletionDeadline(data && !data.cancelled_at && !data.completed_at ? data.delete_after : null));
  }, [user]);

  const handleCancelDeletion = async () => {
    try {
      await cancelDeletion();
      setDeletionDeadline(null);
      toast.success('Account deletion cancelled');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not cancel deletion');
    }
  };

  const removeDevice = async (id: string) => {
    if (!await confirmAction('Sign this device out of notifications?', { confirmLabel: 'Sign out' })) return;
    const { error } = await supabase.from('device_tokens').delete().eq('id', id);
    if (error) { toast.error('Failed to remove device'); return; }
    setDevices(prev => prev.filter(d => d.id !== id));
    toast.success('Device removed');
  };

  useEffect(() => {
    const calcSize = async () => {
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          let total = 0;
          for (const key of keys) {
            const cache = await caches.open(key);
            const reqs = await cache.keys();
            total += reqs.length * 50000;
          }
          if ('indexedDB' in window) {
            const estimate = await navigator.storage?.estimate();
            if (estimate?.usage) total = estimate.usage;
          }
          if (total > 1024 * 1024 * 1024) setCacheSize(`${(total / (1024 * 1024 * 1024)).toFixed(2)} GB`);
          else if (total > 1024 * 1024) setCacheSize(`${(total / (1024 * 1024)).toFixed(1)} MB`);
          else if (total > 1024) setCacheSize(`${(total / 1024).toFixed(0)} KB`);
          else setCacheSize('0 MB');
        }
      } catch { setCacheSize('0 MB'); }
    };
    calcSize();
  }, []);

  const emitPlaybackSettingsChanged = () => {
    try { window.dispatchEvent(new CustomEvent('uf-playback-settings-changed')); } catch { /* ignore */ }
  };

  const [skipSilence, setSkipSilence] = useState(() => localStorage.getItem('uf_skip_silence') === 'true');
  const motionCanvas = useMotionCanvasEnabled();
  const [bitPerfect, setBitPerfect] = useState(() => localStorage.getItem('uf_bit_perfect') === 'true');
  const bitPerfectMessages: Record<BitPerfectStatus, string> = {
    active: 'Bit-perfect on: your USB DAC gets the untouched signal',
    off: 'Bit-perfect off',
    no_usb_dac: 'Plug in a USB DAC first',
    dac_no_bit_perfect: "This DAC doesn't support bit-perfect output",
    unsupported_android: 'Needs Android 14 or newer',
    rejected: 'Android refused bit-perfect mode on this device',
  };
  const handleBitPerfect = async (val: boolean) => {
    const status = await setNativeBitPerfect(val);
    const on = val && status === 'active';
    setBitPerfect(on);
    localStorage.setItem('uf_bit_perfect', String(on));
    (val && !on ? toast.error : toast)(bitPerfectMessages[status]);
  };
  const handleSkipSilence = (val: boolean) => { setSkipSilence(val); localStorage.setItem('uf_skip_silence', String(val)); void setNativeSkipSilence(val); };
  const handleGapless = (val: boolean) => { setGaplessPlayback(val); localStorage.setItem('uf_gapless', String(val)); emitPlaybackSettingsChanged(); };
  const handleAutoplay = (val: boolean) => { setAutoplay(val); localStorage.setItem('uf_autoplay', String(val)); emitPlaybackSettingsChanged(); };
  const handleNotifications = async (val: boolean) => {
    setNotifications(val);
    localStorage.setItem('uf_notifications', String(val));
    if (!val) return;
    const capacitor = (window as CapacitorWindow).Capacitor;
    const isNative = typeof capacitor !== 'undefined' && capacitor.isNativePlatform?.() === true;
    if (isNative) {
      const { requestPushPermissionAndRegister } = await import('@/hooks/usePushRegistration');
      const result = await requestPushPermissionAndRegister();
      if (result !== 'granted') {
        setNotifications(false);
        localStorage.setItem('uf_notifications', 'false');
        if (result === 'denied') {
          // Android stops prompting after two denials — send them to settings.
          const { InnerTubePlugin } = await import('@/lib/nativePlayer');
          await InnerTubePlugin.openNotificationSettings?.().catch(() => undefined);
          toast.error('Allow notifications in the settings screen, then come back');
        } else {
          toast.error('Push notifications are not supported on this device');
        }
      } else {
        toast.success('Device registered for notifications');
      }
    } else if ('Notification' in window) {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setNotifications(false);
        localStorage.setItem('uf_notifications', 'false');
        toast.error('Notifications are blocked in your browser settings');
      } else {
        toast.success('Notifications enabled');
      }
    } else {
      setNotifications(false);
      localStorage.setItem('uf_notifications', 'false');
      toast.error('This browser does not support notifications');
    }
  };
  const handleHaptics = (val: boolean) => {
    setHaptics(val);
    setHapticsEnabled(val);           // aligns with useHaptics's storage key
    if (val) triggerHaptic('selection'); // instant confirmation buzz
  };

  const handlePlaybackSpeed = (speed: number) => {
    if (!isPremium) {
      toast.error('Playback Speed is a Premium feature');
      navigate('/premium');
      return;
    }
    setPlaybackSpeed(speed);
    writeEq({ playbackSpeed: speed });
    if (isNativePlayerAvailable()) {
      void setNativePlaybackSpeed(speed);
    } else if (audioElement) {
      try { audioElement.playbackRate = speed; playerProgressStore.setRate(speed); } catch { /* ignore */ }
    }
  };


  const handleStreamQuality = (v: QualityTier) => {
    setStreamQuality(v);
    localStorage.setItem('uf_stream_quality', v);
    emitPlaybackSettingsChanged();
    emitPrefsChanged();
    // Cached URLs were resolved at the previous bitrate — drop them so the new
    // tier takes effect on the next track (and the next resolve of this one).
    void import('@/lib/musicIndexer').then((m) => m.clearStreamCache()).catch(() => undefined);
    toast.success(`Streaming quality: ${QUALITY_OPTIONS.find(o => o.id === v)?.label}`);
  };

  const handleDownloadQuality = (v: QualityTier) => {
    setDownloadQuality(v);
    localStorage.setItem('uf_download_quality', v);
    emitPrefsChanged();
    toast.success(`Download quality: ${QUALITY_OPTIONS.find(o => o.id === v)?.label}`);
  };
  const handleWifiOnly = (v: boolean) => {
    setWifiOnlyDownload(v);
    localStorage.setItem('uf_download_wifi_only', String(v));
    emitPrefsChanged();
    toast.success(v ? 'Downloads limited to Wi-Fi' : 'Downloads allowed on any network');
  };
  const handleResetPlayback = () => {
    // Reset speed directly (never route a free user to /premium from a reset).
    setPlaybackSpeed(1);
    writeEq({ playbackSpeed: 1 });
    if (audioElement) { try { audioElement.playbackRate = 1; } catch { /* ignore */ } }
    playerProgressStore.setRate(1);
    if (isNativePlayerAvailable()) void setNativePlaybackSpeed(1);
    handleGapless(true);

    handleAutoplay(true);
    if (cfEnabled) toggleCrossfade();
    if (gaplessPro) toggleGaplessPro();
    setCrossfadeDuration(6);
    setCrossfadeCurve('equal-power');
    if (isNativePlayerAvailable()) void setNativePlaybackSpeed(1);
    handleStreamQuality('high');
    toast.success('Playback settings restored');
  };

  const handleClearCache = async () => {
    if (!await confirmAction('Clear cached artwork, streams and previews on this device?', { confirmLabel: 'Clear' })) return;
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('indexedDB' in window) {
        const dbs = await indexedDB.databases?.() || [];
        // Never delete offline downloads; only disposable caches.
        const KEEP = new Set(['MusicAppOffline']);
        await Promise.all(dbs.filter((db) => db.name && !KEEP.has(db.name)).map((db) => new Promise<void>((resolve) => {
          const req = indexedDB.deleteDatabase(db.name!);
          req.onsuccess = req.onerror = req.onblocked = () => resolve();
        })));
      }
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('audio_cache_') || key.startsWith('img_cache_'))) {
          localStorage.removeItem(key);
        }
      }
      setCacheSize('0 MB');
      toast.success('Cache cleared successfully');
    } catch { toast.error('Failed to clear cache'); }
  };

  return (
    <PageTransition>
      <SEOHead
        title="Settings — Univers Flow"
        description="Tune playback, audio quality, notifications and storage controls inside your Univers Flow account."
        keywords="Univers Flow settings, music app preferences, audio quality, notifications"
      />
      <div className="ethereal-page h-[100dvh] flex flex-col overflow-hidden">
        <header
          className="flex-shrink-0 z-30 px-2 pt-3 pb-2 flex items-center safe-area-pt"
          style={{
            background: 'hsl(var(--background) / 0.85)',
            backdropFilter: 'blur(40px)',
            WebkitBackdropFilter: 'blur(40px)',
          }}
        >
          <button onClick={() => navigate(-1)} className="flex items-center gap-0.5 px-2 py-2 -ml-1 text-primary">
            <ChevronLeft className="w-5 h-5" />
            <span className="text-sm">Back</span>
          </button>
          <h1 className="ethereal-title text-sm font-semibold absolute left-1/2 -translate-x-1/2">Settings</h1>
        </header>

        <main className="flex-1 overflow-y-auto px-4 pt-3 pb-32 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>

          {/* ============ 1. ACCOUNT ============ */}
          <Section label="Account">
            {/* Always-visible summary card (never blank, even when email is verified) */}
            <div className="px-4 pt-4 pb-3 border-b border-white/5">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-2xl bg-primary/15 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-white/40">Signed in as</p>
                  <p className="text-sm font-medium truncate mt-0.5">{user?.email || 'Guest'}</p>
                  <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                    {isPremium ? (
                      <PremiumBadge size="xs" />
                    ) : (
                      <span className="text-[9px] font-black uppercase tracking-[0.2em] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-white/60">Free</span>
                    )}
                    {emailVerified ? (
                      <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.2em] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                        <CheckCircle2 className="w-2.5 h-2.5" /> Verified
                      </span>
                    ) : (
                      <span className="text-[9px] font-black uppercase tracking-[0.2em] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400">Unverified</span>
                    )}
                    <span className="text-[9px] font-black uppercase tracking-[0.2em] text-white/40">· {monthsBetween(profileCreated)}</span>
                  </div>
                </div>
              </div>
              {/* Keep verify-flow logic nested here — renders inline verify controls if unverified, nothing if verified. */}
              {!emailVerified && (
                <div className="mt-3">
                  <EmailVerificationCard compact />
                </div>
              )}
            </div>
            <Row icon={<KeyRound className="w-4 h-4" />} label="Change Password" chevron onClick={() => setShowPassword(true)} />
            {deletionDeadline ? (
              <Row icon={<Trash2 className="w-4 h-4" />} label="Cancel Account Deletion" sub={`Scheduled for ${new Date(deletionDeadline).toLocaleDateString()}`} destructive chevron last onClick={() => { void handleCancelDeletion(); }} />
            ) : (
              <Row icon={<Trash2 className="w-4 h-4" />} label="Delete Account" sub="Seven-day recovery period" destructive chevron last onClick={() => setShowDelete(true)} />
            )}
          </Section>

          {/* ============ 2. PLAYBACK ============ */}
          <Section label="Playback">
            {/* Crossfade */}
            <div className="px-4 py-3 border-b border-white/5">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-3">
                  <Waves className="w-4 h-4 text-primary" />
                  <span className="text-sm">Crossfade</span>
                  {!isPremium && <Crown className="w-3 h-3 text-primary" fill="currentColor" />}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-primary font-medium">{!isPremium ? 'Pro' : cfEnabled ? `${cfDuration}s` : 'Off'}</span>
                  <Switch
                    checked={cfEnabled}
                    onCheckedChange={() => {
                      if (!isPremium) { toast.error('Crossfade is a Premium feature'); navigate('/premium'); return; }
                      toggleCrossfade();
                    }}
                    className="data-[state=checked]:bg-primary scale-90"
                    aria-label="Toggle crossfade"
                  />
                </div>
              </div>
              {cfEnabled && (
                <Slider value={[cfDuration]} onValueChange={([val]) => setCrossfadeDuration(val)} max={12} step={1} className="[&_[role=slider]]:w-5 [&_[role=slider]]:h-5" />
              )}
            </div>

            {/* Crossfade Curve */}
            <div className="px-4 py-3 border-b border-white/5">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-3">
                  <Waves className="w-4 h-4 text-primary" />
                  <span className="text-sm">Crossfade Curve</span>
                </div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-primary">Pro</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {([
                  { id: 'linear', label: 'Linear' },
                  { id: 'equal-power', label: 'DJ' },
                  { id: 'smooth', label: 'Smooth' },
                  { id: 'exponential', label: 'Punch' },
                ] as const).map((c) => {
                  const active = crossfadeCurve === c.id;
                  return (
                    <button
                      key={c.id}
                      onClick={() => {
                        if (!isPremium) { navigate('/premium'); return; }
                        setCrossfadeCurve(c.id);
                        toast.success(`${c.label} curve applied`);
                      }}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        active ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-foreground/70 active:bg-muted'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <Row
              icon={<Zap className="w-4 h-4" />}
              label="Gapless Pro"
              sub="Bit-perfect transitions on premium"
              right={
                <Switch
                  checked={gaplessPro}
                  onCheckedChange={() => { if (!isPremium) { navigate('/premium'); return; } toggleGaplessPro(); }}
                  className="data-[state=checked]:bg-primary scale-90"
                  aria-label="Toggle Gapless Pro"
                />
              }
            />
            <Row
              icon={<Repeat className="w-4 h-4" />}
              label="Gapless Playback"
              right={<Switch checked={gaplessPlayback} onCheckedChange={handleGapless} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle gapless playback" />}
            />
            {isNativePlayerAvailable() && (
              <Row
                icon={<Repeat className="w-4 h-4" />}
                label="Skip Silence"
                sub="Skip dead air at the start and end of songs"
                right={<Switch checked={skipSilence} onCheckedChange={handleSkipSilence} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle skip silence" />}
              />
            )}
            {isNativePlayerAvailable() && (
              <Row
                icon={<Repeat className="w-4 h-4" />}
                label="Bit-Perfect USB DAC"
                sub="Send untouched audio to a USB DAC (Android 14+)"
                right={<Switch checked={bitPerfect} onCheckedChange={(v) => void handleBitPerfect(v)} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle bit-perfect USB DAC output" />}
              />
            )}
            <Row
              icon={<PlayCircle className="w-4 h-4" />}
              label="Motion Canvas"
              sub="Animated cover art in the full-screen player"
              right={<Switch checked={motionCanvas} onCheckedChange={setMotionCanvasEnabled} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle motion canvas" />}
            />
            <Row
              icon={<PlayCircle className="w-4 h-4" />}
              label="Autoplay"
              sub="Keep the queue rolling when it ends"
              right={<Switch checked={autoplay} onCheckedChange={handleAutoplay} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle autoplay" />}
            />

            {/* Streaming quality */}
            <div className="px-4 pt-3 pb-1 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Radio className="w-4 h-4 text-primary" />
                <span className="text-sm">Streaming Quality</span>
              </div>
              <span className="text-[11px] text-white/50">{QUALITY_OPTIONS.find(o => o.id === streamQuality)?.hint}</span>
            </div>
            <QualitySelector value={streamQuality} onChange={handleStreamQuality} />

            {/* Playback speed */}
            <div className="px-4 py-3 border-b border-white/5">

              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-3">
                  <Gauge className="w-4 h-4 text-primary" />
                  <span className="text-sm">Playback Speed</span>
                  {!isPremium && <Crown className="w-3 h-3 text-primary" fill="currentColor" />}
                </div>
                <span className="text-sm text-primary font-medium">
                  {isPremium ? `${playbackSpeed.toFixed(2)}x` : 'Pro'}
                </span>
              </div>
              <div className={`grid grid-cols-5 gap-1.5 ${!isPremium ? 'opacity-50' : ''}`}>
                {[0.75, 1, 1.25, 1.5, 2].map((s) => (
                  <button
                    key={s}
                    onClick={() => handlePlaybackSpeed(s)}
                    aria-disabled={!isPremium}
                    className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      isPremium && playbackSpeed === s ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-foreground/70 active:bg-muted'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
              {!isPremium && (
                <button
                  onClick={() => navigate('/premium')}
                  className="mt-2 text-[11px] text-primary font-medium"
                >
                  Unlock with Premium
                </button>
              )}
            </div>

            <Row
              icon={<Sliders className="w-4 h-4" />}
              label="Equalizer & Effects"
              sub="Studio presets, 10-band EQ & effects"
              chevron
              onClick={() => { if (!isPremium) { setShowEqPremium(true); return; } setShowEq(true); }}
            />

            <Row icon={<RotateCcw className="w-4 h-4" />} label="Reset Playback Settings" chevron last onClick={handleResetPlayback} />
          </Section>

          <Section label="Premium Studio">
            <Row
              icon={<Bookmark className="w-4 h-4" />}
              label="Memory Tape"
              sub="Replay the exact seconds you saved"
              chevron
              onClick={() => navigate('/moments')}
            />
            <Row
              icon={<AudioLines className="w-4 h-4" />}
              label="Stem Lab"
              sub="Remix vocals and backing live"
              chevron
              last
              onClick={() => navigate('/stemlab')}
            />
          </Section>

          {/* ============ 3. DOWNLOADS ============ */}
          <Section label="Downloads">
            <div className="px-4 pt-3 pb-1 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Download className="w-4 h-4 text-primary" />
                <span className="text-sm">Download Quality</span>
              </div>
              <span className="text-[11px] text-white/50">{QUALITY_OPTIONS.find(o => o.id === downloadQuality)?.hint}</span>
            </div>
            <QualitySelector value={downloadQuality} onChange={handleDownloadQuality} />
            <Row
              icon={<Wifi className="w-4 h-4" />}
              label="Download over Wi-Fi only"
              sub="Skip downloads on mobile data"
              right={<Switch checked={wifiOnlyDownload} onCheckedChange={handleWifiOnly} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle wifi only downloads" />}
              last
            />
          </Section>

          {/* ============ 5. DEVICES ============ */}
          <Section label="Devices">
            {devices.length === 0 && (
              <div className="px-4 py-4 flex items-center gap-3">
                <Smartphone className="w-4 h-4 text-white/30" />
                <p className="text-xs text-white/40">No devices registered for notifications.</p>
              </div>
            )}
            {devices.map((d, idx) => {
              const info = (d.device_info || {}) as Record<string, unknown>;
              const label = String(info.model || info.name || d.platform || 'Device');
              const seen = d.updated_at ? new Date(d.updated_at).toLocaleDateString() : '—';
              const last = idx === devices.length - 1;
              return (
                <div key={d.id} className={`px-4 py-3 flex items-center gap-3 ${last ? '' : 'border-b border-white/5'}`}>
                  <Smartphone className="w-4 h-4 text-primary shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm truncate">{label}</p>
                    <p className="text-[11px] text-white/40">{d.platform || 'device'} · last seen {seen}</p>
                  </div>
                  <button onClick={() => removeDevice(d.id)} className="text-xs text-destructive font-medium px-2 py-1 rounded-md active:bg-destructive/10">Remove</button>
                </div>
              );
            })}
          </Section>

          {/* ============ 6. NOTIFICATIONS ============ */}
          <Section label="Appearance">
            <div className="px-4 py-4 space-y-3">
              <div className="flex items-center gap-3">
                <Smartphone className="w-4 h-4 text-primary shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">Theme</p>
                  <p className="text-[11px] text-white/40">Pick how the app looks and moves</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
                {([
                  { id: 'off' as IosStyleMode, label: 'Default', sub: 'Univers Flow dark' },
                  { id: 'classic' as IosStyleMode, label: 'iOS Classic', sub: 'Fonts & lists' },
                  { id: 'glass' as IosStyleMode, label: 'iOS Glass', sub: 'Latest liquid look' },
                ]).map((opt) => {
                  const active = iosMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => { setIosModeState(opt.id); setIosStyleMode(opt.id); triggerHaptic('selection'); }}
                      className={`rounded-2xl border px-2 py-3 text-center transition-all active:scale-95 ${
                        active
                          ? 'border-primary/70 bg-primary/15 shadow-[0_0_20px_-6px_hsl(var(--primary)/0.5)]'
                          : 'border-white/10 bg-white/[0.04]'
                      }`}
                    >
                      <span className={`block h-8 w-8 mx-auto mb-1.5 rounded-full border ${
                        opt.id === 'off'
                          ? 'bg-black border-white/20'
                          : opt.id === 'classic'
                            ? 'bg-gradient-to-b from-zinc-700 to-zinc-900 border-white/25'
                            : 'bg-gradient-to-br from-rose-400/70 via-violet-400/50 to-cyan-300/50 border-white/40'
                      }`} />
                      <p className={`text-xs font-semibold ${active ? 'text-primary' : ''}`}>{opt.label}</p>
                      <p className="text-[10px] text-white/40 leading-tight mt-0.5">{opt.sub}</p>
                    </button>
                  );
                })}
              </div>
              {iosMode === 'glass' && (
                <div className="pt-1">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs text-white/60">Glass tint</p>
                    <p className="text-[11px] text-white/40">{glassTint < 34 ? 'Clear' : glassTint > 66 ? 'Tinted' : 'Balanced'}</p>
                  </div>
                  <Slider
                    value={[glassTint]}
                    min={0}
                    max={100}
                    step={1}
                    onValueChange={([v]) => { setGlassTint(v); setIosGlassTint(v); }}
                    aria-label="Glass tint"
                  />
                  <div className="flex justify-between mt-1">
                    <span className="text-[10px] text-white/35">Clear</span>
                    <span className="text-[10px] text-white/35">Tinted</span>
                  </div>
                </div>
              )}
            </div>
          </Section>

          <Section label="Notifications">
            <Row
              icon={<Bell className="w-4 h-4" />}
              label="Push Notifications"
              right={<Switch checked={notifications} onCheckedChange={handleNotifications} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle push notifications" />}
            />
            <Row
              icon={<Music2 className="w-4 h-4" />}
              label="Smart Mood Picks"
              sub="A daily song that matches your vibe"
              right={
                <Switch
                  checked={moodPushes}
                  onCheckedChange={async (val) => {
                    setMoodPushes(val);
                    const { data: { user: u } } = await supabase.auth.getUser();
                    if (u) {
                      const { error } = await supabase.from('profiles').update({ mood_pushes_enabled: val }).eq('user_id', u.id);
                      if (error) {
                        setMoodPushes(!val);
                        toast.error('Could not update Smart Mood Picks');
                      }
                    }
                  }}
                  className="data-[state=checked]:bg-primary scale-90"
                  aria-label="Toggle Smart Mood Picks"
                />
              }
            />
            <Row
              icon={<Vibrate className="w-4 h-4" />}
              label="Haptic Feedback"
              right={<Switch checked={haptics} onCheckedChange={handleHaptics} className="data-[state=checked]:bg-primary scale-90" aria-label="Toggle haptic feedback" />}
              last
            />
          </Section>

          {/* ============ 8. SUPPORT ============ */}
          <Section label="Support">
            <Row
              icon={<Crown className="w-4 h-4" />}
              label={isPremium ? 'Manage Subscription' : 'Upgrade to Premium'}
              chevron
              onClick={() => navigate(isPremium ? '/subscription' : '/premium')}
            />
            <Row icon={<MessageSquare className="w-4 h-4" />} label="Contact Support" chevron onClick={() => setShowSupport(true)} />
            <Row icon={<Flag className="w-4 h-4" />} label="Report a Problem" sub="Bugs, content issues, suggestions" chevron onClick={() => setShowReport(true)} />
            <Row icon={<HelpCircle className="w-4 h-4" />} label="Help & FAQs" sub="Answers to common questions" chevron last onClick={() => navigate('/support')} />

          </Section>

          {/* ============ 9. STORAGE ============ */}
          <Section label="Storage">
            <Row
              icon={<HardDrive className="w-4 h-4" />}
              label="Clear Cache"
              destructive
              right={<span className="text-xs text-muted-foreground">{cacheSize}</span>}
              onClick={handleClearCache}
              last
            />
          </Section>

          {/* ============ 10. LEGAL ============ */}
          <Section label="Legal">
            <Row icon={<FileText className="w-4 h-4" />} label="Terms of Service" chevron onClick={() => navigate('/legal/terms')} />
            <Row icon={<ShieldCheck className="w-4 h-4" />} label="Privacy Policy" chevron onClick={() => navigate('/legal/privacy')} />
            <Row icon={<Trash2 className="w-4 h-4" />} label="Account Deletion" chevron last onClick={() => navigate('/legal/delete-account')} />
          </Section>

          {/* ============ 11. ABOUT ============ */}
          <Section label="About">
            <SettingsUpdateButton />
            <Row icon={<Info className="w-4 h-4" />} label="Version" right={<span className="text-sm text-muted-foreground">{appVersion.versionName}</span>} />
            <Row icon={<Info className="w-4 h-4" />} label="Build" right={<span className="text-sm text-muted-foreground">{appVersion.versionCode} · {APP_RELEASE.builtOn}</span>} last />
          </Section>
        </main>

        <BottomNav />
        <SupportChatModal isOpen={showSupport} onClose={() => setShowSupport(false)} />
        <ReportProblemModal isOpen={showReport} onClose={() => setShowReport(false)} />
        {showEq && <EqualizerModal isOpen={showEq} onClose={() => setShowEq(false)} />}
        {showEqPremium && (
          <PremiumLockOverlay
            title="Studio Equalizer"
            description="Premium unlocks instant presets, 10-band tuning, stems controls, bass, reverb, and spatial audio."
            onClose={() => setShowEqPremium(false)}
          />
        )}
        <ChangePasswordModal isOpen={showPassword} onClose={() => setShowPassword(false)} />
        <DeleteAccountModal isOpen={showDelete} onClose={() => setShowDelete(false)} />
      </div>
    </PageTransition>
  );
};

export default Settings;
