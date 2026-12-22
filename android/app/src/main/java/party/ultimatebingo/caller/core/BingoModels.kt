package party.ultimatebingo.caller.core

import kotlinx.serialization.Serializable

@Serializable
data class DisplaySettings(
    val theme: String = "dark",
    val imageFit: String = "cover",
    val boardFontScale: Double = 1.0,
    val showNumberOnOverlay: Boolean = true,
    val includeCurrentInHistory: Boolean = true,
    val enableBingoFlash: Boolean = true,
    val bingoMessage: String = "BINGO",
    val bingoColor: String = "#fbbf24",
    val bingoFlashSpeed: Double = 0.65,
    val noBingoMessage: String = "No Bingo",
    val noBingoColor: String = "#f87171",
    val cardPriceCents: Int = 0,
    val maxCardsPerPlayer: Int = 1,
    val castAppId: String = ""
)

@Serializable
data class UserProfile(
    val id: Int = 0,
    val email: String = "",
    val username: String = "",
    val role: String = "user",
    val status: String = "active",
    val displaySettings: DisplaySettings = DisplaySettings()
)

@Serializable
data class LibraryColumns(
    val labels: List<String> = listOf("", "", "", "", ""),
    val fullNames: List<String> = listOf("", "", "", "", ""),
    val colors: List<String> = listOf("#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd")
)

@Serializable
data class BingoItem(
    val number: Int,
    val label: String,
    val column: Int? = null,
    val imageRef: String = ""
)

@Serializable
data class BingoLibrary(
    val id: Int,
    val name: String,
    val slug: String = "",
    val hasFreeSpace: Boolean = true,
    val columns: LibraryColumns = LibraryColumns(),
    val items: List<BingoItem> = emptyList(),
    val paperSeeds: List<Long> = emptyList(),
    val paperSeedCount: Int = 0
)

@Serializable
data class CatalogPackSummary(
    val id: Int,
    val name: String,
    val description: String = "",
    val isPublished: Boolean = true,
    val itemCount: Int = 0,
    val defaultColumns: LibraryColumns = LibraryColumns()
)

@Serializable
data class SeedCounts(
    val paper: Int = 0,
    val mobile: Int = 0,
    val total: Int = 0
)

@Serializable
data class IssuedSeedEntry(
    val source: String = "mobile",
    val issuedAt: String? = null
)

@Serializable
data class GameSession(
    val id: Int = 0,
    val code: String,
    val libraryId: Int,
    val libraryName: String = "",
    val started: Boolean = false,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val cardPriceCents: Int = 0,
    val maxCardsPerPlayer: Int = 1,
    val seedCounts: SeedCounts = SeedCounts()
)

@Serializable
data class SessionLedger(
    val code: String,
    val started: Boolean = false,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val issuedSeeds: Map<String, IssuedSeedEntry> = emptyMap(),
    val seedCounts: SeedCounts = SeedCounts()
)

data class CardCell(
    val index: Int,
    val row: Int,
    val col: Int,
    val column: Int,
    val isFree: Boolean,
    val key: String,
    val number: Int?,
    val label: String,
    val matched: Boolean = false,
    val inWinningLine: Boolean = false
)

data class GeneratedCard(
    val seed: Long,
    val freeSpace: Boolean,
    val cells: List<CardCell>,
    val signature: String
)

data class WinningLine(
    val name: String,
    val type: String,
    val indices: List<Int>
)

data class VerificationResult(
    val seed: Long,
    val card: GeneratedCard,
    val hasBingo: Boolean,
    val winningLines: List<WinningLine>,
    val totalMatched: Int,
    val isRegistered: Boolean,
    val sourceLabel: String?
)
