# APK crash capture

- Install the fatal Java/Kotlin handler in Application, before activity/service creation; persist only exception class and frames, then delegate to Android's existing handler. This preserves fatal handling and avoids recording private messages. Native signals and ANRs require a separate crash SDK.
- Read bridge seek milliseconds through BridgeSeekPosition, not PluginCall.getLong: Android JSON uses Integer for ordinary song positions, so getLong silently rejects them. Reject seeks without an active player instead of acknowledging no-ops.- Pausing with a room/reverb active ducks only the room input (StemAudioProcessor.beginTail) and lets the wet tail ring ~2.6 s before the real pause and a seek back to the stop point; resume/stop/skip/play cancel the tail, matching the web hall-like stop.
- Bass shelf headroom is trimmed only 30% (EQ bands 70%) before the limiter, so bass boosts stay louder instead of reading as a volume drop.
