package com.universeflow.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.EnvironmentalReverb
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Virtualizer
import android.net.wifi.WifiManager
import android.os.PowerManager
import androidx.media3.common.AudioAttributes
import androidx.media3.common.AuxEffectInfo
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * Media3 ExoPlayer-backed MediaSessionService.
 *
 * Replaces the old WebView HTML5 audio path so playback survives screen lock
 * and Doze. The system pins this service in the foreground as long as the
 * MediaSession reports an active playing state.
 *
 * Audio effects (Equalizer / BassBoost / Virtualizer / LoudnessEnhancer) are
 * bound to the player's audio session id and exposed through ExoPlayerPlugin.
 */
@OptIn(UnstableApi::class)
class ExoPlayerService : MediaSessionService() {

    companion object {
        private const val WAKELOCK_TAG = "UniverseFlow::ExoWakeLock"
        private const val WIFILOCK_TAG = "UniverseFlow::ExoWifiLock"
        private const val WAKELOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L
        private const val LOCK_RENEWAL_MS = 3L * 60L * 60L * 1000L
        const val NOTIFICATION_CHANNEL_ID = "uf_playback"
        const val NOTIFICATION_ID = 8801
        // Smoothed effect-ramp shape (see applySavedEffectsToBoundSession).
        private const val TICK_MS = 30L
        private const val OVERLAP_PREPARE_LEAD_MS = 6000L
        // Start the silent outgoing copy this long before the fade so it is
        // buffered and position-locked when the blend begins.
        private const val OVERLAP_PRIME_LEAD_MS = 2000L
        private const val OVERLAP_SYNC_TOLERANCE_MS = 120L
        private const val EQ_STEP_MB = 120          // ~1.2 dB per tick
        private const val STRENGTH_STEP = 90        // of 0..1000
        private const val LOUDNESS_STEP_MB = 150
        private const val HTTP_USER_AGENT = "Mozilla/5.0 (Linux; Android 14; UniverseFlow) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
    }

    var player: ExoPlayer? = null
        private set

    private var transitionEnabled = false
    private var transitionDuration = 6.0
    private var transitionCurve = "equal-power"
    private var gaplessProEnabled = false
    private var gaplessEnabled = true
    private var masterVolume = 0.8f
    private var tailPlayer: ExoPlayer? = null
    private var tailProcessor: StemAudioProcessor? = null
    private var transitionItem: String? = null
    private var attemptedItem: String? = null
    private var incomingItem: String? = null
    private var overlapStartedAt = 0L
    private var tailReady = false
    private var tailPrimed = false
    private var overlapDurationMs = 0L
    private var boundaryResumeGeneration = 0L
    private val transitionHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val transitionTick = object : Runnable {
        override fun run() {
            val p = player
            if (p == null) { transitionHandler.postDelayed(this, 250L); return }
            val tail = tailPlayer
            if (tail != null && overlapStartedAt > 0L) {
                if (!p.playWhenReady || p.playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE || p.currentMediaItem?.mediaId != incomingItem || tail.playbackState == Player.STATE_ENDED) {
                    cancelOverlap()
                } else if (p.isPlaying) {
                    val progress = p.currentPosition.toDouble() / overlapDurationMs.coerceAtLeast(1L)
                    if (p.duration > 0) overlapDurationMs = minOf(overlapDurationMs, p.duration)
                    val gains = OverlapMix.safe(TransitionEnvelope.gains(transitionCurve, progress))
                    tail.volume = masterVolume * gains.first
                    p.volume = masterVolume * gains.second
                    if (progress >= 1.0) cancelOverlap()
                }
            } else if (tail != null && (!p.isPlaying || p.currentMediaItem?.mediaId != transitionItem)) {
                cancelOverlap()
            } else if (p.isPlaying && tail == null && p.hasNextMediaItem()) {
                val window = TransitionEnvelope.window(transitionEnabled, transitionDuration, gaplessProEnabled, p.repeatMode == Player.REPEAT_MODE_ONE)
                val left = OverlapTimeline.wallClockLeft(p.duration, p.currentPosition, p.playbackParameters.speed)
                val item = p.currentMediaItem
                // Prepare the outgoing copy several seconds early: it must
                // re-open the stream, which used to take longer than the
                // whole overlap window so transitions silently never fired.
                if (window > 0 && p.duration > 0 && left > 80 && left <= window * 1000 + OVERLAP_PREPARE_LEAD_MS && item != null && attemptedItem != item.mediaId) {
                    attemptedItem = item.mediaId
                    prepareOverlap(p)
                }
            } else if (tail != null && overlapStartedAt == 0L) {
                // Formal overlap phases (see OverlapTimeline): PREPARING ->
                // PRIMING (silent, in-sync copy) -> FADING. Timing uses
                // wall-clock time left so fades start on time at any speed.
                val window = TransitionEnvelope.window(transitionEnabled, transitionDuration, gaplessProEnabled, p.repeatMode == Player.REPEAT_MODE_ONE)
                val left = if (p.duration > 0) OverlapTimeline.wallClockLeft(p.duration, p.currentPosition, p.playbackParameters.speed) else Long.MAX_VALUE
                val drift = tail.currentPosition - p.currentPosition
                val phase = if (tailPrimed) OverlapPhase.PRIMING else OverlapPhase.PREPARING
                when (OverlapTimeline.next(phase, tailReady, tail.isPlaying, drift, left, (window * 1000).toLong(), OVERLAP_PRIME_LEAD_MS.toLong(), OVERLAP_SYNC_TOLERANCE_MS.toLong())) {
                    OverlapAction.PRIME -> { tailPrimed = true; tail.volume = 0f; tail.seekTo(p.currentPosition + 40L); tail.play() }
                    OverlapAction.REALIGN -> tail.seekTo(p.currentPosition + 40L)
                    OverlapAction.BEGIN_FADE -> beginOverlap(p, tail)
                    OverlapAction.ABORT -> cancelOverlap()
                    OverlapAction.WAIT -> Unit
                }
            }
            // Fast ticks only while an overlap copy exists; otherwise a lighter
            // poll is enough to start preparing one and frees CPU in background.
            transitionHandler.postDelayed(this, if (tailPlayer != null) 25L else 200L)
        }
    }

