package party.ultimatebingo.caller.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Cross-platform parity tests proving that Kotlin's BingoPrng generates
 * bit-for-bit identical 5x5 cards and winning-line verdicts as web/shared/prng.js.
 */
class BingoPrngParityTest {

    @Test
    fun matchesWebJsGolden_30Items_FreeSpaceOn() {
        val items = (1..30).map { BingoItem(number = it, label = "Item $it") }
        val card = BingoPrng.generateCardFromSeed(items, 482917L, freeSpace = true)
        val expected = "3|item 3,9|item 9,13|item 13,21|item 21,29|item 29,6|item 6,12|item 12,17|item 17,23|item 23,27|item 27,1|item 1,10|item 10,FREE,20|item 20,25|item 25,5|item 5,8|item 8,14|item 14,24|item 24,28|item 28,4|item 4,7|item 7,15|item 15,22|item 22,26|item 26"
        assertEquals(expected, card.signature)
    }

    @Test
    fun matchesWebJsGolden_30Items_NoFreeSpace() {
        val items = (1..30).map { BingoItem(number = it, label = "Item $it") }
        val card = BingoPrng.generateCardFromSeed(items, 482917L, freeSpace = false)
        val expected = "3|item 3,9|item 9,13|item 13,23|item 23,26|item 26,6|item 6,12|item 12,17|item 17,22|item 22,29|item 29,1|item 1,10|item 10,14|item 14,24|item 24,27|item 27,5|item 5,8|item 8,15|item 15,21|item 21,28|item 28,4|item 4,7|item 7,16|item 16,20|item 20,30|item 30"
        assertEquals(expected, card.signature)
    }

    @Test
    fun matchesWebJsGolden_24Items_FreeSpaceOn() {
        val items = (1..24).map { BingoItem(number = it, label = "Spot $it") }
        val card = BingoPrng.generateCardFromSeed(items, 912345L, freeSpace = true)
        val expected = "2|spot 2,10|spot 10,14|spot 14,15|spot 15,23|spot 23,5|spot 5,8|spot 8,11|spot 11,18|spot 18,24|spot 24,4|spot 4,9|spot 9,FREE,16|spot 16,20|spot 20,1|spot 1,7|spot 7,13|spot 13,19|spot 19,22|spot 22,3|spot 3,6|spot 6,12|spot 12,17|spot 17,21|spot 21"
        assertEquals(expected, card.signature)
    }

    @Test
    fun matchesWebJsGolden_PinnedUnbalancedColumns() {
        val items = buildList {
            for (i in 0 until 6) add(BingoItem(100 + i, "Lake ${i + 1}", column = 1))
            for (i in 0 until 5) add(BingoItem(200 + i, "River ${i + 1}", column = 2))
            for (i in 0 until 4) add(BingoItem(300 + i, "Bridge ${i + 1}", column = 3))
            for (i in 0 until 7) add(BingoItem(400 + i, "Island ${i + 1}", column = 4))
            for (i in 0 until 5) add(BingoItem(500 + i, "Falls ${i + 1}", column = 5))
        }
        val card = BingoPrng.generateCardFromSeed(items, 123456L, freeSpace = true)
        val expected = "102|lake 3,201|river 2,301|bridge 2,405|island 6,500|falls 1,104|lake 5,202|river 3,300|bridge 1,406|island 7,504|falls 5,105|lake 6,203|river 4,FREE,401|island 2,503|falls 4,103|lake 4,200|river 1,302|bridge 3,402|island 3,501|falls 2,101|lake 2,204|river 5,303|bridge 4,404|island 5,502|falls 3"
        assertEquals(expected, card.signature)
    }

    @Test
    fun verifyCardDetectsRowBingoAndEnforcesLedger() {
        val items = (1..30).map { BingoItem(number = it, label = "Item $it") }
        val card = BingoPrng.generateCardFromSeed(items, 482917L, freeSpace = true)
        val row1Keys = card.cells.take(5).map { it.key }.toSet()

        val valid = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = "#482917",
            drawnKeys = row1Keys,
            freeSpace = true,
            paperSeeds = setOf(482917L),
            sessionSeeds = emptyMap()
        )
        assertTrue(valid.hasBingo)
        assertTrue(valid.isRegistered)
        assertEquals("Paper Card", valid.sourceLabel)
        assertEquals("Row 1 (Across)", valid.winningLines.first().name)

        val unregistered = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = "482917",
            drawnKeys = row1Keys,
            freeSpace = true,
            paperSeeds = setOf(999999L),
            sessionSeeds = emptyMap()
        )
        assertFalse(unregistered.isRegistered)
        assertFalse(unregistered.hasBingo)
    }
}
