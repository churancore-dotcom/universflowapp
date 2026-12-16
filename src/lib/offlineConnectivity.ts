import { Capacitor } from '@capacitor/core';

type Connection = { connected: boolean };
type Listener = { remove: () => Promise<void> };
type NativeNetwork = {
  getStatus: () => Promise<Connection>;
  addListener: (event: 'networkStatusChange', callback: (status: Connection) => void) => Promise<Listener>;
};

/** Bundled localhost assets prove the shell exists, not that internet exists. */
export function monitorOfflineConnectivity(
  onChange: (offline: boolean) => void,
  browser: Pick<Window, 'addEventListener' | 'removeEventListener'> & { navigator: { onLine: boolean } },
  loadNative?: () => Promise<NativeNetwork>,
  onReady?: () => void,
  readyTimeoutMs = 1500,
): () => void {
  let stopped = false;
  let ready = false;
  const markReady = () => {
    if (ready || stopped) return;
    ready = true;
    onReady?.();
  };
  let nativeActive = false;
  let listener: Listener | undefined;
  let revision = 0;
  const publish = (connected: boolean) => { if (!stopped) onChange(!connected); };
  const online = () => { if (!nativeActive) publish(true); };
  const offline = () => publish(false);
  publish(browser.navigator.onLine);
  // Browser-only sessions are ready immediately. A definite browser-offline
  // result can also open downloads without waiting for the native plugin.
  if (!loadNative || !browser.navigator.onLine) markReady();
  browser.addEventListener('online', online);
  browser.addEventListener('offline', offline);

  // The native plugin can stall or never answer (a rejected listener
  // registration never settles in Capacitor). Startup must not wait on it:
  // after a short grace period the browser's answer opens the app, and the
  // native answer still corrects it whenever it arrives.
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  if (loadNative) {
    readyTimer = setTimeout(markReady, readyTimeoutMs);
    void (async () => {
      try {
        const network = await loadNative();
        if (stopped) return;
        // Not awaited before the status read: listening and reading are
        // independent, so a stuck registration cannot block the first answer.
        void Promise.resolve()
          .then(() => network.addListener('networkStatusChange', (status) => {
            revision += 1;
            nativeActive = true;
            publish(status.connected);
            markReady();
          }))
          .then((handle) => {
            if (stopped) void handle.remove().catch(() => {});
            else listener = handle;
          })
          .catch(() => { /* status read below still answers */ });
        const beforeRead = revision;
        const status = await network.getStatus();
        if (revision === beforeRead) {
          nativeActive = true;
          publish(status.connected);
        }
        markReady();
      } catch { markReady(); /* Browser connectivity remains available if the plugin fails. */ }
    })();
  }

  return () => {
    stopped = true;
    if (readyTimer) clearTimeout(readyTimer);
    browser.removeEventListener('online', online);
    browser.removeEventListener('offline', offline);
    if (listener) void listener.remove().catch(() => {});
  };
}

export function watchOfflineConnectivity(onChange: (offline: boolean) => void, onReady?: () => void) {
  return monitorOfflineConnectivity(
    onChange,
    window,
    // Never resolve a promise with the plugin object itself: Capacitor plugins
    // answer every property, so the promise treats it as a "then-able", calls
    // a native `then` that does not exist, and never settles.
    Capacitor.isNativePlatform()
      ? () => import('@capacitor/network').then(({ Network }) => ({
          getStatus: () => Network.getStatus(),
          addListener: (event, callback) => Network.addListener(event, callback),
        }))
      : undefined,
    onReady,
  );
}