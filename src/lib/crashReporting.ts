import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase } from '@/integrations/supabase/client';
import { parseCrashReports, safeCrashStack, type CrashReport } from '@/lib/crashPayload';

const NativeReports = registerPlugin<{
  pending(): Promise<{ reports: unknown }>;
  acknowledge(options: { ids: string[] }): Promise<void>;
}>('CrashReports');
const KEY = 'uf:apk-crash-outbox-v1';
let installed = false;
let flushing = false;
let queue: CrashReport[] = [];
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(queue)); } catch { /* full disk */ } };

export function reportApkCrash(error: unknown) {
  if (!Capacitor.isNativePlatform()) return;
  const name = error instanceof Error ? error.name.replace(/[^\w.$]/g, '').slice(0, 120) : 'UnhandledRejection';
  const stack = error instanceof Error ? safeCrashStack(error.stack ?? '') : '';
  // Window listeners and Sentry can observe the same exception.
  if (queue.some(r => r.name === name && r.stack === stack && Date.now() - r.timestamp < 10000)) return;
  queue.push({ id: crypto.randomUUID(), timestamp: Date.now(), name, stack, version: 'webview', thread: 'webview' });
  queue = queue.slice(-20);
  persist();
  void flushApkCrashes();
}

export async function flushApkCrashes() {
  if (flushing || !Capacitor.isNativePlatform()) return;
  flushing = true;
  try {
    let native: CrashReport[] = [];
    try { native = parseCrashReports((await NativeReports.pending()).reports); } catch { /* older APK */ }
    for (const report of [...native, ...queue]) {
      const { error } = await supabase.from('perf_events').insert({
        id: report.id,
        user_id: null,
        event_type: report.thread === 'webview' ? 'apk_webview_crash' : 'apk_native_crash',
        severity: 'error',
        source: 'android',
        message: report.name.slice(0, 120),
        route: null,
        details: {
          occurred_at: new Date(report.timestamp).toISOString(),
          version: report.version.slice(0, 100),
          thread: report.thread.slice(0, 40),
          stack: safeCrashStack(report.stack),
        },
        user_agent: 'UniversFlow Android',
      });
      // Stable UUIDs make restart/ack retries idempotent; an existing report
      // must not appear twice if the network dropped after a successful write.
      if (error && error.code !== '23505') break;
      if (native.some(r => r.id === report.id)) await NativeReports.acknowledge({ ids: [report.id] });
      queue = queue.filter(r => r.id !== report.id);
      persist();
    }
  } catch { /* keep the outbox intact for next launch/reconnect */ }
  finally { flushing = false; }
}

export function initApkCrashReporting() {
  if (installed || typeof window === 'undefined' || !Capacitor.isNativePlatform()) return;
  installed = true;
  try { queue = parseCrashReports(JSON.parse(localStorage.getItem(KEY) ?? '[]')); } catch { queue = []; }
  window.addEventListener('error', event => { if (event.error) reportApkCrash(event.error); });
  window.addEventListener('unhandledrejection', event => reportApkCrash(event.reason));
  window.addEventListener('online', () => { void flushApkCrashes(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushApkCrashes();
  });
  window.setInterval(() => { void flushApkCrashes(); }, 60000);
  void flushApkCrashes();
}