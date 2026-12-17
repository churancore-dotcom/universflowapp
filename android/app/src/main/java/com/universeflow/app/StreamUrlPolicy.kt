package com.universeflow.app

import java.net.URLDecoder

/** Pure helpers for signed media URL lifetime and resolver retry policy. */
object StreamUrlPolicy {
    private const val DEFAULT_TTL_MS = 4L * 60L * 60L * 1000L
    private const val EXPIRY_SAFETY_MS = 2L * 60L * 1000L

    fun expiresAt(url: String, nowMs: Long = System.currentTimeMillis()): Long {
        val rawQuery = url.substringAfter('?', "").substringBefore('#')
        val expireSeconds = rawQuery.split('&')
            .firstNotNullOfOrNull { part ->
                val separator = part.indexOf('=')
                if (separator <= 0) return@firstNotNullOfOrNull null
                val key = decode(part.substring(0, separator))
                if (key != "expire" && key != "expires") return@firstNotNullOfOrNull null
                decode(part.substring(separator + 1)).toLongOrNull()
            }
        val signedExpiry = expireSeconds?.times(1000L)?.minus(EXPIRY_SAFETY_MS)
        return signedExpiry?.takeIf { it > nowMs } ?: nowMs + DEFAULT_TTL_MS
    }

    /**
     * Whether a URL resolved at [resolvedAtMs] can still be reopened: a signed
     * `expire` must lie beyond the safety margin; unsigned URLs get the default TTL.
     */
    fun canReuse(url: String, resolvedAtMs: Long, nowMs: Long = System.currentTimeMillis()): Boolean {
        val rawQuery = url.substringAfter('?', "").substringBefore('#')
        val expireSeconds = rawQuery.split('&').firstNotNullOfOrNull { part ->
            val separator = part.indexOf('=')
            if (separator <= 0) return@firstNotNullOfOrNull null
            val key = decode(part.substring(0, separator))
            if (key != "expire" && key != "expires") null else decode(part.substring(separator + 1)).toLongOrNull()
        }
        return if (expireSeconds != null) expireSeconds * 1000L - EXPIRY_SAFETY_MS > nowMs
        else nowMs - resolvedAtMs < DEFAULT_TTL_MS
    }

    /** HTTP statuses that mean the signed URL itself is dead, not the network. */
    fun isRejection(httpStatus: Int): Boolean = httpStatus == 401 || httpStatus == 403 || httpStatus == 410

    /**
     * After a rejection, look the song up again at most once per [REJECTION_REFRESH_GAP_MS]
     * for the same song; a different song always gets its own fresh lookup.
     */
    const val REJECTION_REFRESH_GAP_MS = 4_000L
    fun shouldRefreshAfterRejection(sameSong: Boolean, lastRefreshAtMs: Long, nowMs: Long): Boolean =
        !sameSong || nowMs - lastRefreshAtMs >= REJECTION_REFRESH_GAP_MS

    fun isUsable(expiresAtMs: Long, nowMs: Long = System.currentTimeMillis()): Boolean =
        expiresAtMs > nowMs

    private fun decode(value: String): String =
        try { URLDecoder.decode(value, "UTF-8") } catch (_: Throwable) { value }
}