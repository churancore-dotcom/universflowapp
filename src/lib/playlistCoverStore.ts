/**
 * Custom playlist cover art kept only on this device (never uploaded).
 * Images are resized to 512px JPEG and stored per account + playlist.
 */
const key = (userId: string | null | undefined, playlistId: string) =>
  `uf:playlist-cover:${userId ?? 'guest'}:${playlistId}`;
const EVENT = 'uf:playlist-cover-changed';

export function getLocalPlaylistCover(userId: string | null | undefined, playlistId: string): string | null {
  if (typeof window === 'undefined') return null;
  try { return localStorage.getItem(key(userId, playlistId)); } catch { return null; }
}

export function clearLocalPlaylistCover(userId: string | null | undefined, playlistId: string) {
  try { localStorage.removeItem(key(userId, playlistId)); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: playlistId }));
}

export function onPlaylistCoverChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

export async function setLocalPlaylistCover(userId: string | null | undefined, playlistId: string, file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Pick an image file');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not read that image'));
      i.src = url;
    });
    const S = 512;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d')!;
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
    const data = c.toDataURL('image/jpeg', 0.85);
    localStorage.setItem(key(userId, playlistId), data);
    window.dispatchEvent(new CustomEvent(EVENT, { detail: playlistId }));
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
