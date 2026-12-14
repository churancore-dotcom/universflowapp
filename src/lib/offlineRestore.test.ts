import { describe, expect, it, vi } from 'vitest';
import { restoredOfflineAudioUrl } from './offlineRestore';
import { clearOfflineUrlRegistry, getOfflineUrl, registerOfflineUrl, unregisterOfflineUrl } from './offlineUrlRegistry';

describe('offline download restoration', () => {
  it('never exposes a blob URL to Android when native file repair fails', () => {
    const createBlobUrl = vi.fn(() => 'blob:unplayable-on-android');
    expect(restoredOfflineAudioUrl(true, null, createBlobUrl)).toBeNull();
    expect(createBlobUrl).not.toHaveBeenCalled();
  });

  it('uses a repaired native file and preserves browser blob restoration', () => {
    expect(restoredOfflineAudioUrl(true, 'file:///song.m4a', () => 'blob:unused')).toBe('file:///song.m4a');
    expect(restoredOfflineAudioUrl(false, null, () => 'blob:browser')).toBe('blob:browser');
  });

  it('unregisters revoked URLs without erasing a newer owner', () => {
    clearOfflineUrlRegistry();
    registerOfflineUrl('song-1', 'blob:old');
    unregisterOfflineUrl('song-1', 'blob:other');
    expect(getOfflineUrl('song-1')).toBe('blob:old');
    unregisterOfflineUrl('song-1', 'blob:old');
    expect(getOfflineUrl('song-1')).toBeNull();
  });
});
