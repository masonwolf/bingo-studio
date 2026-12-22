package party.ultimatebingo.caller.core

import java.security.SecureRandom
import kotlin.math.floor

/**
 * Exact deterministic Kotlin port of web/shared/prng.js.
 * Guarantees 100% card generation & verification parity between Web PDFs, Mobile Play cards,
 * and Native Android Caller verification.
 */
object BingoPrng {

    val DEFAULT_COLUMN_CODES = listOf("B", "I", "N", "G", "O")
    val DEFAULT_COLUMN_COLORS = listOf("#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd")

    val WINNING_LINES = listOf(
        WinningLine("Row 1 (Across)", "across", listOf(0, 1, 2, 3, 4)),
        WinningLine("Row 2 (Across)", "across", listOf(5, 6, 7, 8, 9)),
        WinningLine("Row 3 (Across)", "across", listOf(10, 11, 12, 13, 14)),
        WinningLine("Row 4 (Across)", "across", listOf(15, 16, 17, 18, 19)),
        WinningLine("Row 5 (Across)", "across", listOf(20, 21, 22, 23, 24)),
        WinningLine("Column 1 (Vertical)", "vertical", listOf(0, 5, 10, 15, 20)),
        WinningLine("Column 2 (Vertical)", "vertical", listOf(1, 6, 11, 16, 21)),
        WinningLine("Column 3 (Vertical)", "vertical", listOf(2, 7, 12, 17, 22)),
        WinningLine("Column 4 (Vertical)", "vertical", listOf(3, 8, 13, 18, 23)),
        WinningLine("Column 5 (Vertical)", "vertical", listOf(4, 9, 14, 19, 24)),
        WinningLine("Main Diagonal (â†˜)", "diagonal", listOf(0, 6, 12, 18, 24)),
        WinningLine("Anti-Diagonal (â†™)", "diagonal", listOf(4, 8, 12, 16, 20))
    )

    private val secureRandom = SecureRandom()

    class Mulberry32(seed: Long) {
        private var a: Int = (seed and 0xFFFFFFFFL).toInt()

        fun nextDouble(): Double {
            a += 0x6D2B79F5
            var t = (a xor (a ushr 15)) * (1 or a)
            t = (t + ((t xor (t ushr 7)) * (61 or t))) xor t
            val unsigned = (t xor (t ushr 14)).toLong() and 0xFFFFFFFFL
            return unsigned.toDouble() / 4294967296.0
        }
    }

    fun getItemKey(item: BingoItem): String =
        "${item.number}|${item.label.trim().lowercase()}"

    fun getPinnedColumn(item: BingoItem): Int? {
        val c = item.column ?: return null
        return if (c in 1..5) c else null
    }

    fun normalizeLibrary(items: List<BingoItem>): List<BingoItem> =
        items.sortedWith(compareBy<BingoItem>({ it.number }, { it.label.lowercase() }, { it.label }))

    data class PartitionResult(
        val sorted: List<BingoItem>,
        val columns: List<List<BingoItem>>,
        val columnByKey: Map<String, Int>,
        val pinnedCount: Int
    )

    fun partitionLibraryIntoColumns(items: List<BingoItem>): PartitionResult {
        val sorted = normalizeLibrary(items)
        val n = sorted.size

        val pinnedByCol = Array(5) { mutableListOf<BingoItem>() }
        val autoItems = mutableListOf<BingoItem>()
        var pinnedCount = 0

        for (item in sorted) {
            val pCol = getPinnedColumn(item)
            if (pCol != null) {
                pinnedByCol[pCol - 1].add(item)
                pinnedCount++
            } else {
                autoItems.add(item)
            }
        }

        val autoSizes = IntArray(5)
        if (pinnedCount == 0) {
            if (n == 24) {
                autoSizes[0] = 5; autoSizes[1] = 5; autoSizes[2] = 4; autoSizes[3] = 5; autoSizes[4] = 5
            } else {
                val base = n / 5
                val rem = n % 5
                for (c in 0 until 5) {
                    autoSizes[c] = base + if (c < rem) 1 else 0
                }
            }
        } else if (autoItems.isNotEmpty()) {
            val totals = IntArray(5) { pinnedByCol[it].size }
            var remaining = autoItems.size
            while (remaining > 0) {
                var minIdx = 0
                for (c in 1 until 5) {
                    if (totals[c] < totals[minIdx]) minIdx = c
                }
                totals[minIdx]++
                autoSizes[minIdx]++
                remaining--
            }
        }

        val columns = mutableListOf<List<BingoItem>>()
        val columnByKey = mutableMapOf<String, Int>()
        var offset = 0

        for (c in 0 until 5) {
            val end = (offset + autoSizes[c]).coerceAtMost(autoItems.size)
            val autoSlice = if (offset < end) autoItems.subList(offset, end) else emptyList()
            offset = end

            val combined = when {
                pinnedByCol[c].isNotEmpty() && autoSlice.isNotEmpty() -> normalizeLibrary(pinnedByCol[c] + autoSlice)
                pinnedByCol[c].isNotEmpty() -> pinnedByCol[c].toList()
                else -> autoSlice.toList()
            }
            columns.add(combined)
            for (it in combined) {
                columnByKey[getItemKey(it)] = c + 1
            }
        }

        return PartitionResult(
            sorted = sorted,
            columns = columns,
            columnByKey = columnByKey,
            pinnedCount = pinnedCount
        )
    }

    fun parseSeedInput(raw: String?): Long? {
        if (raw == null) return null
        val match = Regex("""(\d+)\s*$""").find(raw.trim()) ?: return null
        val parsed = match.groupValues[1].toLongOrNull() ?: return null
        if (parsed < 0L || parsed > 0xFFFFFFFFL) return null
        return parsed
    }

