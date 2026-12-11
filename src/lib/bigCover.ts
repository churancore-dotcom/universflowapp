import { useSyncExternalStore } from 'react';

const KEY = 'uf_big_cover';
const listeners = new Set<() => void>();

function read(): boolean {
  if (typeof window === 'undefined') return true;
  try { return window.localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

export function setBigCoverEnabled(enabled: boolean): void {
  try { window.localStorage.setItem(KEY, enabled ? '1' : '0'); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useBigCoverEnabled(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    read,
    () => true,
  );
}
