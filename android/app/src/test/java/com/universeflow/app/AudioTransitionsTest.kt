package com.universeflow.app

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

class AudioTransitionsTest {
    private fun render(processor: StemAudioProcessor, seconds: Double, mono: Boolean = false): ShortArray {
        val frames = (48000 * seconds).toInt()
        val input = ByteBuffer.allocateDirect(frames * if (mono) 2 else 4).order(ByteOrder.nativeOrder())
        for (i in 0 until frames) {
            val sample = (sin(i * 2.0 * Math.PI * 440 / 48000) * 6000).toInt().toShort()
            input.putShort(sample)
            if (!mono) input.putShort(sample)
        }
        input.flip()
        processor.queueInput(input)
        val output = processor.output.order(ByteOrder.nativeOrder())
        return ShortArray(output.remaining() / 2) { output.short }
    }

    private fun configured(): StemAudioProcessor {
        val processor = StemAudioProcessor()
        processor.configure(AudioFormat(48000, 2, C.ENCODING_PCM_16BIT))
        processor.flush()
        return processor
    }

    @Test fun curvesRemainDistinct() {
        assertEquals(0.5f, TransitionEnvelope.gains("linear", 0.5).second, 0.00001f)
        assertEquals(0.7071068f, TransitionEnvelope.gains("equal-power", 0.5).second, 0.00001f)
        assertEquals(0.1618864f, TransitionEnvelope.gains("smooth", 0.25).second, 0.00001f)
        assertEquals(0.0383408f, TransitionEnvelope.gains("exponential", 0.25).second, 0.00001f)
    }

    @Test fun liveStageWidensWithoutPanning() {
        val processor = configured()
        processor.setEnhancements(1000, 0, 0, 0)
        val samples = render(processor, 2.0)
        val offset = samples.size - 4000
        val left = (offset until samples.size step 2).sumOf { kotlin.math.abs(samples[it].toInt()).toLong() }
        val right = (offset + 1 until samples.size step 2).sumOf { kotlin.math.abs(samples[it].toInt()).toLong() }
        val differs = (offset until samples.size step 2).count { samples[it] != samples[it + 1] }
        assertTrue("Live Stage must make a centred tone wide", differs > 1500)
        // No rotation: both ears stay at similar overall level.
        assertTrue("Live Stage must not pan to one side", left < right * 1.5 && right < left * 1.5)
        processor.equalizer.setEnabled(true)
        processor.equalizer.setBandMillibels(5, 600)
        processor.flush()
        assertEquals(600, processor.equalizer.getBandMillibels(5))
        assertTrue(processor.equalizer.isEnabled())
        val next = render(processor, 0.1)
        assertTrue("Live Stage must remain enabled after track flush", next.indices.step(2).any { next[it] != next[it + 1] })
    }

    @Test fun liveStageKeepsBassCentred() {
        val processor = configured()
        processor.setEnhancements(1000, 0, 0, 0)
        val frames = 48000
        val input = java.nio.ByteBuffer.allocateDirect(frames * 4).order(java.nio.ByteOrder.nativeOrder())
        for (i in 0 until frames) {
            val s = (sin(i * 2.0 * Math.PI * 50 / 48000) * 6000).toInt().toShort()
            input.putShort(s); input.putShort(s)
        }
        input.flip()
        processor.queueInput(input)
        val out = processor.output.order(java.nio.ByteOrder.nativeOrder())
        val samples = ShortArray(out.remaining() / 2) { out.short }
        val tail = samples.size - 4000
        val maxDiff = (tail until samples.size step 2).maxOf { kotlin.math.abs(samples[it] - samples[it + 1]) }
        val maxLevel = (tail until samples.size).maxOf { kotlin.math.abs(samples[it].toInt()) }
        assertTrue("bass must stay mostly centred", maxDiff < maxLevel * 0.35)
    }

    @Test fun binauralOrbitReachesOppositeEar() {
        val processor = configured()
        processor.setEnhancements(0, 1000, 0, 0)
        // Mid-band tone, not DC: the 9D head model keeps bass (<150 Hz)
        // centred per ear by design, so only content above the bass band
        // proves ear-to-ear bleed.
        val input = ByteBuffer.allocateDirect(48000 * 4).order(ByteOrder.nativeOrder())
        repeat(48000) { i ->
            val sample = (sin(i * 2.0 * Math.PI * 440 / 48000) * 6000).toInt().toShort()
            input.putShort(sample); input.putShort(0)
        }
        input.flip()
        processor.queueInput(input)
        val output = processor.output.order(ByteOrder.nativeOrder())
        var rightEnergy = 0L
        while (output.remaining() >= 4) { output.short; rightEnergy += kotlin.math.abs(output.short.toInt()) }
        assertTrue("left-only signal must reach the opposite ear", rightEnergy > 1000000)
    }

