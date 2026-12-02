package com.universeflow.app

import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.CompletableFuture
import java.util.concurrent.atomic.AtomicReference

/**
 * On-device stream resolver — DEEP MODE.
 *
 * Two independent sources race for every track:
 *  1. JioSaavn (title + artist) — direct CDN URL, no cipher. Its confidence
 *     check (see [JioSaavnClient.searchAndResolve]) rejects covers, live takes
 *     and remixes.
 *  2. On-device YouTube via [NativeYouTubeResolver] — multi-client InnerTube
 *     race with on-device cipher/n-param solving and BotGuard PoTokens. When a
 *     track has no videoId, [YouTubeSearch] finds one from title + artist first.
 *
 * Both sources share a single bounded deadline. The first successful stream
 * wins, so a failure or block in either source cannot extend playback startup.
 */
object MasterResolver {

    private const val TAG = "MasterResolver"

    data class Resolved(val url: String, val source: String, val expiresAt: Long, val bitrateKbps: Int = 0)

    /** Settings → Streaming Quality "320 kbps" (cap ≥ 320 kbps). */
    @Volatile var prefer320: Boolean = false

    /**
     * CompletableFuture.cancel(true) never interrupts its worker thread, so
     * losing racers kept downloading in the background. Run on a FutureTask
     * and forward cancellation so the loser's blocking network call stops.
     */
    private fun <T> interruptibleAsync(block: () -> T, executor: java.util.concurrent.ExecutorService): CompletableFuture<T> {
        val result = CompletableFuture<T>()
        val task = executor.submit {
            try { result.complete(block()) } catch (t: Throwable) { result.completeExceptionally(t) }
        }
        result.whenComplete { _, _ -> if (result.isCancelled) task.cancel(true) }
        return result
    }

    /** Shared pool: racing spawns two short-lived tasks per resolve. */
    private val pool = Executors.newCachedThreadPool { r ->
        Thread({
            // Lookups (and their cipher solving) run below audio priority so a
            // prefetch can never starve playback while another app is in front.
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
            r.run()
        }, "uf-resolve").apply { isDaemon = true }
    }

    /**
     * Coalesce every request for the same track. Before this guard, a tap could
     * start one race from playQueue(), another from ResolvingDataSource, and
     * more from rail/queue prefetch. Those duplicate InnerTube + JioSaavn calls
     * competed for the same sockets and made the foreground play slower.
     */
    private val inFlight = java.util.concurrent.ConcurrentHashMap<String, CompletableFuture<Resolved?>>()

    /**
     * Bumped every time the listener starts a new song or queue. Warm-up
     * lookups remember the value they were queued under and stop as soon as it
     * changes, so lookups for songs the user skipped past no longer hog the
     * network while the next song is trying to start.
     */
    private val playbackEpoch = java.util.concurrent.atomic.AtomicLong(0L)

    /** Small dedicated pool so warm-up never competes with a foreground tap for threads. */
    private val prefetchPool = Executors.newFixedThreadPool(2) { r ->
        Thread(r, "uf-prefetch").apply { isDaemon = true; priority = Thread.MIN_PRIORITY }
    }

    fun beginPlayback(): Long = playbackEpoch.incrementAndGet()
    fun currentEpoch(): Long = playbackEpoch.get()

    private fun record(
        videoId: String?, label: String, winner: String, latencyMs: Long, ytFailure: String?,
    ) {
        Log.i(TAG, "resolved '$label' via $winner in ${latencyMs}ms" +
            (ytFailure?.let { " (yt failure: $it)" } ?: ""))
    }

    fun resolve(
        videoId: String?,
        title: String?,
        artist: String?,
        timeoutMs: Long = 5200L,
    ): Resolved? {
        val canSaavn = !title.isNullOrBlank() && !artist.isNullOrBlank()
        val canYouTube = videoId?.length == 11 || !title.isNullOrBlank()
        if (!canSaavn && !canYouTube) return null

        val key = videoId?.takeIf { it.length == 11 }
            ?: "${title.orEmpty().trim().lowercase()}|${artist.orEmpty().trim().lowercase()}"
        val callerStart = System.currentTimeMillis()
        val mine = CompletableFuture<Resolved?>()
        val existing = inFlight.putIfAbsent(key, mine)
        if (existing != null) {
            // Joining callers honour THEIR deadline, not the owner's: a short
            // prefetch can't stall a tap, and a tap whose shared lookup came
            // back empty retries alone with whatever budget it has left.
            val shared = try {
                existing.get(ResolverDeadline.waitBudget(callerStart, System.currentTimeMillis(), timeoutMs), java.util.concurrent.TimeUnit.MILLISECONDS)
            } catch (_: Throwable) { null }
            if (shared != null) return shared
            val retry = ResolverDeadline.retryBudget(callerStart, System.currentTimeMillis(), timeoutMs) ?: return null
            return resolveFresh(videoId, title, artist, retry)
        }

        return try {
            val result = resolveFresh(videoId, title, artist, timeoutMs)
            mine.complete(result)
            result
        } catch (t: Throwable) {
            mine.completeExceptionally(t)
            throw t
        } finally {
            inFlight.remove(key, mine)
        }
    }

