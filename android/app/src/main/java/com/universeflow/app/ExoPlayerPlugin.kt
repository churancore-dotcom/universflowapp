package com.universeflow.app

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.net.Uri

import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

/**
 * JS bridge for the on-device ExoPlayer media session.
 *
 * Methods: play, playQueue, preloadQueue, pause, resume, stop, seekTo, setVolume,
 * getCurrentPosition, getDuration, isPlaying.
 *
 * Events: playbackStateChange, playbackProgress, playbackError, mediaItemTransition.
 */
@OptIn(UnstableApi::class)
@CapacitorPlugin(name = "ExoPlayer")
class ExoPlayerPlugin : Plugin() {

    private val main = Handler(Looper.getMainLooper())
    private var progressTimer: Runnable? = null
    private var listenerAttached = false
    private var listenerPlayer: Player? = null
    private var playerListener: Player.Listener? = null
    @Volatile private var isStartingUp = false
    private val playGeneration = AtomicLong(0L)
    private val itemTransitionEpoch = ItemTransitionEpoch()
    /** True while the app's screen is hidden behind another app. */
    @Volatile private var hostInBackground = false
    private var analyticsListener: AnalyticsListener? = null
    private val healthLimiter = HealthReportLimiter()
    private var readyItemId: String? = null
    private var lastSeekAt = 0L
    private var lastLoadHost: String? = null
    private var lastRejectedVideoId: String? = null
    private var lastRejectedAtMs = 0L

    private data class NativeTrack(
        val id: String,
        val title: String,
        val artist: String,
        val artworkUrl: String?,
        val url: String?,
        val videoId: String?,
    )

    private fun isYouTubeFallback(url: String?): Boolean = url?.startsWith("yt-video:") == true

    private fun directPlayableUrl(url: String?): String? {
        if (url.isNullOrBlank()) return null
        if (isYouTubeFallback(url)) return null
        return if (url.startsWith("http") || url.startsWith("file:") || url.startsWith("content:")) url else null
    }

    /**
     * Build the playable URI for a track.
     * - If we have a YouTube videoId, use `yt://<videoId>` so the native
     *   ResolvingDataSource resolves it lazily inside ExoPlayer (Echo-style).
     *   That removes the JS round-trip from the first-tap critical path.
     * - Otherwise fall back to any direct http/file/content URL the JS layer
     *   already has.
     */
    private fun playbackUriFor(track: NativeTrack): String? {
        // A downloaded song must play from the phone first. Checking the
        // YouTube id first sent downloads through the online resolver, which
        // stalls in airplane mode and streams instead of using the file.
        track.url?.takeIf { it.startsWith("file:") || it.startsWith("content:") }?.let { return it }
        val vid = track.videoId?.takeIf { it.length == 11 }
        if (vid != null) {
            val builder = Uri.Builder()
                .scheme("yt")
                .authority(vid)
                .appendQueryParameter("title", track.title)
                .appendQueryParameter("artist", track.artist)
            directPlayableUrl(track.url)?.let { builder.appendQueryParameter("fallback", it) }
            return builder.build().toString()
        }
        directPlayableUrl(track.url)?.let { return it }
        // Catalog/history rows do not always retain their original YouTube ID.
        // Keep them playable by handing metadata to the native resolver rather
        // than rejecting the queue before MasterResolver can search it.
        if (track.title.isNotBlank()) {
            return Uri.Builder()
                .scheme("ufresolve")
                .authority("metadata")
                .appendQueryParameter("title", track.title)
                .appendQueryParameter("artist", track.artist)
                .build()
                .toString()
        }
        return null
    }

    private fun mediaItemFor(track: NativeTrack, resolvedUrl: String): MediaItem {
        val metadata = MediaMetadata.Builder()
            .setTitle(track.title)
            .setArtist(track.artist)
            .setAlbumArtist(track.artist)
            .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .apply { if (!track.artworkUrl.isNullOrBlank()) setArtworkUri(Uri.parse(track.artworkUrl)) }
            .build()
        return MediaItem.Builder()
            .setMediaId(track.id)
            .setUri(Uri.parse(resolvedUrl))
            .setMediaMetadata(metadata)
            .build()
    }

    private fun parseTrack(obj: JSONObject?, fallbackIndex: Int): NativeTrack? {
        if (obj == null) return null
        val rawUrl = obj.optString("url", obj.optString("audio_url", "")).takeIf { it.isNotBlank() }
        val explicitVideoId = obj.optString("videoId", "").takeIf { it.length == 11 }
        val fallbackVideoId = rawUrl?.takeIf { it.startsWith("yt-video:") }?.removePrefix("yt-video:")?.takeIf { it.length == 11 }
        val id = obj.optString("id", explicitVideoId ?: fallbackVideoId ?: rawUrl ?: "native-$fallbackIndex")
        return NativeTrack(
            id = id,
            title = obj.optString("title", ""),
            artist = obj.optString("artist", ""),
            artworkUrl = obj.optString("artworkUrl", obj.optString("cover_url", "")).takeIf { it.isNotBlank() },
            url = rawUrl,
            videoId = explicitVideoId ?: fallbackVideoId,
        )
    }

    private fun emitPlaybackState(player: Player) {
        val name = PlaybackPhase.classify(player.playbackState, player.isPlaying, player.playWhenReady, isStartingUp)
        // During a track swap ExoPlayer briefly emits IDLE/paused/ended for the
        // old item. If JS receives that after a tap, it looks like an auto-pause.
        if (PlaybackPhase.suppressDuringStartup(name, isStartingUp)) return
        notifyListeners("playbackStateChange", JSObject().put("state", name))
    }

