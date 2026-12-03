package com.universeflow.app

import android.content.res.AssetManager
import kotlin.math.min

/**
 * Real measured room impulse responses (OpenAIR, University of York, CC BY 4.0)
 * bundled in assets/rooms/<spaceId>.wav as 48 kHz 24-bit stereo (16-bit also accepted), direct sound
 * removed. Spaces without a recording fall back to the synthesized room.
 */
object RecordedRooms {
    @Volatile var assets: AssetManager? = null

    fun load(id: String, sr: Int): Pair<FloatArray, FloatArray>? {
        val am = assets ?: return null
        val bytes = try { am.open("rooms/$id.wav").use { it.readBytes() } } catch (_: Throwable) { return null }
        return decode(bytes, sr)
    }

    /** Parses a PCM16 stereo WAV and linearly resamples it to [sr]. */
    internal fun decode(b: ByteArray, sr: Int): Pair<FloatArray, FloatArray>? {
        fun u16(o: Int) = (b[o].toInt() and 0xff) or ((b[o + 1].toInt() and 0xff) shl 8)
        fun u32(o: Int) = u16(o) or (u16(o + 2) shl 16)
        if (b.size < 44) return null
        var p = 12; var ch = 0; var rate = 0; var bits = 0; var dataOff = -1; var dataLen = 0
        while (p + 8 <= b.size) {
            val tag = String(b, p, 4, Charsets.US_ASCII); val len = u32(p + 4)
            if (tag == "fmt ") { ch = u16(p + 10); rate = u32(p + 12); bits = u16(p + 22) }
            if (tag == "data") { dataOff = p + 8; dataLen = min(len, b.size - dataOff); break }
            p += 8 + len + (len and 1)
        }
        if (dataOff < 0 || (bits != 16 && bits != 24) || ch !in 1..2 || rate <= 0) return null
        val bps = bits / 8
        val frames = dataLen / (bps * ch)
        val l = FloatArray(frames); val r = FloatArray(frames)
        fun sample(o: Int): Float = if (bps == 2) u16(o).toShort() / 32768f
            else (((b[o].toInt() and 0xff) shl 8) or ((b[o + 1].toInt() and 0xff) shl 16) or (b[o + 2].toInt() shl 24)) / 2147483648f
        for (i in 0 until frames) {
            val o = dataOff + i * bps * ch
            l[i] = sample(o)
            r[i] = if (ch == 2) sample(o + bps) else l[i]
        }
        if (rate == sr) return l to r
        return resample(l, rate, sr) to resample(r, rate, sr)
    }

    /** Windowed-sinc (Blackman, 32 taps per side) resampler; band-limited, no aliasing. */
    internal fun resample(x: FloatArray, from: Int, to: Int): FloatArray {
        val outLen = (x.size.toLong() * to / from).toInt()
        val y = FloatArray(outLen)
        val step = from.toDouble() / to
        val cutoff = min(1.0, to.toDouble() / from) * 0.97
        val half = 32
        for (i in 0 until outLen) {
            val pos = i * step
            val c = pos.toInt()
            var acc = 0.0
            for (k in c - half + 1..c + half) {
                if (k < 0 || k >= x.size) continue
                val t = pos - k
                val sinc = if (t == 0.0) 1.0 else kotlin.math.sin(Math.PI * cutoff * t) / (Math.PI * cutoff * t)
                val w = 0.42 + 0.5 * kotlin.math.cos(Math.PI * t / half) + 0.08 * kotlin.math.cos(2 * Math.PI * t / half)
                acc += x[k] * cutoff * sinc * w
            }
            y[i] = acc.toFloat()
        }
        return y
    }
}