    @Test fun endOfSongKeepsFinalLimiterSamples() {
        val processor = configured()
        val input = ByteBuffer.allocateDirect(4).order(ByteOrder.nativeOrder())
        input.putShort(12000); input.putShort(-12000); input.flip()
        processor.queueInput(input)
        val delayed = processor.output.order(ByteOrder.nativeOrder())
        assertEquals("look-ahead outputs the delayed silent frame first", 4, delayed.remaining())
        assertTrue(kotlin.math.abs(delayed.short.toInt()) <= 1)
        delayed.short
        processor.queueEndOfStream()
        val drained = processor.output.order(ByteOrder.nativeOrder())
        assertEquals(4, drained.remaining())
        assertEquals(12000.0, drained.short.toDouble(), 1.0)
        assertEquals(-12000.0, drained.short.toDouble(), 1.0)
    }

    @Test fun extremeBoostsNeverHitTheDigitalRail() {
        val processor = configured()
        processor.equalizer.setEnabled(true)
        for (band in 0 until PcmEqualizer.BAND_COUNT) processor.equalizer.setBandMillibels(band, 1500)
        processor.equalizer.setBassStrength(1000)
        processor.setEnhancements(0, 0, 2000, 0)
        processor.configure(AudioFormat(48000, 2, C.ENCODING_PCM_16BIT)); processor.flush()
        val input = ByteBuffer.allocateDirect(48000 * 4).order(ByteOrder.nativeOrder())
        repeat(48000) { val s = if (it % 2 == 0) Short.MAX_VALUE else Short.MIN_VALUE; input.putShort(s); input.putShort(s) }
        input.flip(); processor.queueInput(input)
        val output = processor.output.order(ByteOrder.nativeOrder())
        while (output.hasRemaining()) assertTrue(kotlin.math.abs(output.short.toInt()) <= 31502)
    }

    @Test fun disabledEqualizerIsCleanFromFirstSample() {
        val eq = PcmEqualizer()
        eq.setBandMillibels(5, 1500)
        eq.setEnabled(false)
        eq.configure(48000)
        assertFalse(eq.tickBlock())
        assertEquals(1234f, eq.process(0, 1234f), 0f)
    }

    @Test fun neutralBackgroundPathKeepsOriginalStereoSamples() {
        val processor = configured()
        val input = ByteBuffer.allocateDirect(4800 * 4).order(ByteOrder.nativeOrder())
        repeat(4800) { input.putShort(6000); input.putShort(-3000) }
        input.flip()
        processor.queueInput(input)
        val output = processor.output.order(ByteOrder.nativeOrder())
        // Skip the fixed look-ahead delay, then require unchanged stereo gain.
        output.position(100 * 4)
        while (output.remaining() >= 4) {
            assertEquals(6000.0, output.short.toDouble(), 1.0)
            assertEquals(-3000.0, output.short.toDouble(), 1.0)
        }
    }

    @Test fun monoStreamsStillHaveSpatialOutput() {
        val processor = StemAudioProcessor()
        val output = processor.configure(AudioFormat(48000, 1, C.ENCODING_PCM_16BIT))
        assertEquals(2, output.channelCount)
        processor.flush()
        processor.setEnhancements(1000, 0, 0, 0)
        assertEquals(9600, render(processor, 0.1, true).size)
    }

    @Test fun bassBoostIsAudiblyLouderNotCancelledByHeadroom() {
        val eq = PcmEqualizer()
        eq.setEnabled(true)
        eq.setBassStrength(1000)
        eq.configure(48000)
        repeat(400) { eq.tickBlock() }
        // A boosted 9 dB shelf may only be half-compensated, so at least ~4 dB remains.
        assertTrue(eq.headroomGain() > 0.55f)
    }