    @Volatile private var serviceConnected = false
    @Volatile private var serviceBindAttempted = false
    private val pendingCommands: MutableList<() -> Unit> = mutableListOf()
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            Log.d("ExoPlayerPlugin", "ServiceConnection.onServiceConnected")
            serviceConnected = true
            runOnMain {
                ensureListener(null)
                service()?.player?.let { player ->
                    emitPlaybackState(player)
                    if (player.isPlaying) startProgress()
                }
            }
            drainPending()
        }
        override fun onNullBinding(name: ComponentName?) {
            Log.w("ExoPlayerPlugin", "ServiceConnection.onNullBinding")
            onServiceDisconnected(name)
            try { context.applicationContext.unbindService(this) } catch (_: Throwable) {}
        }
        override fun onBindingDied(name: ComponentName?) {
            Log.w("ExoPlayerPlugin", "ServiceConnection.onBindingDied")
            onServiceDisconnected(name)
            try { context.applicationContext.unbindService(this) } catch (_: Throwable) {}
        }
        override fun onServiceDisconnected(name: ComponentName?) {
            Log.d("ExoPlayerPlugin", "ServiceConnection.onServiceDisconnected")
            playerListener?.let { listener ->
                try { listenerPlayer?.removeListener(listener) } catch (_: Throwable) {}
            }
            analyticsListener?.let { listener ->
                try { (listenerPlayer as? ExoPlayer)?.removeAnalyticsListener(listener) } catch (_: Throwable) {}
            }
            analyticsListener = null
            serviceConnected = false
            serviceBindAttempted = false
            listenerAttached = false
            listenerPlayer = null
            isStartingUp = false
            stopProgress()
        }
    }

    private var mediaActionCallback: ((String) -> Unit)? = null

    override fun load() {
        super.load()
        ensureServiceAvailable()
        // A recreated WebView must reattach to the surviving player without
        // issuing another play command or interrupting the current song.
        runOnMain {
            ensureListener(null)
            service()?.player?.let { if (it.isPlaying) startProgress() }
        }
        // Lock-screen / Control-Center mini player buttons (like, shuffle,
        // repeat) are handled by the MediaSession; forward each press to the
        // web layer so in-app state stays in sync.
        val callback: (String) -> Unit = { action ->
            try {
                notifyListeners("mediaButton", JSObject().put("action", action))
            } catch (_: Throwable) {}
        }
        mediaActionCallback = callback
        NativeMediaEvents.onAction = callback
    }

    /** Mirror in-app like / shuffle / repeat state onto the notification. */
    @PluginMethod
    fun setMiniPlayerState(call: PluginCall) {
        val liked = if (call.hasOption("liked")) call.getBoolean("liked") else null
        val shuffle = if (call.hasOption("shuffle")) call.getBoolean("shuffle") else null
        val repeat = call.getString("repeat")
        runOnMain {
            service()?.setMiniPlayerState(liked, shuffle, repeat)
        }
        call.resolve()
    }

    private fun serviceIntent(ctx: Context): Intent = Intent(ctx, ExoPlayerService::class.java).apply {
        // MediaSessionService.onBind() only returns a binder when this action is set.
        action = "androidx.media3.session.MediaSessionService"
    }

    private fun ensureNotificationPermissionBestEffort() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        try {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
            ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 8802)
        } catch (t: Throwable) {
            Log.w("ExoPlayerPlugin", "notification permission request skipped: ${t.message}")
        }
    }

    private fun ensureServiceAvailable() {
        // Eagerly bring up the MediaSessionService so playback latency on the
        // very first tap is just the InnerTube resolve + ExoPlayer prepare.
        val ctx = context.applicationContext
        val intent = serviceIntent(ctx)
        // IMPORTANT: plain startService() — NOT startForegroundService().
        // Media3 promotes the service to FG itself once playback is active;
        // calling startForegroundService here would arm Android's 5s
        // startForeground deadline and crash the APK while the service is
        // still warming up. bindService() with BIND_AUTO_CREATE is enough to
        // create the service eagerly and give us a connection callback.
        try {
            ctx.startService(intent)
        } catch (t: Throwable) {
            Log.w("ExoPlayerPlugin", "startService failed: ${t.message}")
        }
        if (!serviceBindAttempted) {
            try {
                serviceBindAttempted = ctx.bindService(intent, connection, Context.BIND_AUTO_CREATE)
            } catch (t: Throwable) {
                Log.w("ExoPlayerPlugin", "bindService failed: ${t.message}")
                serviceBindAttempted = false
            }
        }
    }

    private fun service(): ExoPlayerService? = ServiceRegistry.exoService

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
    }

    private fun drainPending() {
        val copy: List<() -> Unit>
        synchronized(pendingCommands) {
            copy = pendingCommands.toList()
            pendingCommands.clear()
        }
        copy.forEach { runOnMain(it) }
    }

    /**
     * Run [block] now if the service is connected; otherwise queue it and run
     * it as soon as onServiceConnected fires. If [timeoutMs] elapses with no
     * connection, invokes [onTimeout] (typically: reject the PluginCall + emit
     * playbackError).
     */
    private fun runWhenReady(timeoutMs: Long, onTimeout: () -> Unit, block: () -> Unit) {
        ensureServiceAvailable()
        // ServiceRegistry is the real in-process source of truth. Some Android
        // builds create/start the MediaSessionService successfully but delay or
        // skip the ServiceConnection callback during background transitions;
        // requiring serviceConnected here caused the "Service ready timeout" and
        // left playback silent. If the registry has a player, run immediately.
        if (service()?.player != null) {
            runOnMain(block)
            return
        }
        val sentinel = object {}
        var fired = false
        val wrapper: () -> Unit = {
            if (!fired) {
                fired = true
                block()
            }
        }
        synchronized(pendingCommands) { pendingCommands.add(wrapper) }
        val poll = object : Runnable {
            override fun run() {
                if (fired) return
                if (service()?.player != null) {
                    synchronized(pendingCommands) { pendingCommands.remove(wrapper) }
                    runOnMain(wrapper)
                } else {
                    main.postDelayed(this, 100L)
                }
            }
        }
        main.postDelayed(poll, 100L)
        main.postDelayed({
            // If service still isn't ready and the command hasn't fired, drop
            // it and signal timeout.
            if (!fired) {
                fired = true
                synchronized(pendingCommands) { pendingCommands.remove(wrapper) }
                main.removeCallbacks(poll)
                Log.e("ExoPlayerPlugin", "Service ready timeout after ${timeoutMs}ms")
                onTimeout()
            }
            // touch sentinel so kotlin doesn't elide the lambda
            sentinel.hashCode()
        }, timeoutMs)
    }

    private val errorRetryBudget = PlaybackRetryBudget()

    private fun ensureListener(call: PluginCall?) {
        val svc = service() ?: return
        val player = svc.player ?: return
        if (listenerAttached && listenerPlayer === player) return
        playerListener?.let { listenerPlayer?.removeListener(it) }
        analyticsListener?.let { (listenerPlayer as? ExoPlayer)?.removeAnalyticsListener(it) }
        readyItemId = null
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                emitPlaybackState(player)
                val itemId = player.currentMediaItem?.mediaId
                if (state == Player.STATE_READY) readyItemId = itemId
                else if (state == Player.STATE_BUFFERING && player.playWhenReady && itemId != null && itemId == readyItemId &&
                    android.os.SystemClock.elapsedRealtime() - lastSeekAt > 3_000L) {
                    // Mid-song stall (not a start or seek): the stream ran dry.
                    reportHealth("rebuffer", player)
                }
                if (player.playWhenReady && state != Player.STATE_IDLE && state != Player.STATE_ENDED) {
                    startProgress()
                }
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                errorRetryBudget.onPlayingChanged(isPlaying, android.os.SystemClock.elapsedRealtime())
                if (isPlaying) isStartingUp = false
                emitPlaybackState(player)
                if (isPlaying) startProgress() else stopProgress()
            }
            override fun onPlayerError(error: PlaybackException) {
                Log.e("ExoPlayerPlugin", "onPlayerError: ${error.message}")
                stopProgress()
                reportHealth("error", player) { put("code", error.errorCodeName).put("detail", (error.message ?: "").take(160)) }

                // Transient network/source hiccups are the #1 cause of "song
                // won't play" on mobile data. Retry in place before surfacing
                // the failure to JS so the web layer doesn't tear the queue down.
                val transient = error.errorCode in intArrayOf(
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
                    PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS,
                    PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
                    PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW,
                )
                val retryDelay = if (transient && player.playWhenReady) errorRetryBudget.nextDelay(android.os.SystemClock.elapsedRealtime()) else null
                if (retryDelay != null) {
                    if (error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS) refreshRejectedStream(player)
                    val delayMs = retryDelay
                    val generation = playGeneration.get()
                    val mediaId = player.currentMediaItem?.mediaId
                    main.postDelayed({
                        if (playGeneration.get() != generation) return@postDelayed
                        val p = service()?.player ?: return@postDelayed
                        if (p !== player || p.currentMediaItem?.mediaId != mediaId || !p.playWhenReady) return@postDelayed
                        try {
                            p.prepare()
                            p.playWhenReady = true
                        } catch (e: Exception) {
                            Log.e("ExoPlayerPlugin", "retry prepare failed: ${e.message}")
                        }
                    }, delayMs)
                    return
                }

                isStartingUp = false
                notifyListeners(
                    "playbackError",
                    JSObject().put("message", error.message ?: "playback error"),
                )
            }
            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) lastSeekAt = android.os.SystemClock.elapsedRealtime()
            }
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                itemTransitionEpoch.onTransition()
                readyItemId = null
                // Retry allowance belongs to one media item. Without resetting
                // here, failures on earlier songs eventually disabled recovery
                // for every later song in a long listening session.
                errorRetryBudget.reset()
                mediaItem?.let {
                    notifyListeners(
                        "mediaItemTransition",
                        JSObject().put("mediaId", it.mediaId).put("reason", reason),
                    )
                }
            }
        }
        playerListener = listener
        player.addListener(listener)
        (player as? ExoPlayer)?.let { exo ->
            val analytics = healthAnalytics(exo)
            analyticsListener = analytics
            exo.addAnalyticsListener(analytics)
        }
        listenerAttached = true
        listenerPlayer = player
    }

    @PluginMethod
    fun playQueue(call: PluginCall) {
        val generation = playGeneration.incrementAndGet()
        MasterResolver.beginPlayback()
        ensureNotificationPermissionBestEffort()
        val arr = call.getArray("tracks")
        if (arr == null || arr.length() == 0) { call.reject("missing tracks"); return }
        val tracks = mutableListOf<NativeTrack>()
        var mappedStartIndex = 0
        for (i in 0 until arr.length()) {
            parseTrack(arr.optJSONObject(i), i)?.let {
                if (i < (call.getInt("startIndex") ?: 0)) mappedStartIndex += 1
                tracks.add(it)
            }
        }
        if (tracks.isEmpty()) { call.reject("empty tracks"); return }
        // JS already sends a fingerprint-deduplicated queue with positional
        // media ids. A second native dedupe shifted startIndex and every later
        // transition onto a different song.
        val startIndex = mappedStartIndex.coerceIn(0, tracks.size - 1)
        val firstTrack = tracks[startIndex]
        Log.d("ExoPlayerPlugin", "playQueue() index=$startIndex title=${firstTrack.title}")

        val performPlay: () -> Unit = performPlay@{
            if (playGeneration.get() != generation) {
                isStartingUp = false
                call.resolve()
                return@performPlay
            }
            val player = service()?.player
            if (player == null) {
                isStartingUp = false
                notifyListeners("playbackError", JSObject().put("message", "ExoPlayer player not ready"))
                call.reject("ExoPlayer player not ready")
            } else {
                val firstUri = playbackUriFor(firstTrack)
                if (firstUri == null) {
                    isStartingUp = false
                    notifyListeners("playbackError", JSObject().put("message", "First track has no playable URI"))
                    call.reject("First track has no playable URI")
                } else {
                    isStartingUp = true
                    errorRetryBudget.reset()
                    ensureListener(null)
                    stopProgress()
                    player.stop()
                    player.clearMediaItems()
                    // The service may have been recreated since the buttons
                    // were last pressed; every start carries their real state.
                    if (call.hasOption("shuffle") || call.hasOption("repeat")) {
                        service()?.setMiniPlayerState(
                            null,
                            if (call.hasOption("shuffle")) call.getBoolean("shuffle") else null,
                            call.getString("repeat"),
                        )
                    }
                    // Start the first track immediately. Resolution happens
                    // inside the native ResolvingDataSource.
                    player.playWhenReady = true
                    // Load the WHOLE queue so lock-screen Previous/shuffle can
                    // reach earlier songs and background autoplay keeps working
                    // even if WebView JS is frozen by Android Doze.
                    val before = tracks.take(startIndex)
                        .mapNotNull { t -> playbackUriFor(t)?.let { mediaItemFor(t, it) } }
                    val after = tracks.drop(startIndex + 1)
                        .mapNotNull { t -> playbackUriFor(t)?.let { mediaItemFor(t, it) } }
                    player.setMediaItems(before + mediaItemFor(firstTrack, firstUri) + after, before.size, 0L)
                    player.prepare()

                    call.resolve()

                    // Warm upcoming items only after the tapped track has been
                    // handed to ExoPlayer. MasterResolver runs these in parallel
                    // and coalesces duplicates from UI intent prefetch.
                    if (playGeneration.get() == generation) {
                        MasterResolver.prefetch(
                            tracks.drop(startIndex + 1).take(3).map { Triple(it.videoId, it.title, it.artist) },
                            limit = 3,
                        )
                    }
                }
            }
        }

        runWhenReady(
            timeoutMs = 8000L,
            onTimeout = {
                isStartingUp = false
                notifyListeners("playbackError", JSObject().put("message", "ExoPlayer service did not become ready"))
                call.reject("ExoPlayer service did not become ready")
            },
            block = performPlay,
        )
    }

    /**
     * Mirror in-app queue edits (remove/reorder/add) into ExoPlayer without
     * touching the song that is playing, so background autoplay follows the
     * queue the user actually sees.
     */
    @PluginMethod
    fun syncQueue(call: PluginCall) {
        val arr = call.getArray("tracks")
        val currentIndex = call.getInt("currentIndex") ?: -1
        if (arr == null || currentIndex < 0 || currentIndex >= arr.length()) { call.resolve(); return }
        val tracks = (0 until arr.length()).mapNotNull { parseTrack(arr.optJSONObject(it), it) }
        if (tracks.size != arr.length()) { call.resolve(); return }
        runOnMain {
            val p = service()?.player
            val count = p?.mediaItemCount ?: 0
            if (p == null || count == 0 || isStartingUp) { call.resolve(); return@runOnMain }
            val currentMediaId = p.currentMediaItem?.mediaId ?: ""
            if (!NativeQueueIdentity.matches(currentMediaId, tracks[currentIndex].id)) {
                call.resolve()
                return@runOnMain
            }
            val cur = p.currentMediaItemIndex
            val before = tracks.take(currentIndex).mapNotNull { t -> playbackUriFor(t)?.let { mediaItemFor(t, it) } }
            val after = tracks.drop(currentIndex + 1).mapNotNull { t -> playbackUriFor(t)?.let { mediaItemFor(t, it) } }
            if (cur + 1 < count) p.removeMediaItems(cur + 1, count)
            if (cur > 0) p.removeMediaItems(0, cur)
            if (before.isNotEmpty()) p.addMediaItems(0, before)
            if (after.isNotEmpty()) p.addMediaItems(after)
            call.resolve()
        }
    }

    @PluginMethod
    fun preloadQueue(call: PluginCall) {
        val arr = call.getArray("tracks")
        if (arr == null || arr.length() == 0) { call.resolve(); return }
        val epoch = MasterResolver.currentEpoch()
        Thread {
            val max = minOf(arr.length(), call.getInt("limit") ?: 5)
            for (i in 0 until max) {
                // Stop warming songs from a queue the user already left.
                if (MasterResolver.currentEpoch() != epoch) break
                val track = parseTrack(arr.optJSONObject(i), i) ?: continue
                try { MasterResolver.resolve(track.videoId, track.title, track.artist, timeoutMs = 5200L) } catch (_: Throwable) {}
            }
            call.resolve()
        }.start()
    }

    /**
     * Silent playback health: which kind of break-up happens on real phones
     * (stream ran dry vs audio thread starved vs load failure), so fixes are
     * checked against evidence instead of guesses. Rate limited.
     */
    private fun reportHealth(kind: String, player: Player, extra: JSObject.() -> Unit = {}) {
        if (!healthLimiter.allow(kind, android.os.SystemClock.elapsedRealtime())) return
        try {
            val scheme = player.currentMediaItem?.localConfiguration?.uri?.scheme ?: ""
            val data = JSObject()
                .put("kind", kind)
                .put("background", hostInBackground)
                .put("bufferedMs", player.totalBufferedDuration)
                .put("positionMs", player.currentPosition.coerceAtLeast(0L))
                .put("source", if (scheme == "file" || scheme == "content") "download" else "stream")
                .put("host", lastLoadHost ?: "")
            data.extra()
            notifyListeners("playbackHealth", data)
        } catch (_: Throwable) {}
    }

    /**
     * Forget a stream URL the CDN rejected so the very next reopen looks the
     * song up again. Throttled per song so a burst of failed reopens causes one
     * fresh lookup, not one per failure.
     */
    private fun refreshRejectedStream(player: Player) {
        val uri = player.currentMediaItem?.localConfiguration?.uri
        val videoId = uri?.takeIf { it.scheme == "yt" }?.host?.takeIf { it.length == 11 } ?: return
        val now = android.os.SystemClock.elapsedRealtime()
        if (!StreamUrlPolicy.shouldRefreshAfterRejection(lastRejectedVideoId == videoId, lastRejectedAtMs, now)) return
        lastRejectedVideoId = videoId
        lastRejectedAtMs = now
        NativeYouTubeResolver.invalidate(videoId)
        NewPipeResolver.invalidate(videoId)
        NativeMediaSourceFactory.forget(videoId)
        // Player-JS refresh does network I/O; never on the main thread.
        Thread({
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
            runCatching { PlayerJsManager.onStreamRejected() }
        }, "uf-playerjs-refresh").start()
        Log.w("ExoPlayerPlugin", "re-resolving rejected stream for $videoId")
    }

    private fun healthAnalytics(player: ExoPlayer) = object : AnalyticsListener {
        override fun onAudioUnderrun(eventTime: AnalyticsListener.EventTime, bufferSize: Int, bufferSizeMs: Long, elapsedSinceLastFeedMs: Long) {
            // Data was buffered but audio was not produced in time: CPU starvation.
            reportHealth("underrun", player) { put("trackBufferMs", bufferSizeMs).put("sinceFeedMs", elapsedSinceLastFeedMs) }
        }
        override fun onLoadCompleted(eventTime: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo, mediaLoadData: MediaLoadData) {
            loadEventInfo.uri.host?.takeIf { loadEventInfo.uri.scheme?.startsWith("http") == true }?.let { lastLoadHost = it }
        }
        override fun onLoadError(eventTime: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo, mediaLoadData: MediaLoadData, error: java.io.IOException, wasCanceled: Boolean) {
            if (wasCanceled) return
            loadEventInfo.uri.host?.takeIf { loadEventInfo.uri.scheme?.startsWith("http") == true }?.let { lastLoadHost = it }
            reportHealth("load_error", player) { put("detail", "${error.javaClass.simpleName}: ${(error.message ?: "").take(140)}") }
            // A rejected (expired/blocked) stream URL never recovers: without this the
            // twelve in-place retries all reopened the same dead URL, so the song
            // stayed silent for most of a minute or stalled when its buffer ran out.
            var cause: Throwable? = error
            while (cause != null && cause !is androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) cause = cause.cause
            val code = (cause as? androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)?.responseCode
            if (code != null && StreamUrlPolicy.isRejection(code)) refreshRejectedStream(player)
        }
    }

    override fun handleOnPause() {
        super.handleOnPause()
        hostInBackground = true
    }

    override fun handleOnResume() {
        super.handleOnResume()
        hostInBackground = false
        // Catch the screen up at once instead of waiting for a slow tick.
        if (progressTimer != null) startProgress()
    }

    private fun startProgress() {
        stopProgress()
        val r = object : Runnable {
            override fun run() {
                val p = service()?.player ?: return
                val keepTicking = p.isPlaying || (p.playWhenReady && (p.playbackState == Player.STATE_BUFFERING || p.playbackState == Player.STATE_READY))
                if (!keepTicking) {
                    stopProgress()
                    return
                }
                val data = JSObject().apply {
                    put("position", p.currentPosition.coerceAtLeast(0L))
                    val d = p.duration
                    put("duration", if (d > 0) d else 0L)
                }
                notifyListeners("playbackProgress", data)
                // The hidden web UI needs no 2 Hz ticks; each one woke its
                // renderer and competed with audio for CPU behind other apps.
                main.postDelayed(this, StreamBuffer.progressIntervalMs(hostInBackground))
            }
        }
        progressTimer = r
        main.post(r)
    }

    private fun stopProgress() {
        progressTimer?.let { main.removeCallbacks(it) }
        progressTimer = null
    }

    @PluginMethod
    fun play(call: PluginCall) {
        val generation = playGeneration.incrementAndGet()
        MasterResolver.beginPlayback()
        val url = call.getString("url")
        if (url.isNullOrBlank()) { call.reject("missing url"); return }
        ensureNotificationPermissionBestEffort()
        val title = call.getString("title") ?: ""
        val artist = call.getString("artist") ?: ""
        val artwork = call.getString("artworkUrl")
        Log.d("ExoPlayerPlugin", "play() title=$title url=${url.take(80)}...")

        val performPlay: () -> Unit = performPlay@{
            if (playGeneration.get() != generation) {
                isStartingUp = false
                call.resolve()
                return@performPlay
            }
            val player = service()?.player
            if (player == null) {
                Log.e("ExoPlayerPlugin", "service ready but player == null")
                isStartingUp = false
                notifyListeners("playbackError", JSObject().put("message", "ExoPlayer player not ready"))
                call.reject("ExoPlayer player not ready")
            } else {
                isStartingUp = true
                errorRetryBudget.reset()
                ensureListener(null)
                stopProgress()
                val metadata = MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtist(artist)
                    .setAlbumArtist(artist)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .apply { if (!artwork.isNullOrBlank()) setArtworkUri(Uri.parse(artwork)) }
                    .build()
                val item = MediaItem.Builder()
                    .setMediaId(call.getString("id") ?: "")
                    .setUri(Uri.parse(url))
                    .setMediaMetadata(metadata)
                    .build()
                player.stop()
                player.clearMediaItems()
                player.playWhenReady = true
                player.setMediaItem(item)
                player.prepare()
                call.resolve()
            }
        }

        runWhenReady(
            timeoutMs = 8000L,
            onTimeout = {
                Log.e("ExoPlayerPlugin", "ExoPlayer service did not connect within 8s")
                isStartingUp = false
                notifyListeners(
                    "playbackError",
                    JSObject().put("message", "ExoPlayer service did not become ready"),
                )
                call.reject("ExoPlayer service did not become ready")
            },
            block = performPlay,
        )
    }


    @PluginMethod
    fun pause(call: PluginCall) {
        playGeneration.incrementAndGet()
        runOnMain {
            service()?.cancelOverlap()
            isStartingUp = false
            service()?.player?.let {
                it.playWhenReady = false
                it.pause()
            }
            stopProgress()
            call.resolve()
        }
    }

    @PluginMethod
    fun resume(call: PluginCall) {
        runOnMain {
            service()?.player?.let {
                ensureListener(null)
                if (it.playerError != null) errorRetryBudget.reset()
                if (!it.isPlaying) isStartingUp = true
                if (it.playbackState == Player.STATE_ENDED && it.mediaItemCount > 0) it.seekTo(0)
                if (it.playbackState == Player.STATE_IDLE && it.mediaItemCount > 0) it.prepare()
                it.playWhenReady = true
                it.play()
                startProgress()
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun skipToNext(call: PluginCall) {
        playGeneration.incrementAndGet()
        runOnMain {
            service()?.cancelOverlap()
            val p = service()?.player
            val advanced = p?.hasNextMediaItem() == true
            if (advanced) {
                isStartingUp = true
                p?.seekToNextMediaItem()
                p?.playWhenReady = true
                p?.play()
            }
            call.resolve(JSObject().put("advanced", advanced))
        }
    }

    @PluginMethod
    fun skipToPrevious(call: PluginCall) {
        playGeneration.incrementAndGet()
        runOnMain {
            service()?.cancelOverlap()
            val p = service()?.player
            // Previous always steps back a track. With nothing before it the
            // app decides (its own queue, or restarting the song).
            val advanced = p?.hasPreviousMediaItem() == true
            if (advanced) {
                isStartingUp = true
                p?.seekToPreviousMediaItem()
                p?.playWhenReady = true
                p?.play()
            }
            call.resolve(JSObject().put("advanced", advanced).put("restarted", false))
        }
    }

    @PluginMethod
    fun setRepeatMode(call: PluginCall) {
        val mode = when (call.getString("mode")) {
            "one" -> Player.REPEAT_MODE_ONE
            "all" -> Player.REPEAT_MODE_ALL
            else -> Player.REPEAT_MODE_OFF
        }
        runOnMain {
            service()?.cancelOverlap()
            service()?.player?.repeatMode = mode
            service()?.setMiniPlayerState(null, null, when (mode) {
                Player.REPEAT_MODE_ONE -> "one"
                Player.REPEAT_MODE_ALL -> "all"
                else -> "off"
            })
            call.resolve()
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        playGeneration.incrementAndGet()
        runOnMain {
            service()?.cancelOverlap()
            service()?.player?.let {
                it.stop()
                it.clearMediaItems()
            }
            stopProgress()
            call.resolve()
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val positionMs = BridgeSeekPosition.parse(call.data.opt("positionMs"))
            ?: run { call.reject("invalid positionMs"); return }
        val generation = playGeneration.get()
        val itemEpoch = itemTransitionEpoch.snapshot()
        runOnMain {
            if (playGeneration.get() != generation || !itemTransitionEpoch.isCurrent(itemEpoch)) {
                call.reject("track changed before seek")
                return@runOnMain
            }
            val svc = service()
            val player = svc?.player
            if (svc == null || player == null || player.currentMediaItem == null) {
                call.reject("no active player to seek")
                return@runOnMain
            }
            try {
                svc.cancelOverlap()
                player.seekTo(positionMs)
                call.resolve()
            } catch (error: Exception) {
                call.reject("seek failed", error)
            }
        }
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        val volume = call.getFloat("volume") ?: 1.0f
        runOnMain {
            service()?.setMasterVolume(volume)
            call.resolve()
        }
    }

    @PluginMethod
    fun configureTransitions(call: PluginCall) {
        val crossfade = call.getBoolean("crossfade") ?: false
        val duration = call.getDouble("duration") ?: 6.0
        val curve = call.getString("curve") ?: "equal-power"
        val pro = call.getBoolean("gaplessPro") ?: false
        val gapless = call.getBoolean("gapless") ?: true
        runWhenReady(8000L, { call.reject("Audio service unavailable") }) {
            service()?.configureTransitions(crossfade, duration, curve, pro, gapless)
            call.resolve()
        }
    }

    @PluginMethod
    fun getCurrentPosition(call: PluginCall) {
        runOnMain {
            val pos = service()?.player?.currentPosition ?: 0L
            call.resolve(JSObject().put("position", pos.coerceAtLeast(0L)))
        }
    }

    @PluginMethod
    fun getDuration(call: PluginCall) {
        runOnMain {
            val d = service()?.player?.duration ?: 0L
            call.resolve(JSObject().put("duration", if (d > 0) d else 0L))
        }
    }

    @PluginMethod
    fun isPlaying(call: PluginCall) {
        runOnMain {
            val p = service()?.player
            val v = p?.let {
                it.isPlaying || (it.playWhenReady && (it.playbackState == Player.STATE_BUFFERING || it.playbackState == Player.STATE_READY))
            } == true
            call.resolve(JSObject().put("isPlaying", v).put("isStarting", isStartingUp && p?.isPlaying != true))
        }
    }

    // ---------- Audio effects ----------

    @PluginMethod
    fun getAudioSessionId(call: PluginCall) {
        runOnMain {
            service()?.ensureEffectsBound()
            val sid = service()?.player?.audioSessionId ?: 0
            call.resolve(JSObject().put("sessionId", sid))
        }
    }

    @PluginMethod
    fun setEQEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: true
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.eqEnabled = enabled
            svc?.ensureEffectsBound()
            svc?.applyPcmEq()
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setEQBand(call: PluginCall) {
        val band = call.getInt("band") ?: run { call.reject("missing band"); return }
        val mb = call.getInt("levelMillibels") ?: run { call.reject("missing levelMillibels"); return }
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.ensureEffectsBound()
            val clamped = mb.coerceIn(PcmEqualizer.MIN_LEVEL_MB, PcmEqualizer.MAX_LEVEL_MB).toShort()
            svc?.savedEqBands?.put(band.toShort(), clamped)
            svc?.applyPcmEq()
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setEQBands(call: PluginCall) {
        val arr = call.getArray("bands") ?: run { call.reject("missing bands"); return }
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.ensureEffectsBound()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val band = obj.optInt("band", -1)
                if (band < 0) continue
                val clamped = obj.optInt("levelMillibels", 0)
                    .coerceIn(PcmEqualizer.MIN_LEVEL_MB, PcmEqualizer.MAX_LEVEL_MB).toShort()
                svc?.savedEqBands?.put(band.toShort(), clamped)
            }
            svc?.applyPcmEq()
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun getEQBands(call: PluginCall) {
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.ensureEffectsBound()
            val out = JSObject()
            val arr = org.json.JSONArray()
            for (i in 0 until PcmEqualizer.BAND_COUNT) {
                val obj = JSObject()
                obj.put("index", i)
                obj.put("centerFrequencyHz", PcmEqualizer.CENTER_FREQS_HZ[i])
                obj.put("level", svc?.savedEqBands?.get(i.toShort())?.toInt() ?: 0)
                arr.put(obj)
            }
            out.put("available", true)
            out.put("numberOfBands", PcmEqualizer.BAND_COUNT)
            out.put("minLevel", PcmEqualizer.MIN_LEVEL_MB)
            out.put("maxLevel", PcmEqualizer.MAX_LEVEL_MB)
            out.put("bands", arr)
            call.resolve(out)
        }
    }

    @PluginMethod
    fun setBassBoost(call: PluginCall) {
        val strength = (call.getInt("strength") ?: 0).coerceIn(0, 1000)
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.savedBassBoostStrength = strength.toShort()
            svc?.ensureEffectsBound()
            svc?.applyPcmEq()
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setVirtualizer(call: PluginCall) {
        val strength = (call.getInt("strength") ?: 0).coerceIn(0, 1000)
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.savedVirtualizerStrength = strength.toShort()
            svc?.ensureEffectsBound()
            val v = svc?.virtualizer
            try {
                if (v != null) {
                    if (strength <= 0) { v.enabled = false }
                    else {
                        v.enabled = true
                        if (v.strengthSupported) v.setStrength(strength.toShort())
                    }
                }
            } catch (_: Throwable) {}
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setLoudnessEnhancer(call: PluginCall) {
        val gainMb = (call.getInt("gainMb") ?: 0).coerceIn(0, 2000)
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.savedLoudnessGainMb = gainMb
            svc?.ensureEffectsBound()
            // Loudness has one PCM owner, before the limiter.
            svc?.applyLoudness(gainMb)
            svc?.persistEffectState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setReverb(call: PluginCall) {
        val amount = (call.getInt("amount") ?: 0).coerceIn(0, 100)
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            svc?.ensureEffectsBound()
            svc?.applyReverb(amount)
            call.resolve()
        }
    }

    @PluginMethod
    fun setStemMix(call: PluginCall) {
        val vocalMix = (call.getInt("vocalMix") ?: 100).coerceIn(0, 140)
        val instrumentalMix = (call.getInt("instrumentalMix") ?: 100).coerceIn(0, 140)
        val shine = (call.getInt("shine") ?: 0).coerceIn(0, 100)
        val width = (call.getInt("width") ?: 50).coerceIn(0, 100)
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            service()?.applyStemMix(vocalMix, instrumentalMix, shine, width)
            call.resolve()
        }
    }

    @PluginMethod
    fun setPlaybackSpeed(call: PluginCall) {
        val speed = (call.getDouble("speed") ?: 1.0).coerceIn(0.5, 2.0).toFloat()
        val pitch = (call.getDouble("pitch") ?: 1.0).coerceIn(0.5, 2.0).toFloat()
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            service()?.applyPlaybackSpeed(speed, pitch)
            call.resolve()
        }
    }

    @PluginMethod
    fun setSkipSilence(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            service()?.applySkipSilence(enabled)
            call.resolve()
        }
    }

    @PluginMethod
    fun setBitPerfect(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val status = service()?.applyBitPerfect(enabled) ?: "rejected"
            call.resolve(com.getcapacitor.JSObject().put("status", status))
        }
    }

    @PluginMethod
    fun applyAudioEffects(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: true
        val bands = call.getArray("bands")
        val bass = (call.getInt("bassStrength") ?: 0).coerceIn(0, 1000)
        val virtualizer = (call.getInt("virtualizerStrength") ?: 0).coerceIn(0, 1000)
        val spatial = (call.getInt("spatialStrength") ?: 0).coerceIn(0, 1000)
        val surround = (call.getInt("surroundStrength") ?: 0).coerceIn(0, 1000)
        val loudness = (call.getInt("loudnessGainMb") ?: 0).coerceIn(0, 2000)
        val reverb = (call.getInt("reverbAmount") ?: 0).coerceIn(0, 100)
        val spaceWet = (call.getInt("spaceWet") ?: -1)
        val spaceRoom = (call.getInt("spaceRoom") ?: 50).coerceIn(0, 100)
        val spaceDamp = (call.getInt("spaceDamping") ?: 45).coerceIn(0, 100)
        val spaceWidth = (call.getInt("spaceWidth") ?: 80).coerceIn(0, 100)
        val spacePredelay = (call.getInt("spacePredelayMs") ?: 14).coerceIn(0, 240)
        val spaceSize = (call.getInt("spaceSize") ?: 100).coerceIn(50, 240)
        val spaceKind = call.getString("spaceKind")?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
        val beThere = call.getBoolean("spaceBeThere") ?: false
        val crossfeed = (call.getInt("crossfeed") ?: 0).coerceIn(0, 100)
        val balance = (call.getInt("balance") ?: 0).coerceIn(-100, 100)
        val mono = call.getBoolean("mono") ?: false
        val vocal = (call.getInt("vocalMix") ?: 100).coerceIn(0, 100)
        val instrumental = (call.getInt("instrumentalMix") ?: 100).coerceIn(0, 100)
        val speed = (call.getDouble("playbackSpeed") ?: 1.0).coerceIn(0.5, 2.0).toFloat()
        val pitch = (call.getDouble("playbackPitch") ?: 1.0).coerceIn(0.5, 2.0).toFloat()

        runWhenReady(5_000L, { call.reject("Audio service unavailable") }) {
            val svc = service()
            if (svc == null) { call.reject("Audio service unavailable"); return@runWhenReady }
            svc.eqEnabled = enabled
            if (bands != null) {
                for (i in 0 until bands.length()) {
                    val item = bands.optJSONObject(i) ?: continue
                    val band = item.optInt("band", -1)
                    if (band >= 0) svc.savedEqBands[band.toShort()] = item.optInt("levelMillibels", 0)
                        .coerceIn(PcmEqualizer.MIN_LEVEL_MB, PcmEqualizer.MAX_LEVEL_MB).toShort()
                }
            }
            svc.savedBassBoostStrength = bass.toShort()
            svc.savedVirtualizerStrength = virtualizer.toShort()
            svc.savedLoudnessGainMb = loudness
            svc.applyPcmEq()
            svc.applyBeThere(beThere)
            svc.applyOutputStage(crossfeed, balance, mono)
            // Settle the room FIRST so the enhancement/reverb updates below
            // never briefly replace the chosen Studio Space.
            if (spaceWet >= 0) {
                svc.applySpace(spaceRoom, spaceDamp, spaceWet.coerceIn(0, 100), spaceWidth, spacePredelay, spaceSize, spaceKind)
            } else {
                svc.clearSpace()
            }
            svc.applyPcmEnhancements(
                spatialStrength = spatial,
                surroundStrength = surround,
                lateNightGainMb = loudness,
                reverbAmount = reverb,
            )
            // Stem Lab owns the native stem processor independently. Reapplying
            // EQ must never overwrite the active per-song remix.
            svc.ensureEffectsBound(forceReapply = true)
            svc.applyPlaybackSpeed(speed, pitch)
            svc.applyReverb(reverb)
            svc.persistEffectState()

            call.resolve()
        }
    }

    override fun handleOnDestroy() {
        // Stop sending notification button presses to this destroyed screen,
        // but never clear a newer screen's callback.
        if (NativeMediaEvents.onAction === mediaActionCallback) NativeMediaEvents.onAction = null
        mediaActionCallback = null
        playGeneration.incrementAndGet()
        stopProgress()
        playerListener?.let { listenerPlayer?.removeListener(it) }
        analyticsListener?.let { (listenerPlayer as? ExoPlayer)?.removeAnalyticsListener(it) }
        analyticsListener = null
        playerListener = null
        listenerPlayer = null
        listenerAttached = false
        main.removeCallbacksAndMessages(null)
        synchronized(pendingCommands) { pendingCommands.clear() }
        try {
            context.applicationContext.unbindService(connection)
        } catch (_: Throwable) {}
        serviceConnected = false
        super.handleOnDestroy()
    }
}

