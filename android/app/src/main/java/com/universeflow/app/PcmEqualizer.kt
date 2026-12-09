package com.universeflow.app

import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Device-independent 10-band parametric equalizer running inside the Media3 PCM
 * pipeline.
 *
 * The Android `android.media.audiofx.Equalizer` is a vendor effect: band count,
 * centre frequencies and even availability differ per device, and several
 * Qualcomm/MTK builds silently ignore band writes or reset to flat on every new
 * audio session. That is why "bands kaam nhi kr rhe" on real phones. This class
 * replaces it with our own biquad chain, so every band behaves identically on
 * every device and survives session rebinds (the processor lives with the
 * renderer, not with the session id).
 *
 * Gains are smoothed per block, so a slider drag is a sweep instead of a
 * coefficient jump (the audible "zipper" click / audio-track stall).
 */
class PcmEqualizer {
    companion object {
        /** Fixed, ISO-ish 10-band layout reported to the UI. */
        val CENTER_FREQS_HZ = intArrayOf(31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)
        const val BAND_COUNT = 10
        const val MIN_LEVEL_MB = -1500
        const val MAX_LEVEL_MB = 1500
        /** Octave-wide bands (Q≈1.41): Q=1 made neighbours overlap and stack, so
         *  two raised sliders became one huge muddy boost. */
        private const val Q = 1.41
        /** Max dB moved per smoothing block; keeps sweeps click-free. */
        private const val MAX_DB_STEP = 0.08f
        private const val CHANNELS = 2
        private const val FILTER_COUNT = BAND_COUNT + 1
    }

    @Volatile private var enabled = false
    // Written by effect updates, read on the audio thread: atomic float bits
    // give safe visibility without locking the playback path.
    private val targetDb = java.util.concurrent.atomic.AtomicIntegerArray(FILTER_COUNT)
    private fun targetBandDb(index: Int): Float = Float.fromBits(targetDb.get(index))
    private val coefficientScratch = DoubleArray(5)
    private val currentDb = FloatArray(FILTER_COUNT)
    @Volatile private var bassDb = 0f
    private var preGain = 1f
    private val responseCos = DoubleArray(192)
    private val responseCos2 = DoubleArray(192)

    fun setBassStrength(strength: Int) { bassDb = strength.coerceIn(0, 1000) * 0.009f }

    // Double precision: float biquads at 31-125 Hz accumulate rounding noise
    // and audible grit (low w0 makes the poles sit right next to the unit circle).
    private val b0 = DoubleArray(FILTER_COUNT) { 1.0 }
    private val b1 = DoubleArray(FILTER_COUNT)
    private val b2 = DoubleArray(FILTER_COUNT)
    private val a1 = DoubleArray(FILTER_COUNT)
    private val a2 = DoubleArray(FILTER_COUNT)

    private val x1 = Array(CHANNELS) { DoubleArray(FILTER_COUNT) }
    private val x2 = Array(CHANNELS) { DoubleArray(FILTER_COUNT) }
    private val y1 = Array(CHANNELS) { DoubleArray(FILTER_COUNT) }
    private val y2 = Array(CHANNELS) { DoubleArray(FILTER_COUNT) }

    private var sampleRate = 44100
    /** True while any band is non-flat or still ramping back to flat. */
    private var active = false

    fun setEnabled(value: Boolean) {
        enabled = value
    }

    fun isEnabled(): Boolean = enabled

    fun setBandMillibels(index: Int, millibels: Int) {
        if (index < 0 || index >= BAND_COUNT) return
        targetDb.set(index, (millibels.coerceIn(MIN_LEVEL_MB, MAX_LEVEL_MB) / 100f).toRawBits())
    }

    fun getBandMillibels(index: Int): Int {
        if (index < 0 || index >= BAND_COUNT) return 0
        return (targetBandDb(index) * 100f).toInt()
    }

    fun configure(rate: Int) {
        sampleRate = if (rate > 0) rate else 44100
        for (i in responseCos.indices) {
            val frequency = 10.0 * (sampleRate * 0.499 / 10.0).pow(i.toDouble() / (responseCos.size - 1))
            val w = 2.0 * Math.PI * frequency / sampleRate
            responseCos[i] = cos(w)
            responseCos2[i] = cos(2 * w)
        }
        for (i in 0 until FILTER_COUNT) {
            currentDb[i] = if (i == BAND_COUNT) bassDb else if (enabled) targetBandDb(i) else 0f
            recompute(i)
        }
        updateHeadroom()
        reset()
    }

