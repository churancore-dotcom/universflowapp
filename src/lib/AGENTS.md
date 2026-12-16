# Release fetching and APK telemetry

- Align New Releases query and memory/disk freshness with `releaseRefreshPolicy`; bounded device workers verify upload dates per release to prevent stale polling and request floods.
- APK crashes use a bounded, stack-only persistent outbox and stable UUIDs in the existing telemetry table; acknowledge native reports only after successful or already-delivered writes so offline restarts cannot silently discard them.- Playlist covers stay device-local per account; playlist/recap share cards are static PNGs (renderListCard).

- Queue helpers preserve active playback; Play Next overrides shuffle so explicit choices win.
- Playlist reorder saves atomically against owner-checked expected row IDs to reject stale writes; reads use position, added_at, then id.
- Sound vibes set speed+pitch together via effectivePlayback (tape style).
- Discover shelf seeds from saved + recently played songs and never shows songs the listener already knows (discoveryShelf).

- Primary navigation uses navigation.ts for aliases and reselect scrolling; stable main-scrollable-area IDs and usePageScroll restore lazy listener content per history entry with a bounded session-only cache, never affecting sheets.

- Never resolve a promise (or return from an async function) with a Capacitor plugin object: its proxy answers `then`, so the promise never settles. Return a plain wrapper of the methods used; startup waits on native answers must also have a time limit.

- Crossfeed, balance and mono run in one output stage after all spatial effects and before the limiter; gain maths is shared (`outputStage.ts` mirrored in `OutputStage.kt`) and crossfeed rests under 9D/Be There to avoid doubled ear bleed.
