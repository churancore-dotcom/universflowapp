# APK crash capture

- Install the fatal Java/Kotlin handler in Application, before activity/service creation; persist only exception class and frames, then delegate to Android's existing handler. This preserves fatal handling and avoids recording private messages. Native signals and ANRs require a separate crash SDK.
- Read bridge seek milliseconds through BridgeSeekPosition, not PluginCall.getLong: Android JSON uses Integer for ordinary song positions, so getLong silently rejects them. Reject seeks without an active player instead of acknowledging no-ops.
# Studio Spaces

- Car, Living room and Cinema spaces have no recording and use the physical room model; never describe them as recorded. "Be There" (`SpeakerStage.kt`) renders the dry mix through two virtual ±30° speakers before the room, only while a space is held and 9D is off, with the near-ear response half-blended to an impulse so the song's tone stays within about 3 dB.
