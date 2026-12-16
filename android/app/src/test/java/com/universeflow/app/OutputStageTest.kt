package com.universeflow.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt

class OutputStageTest {
    private val sr = 48000

    private fun stage(crossfeed: Int = 0, balance: Int = 0, mono: Boolean = false) =
        OutputStage().apply { configure(sr); set(crossfeed, balance, mono) }

    /** RMS of both outputs over the last half second of a 1 s tone (after smoothing settles). */
    private fun rms(s: OutputStage, hz: Double, leftAmp: Float, rightAmp: Float, allow: Boolean = true): Pair<Double, Double> {
        val out = FloatArray(2); var l = 0.0; var r = 0.0; var n = 0
        for (i in 0 until sr) {
            val x = sin(2 * PI * hz * i / sr).toFloat() * 10000f
            s.process(x * leftAmp, x * rightAmp, out, allow)
            if (i >= sr / 2) { l += out[0] * out[0]; r += out[1] * out[1]; n++ }
        }
        return sqrt(l / n) to sqrt(r / n)
    }

    @Test fun offIsBitExactPassthrough() {
        val s = stage(); val out = FloatArray(2)
        assertFalse(s.isActive)
        for (i in 0 until 2000) {
            s.process(i * 3f, -i * 2f, out)
            assertEquals(i * 3f, out[0], 0f); assertEquals(-i * 2f, out[1], 0f)
        }
    }

    @Test fun crossfeedSendsBassToTheOtherEarButLittleTreble() {
        val (bassL, bassR) = rms(stage(crossfeed = 100), 200.0, 1f, 0f)
        val (trebleL, trebleR) = rms(stage(crossfeed = 100), 6000.0, 1f, 0f)
        assertTrue("bass reaches the far ear", bassR / bassL > 0.4)
        assertTrue("far ear stays quieter than the near ear", bassR < bassL)
        assertTrue("treble stays mostly on its own side", trebleR / trebleL < 0.12)
    }

    @Test fun crossfeedNeverMakesCentredSoundMuchLouder() {
        val (l, _) = rms(stage(crossfeed = 100), 100.0, 1f, 1f)
        val dry = 10000.0 / sqrt(2.0)
        assertTrue(l / dry <= 1.16)
    }

    @Test fun crossfeedRestsWhenNotAllowed() {
        val (_, r) = rms(stage(crossfeed = 100), 200.0, 1f, 0f, allow = false)
        assertTrue(r < 1.0)
    }

    @Test fun fullLeftBalanceSilencesRightWithoutBoostingLeft() {
        val (l, r) = rms(stage(balance = -100), 440.0, 1f, 1f)
        assertEquals(10000.0 / sqrt(2.0), l, 20.0)
        assertTrue(r < 5.0)
    }

    @Test fun monoPutsOneSidedSoundEquallyInBothEars() {
        val (l, r) = rms(stage(mono = true), 440.0, 1f, 0f)
        assertTrue(abs(l - r) < 5.0)
        assertEquals(5000.0 / sqrt(2.0), l, 20.0)
    }

    @Test fun gainHelpersMatchTheAppMaths() {
        assertEquals(1f, OutputStage.directGain(0f), 0f)
        assertEquals(0.7f, OutputStage.directGain(1f), 1e-6f)
        assertEquals(0.45f, OutputStage.feedGain(1f), 1e-6f)
        assertEquals(0.5f, OutputStage.leftGain(0.5f), 1e-6f)
        assertEquals(1f, OutputStage.rightGain(0.5f), 0f)
        assertEquals(0f, OutputStage.rightGain(-1f), 0f)
    }
}
