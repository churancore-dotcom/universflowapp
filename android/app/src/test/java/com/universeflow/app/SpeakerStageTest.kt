package com.universeflow.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Random
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sqrt

class SpeakerStageTest {
    private fun head(): MeasuredHrtf {
        val f = listOf("src/main/assets/hrtf/kemar48.bin", "app/src/main/assets/hrtf/kemar48.bin",
            "android/app/src/main/assets/hrtf/kemar48.bin").map(::File).first { it.exists() }
        return MeasuredHrtf.parse(f.readBytes())!!
    }

    private fun stage(sr: Int, measured: MeasuredHrtf? = head()) = SpeakerStage().apply {
        setEnabled(true); configure(sr, measured)
    }

    /** RMS of both ears for noise sent to the left speaker only or to both. */
    private fun rms(s: SpeakerStage, leftOnly: Boolean, n: Int = 48000): Triple<Double, Double, Double> {
        val rnd = Random(7); val out = FloatArray(2)
        var l = 0.0; var r = 0.0; var x2 = 0.0
        for (i in 0 until n) {
            val x = (rnd.nextGaussian() * 3000).toFloat()
            s.process(x, if (leftOnly) 0f else x, out)
            l += out[0] * out[0]; r += out[1] * out[1]; x2 += x * x
        }
        return Triple(sqrt(l / n), sqrt(r / n), sqrt(x2 / n))
    }

    @Test fun offIsBitExactPassthrough() {
        val s = SpeakerStage().apply { configure(48000, head()) }
        val out = FloatArray(2)
        for (i in 0 until 2000) {
            s.process(i * 3f, -i * 2f, out)
            assertEquals(i * 3f, out[0], 0f); assertEquals(-i * 2f, out[1], 0f)
        }
        assertTrue(!s.isActive)
    }

    @Test fun leftSpeakerReachesBothEarsNearEarLouder() {
        for (sr in intArrayOf(48000, 44100)) {
            val (l, r, _) = rms(stage(sr), leftOnly = true)
            assertTrue("far ear must hear the speaker ($sr)", r > l * 0.15)
            assertTrue("near ear must be louder ($sr)", l > r * 1.25)
        }
    }

    @Test fun farEarArrivesLater() {
        val s = stage(48000); val out = FloatArray(2)
        var firstL = -1; var firstR = -1
        for (i in 0 until 200) {
            s.process(if (i == 0) 10000f else 0f, 0f, out)
            if (firstL < 0 && abs(out[0]) > 300f) firstL = i
            if (firstR < 0 && abs(out[1]) > 300f) firstR = i
        }
        assertTrue("near $firstL far $firstR", firstL >= 0 && firstR - firstL in 6..20)
    }

    @Test fun loudnessStaysCloseToTheOriginal() {
        for (measured in listOf(head(), null)) for (leftOnly in listOf(true, false)) {
            val (l, r, x) = rms(stage(48000, measured), leftOnly)
            val inPower = if (leftOnly) x * x else 2 * x * x
            val db = 10 * log10((l * l + r * r) / inPower)
            assertTrue("level change $db dB (leftOnly=$leftOnly, measured=${measured != null})", abs(db) < 2.5)
        }
    }

    @Test fun newEverydayRoomsAreDistinctAndFinite() {
        fun decayTime(id: String): Double {
            val c = RoomReverb.CHARACTERS[id]!!
            val (hl, hr) = RoomReverb.synthesize(c, 48000)
            var total = 0.0
            for (i in hl.indices) { assertTrue(hl[i].isFinite() && hr[i].isFinite()); total += hl[i] * hl[i] + hr[i] * hr[i] }
            assertTrue("$id is silent", total > 0.0)
            var acc = 0.0
            for (i in hl.indices) { acc += hl[i] * hl[i] + hr[i] * hr[i]; if (acc >= total * 0.95) return i / 48000.0 }
            return hl.size / 48000.0
        }
        val car = decayTime("car"); val living = decayTime("living"); val cinema = decayTime("cinema")
        assertTrue("car $car living $living cinema $cinema", car < living && living < cinema)
        assertTrue("a car cabin dies within a tenth of a second ($car)", car < 0.1)
    }
}
