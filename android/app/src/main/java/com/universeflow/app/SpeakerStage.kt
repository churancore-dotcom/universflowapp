package com.universeflow.app

import kotlin.math.exp
import kotlin.math.sqrt

/**
 * "Be There" headphone mode for Studio Spaces: instead of the song sitting
 * inside the head with a room added around it, the stereo mix is played by
 * two virtual loudspeakers standing 30 degrees left and right in front of the
 * listener, the way monitoring tools place speakers in a simulated room.
 *
 * Each speaker reaches BOTH ears: the near ear directly, the far ear a
 * fraction of a millisecond later and shadowed by the head. Those two cues
 * are what move the sound out of the head, so the room that follows reads as
 * a place you are standing in. Filters are the measured KEMAR responses
 * (resampled when the stream is not 48 kHz); without the asset a
 * spherical-head approximation is used. Loudness is normalised so switching
 * the mode never makes the song louder or quieter, and the mode fades in and
 * out so toggling cannot click.
 */
class SpeakerStage {
    @Volatile private var target = 0f
    private var mix = 0f
    private var mixCoeff = 0.001f
    private var len = 0
    private var near = FloatArray(0)
    private var far = FloatArray(0)
    private var histL = FloatArray(0)
    private var histR = FloatArray(0)
    private var pos = 0

    val isActive: Boolean get() = target > 0f || mix > 0.0005f

    fun setEnabled(on: Boolean) { target = if (on) 1f else 0f }

    fun configure(sampleRate: Int, measured: MeasuredHrtf? = MeasuredHrtf.shared) {
        val sr = if (sampleRate > 0) sampleRate else 44100
        mixCoeff = 1f - exp(-1f / (sr * 0.04f))
        var hNear: FloatArray
        var hFar: FloatArray
        if (measured != null) {
            // Left speaker at -30 degrees: left ear is the near ear.
            hNear = FloatArray(measured.taps); hFar = FloatArray(measured.taps)
            measured.interpolate(360.0 - SPEAKER_ANGLE_DEG, 0.0, 0, hNear)
            measured.interpolate(360.0 - SPEAKER_ANGLE_DEG, 0.0, 1, hFar)
            // Keep the song's own tone: the measured near-ear response has deep
            // outer-ear notches (about -7 dB near 8 kHz) that dulled cymbals and
            // voices. Blending it half with a plain impulse of the same energy
            // keeps the direction cues (they live in the far ear's delay and
            // shadow) while holding the tone within about 3 dB of the original.
            var e = 0.0
            for (v in hNear) e += v * v
            val unit = sqrt(e).toFloat()
            for (i in hNear.indices) hNear[i] *= 0.5f
            hNear[0] += 0.5f * unit
            if (sr != MEASURED_RATE) {
                hNear = RecordedRooms.resample(hNear, MEASURED_RATE, sr)
                hFar = RecordedRooms.resample(hFar, MEASURED_RATE, sr)
            }
        } else {
            // Spherical head: near ear untouched, far ear shadowed above ~1.5 kHz.
            hNear = FloatArray(48).also { it[0] = 1f }
            hFar = FloatArray(48)
            val a = 1f - exp(-2f * Math.PI.toFloat() * 1500f / sr)
            var y = 0f
            for (i in hFar.indices) { y += a * ((if (i == 0) 1f else 0f) - y); hFar[i] = y * 0.7f }
        }
        // Interaural delay of a 30 degree source (Woodworth, 8.75 cm head).
        val theta = Math.toRadians(SPEAKER_ANGLE_DEG)
        val delay = Math.round(0.0875 / 343.0 * (theta + Math.sin(theta)) * sr).toInt().coerceAtLeast(1)
        len = maxOf(hNear.size, hFar.size + delay)
        near = FloatArray(len); far = FloatArray(len)
        hNear.copyInto(near)
        hFar.copyInto(far, delay)
        // Keep the song's loudness: average of the hard-panned case (near and
        // far energy of one speaker) and the centred case (both speakers sum).
        var side = 0.0; var centre = 0.0
        for (i in 0 until len) {
            side += near[i] * near[i] + far[i] * far[i]
            val s = near[i] + far[i]; centre += s * s
        }
        val g = if (side > 0.0 && centre > 0.0) (1.0 / sqrt(sqrt(side * centre))).toFloat() else 1f
        for (i in 0 until len) { near[i] *= g; far[i] *= g }
        histL = FloatArray(len * 2); histR = FloatArray(len * 2)
        pos = 0
        mix = target
    }

    fun reset() {
        histL.fill(0f); histR.fill(0f)
        pos = 0
        mix = target
    }

    /** Stereo in, stereo out; any sample scale. [out] may not alias the inputs. */
    fun process(inL: Float, inR: Float, out: FloatArray) {
        mix += mixCoeff * (target - mix)
        if (len == 0 || (target <= 0f && mix <= 0.0005f)) {
            mix = 0f
            out[0] = inL; out[1] = inR
            return
        }
        histL[pos] = inL; histL[pos + len] = inL
        histR[pos] = inR; histR[pos + len] = inR
        var l = 0f; var r = 0f
        val j = pos + len
        for (k in 0 until len) {
            val xl = histL[j - k]; val xr = histR[j - k]
            val n = near[k]; val f = far[k]
            l += n * xl + f * xr
            r += n * xr + f * xl
        }
        if (++pos >= len) pos = 0
        out[0] = inL + mix * (l - inL)
        out[1] = inR + mix * (r - inR)
    }

    companion object {
        const val SPEAKER_ANGLE_DEG = 30.0
        private const val MEASURED_RATE = 48000
    }
}
