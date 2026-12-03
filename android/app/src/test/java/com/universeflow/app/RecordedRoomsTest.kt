package com.universeflow.app

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.abs

class RecordedRoomsTest {
    private val dir = listOf("src/main/assets/rooms", "app/src/main/assets/rooms", "android/app/src/main/assets/rooms")
        .map(::File).first { it.isDirectory }

    @Test fun everyStudioSpaceHasARealRecording() {
        for (id in listOf("vinyl", "studio", "bedroom", "club", "chapel", "hall", "opera", "arena", "stadium", "cathedral", "canyon")) {
            val ir = RecordedRooms.decode(File(dir, "$id.wav").readBytes(), 48000)
            assertNotNull("$id must decode", ir)
            val (l, r) = ir!!
            assertTrue("$id has a tail", l.size > 48000 * 0.3)
            assertTrue("$id is stereo, not mono copied", l.indices.any { abs(l[it] - r[it]) > 1e-4f })
        }
    }

    @Test fun cathedralKeepsItsLongTail() {
        val (l, _) = RecordedRooms.decode(File(dir, "cathedral.wav").readBytes(), 48000)!!
        assertTrue("cathedral ${l.size / 48000.0}s", l.size >= 48000 * 8)
    }

    @Test fun resamplingTo441KeepsLengthAndLevel() {
        val (l, _) = RecordedRooms.decode(File(dir, "hall.wav").readBytes(), 48000)!!
        val (l2, _) = RecordedRooms.decode(File(dir, "hall.wav").readBytes(), 44100)!!
        assertTrue(abs(l2.size - l.size * 44100.0 / 48000) < 2)
        val e1 = l.sumOf { it * it.toDouble() } / 48000; val e2 = l2.sumOf { it * it.toDouble() } / 44100
        assertTrue("energy ratio ${e2 / e1}", e2 / e1 in 0.85..1.15)
    }
}
