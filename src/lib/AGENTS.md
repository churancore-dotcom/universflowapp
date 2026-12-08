# Release fetching and APK telemetry

- Align New Releases query and memory/disk freshness with `releaseRefreshPolicy`; bounded device workers verify upload dates per release to prevent stale polling and request floods.
- APK crashes use a bounded, stack-only persistent outbox and stable UUIDs in the existing telemetry table; acknowledge native reports only after successful or already-delivered writes so offline restarts cannot silently discard them.- Playlist covers stay device-local per account; playlist/recap share cards are static PNGs (renderListCard).
