package com.universeflow.app

import org.junit.Assert.*
import org.junit.Test

class BridgeSeekPositionTest {
    @Test fun ordinaryJsonIntegerSeeksWork() {
        assertEquals(90_000L, BridgeSeekPosition.parse(90_000))
        assertEquals(15_000L, BridgeSeekPosition.parse(15_000))
        assertEquals(0L, BridgeSeekPosition.parse(0))
    }

    @Test fun longAndDoubleSeeksAlsoWork() {
        assertEquals(90_000L, BridgeSeekPosition.parse(90_000L))
        assertEquals(90_000L, BridgeSeekPosition.parse(90_000.0))
        assertEquals(3_000_000_000L, BridgeSeekPosition.parse(3_000_000_000L))
    }

    @Test fun invalidBridgeValuesAreRejected() {
        for (value in listOf(null, "90000", -1, Double.NaN, Double.POSITIVE_INFINITY, 1e20)) {
            assertNull(BridgeSeekPosition.parse(value))
        }
    }
}