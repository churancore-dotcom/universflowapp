/**
 * Android's native player cannot read WebView blob URLs. A failed file repair
 * must leave the stored blob available for a later retry without advertising
 * it as a playable offline file.
 */
export function restoredOfflineAudioUrl(
  isNative: boolean,
  nativeUrl: string | null,
  createBlobUrl: () => string,
): string | null {
  if (isNative) return nativeUrl;
  return nativeUrl ?? createBlobUrl();
}
