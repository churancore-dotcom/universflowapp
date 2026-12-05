// Keep query refresh and both source caches aligned; a faster UI poll must
// never just read an older source cache again.
export const RELEASE_REFRESH_MS = 2 * 60 * 1000;
export const RELEASE_EMPTY_RETRY_MS = 60 * 1000;