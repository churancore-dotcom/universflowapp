# APK audio-quality scope check

## Listener rule
Equalizer changes should affect the sound, flat playback should preserve the original recording, and rooms should add recognizable reflections without unnecessarily compressing or muddying the song.

## Checked paths
- Equalizer sliders, presets and reset: read `EqualizerModal.tsx`, `eqSettings.ts` and `useGlobalAudioEngine.ts`. The controls preserve band values and send coherent native snapshots; room profiles add no dry EQ/bass. No controls or saved preferences changed.
- Native effect bridge and session rebinding: read `nativePlayer.ts`, EQ methods in `ExoPlayerPlugin.kt`, and `applyPcmEq` / `syncPcmState` / session binding in `ExoPlayerService.kt`. Bands reach the PCM equalizer; no duplicate vendor bass, loudness or reverb runs after its limiter.
- Normal playback, downloaded/direct sources, background playback and crossfade: the service's main and overlap players use `processedRenderers`, each with its own `StemAudioProcessor` and saved settings. Shared processor fixes therefore apply to both; no stream, cache or wake-policy changes.
- Top treble band: measured native `PcmEqualizer` before modification. It gave 0 dB at the supported upper frequency on 32 kHz audio, versus +6 dB at 16 kHz on 44.1/48 kHz audio. Unsupported centres now move below Nyquist; tests verify +6 dB at 12.8/16/16 kHz respectively. This does not restore missing source frequencies.
- Flat playback: `StemAudioProcessor` previously limited ordinary full-scale master peaks to 31500, unnecessarily ducking both channels even when effects were off. Flat playback now preserves full-scale PCM through the same delay path; effects retain the safety ceiling. Native tests verify flat peaks, stereo preservation and extreme-boost protection.
- Room processing: read `RoomReverb.kt` and `RecordedRooms.kt`. The wet output previously escaped the normalization applied to the dry track. The complete dry + wet mix is now normalized, preserving the intended wet/dry ratio and selected impulse response.
- Room recordings: inspected all nine bundled WAVs; each is valid 48 kHz stereo PCM with finite samples below clipping. Recording-loader behavior was read, not tested through an Android AssetManager.
- Convolution and spatial output: native tests exercise actual synthesized studio-room reflections after the dry impulse ends, stereo differences, Live Stage, and binaural orbit. These tests do not certify the perceived realism of every recorded room on a phone.
- Stream quality: read `userPrefs.ts` and native stream selection/racing. Saved quality limits remain unchanged. The fastest successful client supplies its best allowed format; this is not a guarantee of the globally highest quality or lossless audio.
- Web-only effects: read the separate web gain/limiter path in `audioEngine.ts`; left untouched because this request concerns the APK. The Android hook bypasses that web graph while native playback is available.
- Backend: only existing EQ settings persistence is involved; no database audio processing or permissions changed.

## Verification and remaining limits
22 native JVM tests passed using actual Media3 1.4.1 classes and the app's sound processors. Only Android build-identification fields and thread-priority calls were substituted for local execution. 203 app tests passed. Full service/plugin compilation, installation and listening on a physical phone remain unverified; no claim of a completed APK release or phone-quality improvement is made.