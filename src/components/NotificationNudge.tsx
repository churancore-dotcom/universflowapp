// A gentle, dismissible card asking APK listeners who blocked notifications to
// turn them back on. Android stops showing the system prompt after two
// denials, so "Turn on" opens the app's notification settings in that case.
import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Bell, X } from 'lucide-react';

const DISMISS_KEY = 'uf_notif_nudge_dismissed_at';
const OPENS_KEY = 'uf_notif_nudge_opens';
const SNOOZE_MS = 5 * 24 * 60 * 60 * 1000;

export default function NotificationNudge() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Capacitor.isNativePlatform?.() !== true) return;
    if (localStorage.getItem('uf_notifications') === 'false') return;
    const opens = Number(localStorage.getItem(OPENS_KEY) || '0') + 1;
    localStorage.setItem(OPENS_KEY, String(opens));
    let cancelled = false;
    let resumeHandle: { remove: () => void } | null = null;

    const check = async () => {
      const { PushNotifications } = await import('@capacitor/push-notifications');
      const perm = await PushNotifications.checkPermissions();
      if (cancelled) return;
      if (perm.receive === 'granted') {
        if (visible) {
          setVisible(false);
          const { requestPushPermissionAndRegister } = await import('@/hooks/usePushRegistration');
          void requestPushPermissionAndRegister();
        }
        return;
      }
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || '0');
      // Skip the very first launch: the system prompt already asked there.
      if (opens >= 2 && Date.now() - dismissedAt > SNOOZE_MS) setVisible(true);
    };

    const timer = window.setTimeout(() => { void check().catch(() => undefined); }, 4000);
    void import('@capacitor/app').then(({ App }) =>
      App.addListener('resume', () => { void check().catch(() => undefined); }),
    ).then((h) => { if (cancelled) h.remove(); else resumeHandle = h; }).catch(() => undefined);

    return () => { cancelled = true; window.clearTimeout(timer); resumeHandle?.remove(); };
  }, [visible]);

  if (!visible) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setVisible(false);
  };

  const turnOn = async () => {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    const perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      const { requestPushPermissionAndRegister } = await import('@/hooks/usePushRegistration');
      if ((await requestPushPermissionAndRegister()) === 'granted') { setVisible(false); return; }
    }
    const { InnerTubePlugin } = await import('@/lib/nativePlayer');
    await InnerTubePlugin.openNotificationSettings?.().catch(() => undefined);
  };

  return (
    <div className="mt-2 flex items-center gap-3 rounded-2xl border border-white/10 bg-black p-3 shadow-lg">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Bell className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">Don't miss new drops</p>
        <p className="text-xs text-muted-foreground">Get alerts for new releases from artists you love.</p>
      </div>
      <button onClick={() => void turnOn()} className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
        Turn on
      </button>
      <button onClick={dismiss} aria-label="Not now" className="shrink-0 p-1 text-muted-foreground">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
