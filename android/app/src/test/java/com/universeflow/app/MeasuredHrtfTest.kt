package com.universeflow.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

class MeasuredHrtfTest {
    private val fs = 48000

    private fun set(): MeasuredHrtf {
        val f = listOf("src/main/assets/hrtf/kemar48.bin", "app/src/main/assets/hrtf/kemar48.bin",
            "android/app/src/main/assets/hrtf/kemar48.bin").map(::File).first { it.exists() }
        val s = MeasuredHrtf.parse(f.readBytes())
        assertNotNull(s)
        return s!!
    }

    private fun engine(az: Double, el: Double = 0.0) = BinauralOrbit().apply {
        configure(fs)
        useMeasuredHead(set())
        fixPosition(az, el)
    }

    private fun bandRms(e: BinauralOrbit, lo: Double, hi: Double): Pair<Double, Double> {
        val freqs = DoubleArray(24) { lo + (hi - lo) * it / 23 }
        val out = FloatArray(2)
        var l = 0.0; var r = 0.0; var n = 0
        for (i in 0 until fs / 2) {
            var x = 0.0
            for (k in freqs.indices) x += sin(2 * PI * freqs[k] * i / fs + k * 2.399963)
            val v = (x * 1500).toFloat()
            e.process(v, v, 1f, out)
            if (i > fs / 10) { l += out[0] * out[0].toDouble(); r += out[1] * out[1].toDouble(); n++ }
        }
        return sqrt(l / n) to sqrt(r / n)
    }

    private fun db(a: Double, b: Double) = 20 * log10(a / b)

    @Test fun bundledSetParsesOnTheExpectedGrid() {
        val s = set()
        assertEquals(72, s.azCount)
        assertEquals(10, s.elevCount)
        assertEquals(64, s.taps)
        assertNull(MeasuredHrtf.parse(ByteArray(10)))
    }

    @Test fun measuredHeadPutsARightSourceInTheRightEar() {
        val (l, r) = bandRms(engine(PI / 2), 2000.0, 8000.0)
        assertTrue("treble ILD ${db(r, l)}", db(r, l) > 8)
    }

    @Test fun measuredHeadKeepsFrontCentred() {
        val (l, r) = bandRms(engine(0.0), 500.0, 8000.0)
        assertTrue("front balance ${db(l, r)}", abs(db(l, r)) < 1.5)
    }

    @Test fun measuredHeadKeepsRoughlyTheSongLevel() {
        val (l, r) = bandRms(engine(0.6), 300.0, 6000.0)
        val dry = 1500 * sqrt(24 / 2.0)
        val level = 20 * log10(sqrt((l * l + r * r) / 2) / dry)
        assertTrue("level $level dB", abs(level) < 4)
    }

    @Test fun turningTheHeadIsClickFree() {
        val e = BinauralOrbit().apply { configure(fs); useMeasuredHead(set()) }
        val out = FloatArray(2)
        var prevL = 0f; var worst = 0f
        for (i in 0 until fs * 2) {
            val v = (sin(2 * PI * 440 * i / fs) * 8000).toFloat()
            e.process(v, v, 1f, out)
            if (i > 2000) worst = maxOf(worst, abs(out[0] - prevL))
            prevL = out[0]
        }
        // A 440 Hz tone at this level moves at most ~1000 per sample; jumps mean clicks.
        assertTrue("worst step $worst", worst < 2500f)
    }
}