    fun configureTransitions(crossfade: Boolean, duration: Double, curve: String, pro: Boolean, gapless: Boolean) {
        cancelOverlap()
        transitionEnabled = crossfade
        transitionDuration = duration.coerceIn(1.0, 12.0)
        transitionCurve = curve
        gaplessProEnabled = pro
        gaplessEnabled = gapless
        player?.pauseAtEndOfMediaItems = !gapless && !crossfade && !pro
        transitionHandler.removeCallbacks(transitionTick)
        transitionHandler.post(transitionTick)
    }

    fun setMasterVolume(volume: Float) {
        masterVolume = volume.coerceIn(0f, 1f)
        if (tailPlayer == null || overlapStartedAt == 0L) player?.volume = masterVolume
        else player?.let { p ->
            val gains = OverlapMix.safe(TransitionEnvelope.gains(transitionCurve, p.currentPosition.toDouble() / overlapDurationMs.coerceAtLeast(1L)))
            tailPlayer?.volume = masterVolume * gains.first
            p.volume = masterVolume * gains.second
        }
    }

    fun cancelOverlap() {
        boundaryResumeGeneration += 1
        tailPlayer?.release()
        tailPlayer = null
        tailProcessor = null
        transitionItem = null
        incomingItem = null
        overlapStartedAt = 0L
        tailReady = false
        tailPrimed = false
        player?.volume = masterVolume
    }

    private fun beginOverlap(p: ExoPlayer, tail: ExoPlayer) {
        val outgoingId = transitionItem ?: run { cancelOverlap(); return }
        if (!p.isPlaying || p.currentMediaItem?.mediaId != outgoingId || !p.hasNextMediaItem()) { cancelOverlap(); return }
        val available = tail.duration.takeIf { it > 0 }?.let { it - tail.currentPosition } ?: (p.duration - p.currentPosition)
        if (available < 80L) { cancelOverlap(); return }
        val nextId = p.getMediaItemAt(p.nextMediaItemIndex).mediaId
        incomingItem = nextId
        overlapDurationMs = available.coerceAtLeast(80L)
        overlapStartedAt = android.os.SystemClock.elapsedRealtime()
        // Swap with no doubling: mute the main player first, then hand the
        // outgoing song to the already-running, in-sync copy (no seek here).
        p.volume = 0f
        tail.volume = masterVolume
        p.seekToNextMediaItem()
        p.play()
    }

