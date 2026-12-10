import { useSyncExternalStore } from 'react';

const KEY = 'uf_motion_canvas';
const listeners = new Set<() => void>();

function read(): boolean {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem(KEY) !== 'false';
}

export function setMotionCanvasEnabled(enabled: boolean): void {
  localStorage.setItem(KEY, String(enabled));
  listeners.forEach((l) => l());
}

/** Motion Canvas is on by default; off restores the still cover. */
export function useMotionCanvasEnabled(): boolean {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    read,
    () => true,
  );
}