    private fun resolveFresh(
        videoId: String?,
        title: String?,
        artist: String?,
        timeoutMs: Long,
    ): Resolved? {
        val label = listOfNotNull(title, artist).joinToString(" — ").ifBlank { videoId ?: "?" }
        val startedAt = System.currentTimeMillis()
        val ytFailure = AtomicReference<String?>(null)
        // Set once this lookup has an answer or gave up; the YouTube candidate
        // loop checks it so a losing race stops instead of trying more uploads.
        val finished = java.util.concurrent.atomic.AtomicBoolean(false)

        // ── YouTube (deep): already-cached stream first, then a full resolve.
        val direct = videoId?.takeIf { it.length == 11 }
        val cachedYt = direct?.let { runCatching { NativeYouTubeResolver.peek(it) }.getOrNull() }
        if (cachedYt != null && !prefer320) {
            record(direct, label, "youtube:${cachedYt.client}", System.currentTimeMillis() - startedAt, null)
            return Resolved(cachedYt.url, "youtube", 0L)
        }
        if (!prefer320) direct?.let { NewPipeResolver.peek(it) }?.let { np ->
            record(direct, label, "youtube:newpipe", System.currentTimeMillis() - startedAt, null)
            return Resolved(np.url, "youtube", np.expiresAt)
        }

        val ytDeadline = startedAt + timeoutMs.coerceIn(1_000L, 6_500L)
        val ytFuture: CompletableFuture<Resolved?>? = if (direct != null || !title.isNullOrBlank()) {
            interruptibleAsync({
                try {
                    // Candidate list, not a single guess: when the best match is
                    // age-gated, region-blocked or SABR-only, the next accepted
                    // match still gets a turn inside the same deadline instead
                    // of the whole YouTube path counting as a miss.
                    val ids = when {
                        direct != null -> listOf(direct)
                        else -> YouTubeSearch.searchVideoIds(title.orEmpty(), artist.orEmpty(), limit = 3)
                    }
                    if (ids.isEmpty()) {
                        ytFailure.set("NO_VIDEO_ID_MATCH")
                        return@interruptibleAsync null
                    }
                    for (id in ids) {
                        if (finished.get()) return@interruptibleAsync null
                        val budget = ytDeadline - System.currentTimeMillis()
                        if (budget < 700L) break
                        // NewPipe Extractor and our own resolver race; first playable wins.
                        val np = interruptibleAsync({ NewPipeResolver.resolve(id) }, pool)
                        val own = interruptibleAsync({
                            NativeYouTubeResolver.resolve(id, timeoutMs = budget.coerceAtMost(4200L))
                        }, pool)
                        val stop = System.currentTimeMillis() + budget.coerceAtMost(4500L)
                        while (System.currentTimeMillis() < stop && !(np.isDone && own.isDone)) {
                            if (finished.get()) {
                                np.cancel(true); own.cancel(true)
                                return@interruptibleAsync null
                            }
                            np.takeIf { it.isDone }?.let { f -> runCatching { f.getNow(null) }.getOrNull() }?.let { h ->
                                own.cancel(true)
                                return@interruptibleAsync Resolved(h.url, "youtube:newpipe", h.expiresAt)
                            }
                            own.takeIf { it.isDone }?.let { f -> runCatching { f.getNow(null) }.getOrNull() }?.let { h ->
                                np.cancel(true)
                                return@interruptibleAsync Resolved(h.url, "youtube:${h.client}", 0L)
                            }
                            Thread.sleep(20L)
                        }
                        // getNow() throws on unfinished futures; only read completed ones.
                        np.takeIf { it.isDone }?.let { f -> runCatching { f.getNow(null) }.getOrNull() }
                            ?.let { own.cancel(true); return@interruptibleAsync Resolved(it.url, "youtube:newpipe", it.expiresAt) }
                        own.takeIf { it.isDone }?.let { f -> runCatching { f.getNow(null) }.getOrNull() }
                            ?.let { np.cancel(true); return@interruptibleAsync Resolved(it.url, "youtube:${it.client}", 0L) }
                        np.cancel(true); own.cancel(true)
                        ytFailure.set(listOfNotNull(
                            NewPipeResolver.lastFailure(),
                            runCatching { NativeYouTubeResolver.lastFailure(id) }.getOrNull(),
                        ).joinToString(" | ").ifBlank { "NO_PLAYABLE_STREAM" })
                    }
                    null
                } catch (t: Throwable) {
                    ytFailure.set(t.message ?: "YT_ERROR")
                    null
                }
            }, pool)
        } else null

        // ── JioSaavn: runs in parallel so a YouTube block never stalls a tap.
        val saavnFuture: CompletableFuture<Resolved?>? =
            if (!title.isNullOrBlank() && !artist.isNullOrBlank()) {
                interruptibleAsync({
                    try {
                        JioSaavnClient.searchAndResolve(title, artist)?.let { saavn ->
                            Log.d(TAG, "JioSaavn hit for $title / $artist -> ${saavn.bitrateKbps}kbps")
                            Resolved(saavn.url, "jiosaavn", saavn.expiresAt, saavn.bitrateKbps)
                        }
                    } catch (t: Throwable) {
                        Log.w(TAG, "JioSaavn lookup error: ${t.message}")
                        null
                    }
                }, pool)
            } else null

        fun peekDone(f: CompletableFuture<Resolved?>?): Resolved? =
            if (f != null && f.isDone) runCatching { f.getNow(null) }.getOrNull() else null

        // Enforce one real deadline. The former sequential waits could exceed
        // ExoPlayer's seven-second source deadline and turn a successful late
        // resolution into silence. Poll both independent sources and accept the
        // first success without allowing one fast null to cancel the other.
        var winner: Resolved? = null
        val deadline = startedAt + timeoutMs.coerceIn(1_000L, 6_500L)
        while (winner == null && System.currentTimeMillis() < deadline) {
            val yt = peekDone(ytFuture)
            val sv = peekDone(saavnFuture)
            winner = when (HighQualityPick.choose(
                prefer320 = prefer320,
                ytReady = yt != null,
                saavnReady = sv != null,
                saavnKbps = sv?.bitrateKbps ?: 0,
                saavnPending = saavnFuture != null && !saavnFuture.isDone,
                elapsedMs = System.currentTimeMillis() - startedAt,
            )) {
                HighQualityPick.Choice.SAAVN -> sv
                HighQualityPick.Choice.YOUTUBE -> yt
                else -> if (ytFuture?.isDone != false && saavnFuture?.isDone != false) break else null
            }
            if (winner == null) {
                try { Thread.sleep(20L) } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                    break
                }
            }
        }
        // A racer that completed right at the deadline is still a valid answer.
        if (winner == null) {
            val sv = peekDone(saavnFuture)
            winner = if (prefer320 && (sv?.bitrateKbps ?: 0) >= 320) sv else peekDone(ytFuture) ?: sv
        }
        finished.set(true)
        ytFuture?.cancel(true)
        saavnFuture?.cancel(true)

        record(
            videoId, label, winner?.source ?: "miss",
            System.currentTimeMillis() - startedAt, ytFailure.get(),
        )
        return winner?.let { Resolved(it.url, if (it.source.startsWith("youtube")) "youtube" else it.source, it.expiresAt, it.bitrateKbps) }
    }

    /**
     * Pre-resolve up to [limit] tracks in parallel on the shared pool.
     * Used by ExoPlayerPlugin.preloadQueue / playQueue warm-up.
     */
    fun prefetch(tracks: List<Triple<String?, String?, String?>>, limit: Int = 5) {
        val selected = tracks.take(limit)
        val epoch = playbackEpoch.get()
        selected.forEach { (vid, title, artist) ->
            prefetchPool.execute {
                // The user moved on before this warm-up started: skip it.
                if (playbackEpoch.get() != epoch) return@execute
                try { resolve(vid, title, artist, timeoutMs = 5200L) }
                catch (_: Throwable) {}
            }
        }
    }
}
