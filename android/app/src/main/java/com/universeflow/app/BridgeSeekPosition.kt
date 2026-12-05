package com.universeflow.app

/** JSON represents typical song times as Integer, not Long. Capacitor's
 * getLong accepts only Long and rejects 90_000 (a normal 90-second seek). */
object BridgeSeekPosition {
    fun parse(value: Any?): Long? {
        val number = value as? Number ?: return null
        val ms = number.toDouble()
        if (!ms.isFinite() || ms < 0.0 || ms > 9_007_199_254_740_991.0) return null
        return ms.toLong()
    }
}