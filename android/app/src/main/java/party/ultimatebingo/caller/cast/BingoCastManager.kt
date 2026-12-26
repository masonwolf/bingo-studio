package party.ultimatebingo.caller.cast

import android.content.Context
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.LobbyPlayer
import party.ultimatebingo.caller.core.PauseStatePayload
import party.ultimatebingo.caller.core.RoundSummaryState
import party.ultimatebingo.caller.core.RoundWinner
import party.ultimatebingo.caller.core.VerificationResult
import party.ultimatebingo.caller.core.WinningCardPayload
import com.google.android.gms.cast.Cast
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class CastUiState(
    val connected: Boolean = false,
    val connecting: Boolean = false,
    val deviceName: String = ""
)

data class AutoDrawTimerPayload(
    val active: Boolean,
    val paused: Boolean,
    val durationSec: Int,
    val remainingSec: Int
)

/**
 * Manages the Google Cast session & custom message protocol (urn:x-cast:com.custombingo.game)
 * between the native Android Caller App and the Custom Web Receiver on Chromecast / Google TV.
 */
class BingoCastManager(
    context: Context,
    private val resolveAssetUrl: (String) -> String,
    private val onRequestFullSync: () -> Unit
) {
    private val namespace = BuildConfig.CAST_NAMESPACE
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val json = Json { ignoreUnknownKeys = true }

    private val _state = MutableStateFlow(CastUiState())
    val state: StateFlow<CastUiState> = _state.asStateFlow()

    private var castContext: CastContext? = null
    private var activeSession: CastSession? = null
    private var pingJob: Job? = null

    /**
     * Optional mirror hook invoked for every non-PING display message so the Caller App
     * can relay live display state to remote Web Audience Displays even without Chromecast.
     */
    var onDisplayEnvelope: ((type: String, payload: JsonObject) -> Unit)? = null

    private val messageCallback = Cast.MessageReceivedCallback { _, _, message ->
        val type = runCatching {
            val obj = json.parseToJsonElement(message) as? JsonObject
            obj?.get("type")?.jsonPrimitive?.content
        }.getOrNull()
        if (type == "RECEIVER_READY") {
            onRequestFullSync()
        }
    }

    private val sessionListener = object : SessionManagerListener<CastSession> {
        override fun onSessionStarting(session: CastSession) {
            _state.value = CastUiState(connected = false, connecting = true, deviceName = session.castDevice?.friendlyName.orEmpty())
        }

        override fun onSessionStarted(session: CastSession, sessionId: String) {
            attachSession(session)
        }

        override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {
            attachSession(session)
        }

        override fun onSessionResuming(session: CastSession, sessionId: String) {
            _state.value = CastUiState(connected = false, connecting = true, deviceName = session.castDevice?.friendlyName.orEmpty())
        }

        override fun onSessionEnded(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionStartFailed(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionResumeFailed(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionEnding(session: CastSession) {}
        override fun onSessionSuspended(session: CastSession, reason: Int) {}
    }

    init {
        runCatching {
            val ctx = CastContext.getSharedInstance(context.applicationContext)
            castContext = ctx
            ctx.sessionManager.addSessionManagerListener(sessionListener, CastSession::class.java)
            ctx.sessionManager.currentCastSession?.let { attachSession(it) }
        }
    }

    private fun attachSession(session: CastSession) {
        activeSession = session
        runCatching { session.setMessageReceivedCallbacks(namespace, messageCallback) }
        _state.value = CastUiState(
            connected = true,
            connecting = false,
            deviceName = session.castDevice?.friendlyName.orEmpty().ifBlank { "Chromecast TV" }
        )
        startPingLoop()
        onRequestFullSync()
    }

    private fun detachSession() {
        pingJob?.cancel()
        pingJob = null
        activeSession = null
        _state.value = CastUiState(connected = false, connecting = false, deviceName = "")
    }

    private fun startPingLoop() {
        pingJob?.cancel()
        pingJob = scope.launch {
            while (isActive && activeSession != null) {
                delay(30_000L)
                sendEnvelope("PING", buildJsonObject { put("ts", System.currentTimeMillis()) })
            }
        }
    }

    private fun sendEnvelope(type: String, payload: JsonObject) {
        if (type != "PING") {
            onDisplayEnvelope?.invoke(type, payload)
        }
        val session = activeSession ?: castContext?.sessionManager?.currentCastSession ?: return
        if (!session.isConnected) return
        if (activeSession == null) activeSession = session
        val envelope = buildJsonObject {
            put("type", type)
            put("payload", payload)
        }.toString()
        runCatching {
            session.sendMessage(namespace, envelope)
        }
    }

    fun sendStateSync(
        library: BingoLibrary,
        drawnKeys: List<String>,
        gameCode: String?,
        displaySettings: DisplaySettings,
        overlay: VerificationResult?,
        players: List<LobbyPlayer> = emptyList(),
        showQrLobby: Boolean = true,
        roundSummary: RoundSummaryState? = null,
        autoDrawTimer: AutoDrawTimerPayload? = null,
        pauseState: PauseStatePayload? = null,
        hasFreeSpace: Boolean = library.hasFreeSpace,
        showLabel: Boolean = true,
        waitToShowLabel: Boolean = false
    ) {
        val part = BingoPrng.partitionLibraryIntoColumns(library.items)
        val byKey = library.items.associateBy { BingoPrng.getItemKey(it) }
        val currentItem = drawnKeys.lastOrNull()?.let { byKey[it] }
        val shortCodes = BingoPrng.resolveColumnShortCodes(library.columns.labels)
        val fullNames = BingoPrng.resolveColumnFullNames(library.columns.fullNames)
        val colors = BingoPrng.resolveColumnColors(library.columns.colors)
        val playBase = BuildConfig.PLAY_BASE_URL.trimEnd('/')
        val joinUrl = gameCode?.let { "$playBase/?code=$it" }
        val joinUrlShort = playBase.removePrefix("https://").removePrefix("http://")

        val payload = buildJsonObject {
            put("libraryName", library.name)
            put("hasFreeSpace", hasFreeSpace)
            put("columnLabels", buildJsonArray { shortCodes.forEach { add(JsonPrimitive(it)) } })
            put("columnFullNames", buildJsonArray { fullNames.forEach { add(JsonPrimitive(it)) } })
            put("columnColors", buildJsonArray { colors.forEach { add(JsonPrimitive(it)) } })
            put("items", buildJsonArray {
                part.sorted.forEach { item ->
                    val k = BingoPrng.getItemKey(item)
                    add(buildJsonObject {
                        put("key", k)
                        put("number", item.number)
                        put("label", item.label)
                        put("column", part.columnByKey[k] ?: 1)
                    })
                }
            })
            put("drawnKeys", buildJsonArray { drawnKeys.forEach { add(JsonPrimitive(it)) } })
            put("currentImageUrl", currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty())
            if (gameCode != null) {
                put("gameCode", gameCode)
                put("joinUrl", joinUrl ?: "")
                put("joinUrlShort", joinUrlShort)
            }
            put("showQrLobby", showQrLobby)
            put("showLabel", showLabel)
            put("waitToShowLabel", waitToShowLabel)
            put("players", buildPlayersJson(players))
            if (roundSummary != null) {
                put("roundSummary", buildRoundSummaryJson(roundSummary.roundNumber, roundSummary.winners))
            } else {
                put("roundSummary", kotlinx.serialization.json.JsonNull)
            }
            put("displaySettings", buildDisplaySettingsJson(displaySettings, showLabel, waitToShowLabel))
            if (overlay != null) {
                put("overlayState", buildJsonObject {
                    put("status", if (overlay.hasBingo) "bingo" else "no-bingo")
                    put("seed", overlay.seed)
                    put("linesText", overlay.winningLines.joinToString(", ") { it.name })
                    put(
                        "detailText",
                        if (!overlay.isRegistered) "Card #${overlay.seed} is not registered"
                        else if (overlay.hasBingo) "Card #${overlay.seed} · ${overlay.winningLines.joinToString(", ") { it.name }}"
                        else "Card #${overlay.seed}"
                    )
                })
            }
            if (autoDrawTimer != null) {
                put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
            }
            if (pauseState != null) {
                put("pauseState", buildJsonObject {
                    put("paused", pauseState.paused)
                    put("showOverlay", pauseState.showOverlay)
                })
            }
        }
        sendEnvelope("STATE_SYNC", payload)
    }

    fun sendDrawUpdate(
        library: BingoLibrary,
        drawnKeys: List<String>,
        gameCode: String?,
        showQrLobby: Boolean? = null,
        players: List<LobbyPlayer>? = null,
        autoDrawTimer: AutoDrawTimerPayload? = null,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null
    ) {
        val byKey = library.items.associateBy { BingoPrng.getItemKey(it) }
        val currentKey = drawnKeys.lastOrNull()
        val currentItem = currentKey?.let { byKey[it] }
        val playBase = BuildConfig.PLAY_BASE_URL.trimEnd('/')
        val payload = buildJsonObject {
            put("drawnKeys", buildJsonArray { drawnKeys.forEach { add(JsonPrimitive(it)) } })
            if (currentKey != null) put("currentKey", currentKey)
            put("currentImageUrl", currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty())
            if (gameCode != null) {
                put("gameCode", gameCode)
                put("joinUrl", "$playBase/?code=$gameCode")
                put("joinUrlShort", playBase.removePrefix("https://").removePrefix("http://"))
            }
            if (showQrLobby != null) put("showQrLobby", showQrLobby)
            if (showLabel != null) put("showLabel", showLabel)
            if (waitToShowLabel != null) put("waitToShowLabel", waitToShowLabel)
            if (players != null) put("players", buildPlayersJson(players))
            if (autoDrawTimer != null) put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
            put("clearOverlay", true)
        }
        sendEnvelope("DRAW_UPDATE", payload)
    }

    fun sendAutoDrawTimer(active: Boolean, paused: Boolean, durationSec: Int, remainingSec: Int) {
        sendEnvelope(
            "AUTO_DRAW_TIMER",
            buildAutoDrawTimerJson(
                AutoDrawTimerPayload(
                    active = active,
                    paused = paused,
                    durationSec = durationSec,
                    remainingSec = remainingSec
                )
            )
        )
    }

    fun sendPauseState(paused: Boolean, showOverlay: Boolean, autoDrawTimer: AutoDrawTimerPayload? = null) {
        sendEnvelope(
            "PAUSE_STATE",
            buildJsonObject {
                put("paused", paused)
                put("showOverlay", showOverlay)
                if (autoDrawTimer != null) {
                    put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
                }
            }
        )
    }

    private fun buildAutoDrawTimerJson(t: AutoDrawTimerPayload): JsonObject = buildJsonObject {
        put("active", t.active)
        put("paused", t.paused)
        put("durationSec", t.durationSec)
        put("remainingSec", t.remainingSec)
    }

    fun sendClaimVerifying(claimId: Long, playerName: String, durationMs: Long = 3000L) {
        val payload = buildJsonObject {
            put("claimId", claimId)
            put("playerName", playerName)
            put("durationMs", durationMs)
        }
        sendEnvelope("CLAIM_VERIFYING", payload)
    }

    fun sendClaimFalseX(claimId: Long, playerName: String, xFlashMs: Long = 700L, noBingoMs: Long = 2000L) {
        val payload = buildJsonObject {
            put("claimId", claimId)
            put("playerName", playerName)
            put("xFlashMs", xFlashMs)
            put("noBingoMs", noBingoMs)
        }
        sendEnvelope("CLAIM_FALSE_X", payload)
    }

    fun sendVerifyOverlay(
        result: VerificationResult?,
        playerName: String? = null,
        winningCards: List<WinningCardPayload> = emptyList()
    ) {
        val payload = if (result == null) {
            buildJsonObject { put("status", "clear") }
        } else {
            buildJsonObject {
                put("status", if (result.hasBingo) "bingo" else "no-bingo")
                if (!playerName.isNullOrBlank()) put("playerName", playerName)
                put("seed", result.seed)
                val joinedLines = result.winningLines.joinToString(", ") { it.name }
                put("linesText", joinedLines)
                if (winningCards.isNotEmpty()) {
                    put("winningCards", buildJsonArray {
                        winningCards.forEach { wc ->
                            add(buildJsonObject {
                                put("seed", wc.seed)
                                put("linesText", wc.linesText)
                                put("cardNumber", wc.cardNumber)
                            })
                        }
                    })
                }
                put(
                    "detailText",
                    when {
                        winningCards.size > 1 -> winningCards.joinToString(" · ") { wc ->
                            if (wc.linesText.isNotBlank()) "Card ${wc.cardNumber}: ${wc.linesText}" else "Card ${wc.cardNumber}"
                        }
                        !result.isRegistered -> "Card #${result.seed} is not registered"
                        result.hasBingo -> "Card #${result.seed} · $joinedLines"
                        else -> "Card #${result.seed}"
                    }
                )
            }
        }
        sendEnvelope("VERIFY_OVERLAY", payload)
    }

    fun sendRoundSummary(roundNumber: Int, winners: List<RoundWinner>) {
        sendEnvelope("ROUND_SUMMARY", buildRoundSummaryJson(roundNumber, winners))
    }

    private fun buildPlayersJson(players: List<LobbyPlayer>) = buildJsonArray {
        players.forEach { pl ->
            add(buildJsonObject {
                put("id", pl.id)
                put("displayName", pl.displayName)
                put("isHost", pl.isHost)
                put("cardCount", pl.cardCount)
            })
        }
    }

    private fun buildRoundSummaryJson(roundNumber: Int, winners: List<RoundWinner>) = buildJsonObject {
        put("roundNumber", roundNumber)
        put("winners", buildJsonArray {
            winners.forEach { w ->
                add(buildJsonObject {
                    put("playerName", w.displayName)
                    put("displayName", w.displayName)
                    if (w.winningSeed != null) put("winningSeed", w.winningSeed)
                    if (w.linesText.isNotBlank()) put("linesText", w.linesText)
                })
            }
        })
    }

    fun sendDisplaySettings(
        settings: DisplaySettings,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null
    ) {
        sendEnvelope("DISPLAY_SETTINGS", buildDisplaySettingsJson(settings, showLabel, waitToShowLabel))
    }

    fun sendStandby() {
        sendEnvelope("STANDBY", buildJsonObject {
            put("title", "Ultimate Bingo")
            put("subtitle", "Connected to TV · Waiting for the caller to select a game…")
            put("pill", "Ready for Next Game")
        })
    }

    private fun buildDisplaySettingsJson(
        s: DisplaySettings,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null
    ): JsonObject = buildJsonObject {
        put("theme", s.theme)
        put("imageFit", s.imageFit)
        put("boardFontScale", s.boardFontScale)
        put("showNumberOnOverlay", s.showNumberOnOverlay)
        val effectiveShow = showLabel ?: s.showCallLabel
        val effectiveWait = waitToShowLabel ?: s.waitToShowCallLabel
        put("includeCurrentInHistory", s.includeCurrentInHistory && effectiveShow && !effectiveWait)
        put("enableBingoFlash", s.enableBingoFlash)
        put("bingoMessage", s.bingoMessage)
        put("bingoColor", s.bingoColor)
        put("bingoFlashSpeed", s.bingoFlashSpeed)
        put("noBingoMessage", s.noBingoMessage)
        put("noBingoColor", s.noBingoColor)
        put("showLabel", effectiveShow)
        put("waitToShowLabel", effectiveWait)
    }

    fun disconnect() {
        runCatching {
            castContext?.sessionManager?.endCurrentSession(true)
        }
        detachSession()
    }

    fun destroy() {
        pingJob?.cancel()
        runCatching {
            castContext?.sessionManager?.removeSessionManagerListener(sessionListener, CastSession::class.java)
        }
    }
}