    fun reset() {
        for (c in 0 until CHANNELS) {
            java.util.Arrays.fill(x1[c], 0.0)
            java.util.Arrays.fill(x2[c], 0.0)
            java.util.Arrays.fill(y1[c], 0.0)
            java.util.Arrays.fill(y2[c], 0.0)
        }
    }

    /**
     * Advance gain smoothing one block. Returns true when the chain has to be
     * run for this block (non-flat, or still fading out to flat).
     */
    fun tickBlock(): Boolean {
        var moving = false
        var nonFlat = false
        for (i in 0 until FILTER_COUNT) {
            val goal = if (i == BAND_COUNT) bassDb else if (enabled) targetBandDb(i) else 0f
            val delta = goal - currentDb[i]
            if (kotlin.math.abs(delta) > 0.001f) {
                currentDb[i] += delta.coerceIn(-MAX_DB_STEP, MAX_DB_STEP)
                recompute(i)
                moving = true
            }
            if (kotlin.math.abs(currentDb[i]) > 0.01f) nonFlat = true
        }
        active = nonFlat || moving
        if (moving) updateHeadroom()
        if (!active) reset()
        return active
    }

    fun process(channel: Int, input: Float): Float {
        if (!active || channel >= CHANNELS) return input
        var sample = input.toDouble()
        for (i in 0 until FILTER_COUNT) {
            if (kotlin.math.abs(currentDb[i]) < 0.005f) continue
            val x0 = sample
            val out = b0[i] * x0 + b1[i] * x1[channel][i] + b2[i] * x2[channel][i] -
                a1[i] * y1[channel][i] - a2[i] * y2[channel][i]
            x2[channel][i] = x1[channel][i]
            x1[channel][i] = x0
            y2[channel][i] = y1[channel][i]
            y1[channel][i] = out
            sample = out
        }
        return sample.toFloat()
    }

    /** RBJ peaking-EQ coefficients for one band at its current gain. */
    private fun recompute(index: Int) {
        // A 32 kHz source has no 16 kHz content (Nyquist). The old guard
        // silently bypassed the top slider completely on these songs. Move
        // unsupported centres below Nyquist instead; never claim to recreate
        // treble missing from the source. 44.1/48 kHz keep their exact centres.
        val nominal = if (index == BAND_COUNT) BASS_SHELF_HZ else CENTER_FREQS_HZ[index].toDouble()
        val freq = minOf(nominal, sampleRate * 0.4)
        val a = 10.0.pow(currentDb[index] / 40.0)
        val w0 = 2.0 * Math.PI * freq / sampleRate
        val cosW0 = cos(w0)
        if (index == BAND_COUNT) {
            // RBJ low shelf, before the limiter and shared by both players.
            val shelfAlpha = sin(w0) / sqrt(2.0)
            val beta = 2.0 * sqrt(a) * shelfAlpha
            val denominator = (a + 1) + (a - 1) * cosW0 + beta
            b0[index] = a * ((a + 1) - (a - 1) * cosW0 + beta) / denominator
            b1[index] = 2 * a * ((a - 1) - (a + 1) * cosW0) / denominator
            b2[index] = a * ((a + 1) - (a - 1) * cosW0 - beta) / denominator
            a1[index] = -2 * ((a - 1) + (a + 1) * cosW0) / denominator
            a2[index] = ((a + 1) + (a - 1) * cosW0 - beta) / denominator
            return
        }
        // Analog-matched peaking EQ (Vicanek 2016). RBJ's bilinear design forces
        // 0 dB at Nyquist, so the 8k/16k sliders barely moved the treble
        // (+6 dB at 16k gave ~+1 dB at 20k). Matched poles + magnitude fitting
        // reproduce a real analog EQ curve across the whole band.
        val c = coefficientScratch
        MatchedPeaking.designInto(freq, currentDb[index].toDouble(), Q, sampleRate.toDouble(), c)
        b0[index] = c[0]; b1[index] = c[1]; b2[index] = c[2]; a1[index] = c[3]; a2[index] = c[4]
    }