    fun resolveColumnShortCodes(labels: List<String>?): List<String> =
        (0 until 5).map { idx ->
            val v = labels?.getOrNull(idx)?.trim().orEmpty()
            v.ifEmpty { DEFAULT_COLUMN_CODES[idx] }
        }

    fun resolveColumnFullNames(fullNames: List<String>?): List<String> =
        (0 until 5).map { idx -> fullNames?.getOrNull(idx)?.trim().orEmpty() }

    fun resolveColumnColors(colors: List<String>?): List<String> =
        (0 until 5).map { idx ->
            val raw = colors?.getOrNull(idx)?.trim().orEmpty()
            if (Regex("^#[0-9a-fA-F]{6}$").matches(raw)) raw.lowercase() else DEFAULT_COLUMN_COLORS[idx]
        }

    fun generateCardFromSeed(
        items: List<BingoItem>,
        seed: Long,
        freeSpace: Boolean = true,
        freeText: String = "FREE"
    ): GeneratedCard {
        val part = partitionLibraryIntoColumns(items)
        val needed = if (freeSpace) 24 else 25
        require(part.sorted.size >= needed) {
            "Library needs at least $needed items to generate a 5x5 card (currently has ${part.sorted.size})."
        }

        val normalizedSeed = seed and 0xFFFFFFFFL
        val rng = Mulberry32(normalizedSeed)
        val cells = arrayOfNulls<CardCell>(25)
        val sigParts = Array(25) { "" }

        for (col in 0 until 5) {
            val group = part.columns[col]
            val hasFreeInCol = freeSpace && col == 2
            val colNeeded = if (hasFreeInCol) 4 else 5
            require(group.size >= colNeeded) {
                "Column ${col + 1} only has ${group.size} items but needs $colNeeded."
            }

            val pool = IntArray(group.size) { it }
            for (i in 0 until colNeeded) {
                val j = i + floor(rng.nextDouble() * (group.size - i)).toInt()
                val tmp = pool[i]
                pool[i] = pool[j]
                pool[j] = tmp
            }

            var pickIdx = 0
            for (row in 0 until 5) {
                val cellIdx = row * 5 + col
                if (hasFreeInCol && row == 2) {
                    cells[cellIdx] = CardCell(
                        index = cellIdx,
                        row = row,
                        col = col,
                        column = col + 1,
                        isFree = true,
                        key = "FREE",
                        number = null,
                        label = freeText.ifBlank { "FREE" }
                    )
                    sigParts[cellIdx] = "FREE"
                } else {
                    val item = group[pool[pickIdx++]]
                    val key = getItemKey(item)
                    cells[cellIdx] = CardCell(
                        index = cellIdx,
                        row = row,
                        col = col,
                        column = col + 1,
                        isFree = false,
                        key = key,
                        number = item.number,
                        label = item.label
                    )
                    sigParts[cellIdx] = key
                }
            }
        }

        return GeneratedCard(
            seed = normalizedSeed,
            freeSpace = freeSpace,
            cells = cells.map { it!! },
            signature = sigParts.joinToString(",")
        )
    }

    fun verifyCardBingo(
        items: List<BingoItem>,
        rawSeed: String,
        drawnKeys: Set<String>,
        freeSpace: Boolean,
        paperSeeds: Set<Long>,
        sessionSeeds: Map<String, IssuedSeedEntry>
    ): VerificationResult {
        val seed = parseSeedInput(rawSeed)
            ?: throw IllegalArgumentException("Enter a valid numeric card seed.")

        val allRegistered = mutableSetOf<Long>()
        allRegistered.addAll(paperSeeds)
        for (k in sessionSeeds.keys) {
            k.toLongOrNull()?.takeIf { it > 0 }?.let { allRegistered.add(it) }
        }
        val hasLedger = allRegistered.isNotEmpty()
        val isRegistered = !hasLedger || allRegistered.contains(seed)
        val sourceLabel = when {
            sessionSeeds.containsKey(seed.toString()) ->
                if (sessionSeeds[seed.toString()]?.source == "mobile") "Phone Card" else "Paper Card"
            paperSeeds.contains(seed) -> "Paper Card"
            else -> null
        }

        val generated = generateCardFromSeed(items, seed, freeSpace = freeSpace)
        val matchedFlags = BooleanArray(25) { idx ->
            val cell = generated.cells[idx]
            cell.isFree || drawnKeys.contains(cell.key)
        }

        val winningLines = mutableListOf<WinningLine>()
        val winIndices = mutableSetOf<Int>()
        for (line in WINNING_LINES) {
            if (line.indices.all { matchedFlags[it] }) {
                winningLines.add(line)
                winIndices.addAll(line.indices)
            }
        }

        val finalCells = generated.cells.mapIndexed { idx, cell ->
            cell.copy(matched = matchedFlags[idx], inWinningLine = winIndices.contains(idx))
        }
        val totalMatched = matchedFlags.count { it }

        return VerificationResult(
            seed = seed,
            card = generated.copy(cells = finalCells),
            hasBingo = winningLines.isNotEmpty() && isRegistered,
            winningLines = winningLines,
            totalMatched = totalMatched,
            isRegistered = isRegistered,
            sourceLabel = sourceLabel
        )
    }

    fun drawRandomUnselected(items: List<BingoItem>, drawnKeys: Set<String>): BingoItem? {
        val remaining = items.filter { !drawnKeys.contains(getItemKey(it)) }
        if (remaining.isEmpty()) return null
        return remaining[secureRandom.nextInt(remaining.size)]
    }
}
