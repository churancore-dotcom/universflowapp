package com.universeflow.app

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Measured head-related responses (MIT Media Lab KEMAR dummy head, compact set,
 * Gardner & Martin 1994), diffuse-field equalised, minimum-phase, 48 kHz,
 * on a 5° azimuth x 10° elevation grid. The interaural delay is removed from
 * the data because [BinauralOrbit] applies it with smooth fractional delays.
 * Layout of assets/hrtf/kemar48.bin: "UFH1", elevCount, elevStart, elevStep,
 * azCount, azStep, taps, then float32 [elev][az][ear][tap].
 */
class MeasuredHrtf(
    val elevCount: Int, val elevStart: Int, val elevStep: Int,
    val azCount: Int, val azStep: Int, val taps: Int,
    private val data: FloatArray,
) {
    /** Filter offset for grid point (elevation index, azimuth index, ear). */
    fun offset(ei: Int, ai: Int, ear: Int): Int = ((ei * azCount + ai) * 2 + ear) * taps

    fun coeff(i: Int): Float = data[i]

    /**
     * Bilinear blend of the four nearest measured directions into [dst].
     * [azDeg] 0 = front, 90 = right; [elDeg] positive = up.
     */
    fun interpolate(azDeg: Double, elDeg: Double, ear: Int, dst: FloatArray) {
        val a = ((azDeg % 360.0) + 360.0) % 360.0 / azStep
        val a0 = a.toInt() % azCount
        val a1 = (a0 + 1) % azCount
        val ta = (a - a.toInt()).toFloat()
        val e = ((elDeg - elevStart) / elevStep).coerceIn(0.0, (elevCount - 1).toDouble())
        val e0 = e.toInt().coerceAtMost(elevCount - 1)
        val e1 = (e0 + 1).coerceAtMost(elevCount - 1)
        val te = (e - e0).toFloat()
        val w00 = (1 - ta) * (1 - te); val w01 = ta * (1 - te)
        val w10 = (1 - ta) * te; val w11 = ta * te
        val o00 = offset(e0, a0, ear); val o01 = offset(e0, a1, ear)
        val o10 = offset(e1, a0, ear); val o11 = offset(e1, a1, ear)
        for (k in 0 until taps) {
            dst[k] = w00 * data[o00 + k] + w01 * data[o01 + k] + w10 * data[o10 + k] + w11 * data[o11 + k]
        }
    }

    companion object {
        @Volatile var shared: MeasuredHrtf? = null

        /** Parses the asset; returns null for anything malformed. */
        fun parse(bytes: ByteArray): MeasuredHrtf? {
            if (bytes.size < 28 || String(bytes, 0, 4, Charsets.US_ASCII) != "UFH1") return null
            val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            bb.position(4)
            val ec = bb.int; val es = bb.int; val estep = bb.int
            val ac = bb.int; val astep = bb.int; val taps = bb.int
            val n = ec * ac * 2 * taps
            if (ec <= 0 || ac <= 0 || taps <= 0 || bytes.size < 28 + n * 4) return null
            val d = FloatArray(n)
            bb.asFloatBuffer().get(d)
            // Normalise so the average direction keeps the song's loudness.
            var energy = 0.0
            for (v in d) energy += v * v
            val perFilter = energy / (ec * ac * 2)
            if (perFilter <= 0.0) return null
            val g = (1.0 / Math.sqrt(perFilter)).toFloat()
            for (i in d.indices) d[i] *= g
            return MeasuredHrtf(ec, es, estep, ac, astep, taps, d)
        }

        fun load(assets: android.content.res.AssetManager) {
            if (shared != null) return
            shared = try { assets.open("hrtf/kemar48.bin").use { parse(it.readBytes()) } } catch (_: Throwable) { null }
        }
    }
}