    private fun magDb(c: DoubleArray, f: Double, fs: Double): Double {
        val w = 2 * Math.PI * f / fs
        val nr = c[0] + c[1] * Math.cos(w) + c[2] * Math.cos(2 * w); val ni = -(c[1] * Math.sin(w) + c[2] * Math.sin(2 * w))
        val dr = 1 + c[3] * Math.cos(w) + c[4] * Math.cos(2 * w); val di = -(c[3] * Math.sin(w) + c[4] * Math.sin(2 * w))
        return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di))
    }

    @Test fun matchedPeakingHitsCentreGainAndKeepsTrebleLikeAnalog() {
        val c = MatchedPeaking.design(16000.0, 6.0, 1.41, 48000.0)
        assertEquals(6.0, magDb(c, 16000.0, 48000.0), 0.05)
        // Analog +6 dB @16k gives ~+4.2 dB at 20 kHz; the old RBJ gave under 1 dB.
        assertTrue(magDb(c, 20000.0, 48000.0) > 3.5)
        assertEquals(0.0, magDb(c, 20.0, 48000.0), 0.05)
    }

    @Test fun topSliderDoesNotBypassLowerRateSongs() {
        for (rate in intArrayOf(32000, 44100, 48000)) {
            val eq = PcmEqualizer()
            eq.setEnabled(true)
            eq.setBandMillibels(9, 600)
            eq.configure(rate)
            eq.tickBlock()
            val frequency = minOf(16000.0, rate * 0.4)
            var inputEnergy = 0.0
            var outputEnergy = 0.0
            repeat(rate) { i ->
                val input = (sin(i * 2.0 * Math.PI * frequency / rate) * 1000).toFloat()
                val output = eq.process(0, input)
                if (i > rate / 2) {
                    inputEnergy += input.toDouble() * input
                    outputEnergy += output.toDouble() * output
                }
            }
            val gainDb = 10 * kotlin.math.log10(outputEnergy / inputEnergy)
            assertEquals("top band must give +6 dB at its supported centre ($rate Hz source)", 6.0, gainDb, 0.1)
        }
    }

    @Test fun flatPlaybackKeepsFullScaleMasterPeaks() {
        val processor = configured()
        val input = ByteBuffer.allocateDirect(4800 * 4).order(ByteOrder.nativeOrder())
        repeat(4800) { i ->
            input.putShort(if (i % 2 == 0) Short.MAX_VALUE else Short.MIN_VALUE)
            input.putShort(24000)
        }
        input.flip()
        processor.queueInput(input)
        val output = processor.output.order(ByteOrder.nativeOrder())
        output.position(100 * 4)
        var i = 100 - 72 // 1.5 ms look-ahead at 48 kHz
        while (output.remaining() >= 4) {
            val expected = if (i++ % 2 == 0) 32767.0 else -32768.0
            assertEquals("flat mastered peak must not trigger effects limiting", expected, output.short.toDouble(), 1.0)
            assertEquals("stereo-linked limiter must not duck the other channel", 24000.0, output.short.toDouble(), 1.0)
        }
    }

    @Test fun roomMixNormalizesWetAndDryTogether() {
        for (power in floatArrayOf(0f, 0.25f, 1f, 4f)) {
            val gain = RoomMix.normalization(power)
            assertEquals("direct + uncorrelated room energy must remain unity", 1.0, (gain * gain * (1f + power)).toDouble(), 0.00001)
        }
        assertEquals(1f, RoomMix.normalization(0f), 0f)
    }

    @Test fun selectedRoomProducesStereoReflectionsAfterDirectSoundStops() {
        val room = RoomReverb()
        room.configure(48000)
        room.setSpace(30, 40, 100, 70, 6, 75, "studio")
        val deadline = System.nanoTime() + 10_000_000_000L
        while (room.activeId != "studio" && System.nanoTime() < deadline) {
            room.tickBlock()
            Thread.sleep(5)
        }
        assertEquals("selected room must finish loading", "studio", room.activeId)
        val out = FloatArray(2)
        // Let wet level settle on silence, then excite the actual convolution.
        repeat(24000) { i -> if (i % 64 == 0) room.tickBlock(); room.process(0f, 0f, out) }
        var tailEnergy = 0.0
        var stereoDifference = 0.0
        repeat(48000) { i ->
            if (i % 64 == 0) room.tickBlock()
            room.process(if (i == 0) 12000f else 0f, if (i == 0) 12000f else 0f, out)
            assertTrue("room output must remain finite", out.all { it.isFinite() })
            if (i > 480) {
                tailEnergy += out[0].toDouble() * out[0] + out[1].toDouble() * out[1]
                stereoDifference += kotlin.math.abs(out[0] - out[1])
            }
        }
        assertTrue("a real convolution must answer after the dry impulse is gone", tailEnergy > 10000.0)
        assertTrue("room reflections must not collapse to identical mono channels", stereoDifference > 100.0)
    }
}

