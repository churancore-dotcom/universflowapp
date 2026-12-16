package com.universeflow.app

import kotlin.math.abs
import kotlin.math.exp

/**
 * Final listening stage: headphone crossfeed, left/right balance and mono.
 *
 * Crossfeed sends a low-passed (~700 Hz head shadow), ~0.3 ms delayed copy of
 * each side to the other ear, the way two real speakers reach both ears, so
 * hard-panned mixes stop feeling stuck inside the head. Balance only ever
 * turns the far side down and mono is a half-sum, so neither can clip.
 * The gain maths mirrors src/lib/outputStage.ts. Fully off is a bit-exact
 * passthrough.
 */
class OutputStage {
    companion object {
        const val CUTOFF_HZ = 700.0
        const val DELAY_S = 0.0003
        private const val RING = 64
        private const val EPS = 0.0001f

        fun directGain(level: Float) = 1f - 0.3f * level.coerceIn(0f, 1f)
        fun feedGain(level: Float) = 0.45f * level.coerceIn(0f, 1f)
        fun leftGain(balance: Float) = if (balance > 0f) 1f - balance.coerceAtMost(1f) else 1f
        fun rightGain(balance: Float) = if (balance < 0f) 1f + balance.coerceAtLeast(-1f) else 1f
    }

    @Volatile private var targetFeed = 0f
    @Volatile private var targetBalance = 0f
    @Volatile private var targetMono = 0f
    private var feed = 0f
    private var balance = 0f
    private var mono = 0f
    private var lpL = 0f
    private var lpR = 0f
    private var lpCoeff = 0.09f
    private var smooth = 0.001f
    private val ringL = FloatArray(RING)
    private val ringR = FloatArray(RING)
    private var write = 0
    private var delay = 14
    private var running = false

    fun set(crossfeedPercent: Int, balancePercent: Int, monoOn: Boolean) {
        targetFeed = crossfeedPercent.coerceIn(0, 100) / 100f
        targetBalance = balancePercent.coerceIn(-100, 100) / 100f
        targetMono = if (monoOn) 1f else 0f
    }

    fun configure(sampleRate: Int) {
        lpCoeff = (1.0 - exp(-2.0 * Math.PI * CUTOFF_HZ / sampleRate)).toFloat()
        smooth = (1.0 - exp(-1.0 / (sampleRate * 0.025))).toFloat()
        delay = Math.round(sampleRate * DELAY_S).toInt().coerceIn(1, RING - 1)
        reset()
    }

    fun reset() {
        lpL = 0f; lpR = 0f
        ringL.fill(0f); ringR.fill(0f)
        write = 0
    }

    val isActive: Boolean
        get() = targetFeed > 0f || targetBalance != 0f || targetMono > 0f ||
            feed > EPS || abs(balance) > EPS || mono > EPS

    /** [allowCrossfeed] is false while 9D or Be There already render ear-to-ear bleed. */
    fun process(left: Float, right: Float, out: FloatArray, allowCrossfeed: Boolean = true) {
        if (!isActive) {
            if (running) { reset(); feed = 0f; balance = 0f; mono = 0f; running = false }
            out[0] = left; out[1] = right
            return
        }
        running = true
        feed += smooth * ((if (allowCrossfeed) targetFeed else 0f) - feed)
        balance += smooth * (targetBalance - balance)
        mono += smooth * (targetMono - mono)

        lpL += lpCoeff * (left - lpL)
        lpR += lpCoeff * (right - lpR)
        ringL[write] = lpL
        ringR[write] = lpR
        val read = (write - delay + RING) and (RING - 1)
        write = (write + 1) and (RING - 1)

        val direct = directGain(feed)
        val cross = feedGain(feed)
        var l = left * direct + ringR[read] * cross
        var r = right * direct + ringL[read] * cross
        val mid = (l + r) * 0.5f
        l += (mid - l) * mono
        r += (mid - r) * mono
        out[0] = l * leftGain(balance)
        out[1] = r * rightGain(balance)
    }
}