    /** Cache the combined implemented response, not the largest single band. */
    private fun updateHeadroom() {
        var peakSquared = 1.0
        var bandPeakSquared = 1.0
        for (j in responseCos.indices) {
            var magnitudeSquared = 1.0
            var bandMagnitudeSquared = 1.0
            for (i in 0 until FILTER_COUNT) {
                val numerator = b0[i]*b0[i] + b1[i]*b1[i] + b2[i]*b2[i] +
                    2*(b0[i]*b1[i] + b1[i]*b2[i])*responseCos[j] + 2*b0[i]*b2[i]*responseCos2[j]
                val denominator = 1 + a1[i]*a1[i] + a2[i]*a2[i] +
                    2*(a1[i] + a1[i]*a2[i])*responseCos[j] + 2*a2[i]*responseCos2[j]
                val m = numerator.coerceAtLeast(0.0) / denominator.coerceAtLeast(1e-20)
                magnitudeSquared *= m
                if (i != BAND_COUNT) bandMagnitudeSquared *= m
            }
            peakSquared = maxOf(peakSquared, magnitudeSquared)
            bandPeakSquared = maxOf(bandPeakSquared, bandMagnitudeSquared)
        }
        // Compensate only HALF of the boost (in dB). Full compensation pulled the
        // whole song down by exactly the boost, so +6 dB bass came out as "same
        // bass, everything quieter" and users heard no effect at all. The
        // look-ahead limiter after the chain catches the remaining peaks.
        // Pull the summed curve's peak down to at most +4.5 dB, so the limiter
        // only shaves transients instead of squashing the whole song (half
        // compensation let +12 dB boosts slam the limiter: pumping, grit).
        val peakDb = 10.0 * kotlin.math.log10(peakSquared)
        val bandPeakDb = 10.0 * kotlin.math.log10(bandPeakSquared)
        preGain = EqHeadroom.preGain(bandPeakDb, (peakDb - bandPeakDb).coerceAtLeast(0.0))
    }

    fun headroomGain(): Float = if (active) preGain else 1f
}

/** Bass shelf corner: low enough for punch, below the vocal/body range that turned 120 Hz boosts muddy. */
const val BASS_SHELF_HZ = 70.0

/** Pure headroom rule, unit-tested. */
object EqHeadroom {
    /** Same gain staging the web player uses: trim 70% of the boost plus ~1.4 dB. */
    const val COMPENSATION = 0.7
    const val BASE_TRIM_DB = 1.4
    /** The bass shelf is only lightly trimmed: full trimming made bass sound like "volume down". The limiter holds peaks. */
    const val BASS_COMPENSATION = 0.3
    fun preGain(peakDb: Double, bassExtraDb: Double = 0.0): Float {
        val trim = peakDb.coerceAtLeast(0.0) * COMPENSATION + bassExtraDb * BASS_COMPENSATION
        return if (peakDb + bassExtraDb <= 0.05) 1f else Math.pow(10.0, -(trim + BASE_TRIM_DB) / 20.0).toFloat()
    }
}

/** Pure analog-matched peaking biquad (Vicanek), unit-tested. Returns b0,b1,b2,a1,a2. */
object MatchedPeaking {
    fun design(f0: Double, gainDb: Double, q: Double, fs: Double): DoubleArray =
        DoubleArray(5).also { designInto(f0, gainDb, q, fs, it) }

    /** Allocation-free variant for the audio thread. */
    fun designInto(f0: Double, gainDb: Double, q: Double, fs: Double, out: DoubleArray) {
        val g = Math.pow(10.0, gainDb / 20.0)
        val w0 = 2.0 * Math.PI * f0 / fs
        val zeta = 1.0 / (2.0 * q * sqrt(g))
        val a1 = if (zeta <= 1.0) -2.0 * Math.exp(-zeta * w0) * cos(sqrt(1.0 - zeta * zeta) * w0)
                 else -2.0 * Math.exp(-zeta * w0) * Math.cosh(sqrt(zeta * zeta - 1.0) * w0)
        val a2 = Math.exp(-2.0 * zeta * w0)
        val aa0 = (1.0 + a1 + a2).let { it * it }
        val aa1 = (1.0 - a1 + a2).let { it * it }
        val aa2 = -4.0 * a2
        val s2 = sin(w0 / 2.0).let { it * it }
        val p1 = s2; val p0 = 1.0 - s2; val p2 = 4.0 * p0 * p1
        val r1 = (aa0 * p0 + aa1 * p1 + aa2 * p2) * g * g
        val r2 = (-aa0 + aa1 + 4.0 * (p0 - p1) * aa2) * g * g
        val bb0 = aa0
        val bb2 = (r1 - r2 * p1 - bb0) / (4.0 * p1 * p1)
        val bb1 = r2 + bb0 + 4.0 * (p1 - p0) * bb2
        val sb0 = sqrt(bb0); val sb1 = sqrt(bb1.coerceAtLeast(0.0))
        val w = 0.5 * (sb0 + sb1)
        val b0 = 0.5 * (w + sqrt((w * w + bb2).coerceAtLeast(0.0)))
        val b1 = 0.5 * (sb0 - sb1)
        val b2 = -bb2 / (4.0 * b0)
        out[0] = b0; out[1] = b1; out[2] = b2; out[3] = a1; out[4] = a2
    }
}