    private fun prepareOverlap(p: ExoPlayer) {
        val item = p.currentMediaItem ?: return
        val outgoingId = item.mediaId
        val next = p.nextMediaItemIndex
        if (next == C.INDEX_UNSET) return
        val nextId = p.getMediaItemAt(next).mediaId
        val processor = StemAudioProcessor()
        tailProcessor = processor
        syncPcmState(processor)
        var built: ExoPlayer? = null
        try {
            val tail = ExoPlayer.Builder(this)
                .setRenderersFactory(processedRenderers(processor))
                .setMediaSourceFactory(NativeMediaSourceFactory.build(this))
                .setLoadControl(streamingLoadControl())
                .setAudioAttributes(p.audioAttributes, false)
                .setHandleAudioBecomingNoisy(true)
                // The crossfade partner must also keep CPU + Wi-Fi awake, or a
                // locked screen sleeps it mid-overlap and the song breaks up.
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build()
            try { tail.skipSilenceEnabled = skipSilence } catch (_: Throwable) {}
            built = tail
            if (p.audioSessionId != C.AUDIO_SESSION_ID_UNSET) tail.setAudioSessionId(p.audioSessionId)
            tailPlayer = tail
            transitionItem = outgoingId
            tail.volume = 0f
            tail.playbackParameters = p.playbackParameters
            tail.setMediaItem(item, p.currentPosition)
            tail.playWhenReady = false
            tail.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == Player.STATE_READY && tailPlayer === tail) tailReady = true
                }
                override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                    if (tailPlayer === tail) cancelOverlap()
                }
            })
            tail.prepare()
        } catch (t: Throwable) {
            // A failed setup must not leave a second, invisible player (and its
            // listeners) running in the background next to the real one.
            android.util.Log.w("ExoPlayerService", "overlap setup failed: ${t.message}")
            if (tailPlayer !== built) try { built?.release() } catch (_: Throwable) {}
            cancelOverlap()
        }
    }

    // ---- Audio effects (lazy on first session-id discovery) ----
    var equalizer: Equalizer? = null
        private set
    var bassBoost: BassBoost? = null
        private set
    var virtualizer: Virtualizer? = null
        private set
    var loudnessEnhancer: LoudnessEnhancer? = null
        private set
    var environmentalReverb: EnvironmentalReverb? = null
        private set

    // Persisted audio-effect state — survives audio-session rebinds so the
    // user's EQ / bass / virtualizer / loudness settings stick across every
    // song change. Without this, ExoPlayer's per-track session-id changes
    // silently reset the Equalizer to flat and users hear no effect.
    @Volatile var eqEnabled: Boolean = true
    val savedEqBands: MutableMap<Short, Short> = java.util.concurrent.ConcurrentHashMap()
    @Volatile var savedBassBoostStrength: Short = 0
    @Volatile var savedVirtualizerStrength: Short = 0
    @Volatile var savedLoudnessGainMb: Int = 0
    @Volatile var savedReverbAmount: Int = 0
    @Volatile var savedVocalMix: Int = 100
    @Volatile var savedInstrumentalMix: Int = 100
    @Volatile var savedStemShine: Int = 0
    @Volatile var savedStemWidth: Int = 50
    @Volatile private var savedSpatialStrength = 0
    @Volatile private var savedSurroundStrength = 0
    private var savedSpace: IntArray? = null
    /** Studio Space id (hall, stadium, ...) that selects the room fingerprint. */
    @Volatile private var savedSpaceKind: String? = null
    @Volatile private var savedBeThere = false
    @Volatile private var savedCrossfeed = 0
    @Volatile private var savedBalance = 0
    @Volatile private var savedMono = false

    private val stemAudioProcessor = StemAudioProcessor()

    /** Our own device-independent 10-band EQ (see PcmEqualizer). */
    val pcmEqualizer: PcmEqualizer get() = stemAudioProcessor.equalizer

    /**
     * Streamed songs used to hold only 20-50 s, so the app in front taking the
     * network or CPU drained the buffer and the song broke up (downloads never
     * did). Hold the whole song plus the start of the next instead.
     */
    private fun streamingLoadControl() = androidx.media3.exoplayer.DefaultLoadControl.Builder()
        .setBufferDurationsMs(StreamBuffer.MIN_MS, StreamBuffer.MAX_MS, StreamBuffer.START_MS, StreamBuffer.REBUFFER_MS)
        .setTargetBufferBytes(StreamBuffer.TARGET_BYTES)
        .setPrioritizeTimeOverSizeThresholds(true)
        .setBackBuffer(StreamBuffer.BACK_MS, true)
        .build()

    private fun processedRenderers(processor: StemAudioProcessor): DefaultRenderersFactory =
        object : DefaultRenderersFactory(this@ExoPlayerService) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink? =
                DefaultAudioSink.Builder(context)
                    .setAudioProcessors(arrayOf<AudioProcessor>(processor))
                    .setEnableFloatOutput(false)
                    // Larger output buffer: when another app is in front Android
                    // throttles our CPU, and the default ~250 ms buffer ran dry
                    // while the effects chain caught up (audible glitches). Screen-off
                    // power saving throttles harder, so hold 2-4 s of ready audio.
                    .setAudioTrackBufferSizeProvider(
                        androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider.Builder()
                            .setMinPcmBufferDurationUs(2_000_000)
                            .setMaxPcmBufferDurationUs(4_000_000)
                            .build()
                    )
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .build()
        }

    private fun syncPcmState(processor: StemAudioProcessor) {
        processor.equalizer.setEnabled(eqEnabled)
        processor.equalizer.setBassStrength(savedBassBoostStrength.toInt())
        for (i in 0 until PcmEqualizer.BAND_COUNT) {
            processor.equalizer.setBandMillibels(i, savedEqBands[i.toShort()]?.toInt() ?: 0)
        }
        processor.setStemMix(savedVocalMix, savedInstrumentalMix, savedStemShine, savedStemWidth)
        processor.setEnhancements(savedSpatialStrength, savedSurroundStrength, savedLoudnessGainMb, savedReverbAmount)
        val space = savedSpace
        processor.setBeThere(savedBeThere)
        processor.outputStage.set(savedCrossfeed, savedBalance, savedMono)
        if (space != null) processor.setSpace(space[0], space[1], space[2], space[3], space[4], space[5], savedSpaceKind)
        else processor.clearSpace()
    }

    /**
     * Push saved band levels into the PCM equalizer. Unlike the vendor
     * AudioFX equalizer this is not tied to the audio session id, so nothing
     * has to be re-applied on a per-song session rebind.
     */
    fun applyPcmEq() {
        pcmEqualizer.setEnabled(eqEnabled)
        pcmEqualizer.setBassStrength(savedBassBoostStrength.toInt())
        for (i in 0 until PcmEqualizer.BAND_COUNT) {
            pcmEqualizer.setBandMillibels(i, savedEqBands[i.toShort()]?.toInt() ?: 0)
        }
        tailProcessor?.let { syncPcmState(it) }
    }

    private var boundSessionId: Int = C.AUDIO_SESSION_ID_UNSET
    private val appliedEqBands: MutableMap<Short, Short> = HashMap()
    private var appliedEqEnabled: Boolean? = null
    private var appliedBass: Short? = null
    private var appliedVirtualizer: Short? = null
    private var appliedLoudness: Int? = null
    private var appliedReverb: Int? = null

    private var mediaSession: MediaSession? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private val lockHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val lockRenewal = object : Runnable {
        override fun run() {
            val p = player
            if (p == null || (!p.isPlaying && !(p.playWhenReady && p.playbackState == Player.STATE_BUFFERING))) { releaseLocks(); return }
            renewLocks()
        }
    }

    // ---- Lock-screen / Control-Center mini player extras ----
    @Volatile private var liked: Boolean = false
    @Volatile private var shuffleOn: Boolean = false
    /** "off" | "all" | "one" */
    @Volatile private var repeatMode: String = "off"

    private fun customCommand(action: String) =
        SessionCommand(action, android.os.Bundle.EMPTY)

    /**
     * Premium transport row shown next to play/pause in the shade and on the
     * lock screen: shuffle, like, repeat — each reflecting the app's real
     * state so the notification is a full mini player, not just play/skip.
     */
    private fun buildCustomLayout(): ImmutableList<CommandButton> {
        val shuffleButton = CommandButton.Builder()
            .setDisplayName(if (shuffleOn) "Shuffle on" else "Shuffle")
            .setIconResId(R.drawable.ic_uf_shuffle)
            .setSessionCommand(customCommand(NativeMediaEvents.ACTION_SHUFFLE))
            .setEnabled(true)
            .build()
        val likeButton = CommandButton.Builder()
            .setDisplayName(if (liked) "Liked" else "Like")
            .setIconResId(if (liked) R.drawable.ic_uf_heart_filled else R.drawable.ic_uf_heart)
            .setSessionCommand(customCommand(NativeMediaEvents.ACTION_LIKE))
            .setEnabled(true)
            .build()
        val repeatButton = CommandButton.Builder()
            .setDisplayName(
                when (repeatMode) {
                    "one" -> "Repeat one"
                    "all" -> "Repeat all"
                    else -> "Repeat"
                },
            )
            .setIconResId(
                if (repeatMode == "one") R.drawable.ic_uf_repeat_one else R.drawable.ic_uf_repeat,
            )
            .setSessionCommand(customCommand(NativeMediaEvents.ACTION_REPEAT))
            .setEnabled(true)
            .build()
        return ImmutableList.of(likeButton, shuffleButton, repeatButton)
    }

    private val sessionCallback = object : MediaSession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val available = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(customCommand(NativeMediaEvents.ACTION_LIKE))
                .add(customCommand(NativeMediaEvents.ACTION_SHUFFLE))
                .add(customCommand(NativeMediaEvents.ACTION_REPEAT))
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(available)
                .setCustomLayout(buildCustomLayout())
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: android.os.Bundle,
        ): ListenableFuture<SessionResult> {
            when (customCommand.customAction) {
                NativeMediaEvents.ACTION_LIKE -> {
                    liked = !liked
                    NativeMediaEvents.emit(NativeMediaEvents.ACTION_LIKE)
                }
                NativeMediaEvents.ACTION_SHUFFLE -> {
                    shuffleOn = !shuffleOn
                    try { player?.shuffleModeEnabled = shuffleOn } catch (_: Throwable) {}
                    NativeMediaEvents.emit(NativeMediaEvents.ACTION_SHUFFLE)
                }
                NativeMediaEvents.ACTION_REPEAT -> {
                    repeatMode = when (repeatMode) {
                        "off" -> "all"
                        "all" -> "one"
                        else -> "off"
                    }
                    player?.repeatMode = when (repeatMode) {
                        "one" -> Player.REPEAT_MODE_ONE
                        "all" -> Player.REPEAT_MODE_ALL
                        else -> Player.REPEAT_MODE_OFF
                    }
                    NativeMediaEvents.emit(NativeMediaEvents.ACTION_REPEAT)
                }
            }
            publishCustomLayout()
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }
    }

    private fun publishCustomLayout() {
        val session = mediaSession ?: return
        val post = Runnable {
            try {
                session.setCustomLayout(buildCustomLayout())
            } catch (_: Throwable) {
            }
            refreshMediaNotification()
        }
        try {
            if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) post.run()
            else android.os.Handler(android.os.Looper.getMainLooper()).post(post)
        } catch (_: Throwable) {}
    }

    /** Pushed from the web layer so the notification mirrors in-app state. */
    fun setMiniPlayerState(liked: Boolean?, shuffle: Boolean?, repeat: String?) {
        liked?.let { this.liked = it }
        shuffle?.let {
            this.shuffleOn = it
            // Shuffle must change what plays next on the phone, not just the icon.
            try { player?.shuffleModeEnabled = it } catch (_: Throwable) {}
        }
        repeat?.let {
            if (it == "off" || it == "all" || it == "one") {
                this.repeatMode = it
                // One repeat state for in-app and notification controls.
                try {
                    player?.repeatMode = when (it) {
                        "one" -> Player.REPEAT_MODE_ONE
                        "all" -> Player.REPEAT_MODE_ALL
                        else -> Player.REPEAT_MODE_OFF
                    }
                } catch (_: Throwable) {}
            }
        }
        publishCustomLayout()
    }


    override fun onCreate() {
        super.onCreate()
        RecordedRooms.assets = applicationContext.assets
        try { MeasuredHrtf.load(applicationContext.assets) } catch (_: Throwable) {}

        // Binding at app launch only prepares the player. Foreground promotion
        // happens on actual play intent below, so opening the app never leaves
        // an empty ongoing "preparing playback" notification.
        restoreEffectState()



        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        // Force a stable audio session id BEFORE prepare() so AudioEffects can
        // bind on first play with no race.
        val sessionId = try {
            C.generateAudioSessionIdV21(this)
        } catch (_: Throwable) {
            C.AUDIO_SESSION_ID_UNSET
        }

        // Echo-style media pipeline: yt://<videoId> URIs are resolved lazily by
        // InnerTube on-device, and resolved audio is persisted in a 512MB LRU
        // disk cache so replays are instant and expired URLs auto-refresh.
        val mediaSourceFactory = NativeMediaSourceFactory.build(this)

        val renderersFactory = processedRenderers(stemAudioProcessor)

        // Start with enough PCM to fill the output reservoir, not 250 ms that
        // can run dry as soon as another app takes CPU or network time.
        // Keep a moderate forward buffer so playback does not aggressively
        // consume bandwidth needed by resolver/prefetch requests.
        // Load the whole song ahead (see StreamBuffer) so a stream behaves
        // like a downloaded file once its first seconds have arrived.
        val loadControl = streamingLoadControl()

        val builder = ExoPlayer.Builder(this)
            .setRenderersFactory(renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttrs, /* handleAudioFocus */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setPauseAtEndOfMediaItems(false)


        val exo = builder.build().also { p ->
            if (sessionId != C.AUDIO_SESSION_ID_UNSET) {
                try { p.setAudioSessionId(sessionId) } catch (_: Throwable) {}
            }
        }

        exo.addListener(object : androidx.media3.common.Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (exo.playWhenReady && playbackState == Player.STATE_BUFFERING) acquireLocks()
                if (playbackState == Player.STATE_ENDED || playbackState == Player.STATE_IDLE) releaseLocks()
                ensureEffectsBound(forceReapply = playbackState == Player.STATE_READY)
                if (playbackState == Player.STATE_READY) refreshMediaNotification()
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (!isPlaying && (!exo.playWhenReady || exo.playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE)) cancelOverlap()
                if (isPlaying || (exo.playWhenReady && exo.playbackState == Player.STATE_BUFFERING)) acquireLocks() else releaseLocks()
                ensureEffectsBound()
                refreshMediaNotification()
            }
            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                ensureEffectsBound()
            }
            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                if (playWhenReady) promoteToForegroundEarly()
                // Pausing while buffering never fires onIsPlayingChanged; reconcile
                // locks here so Wi-Fi/wake locks can't stay held while paused.
                if (exo.isPlaying || (playWhenReady && exo.playbackState == Player.STATE_BUFFERING)) acquireLocks() else releaseLocks()
                if (reason != Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) boundaryResumeGeneration += 1
                // Gapless OFF inserts a deliberate between-track pause, not a stop.
                if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM && !gaplessEnabled) {
                    val mediaId = exo.currentMediaItem?.mediaId
                    val generation = ++boundaryResumeGeneration
                    transitionHandler.postDelayed({
                        if (generation == boundaryResumeGeneration && player === exo && exo.currentMediaItem?.mediaId == mediaId && !exo.playWhenReady) exo.play()
                    }, 180L)
                }
            }
            override fun onMediaMetadataChanged(mediaMetadata: androidx.media3.common.MediaMetadata) {
                // Title/artwork arrived — repaint the shade/lock-screen player.
                refreshMediaNotification()
            }
            override fun onMediaItemTransition(
                mediaItem: androidx.media3.common.MediaItem?,
                reason: Int,
            ) {
                if (tailPlayer != null && mediaItem?.mediaId != incomingItem) cancelOverlap()
                if (mediaItem?.mediaId != attemptedItem) attemptedItem = null
                // Echo-style look-ahead: pre-resolve the next two queue items so
                // the ResolvingDataSource never blocks on the network at the
                // moment of transition (gapless, instant next-track start).
                preloadUpcoming(exo, 2)
                refreshMediaNotification()
            }
        })



        val sessionActivity = packageManager.getLaunchIntentForPackage(packageName)?.let {
            it.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            PendingIntent.getActivity(
                this,
                0,
                it,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }

        // Notification/headset Previous: the native list only holds songs from
        // where playback started, so near the start of its first item hand
        // Previous to the app, which owns the full queue.
        val sessionPlayer = object : androidx.media3.common.ForwardingPlayer(exo) {
            private fun handOff(): Boolean {
                if (exo.hasPreviousMediaItem() || exo.currentPosition > 3000L) return false
                NativeMediaEvents.emit(NativeMediaEvents.ACTION_PREVIOUS)
                return true
            }
            // Lock-screen Previous matches the in-app button: the song before,
            // not a restart, whenever one exists.
            override fun seekToPrevious() {
                if (exo.hasPreviousMediaItem()) exo.seekToPreviousMediaItem()
                else if (!handOff()) super.seekToPrevious()
            }
            override fun seekToPreviousMediaItem() { if (!handOff()) super.seekToPreviousMediaItem() }
            override fun isCommandAvailable(command: Int): Boolean =
                command == Player.COMMAND_SEEK_TO_PREVIOUS ||
                    command == Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM ||
                    super.isCommandAvailable(command)
            override fun getAvailableCommands(): Player.Commands =
                super.getAvailableCommands().buildUpon()
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .build()
        }
        val sessionBuilder = MediaSession.Builder(this, sessionPlayer)
            .setId("universflow")
            .setCallback(sessionCallback)
            .setCustomLayout(buildCustomLayout())
        sessionActivity?.let { sessionBuilder.setSessionActivity(it) }

        // Rich Spotify-style artwork on the lock screen / shade notification:
        // wrap the default context-backed bitmap loader in an in-memory cache
        // so artwork renders instantly on track transitions and survives
        // session rebinds. Uses the (Context) constructor which internally
        // provides a ListeningExecutorService + default HTTP DataSource.
        try {
            val bitmapLoader = CacheBitmapLoader(DataSourceBitmapLoader(this))
            sessionBuilder.setBitmapLoader(bitmapLoader)
        } catch (t: Throwable) {
            android.util.Log.w("ExoPlayerService", "bitmap loader install failed: ${t.message}")
        }

        val session = try {
            sessionBuilder.build()
        } catch (t: Throwable) {
            // Without a session Android kills background playback anyway; a
            // half-built player left behind would keep its listeners and
            // network loaders alive with nothing able to stop them.
            android.util.Log.e("ExoPlayerService", "media session setup failed: ${t.message}")
            try { exo.release() } catch (_: Throwable) {}
            releaseLocks()
            return
        }
        this.player = exo
        this.mediaSession = session
        // Media3 only draws the shade / lock-screen player for sessions it
        // manages. Our app talks to the player directly (no MediaController),
        // so the session was never registered and the player never appeared.
        try { addSession(this.mediaSession!!) } catch (t: Throwable) {
            android.util.Log.w("ExoPlayerService", "addSession failed: ${t.message}")
        }

        // Create the playback notification channel up front. Media3 creates one
        // lazily, but doing it here guarantees the lock-screen / shade player
        // exists the instant playback starts (and gives it a real name).
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                val manager = getSystemService(NotificationManager::class.java)
                val channel = NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    "Playback",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Now playing controls"
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setSound(null, null)
                    enableVibration(false)
                }
                manager?.createNotificationChannel(channel)
            }
        } catch (t: Throwable) {
            android.util.Log.w("ExoPlayerService", "channel create failed: ${t.message}")
        }

        // Explicitly install the default media notification provider so the
        // lock screen / status bar player ALWAYS appears as soon as playback
        // starts (some devices skip the auto-install path).
        try {
            val provider = DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(NOTIFICATION_CHANNEL_ID)
                .setChannelName(androidx.media3.session.R.string.default_notification_channel_name)
                .setNotificationId(NOTIFICATION_ID)
                .build()
            // A monochrome silhouette — using the launcher mipmap here renders
            // as a grey blob in the status bar on most devices.
            provider.setSmallIcon(R.drawable.ic_stat_music)
            setMediaNotificationProvider(provider)
        } catch (t: Throwable) {
            android.util.Log.w("ExoPlayerService", "notification provider install failed: ${t.message}")
        }

        ensureEffectsBound()

        ServiceRegistry.exoService = this
    }

    /**
     * Minimal channel + foreground promotion used before the media session is
     * ready. Media3 replaces this notification (same id) as soon as it renders
     * the real player, so the user never sees the placeholder.
     */
    private fun promoteToForegroundEarly() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                val manager = getSystemService(NotificationManager::class.java)
                val channel = NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    "Playback",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setSound(null, null)
                    enableVibration(false)
                }
                manager?.createNotificationChannel(channel)
            }
            val placeholder = androidx.core.app.NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_music)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(getString(R.string.preparing_playback))
                .setCategory(androidx.core.app.NotificationCompat.CATEGORY_TRANSPORT)
                .setVisibility(androidx.core.app.NotificationCompat.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .setSilent(true)
                .build()
            startForeground(NOTIFICATION_ID, placeholder)
        } catch (t: Throwable) {
            android.util.Log.w("ExoPlayerService", "early foreground failed: ${t.message}")
        }
    }

    /** Pre-resolve the next [count] queue items so transitions never stall. */
    private fun preloadUpcoming(exo: ExoPlayer, count: Int) {
        try {
            val tracks = ArrayList<Triple<String?, String?, String?>>()
            var index = exo.nextMediaItemIndex
            var remaining = count
            while (index != C.INDEX_UNSET && remaining > 0 && index < exo.mediaItemCount) {
                val uri = exo.getMediaItemAt(index).localConfiguration?.uri
                if (uri != null && uri.scheme == "yt") {
                    tracks.add(
                        Triple(
                            uri.host,
                            uri.getQueryParameter("title"),
                            uri.getQueryParameter("artist"),
                        ),
                    )
                }
                index += 1
                remaining -= 1
            }
            if (tracks.isNotEmpty()) MasterResolver.prefetch(tracks, tracks.size)
        } catch (_: Throwable) {}
    }

    /**
     * Force Media3 to (re)publish the MediaStyle notification for the current
     * session. Without this, the plain "Preparing your music…" placeholder that
     * promotes the service to the foreground can stay on screen for the whole
     * session on devices where Media3's own update path does not fire, so the
     * user gets no transport controls in the shade or on the lock screen.
     * Posted to the main thread because notification updates must run there.
     */
    private fun refreshMediaNotification() {
        val session = mediaSession ?: return
        val post = Runnable {
            try { onUpdateNotification(session, true) } catch (_: Throwable) {}
        }
        try {
            if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) post.run()
            else android.os.Handler(android.os.Looper.getMainLooper()).post(post)
        } catch (_: Throwable) {}
    }

    /**
     * Keep the media notification alive while paused so the user can resume
     * from the lock screen / shade instead of the player vanishing on pause.
     */
    override fun onUpdateNotification(session: MediaSession, startInForegroundRequired: Boolean) {
        // Preserve lock-screen resume for a loaded paused song, never for an
        // empty player created merely by opening the app.
        super.onUpdateNotification(
            session,
            PlaybackNotificationPolicy.shouldForeground(session.player.mediaItemCount),
        )
    }




    /** (Re)bind AudioEffects to the current player's session id. */
    @Synchronized
    fun ensureEffectsBound(forceReapply: Boolean = false) {
        val sid = player?.audioSessionId ?: return
        if (sid == C.AUDIO_SESSION_ID_UNSET || sid == 0) return
        // Optional AudioEffect implementations vary by manufacturer. Do not
        // repeatedly tear down the working EQ just because (for example) a
        // device does not implement Virtualizer or LoudnessEnhancer.
        if (sid == boundSessionId) {
            if (forceReapply) scheduleEffectRamp()
            return
        }

        releaseEffects()
        // No vendor Equalizer: bands run through PcmEqualizer inside the PCM
        // pipeline so every device behaves identically.
        equalizer = null
        applyPcmEq()
        // Gain-changing effects must precede our PCM limiter, never run again
        // in an unbounded manufacturer-dependent AudioEffect after it.
        bassBoost = null
        try {
            virtualizer = Virtualizer(1, sid).apply {
                if (savedVirtualizerStrength > 0) {
                    enabled = true
                    if (strengthSupported) try { setStrength(savedVirtualizerStrength) } catch (_: Throwable) {}
                } else enabled = false
            }
        } catch (_: Throwable) { virtualizer = null }
        loudnessEnhancer = null
        environmentalReverb = null
        try { player?.setAuxEffectInfo(AuxEffectInfo(0, 0f)) } catch (_: Throwable) {}
        boundSessionId = sid
        scheduleEffectRamp()
    }

    // ---- Smoothed parameter ramps ----
    //
    // Writing a new band level / strength in one jump makes the DSP change its
    // filter coefficients instantly, which is audible as a click ("zipper
    // noise") and on some Qualcomm/MTK devices briefly starves the audio track
    // enough to stall playback. Every parameter now walks to its target in
    // small steps on a 30ms tick, so a slider drag is heard as a smooth sweep.
    private val effectHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val rampTick = Runnable { applySavedEffectsToBoundSession() }
    private var rampScheduled = false

    private fun stepToward(current: Int, target: Int, step: Int): Int {
        if (current == target) return target
        return if (target > current) minOf(target, current + step) else maxOf(target, current - step)
    }

    private fun applySavedEffectsToBoundSession() {
        var settled = true
        try {
            bassBoost?.let { effect ->
                val target = savedBassBoostStrength.toInt()
                val current = appliedBass?.toInt() ?: target
                val next = stepToward(current, target, STRENGTH_STEP)
                if (next != current || appliedBass == null) {
                    // Keep the effect enabled while ramping down to 0 so the
                    // final step is a fade, not an abrupt bypass switch.
                    effect.enabled = next > 0 || target > 0
                    if (effect.enabled && effect.strengthSupported) effect.setStrength(next.toShort())
                    if (next == 0 && target == 0) effect.enabled = false
                    appliedBass = next.toShort()
                }
                if (next != target) settled = false
            }
            virtualizer?.let { effect ->
                val target = savedVirtualizerStrength.toInt()
                val current = appliedVirtualizer?.toInt() ?: target
                val next = stepToward(current, target, STRENGTH_STEP)
                if (next != current || appliedVirtualizer == null) {
                    effect.enabled = next > 0 || target > 0
                    if (effect.enabled && effect.strengthSupported) effect.setStrength(next.toShort())
                    if (next == 0 && target == 0) effect.enabled = false
                    appliedVirtualizer = next.toShort()
                }
                if (next != target) settled = false
            }
            loudnessEnhancer?.let { effect ->
                val target = savedLoudnessGainMb
                val current = appliedLoudness ?: target
                val next = stepToward(current, target, LOUDNESS_STEP_MB)
                if (next != current || appliedLoudness == null) {
                    effect.enabled = next > 0 || target > 0
                    if (effect.enabled) effect.setTargetGain(next)
                    if (next == 0 && target == 0) effect.enabled = false
                    appliedLoudness = next
                }
                if (next != target) settled = false
            }
        } catch (_: Throwable) { settled = true }

        rampScheduled = false
        if (!settled) {
            rampScheduled = true
            effectHandler.postDelayed(rampTick, TICK_MS)
        }
    }

    /** Schedule one ramp pass; repeat calls while a ramp is running are free. */
    private fun scheduleEffectRamp() {
        if (rampScheduled) return
        rampScheduled = true
        effectHandler.post(rampTick)
    }


    fun applyReverb(amount: Int) {
        savedReverbAmount = amount.coerceIn(0, 100)
        syncPcmState(stemAudioProcessor)
        tailProcessor?.let { syncPcmState(it) }
        // The vendor EnvironmentalReverb aux bus is intentionally left off: it
        // stacks on our own RoomReverb and its per-device voicing is what made
        // Studio Spaces sound like a muddy fade instead of a real room.
        try { player?.setAuxEffectInfo(AuxEffectInfo(0, 0f)) } catch (_: Throwable) {}
        try { environmentalReverb?.enabled = false } catch (_: Throwable) {}
        if (appliedReverb == savedReverbAmount) return
        appliedReverb = savedReverbAmount
        persistEffectState()
    }

    /** Studio Space voicing (room size, damping, wet, width, pre-delay). */
    fun applySpace(room: Int, damping: Int, wet: Int, width: Int, preDelayMs: Int, size: Int, kind: String? = null) {
        savedSpace = intArrayOf(room, damping, wet, width, preDelayMs, size)
        savedSpaceKind = kind?.takeIf { RoomReverb.CHARACTERS.containsKey(it) }
        stemAudioProcessor.setSpace(room, damping, wet, width, preDelayMs, size, savedSpaceKind)
        tailProcessor?.setSpace(room, damping, wet, width, preDelayMs, size, savedSpaceKind)
    }

    /** Speed applies to both players so a crossfade never mixes two speeds. */
    @Volatile private var skipSilence: Boolean = false

    /** Trims dead air (digital silence) without touching EQ, rooms or pitch. */
    fun applySkipSilence(enabled: Boolean) {
        skipSilence = enabled
        try { player?.skipSilenceEnabled = enabled } catch (_: Throwable) {}
        try { tailPlayer?.skipSilenceEnabled = enabled } catch (_: Throwable) {}
    }

    /**
     * USB DAC bit-perfect output (Android 14+). Asks Android's mixer to pass our
     * PCM to an attached USB DAC untouched (no system resampling/mixing). Our own
     * EQ/rooms still run before output; other apps' sounds are muted by Android
     * while bit-perfect is active. Returns a short status for the UI.
     */
    fun applyBitPerfect(enabled: Boolean): String {
        if (android.os.Build.VERSION.SDK_INT < 34) return "unsupported_android"
        val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
        val attrs = android.media.AudioAttributes.Builder()
            .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()
        val usb = am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS).firstOrNull {
            it.type == android.media.AudioDeviceInfo.TYPE_USB_HEADSET || it.type == android.media.AudioDeviceInfo.TYPE_USB_DEVICE
        } ?: return if (enabled) "no_usb_dac" else "off"
        return try {
            if (!enabled) {
                am.clearPreferredMixerAttributes(attrs, usb)
                "off"
            } else {
                val options = am.getSupportedMixerAttributes(usb).filter {
                    it.mixerBehavior == android.media.AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT
                }
                // Our sink outputs 16-bit PCM; prefer the matching 48k/44.1k format.
                val pick = options.firstOrNull { it.format.encoding == android.media.AudioFormat.ENCODING_PCM_16BIT && it.format.sampleRate == 48000 }
                    ?: options.firstOrNull { it.format.encoding == android.media.AudioFormat.ENCODING_PCM_16BIT && it.format.sampleRate == 44100 }
                    ?: options.firstOrNull { it.format.encoding == android.media.AudioFormat.ENCODING_PCM_16BIT }
                    ?: return "dac_no_bit_perfect"
                if (am.setPreferredMixerAttributes(attrs, usb, pick)) "active" else "rejected"
            }
        } catch (_: Throwable) { "rejected" }
    }

    fun applyPlaybackSpeed(speed: Float, pitch: Float = 1f) {
        val params = androidx.media3.common.PlaybackParameters(speed, pitch)
        try { player?.playbackParameters = params } catch (_: Throwable) {}
        try { tailPlayer?.playbackParameters = params } catch (_: Throwable) {}
    }

    /** "Be There" headphone mode: virtual front speakers inside the chosen space. */
    fun applyBeThere(enabled: Boolean) {
        savedBeThere = enabled
        stemAudioProcessor.setBeThere(enabled)
        tailProcessor?.setBeThere(enabled)
    }

    /** Headphone crossfeed (0..100), balance (-100..100) and mono for both overlap players. */
    fun applyOutputStage(crossfeed: Int, balance: Int, mono: Boolean) {
        savedCrossfeed = crossfeed.coerceIn(0, 100)
        savedBalance = balance.coerceIn(-100, 100)
        savedMono = mono
        stemAudioProcessor.outputStage.set(savedCrossfeed, savedBalance, savedMono)
        tailProcessor?.outputStage?.set(savedCrossfeed, savedBalance, savedMono)
    }

    /** Studio Space set to Off: the plain reverb slider takes over again. */
    fun clearSpace() {
        savedSpace = null
        savedSpaceKind = null
        stemAudioProcessor.clearSpace()
        tailProcessor?.clearSpace()
    }


    fun applyStemMix(vocalMix: Int, instrumentalMix: Int, shine: Int = 0, width: Int = 50, persist: Boolean = true) {
        savedVocalMix = vocalMix.coerceIn(0, 140)
        savedInstrumentalMix = instrumentalMix.coerceIn(0, 140)
        savedStemShine = shine.coerceIn(0, 100)
        savedStemWidth = width.coerceIn(0, 100)
        stemAudioProcessor.setStemMix(savedVocalMix, savedInstrumentalMix, savedStemShine, savedStemWidth)
        tailProcessor?.setStemMix(savedVocalMix, savedInstrumentalMix, savedStemShine, savedStemWidth)
        if (persist) persistEffectState()
    }

    fun applyPcmEnhancements(spatialStrength: Int, surroundStrength: Int, lateNightGainMb: Int, reverbAmount: Int = savedReverbAmount) {
        savedSpatialStrength = spatialStrength.coerceIn(0, 1000)
        savedSurroundStrength = surroundStrength.coerceIn(0, 1000)
        stemAudioProcessor.setEnhancements(spatialStrength, surroundStrength, lateNightGainMb, reverbAmount)
        tailProcessor?.setEnhancements(spatialStrength, surroundStrength, lateNightGainMb, reverbAmount)
    }

    fun applyLoudness(gainMb: Int) {
        savedLoudnessGainMb = gainMb.coerceIn(0, 2000)
        applyPcmEnhancements(savedSpatialStrength, savedSurroundStrength, savedLoudnessGainMb, savedReverbAmount)
    }

    private fun applyReverbParameters(effect: EnvironmentalReverb, amount: Int) {
        val wet = amount.coerceIn(0, 100)
        effect.enabled = wet > 0
        if (wet <= 0) return
        effect.roomLevel = (-6000 + wet * 50).coerceIn(-6000, -1000).toShort()
        effect.reverbLevel = (-6000 + wet * 65).coerceIn(-6000, 500).toShort()
        effect.decayTime = (500 + wet * 75).coerceIn(100, 8000)
        effect.decayHFRatio = (500 + wet * 5).coerceIn(100, 1000).toShort()
        effect.diffusion = (400 + wet * 6).coerceIn(0, 1000).toShort()
        effect.density = (500 + wet * 5).coerceIn(0, 1000).toShort()
    }

    fun persistEffectState() {
        try {
            val bands = savedEqBands.entries.joinToString(",") { "${it.key}:${it.value}" }
            getSharedPreferences("uf_native_eq", MODE_PRIVATE).edit()
                .putBoolean("enabled", eqEnabled)
                .putString("bands", bands)
                .putInt("bass", savedBassBoostStrength.toInt())
                .putInt("virtualizer", savedVirtualizerStrength.toInt())
                .putInt("spatial", savedSpatialStrength)
                .putInt("surround", savedSurroundStrength)
                .putString("space", savedSpace?.joinToString(","))
                .putString("spaceKind", savedSpaceKind)
                .putBoolean("beThere", savedBeThere)
                .putInt("crossfeed", savedCrossfeed)
                .putInt("balance", savedBalance)
                .putBoolean("mono", savedMono)
                .putInt("loudness", savedLoudnessGainMb)
                .putInt("reverb", savedReverbAmount)
                .putInt("vocalMix", savedVocalMix)
                .putInt("instrumentalMix", savedInstrumentalMix)
                .putInt("stemShine", savedStemShine)
                .putInt("stemWidth", savedStemWidth)
                .apply()
        } catch (_: Throwable) {}
    }

    private fun restoreEffectState() {
        try {
            val prefs = getSharedPreferences("uf_native_eq", MODE_PRIVATE)
            eqEnabled = prefs.getBoolean("enabled", true)
            savedBassBoostStrength = prefs.getInt("bass", 0).coerceIn(0, 1000).toShort()
            savedVirtualizerStrength = prefs.getInt("virtualizer", 0).coerceIn(0, 1000).toShort()
            savedSpatialStrength = prefs.getInt("spatial", 0).coerceIn(0, 1000)
            savedSurroundStrength = prefs.getInt("surround", 0).coerceIn(0, 1000)
            savedSpace = prefs.getString("space", null)?.split(',')?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 6 }?.toIntArray()
            savedSpaceKind = prefs.getString("spaceKind", null)?.takeIf { RoomReverb.CHARACTERS.containsKey(it) }
            savedBeThere = prefs.getBoolean("beThere", false)
            savedCrossfeed = prefs.getInt("crossfeed", 0).coerceIn(0, 100)
            savedBalance = prefs.getInt("balance", 0).coerceIn(-100, 100)
            savedMono = prefs.getBoolean("mono", false)
            stemAudioProcessor.outputStage.set(savedCrossfeed, savedBalance, savedMono)
            savedLoudnessGainMb = prefs.getInt("loudness", 0).coerceIn(0, 2000)
            savedReverbAmount = prefs.getInt("reverb", 0).coerceIn(0, 100)
            savedVocalMix = prefs.getInt("vocalMix", 100).coerceIn(0, 140)
            savedInstrumentalMix = prefs.getInt("instrumentalMix", 100).coerceIn(0, 140)
            savedStemShine = prefs.getInt("stemShine", 0).coerceIn(0, 100)
            savedStemWidth = prefs.getInt("stemWidth", 50).coerceIn(0, 100)
            stemAudioProcessor.setStemMix(savedVocalMix, savedInstrumentalMix, savedStemShine, savedStemWidth)
            stemAudioProcessor.setEnhancements(
                savedSpatialStrength,
                savedSurroundStrength,
                savedLoudnessGainMb,
                savedReverbAmount,
            )
            prefs.getString("bands", null)?.split(',')?.forEach { entry ->
                val pair = entry.split(':')
                if (pair.size == 2) {
                    val band = pair[0].toShortOrNull()
                    val level = pair[1].toShortOrNull()
                    if (band != null && level != null) savedEqBands[band] = level
                }
            }
            applyPcmEq()
            syncPcmState(stemAudioProcessor)
        } catch (_: Throwable) {}

    }

    private fun releaseEffects() {
        effectHandler.removeCallbacks(rampTick)
        rampScheduled = false
        try { equalizer?.release() } catch (_: Throwable) {}
        try { bassBoost?.release() } catch (_: Throwable) {}
        try { virtualizer?.release() } catch (_: Throwable) {}
        try { loudnessEnhancer?.release() } catch (_: Throwable) {}
        try { environmentalReverb?.release() } catch (_: Throwable) {}
        equalizer = null
        bassBoost = null
        virtualizer = null
        loudnessEnhancer = null
        environmentalReverb = null
        appliedEqBands.clear()
        appliedEqEnabled = null
        appliedBass = null
        appliedVirtualizer = null
        appliedLoudness = null
        appliedReverb = null
        boundSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKELOCK_TAG).apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire(WAKELOCK_TIMEOUT_MS)
                lockHandler.removeCallbacks(lockRenewal)
                lockHandler.postDelayed(lockRenewal, LOCK_RENEWAL_MS)
            }

            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, WIFILOCK_TAG).apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld != true) wifiLock?.acquire()
        } catch (_: Throwable) { /* noop */ }
    }

    private fun renewLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {}
        acquireLocks()
    }

    private fun releaseLocks() {
        lockHandler.removeCallbacks(lockRenewal)
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Throwable) {}
        try { if (wifiLock?.isHeld == true) wifiLock?.release() } catch (_: Throwable) {}
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onTaskRemoved(rootIntent: Intent?) {
        // NEVER stop the service on swipe-away if the player has any content
        // loaded — user must be able to resume from lock screen / notification.
        val p = player
        if (p == null || p.mediaItemCount == 0) {
            stopSelf()
        }
        // Do not call super: Media3 stops the service when paused, which
        // killed lock-screen resume after swiping the app away.
    }

    override fun onDestroy() {
        transitionHandler.removeCallbacksAndMessages(null)
        cancelOverlap()
        ServiceRegistry.exoService = null
        releaseEffects()
        val session = mediaSession
        try { session?.release() } catch (_: Throwable) {}
        try { player?.release() } catch (_: Throwable) {}
        mediaSession = null
        player = null
        releaseLocks()
        // Keep the SimpleCache alive across service restarts; only release
        // when the process dies. NativeMediaSourceFactory.release() is
        // intentionally NOT called here.
        super.onDestroy()
    }
}

/** Tiny static holder so the plugin can reach the service instance. */
object ServiceRegistry {
    @Volatile var exoService: ExoPlayerService? = null
}
